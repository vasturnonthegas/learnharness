import assert from "node:assert/strict";
import { test } from "node:test";
import type { BuiltinTeacherGrant, ElevenLabsTeacherGrant, InklingTeacherGrant, TeacherRecorded, TeacherTurnRequest, TeacherTurnResult } from "../src/core/index.ts";
import { postJson, startTeacherDriver, type TeacherDriverEvents, type TeacherLine, type TeacherPhase } from "../components/teacher-driver.ts";
import { IDLE_HANG_UP_MS, IDLE_NOTICE, LISTEN_GAP_MS, NO_RECOGNITION_NOTICE, runBuiltinTeacher } from "../components/teacher-driver-builtin.ts";
import type { SpeechIn, SpeechOut, TeacherTimers } from "../components/teacher-speech.ts";

// ─── Fakes ──────────────────────────────────────────────────────────────────

function fakeClock() {
	let now = 0;
	let seq = 0;
	const pending = new Map<number, { at: number; run: () => void }>();
	const timers: TeacherTimers = {
		setTimeout(run, ms) {
			pending.set(++seq, { at: now + ms, run });
			return seq;
		},
		clearTimeout(handle) { pending.delete(handle as number); },
	};
	function advance(ms: number) {
		const until = now + ms;
		for (;;) {
			let next: [number, { at: number; run: () => void }] | undefined;
			for (const entry of pending) if (entry[1].at <= until && (!next || entry[1].at < next[1].at)) next = entry;
			if (!next) break;
			pending.delete(next[0]);
			now = next[1].at;
			next[1].run();
		}
		now = until;
	}
	return { timers, advance, pending: () => pending.size };
}

type Handlers = Parameters<SpeechIn["listen"]>[0];

/** Speech in that the test speaks into. */
function fakeEars(supported = true) {
	let handlers: Handlers | null = null;
	let heard = "";
	const calls = { listen: 0, finish: 0, cancel: 0 };
	const speechIn: SpeechIn = {
		supported,
		listen(next) { calls.listen++; handlers = next; heard = ""; },
		finish() {
			calls.finish++;
			if (handlers && heard) ears.utter(heard);
		},
		cancel() { calls.cancel++; handlers = null; },
	};
	const ears = {
		speechIn,
		calls,
		get listening() { return handlers !== null; },
		partial(text: string) { heard = text; handlers!.onPartial(text); },
		utter(text: string) {
			const h = handlers!;
			handlers = null;
			h.onUtterance(text);
		},
		fail(message: string, fatal: boolean) {
			const h = handlers!;
			if (fatal) handlers = null;
			h.onError(message, fatal);
		},
	};
	return ears;
}

/** Speech out that keeps "speaking" until the test finishes it. */
function fakeVoice(supported = true) {
	const said: string[] = [];
	let playing: (() => void) | null = null;
	let cancels = 0;
	const speechOut: SpeechOut = {
		supported,
		prime() {},
		speak(text) {
			said.push(text);
			return new Promise<void>((resolve) => { playing = resolve; });
		},
		cancel() {
			cancels++;
			const p = playing;
			playing = null;
			p?.();
		},
	};
	return {
		speechOut,
		said,
		get speaking() { return playing !== null; },
		get cancels() { return cancels; },
		done() {
			const p = playing;
			playing = null;
			assert.ok(p, "nothing is being spoken");
			p();
		},
	};
}

/** The turn endpoint: requests wait until the test answers them. */
function fakeServer() {
	const requests: TeacherTurnRequest[] = [];
	const waiting: { resolve(result: TeacherTurnResult): void; reject(err: unknown): void }[] = [];
	return {
		requests,
		postTurn(request: TeacherTurnRequest) {
			requests.push(structuredClone(request));
			return new Promise<TeacherTurnResult>((resolve, reject) => { waiting.push({ resolve, reject }); });
		},
		reply(say: string, extra: Partial<TeacherTurnResult> = {}) {
			const next = waiting.shift();
			assert.ok(next, "no turn is waiting");
			next.resolve({ say, recorded: [], ended: false, complete: false, ...extra });
		},
		fail(message: string) {
			const next = waiting.shift();
			assert.ok(next, "no turn is waiting");
			next.reject(new Error(message));
		},
		/** A request that rejects with any value at all, not only an Error. */
		reject(reason: unknown) {
			const next = waiting.shift();
			assert.ok(next, "no turn is waiting");
			next.reject(reason);
		},
		/** A 2xx answer with any body at all. */
		answer(body: unknown) {
			const next = waiting.shift();
			assert.ok(next, "no turn is waiting");
			next.resolve(body as TeacherTurnResult);
		},
		get waiting() { return waiting.length; },
	};
}

function recorder() {
	const phases: TeacherPhase[] = [];
	const lines: TeacherLine[] = [];
	const recorded: TeacherRecorded[] = [];
	const errors: string[] = [];
	const events: TeacherDriverEvents = {
		onPhase: (phase) => phases.push(phase),
		onLine: (line) => lines.push({ ...line }),
		onRecorded: (result) => recorded.push(result),
		onError: (message) => errors.push(message),
	};
	return { events, phases, lines, recorded, errors, phase: () => phases.at(-1) };
}

const grant: BuiltinTeacherGrant = {
	provider: "builtin",
	model: "accounts/fireworks/models/inkling-2-mini",
	startedAt: 1_766_000_000_000,
	topic: "HF Daily 2026-12-19",
	queue: [
		{ id: "hf-2026-12-19#1", question: "What does attention compute?", kind: "new" },
		{ id: "hf-2026-12-19#2", question: "Why use a KV cache?", kind: "review" },
	],
};

const recordedItem = (itemId: string, verdict: TeacherRecorded["verdict"]): TeacherRecorded => ({ itemId, verdict, due: 1_766_000_600_000, scheduledDays: 0, reps: 1 });

/** Lets settled promises run their callbacks. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function session(opts: { hears?: boolean; speaks?: boolean } = {}) {
	const clock = fakeClock();
	const ears = fakeEars(opts.hears ?? true);
	const voice = fakeVoice(opts.speaks ?? true);
	const server = fakeServer();
	const log = recorder();
	const driver = runBuiltinTeacher(grant, log.events, { speechIn: ears.speechIn, speechOut: voice.speechOut, postTurn: (r) => server.postTurn(r), timers: clock.timers });
	/** Teacher replies, finishes speaking, and the mic opens. */
	async function teacherSays(say: string, extra: Partial<TeacherTurnResult> = {}) {
		server.reply(say, extra);
		await flush();
		voice.done();
		await flush();
		clock.advance(LISTEN_GAP_MS);
	}
	return { clock, ears, voice, server, log, driver, teacherSays };
}

// ─── The loop ───────────────────────────────────────────────────────────────

test("loop: opening turn → speak → listen → utterance → turn → onRecorded → speak", async () => {
	const { clock, ears, voice, server, log, driver } = session();
	assert.deepEqual(driver.capabilities, { interrupt: true, finishUtterance: true, text: true });
	assert.deepEqual(log.phases, ["connecting"]);
	assert.equal(server.requests.length, 1);
	assert.deepEqual(server.requests[0], {
		startedAt: grant.startedAt,
		queue: ["hf-2026-12-19#1", "hf-2026-12-19#2"],
		topic: "HF Daily 2026-12-19",
		history: [],
		text: null,
	});

	server.reply("Morning! What does attention compute?");
	await flush();
	assert.equal(log.phase(), "speaking");
	assert.deepEqual(voice.said, ["Morning! What does attention compute?"]);
	assert.deepEqual(log.lines, [{ id: log.lines[0]!.id, role: "teacher", text: "Morning! What does attention compute?", final: true }]);
	assert.equal(ears.calls.listen, 0, "the mic stays closed while the teacher speaks");

	voice.done();
	await flush();
	clock.advance(LISTEN_GAP_MS - 1);
	assert.equal(ears.calls.listen, 0);
	clock.advance(1);
	assert.equal(log.phase(), "listening");
	assert.equal(ears.calls.listen, 1);

	ears.partial("a weighted");
	ears.partial("a weighted sum of values");
	const caption = log.lines.slice(1);
	assert.equal(caption.length, 2);
	assert.equal(caption[0]!.id, caption[1]!.id, "the live caption keeps one id as it grows");
	assert.ok(caption.every((l) => l.role === "you" && !l.final));

	ears.utter("a weighted sum of values");
	assert.equal(log.phase(), "thinking");
	const spoken = log.lines.at(-1)!;
	assert.deepEqual(spoken, { id: caption[0]!.id, role: "you", text: "a weighted sum of values", final: true });
	assert.equal(server.requests.length, 2);
	assert.equal(server.requests[1]!.text, "a weighted sum of values");

	const result = recordedItem("hf-2026-12-19#1", "correct");
	server.reply("Exactly. Why use a KV cache?", { recorded: [result] });
	await flush();
	assert.deepEqual(log.recorded, [result]);
	assert.equal(log.phase(), "speaking");
	assert.deepEqual(voice.said.at(-1), "Exactly. Why use a KV cache?");
	assert.deepEqual(log.phases, ["connecting", "speaking", "listening", "thinking", "speaking"]);
});

test("loop: history is sent with each turn", async () => {
	const { ears, server, teacherSays } = session();
	await teacherSays("What does attention compute?");
	ears.utter("weighted sums");
	await teacherSays("Close. Say more about the weights?");
	ears.utter("they come from query key similarity");
	assert.deepEqual(server.requests.map((r) => r.history), [
		[],
		[{ role: "teacher", text: "What does attention compute?" }],
		[
			{ role: "teacher", text: "What does attention compute?" },
			{ role: "learner", text: "weighted sums" },
			{ role: "teacher", text: "Close. Say more about the weights?" },
		],
	]);
	assert.deepEqual(server.requests.map((r) => r.text), [null, "weighted sums", "they come from query key similarity"]);
	assert.ok(server.requests.every((r) => r.startedAt === grant.startedAt && r.topic === grant.topic && r.queue.length === 2));
});

test("loop: a turn that ended hangs up after speaking", async () => {
	const { clock, ears, voice, server, log } = session();
	server.reply("Bye for now.", { ended: true, complete: true, recorded: [recordedItem("hf-2026-12-19#2", "partial")] });
	await flush();
	assert.equal(log.phase(), "speaking");
	assert.equal(log.recorded.length, 1);
	voice.done();
	await flush();
	assert.equal(log.phase(), "ended");
	clock.advance(60_000);
	assert.equal(ears.calls.listen, 0, "never listens again");
	assert.equal(log.phases.filter((p) => p === "ended").length, 1);
});

test("loop: interrupt while speaking cancels speech and listens", async () => {
	const { clock, ears, voice, server, log, driver } = session();
	driver.interrupt();
	assert.equal(log.phase(), "connecting", "nothing to interrupt yet");
	server.reply("A long explanation. With many sentences.");
	await flush();
	driver.interrupt();
	assert.equal(voice.cancels, 1);
	assert.equal(log.phase(), "listening");
	assert.equal(ears.calls.listen, 1);
	await flush();
	clock.advance(LISTEN_GAP_MS * 4);
	assert.equal(ears.calls.listen, 1, "the cut-off reply does not open the mic a second time");
	driver.interrupt();
	assert.equal(voice.cancels, 1, "no-op while listening");
});

test("loop: interrupting the goodbye hangs up", async () => {
	const { ears, voice, server, log, driver } = session();
	server.reply("That's all. Bye!", { ended: true });
	await flush();
	driver.interrupt();
	await flush();
	assert.equal(voice.cancels >= 1, true);
	assert.equal(log.phase(), "ended");
	assert.equal(ears.calls.listen, 0);
});

test("loop: finishUtterance takes what was heard as the turn", async () => {
	const { ears, server, log, driver, teacherSays } = session();
	driver.finishUtterance();
	assert.equal(ears.calls.finish, 0, "no-op while connecting");
	await teacherSays("What does attention compute?");
	ears.partial("I think it mixes the values");
	driver.finishUtterance();
	assert.equal(ears.calls.finish, 1);
	assert.equal(log.phase(), "thinking");
	assert.equal(server.requests.at(-1)!.text, "I think it mixes the values");
	driver.finishUtterance();
	assert.equal(ears.calls.finish, 1, "no-op while thinking");
});

test("loop: sendText in each phase", async () => {
	const { clock, ears, voice, server, log, driver } = session();
	assert.equal(driver.sendText("hello"), false, "connecting");
	assert.equal(server.requests.length, 1);

	server.reply("First question?");
	await flush();
	assert.equal(log.phase(), "speaking");
	assert.equal(driver.sendText("   "), false, "empty text");
	assert.equal(driver.sendText("typed while it speaks"), true);
	assert.equal(voice.cancels, 1, "speech is cancelled");
	assert.equal(log.phase(), "thinking");
	assert.deepEqual(log.lines.at(-1), { id: log.lines.at(-1)!.id, role: "you", text: "typed while it speaks", final: true });
	assert.equal(server.requests.at(-1)!.text, "typed while it speaks");
	assert.equal(driver.sendText("again"), false, "thinking");
	await flush();
	clock.advance(LISTEN_GAP_MS * 4);
	assert.equal(ears.calls.listen, 0, "the cancelled reply does not open the mic");

	server.reply("Second question?");
	await flush();
	voice.done();
	await flush();
	clock.advance(LISTEN_GAP_MS);
	assert.equal(log.phase(), "listening");
	ears.partial("half spo");
	assert.equal(driver.sendText("  typed while listening  "), true);
	assert.equal(ears.calls.cancel, 1, "listening is cancelled");
	assert.equal(ears.listening, false);
	assert.equal(server.requests.at(-1)!.text, "typed while listening");

	server.reply("Done. Bye.", { ended: true });
	await flush();
	assert.equal(driver.sendText("one more"), false, "closing");
	voice.done();
	await flush();
	assert.equal(log.phase(), "ended");
	assert.equal(driver.sendText("after the end"), false, "ended");
});

test("loop: a failed turn reports and returns to listening", async () => {
	const { ears, server, log, teacherSays } = session();
	await teacherSays("What does attention compute?");
	ears.utter("weighted sums");
	server.fail("the model timed out");
	await flush();
	assert.equal(log.errors.length, 1);
	assert.match(log.errors[0]!, /the model timed out/);
	assert.equal(log.phase(), "listening");
	assert.equal(ears.calls.listen, 2);
	ears.utter("weighted sums of values");
	assert.deepEqual(server.requests.at(-1)!.history, [{ role: "teacher", text: "What does attention compute?" }], "the failed turn is not in the history");
	assert.equal(server.requests.at(-1)!.text, "weighted sums of values");
});

test("loop: a turn request that rejects with anything at all is one notice and back to listening", async () => {
	const unprintable = Object.create(null) as object;
	const cases: [unknown, string][] = [
		[null, "Couldn't reach the teacher: null"],
		[undefined, "Couldn't reach the teacher: undefined"],
		["offline", "Couldn't reach the teacher: offline"],
		[{ code: 7 }, "Couldn't reach the teacher: [object Object]"],
		// A value that cannot be printed used to throw inside the failure handler: no notice, no listening.
		[unprintable, "Couldn't reach the teacher: unknown error"],
		[{ toString() { throw new Error("no"); } }, "Couldn't reach the teacher: unknown error"],
	];
	for (const [reason, notice] of cases) {
		const { ears, server, log, teacherSays } = session();
		await teacherSays("What does attention compute?");
		ears.utter("weighted sums");
		server.reject(reason);
		await flush();
		assert.deepEqual(log.errors, [notice]);
		assert.equal(log.phase(), "listening", notice);
		assert.equal(ears.calls.listen, 2, notice);
	}
	// The opening turn takes the same path.
	const { ears, server, log } = session();
	server.reject(unprintable);
	await flush();
	assert.deepEqual(log.errors, ["Couldn't reach the teacher: unknown error"]);
	assert.equal(log.phase(), "listening");
	assert.equal(ears.calls.listen, 1);
});

test("loop: a failed opening turn reports and listens", async () => {
	const { ears, server, log } = session();
	server.fail("this session is out of date — start a new one");
	await flush();
	assert.match(log.errors[0]!, /out of date/);
	assert.equal(log.phase(), "listening");
	assert.equal(ears.calls.listen, 1);
});

test("loop: a 2xx answer that is not a teacher turn is a failed turn", async () => {
	const NOTICE = "Couldn't reach the teacher: the server's answer was not a teacher turn";
	const entry = recordedItem("hf-2026-12-19#1", "correct");
	const junks: unknown[] = [
		{}, null, "<html>", 7, [],
		{ say: "hi" }, { recorded: [], ended: false }, { say: 5, recorded: [], ended: false },
		{ say: "hi", recorded: {}, ended: false }, { say: "hi", recorded: [null], ended: false },
		// A string in `ended` would otherwise hang up after speaking.
		{ say: "hi", recorded: [] }, { say: "hi", recorded: [], ended: "false" },
		// A recorded entry the page could not show.
		{ say: "hi", recorded: [{ ...entry, itemId: undefined }], ended: false },
		{ say: "hi", recorded: [{ ...entry, verdict: "great" }], ended: false },
		{ say: "hi", recorded: [{ ...entry, verdict: { nested: true } }], ended: false },
		{ say: "hi", recorded: [{ ...entry, due: "soon" }], ended: false },
		{ say: "hi", recorded: [entry, { itemId: "hf-2026-12-19#2", verdict: "wrong" }], ended: false },
	];
	for (const junk of junks) {
		const label = JSON.stringify(junk);
		const { ears, voice, server, log, teacherSays } = session();
		await teacherSays("What does attention compute?");
		ears.utter("weighted sums");
		server.answer(junk);
		await flush();
		assert.deepEqual(log.errors, [NOTICE], label);
		assert.equal(log.phase(), "listening", label);
		assert.equal(ears.calls.listen, 2, label);
		assert.deepEqual(log.recorded, [], label);
		assert.deepEqual(voice.said, ["What does attention compute?"], label);
		ears.utter("weighted sums of values");
		assert.deepEqual(server.requests.at(-1)!.history, [{ role: "teacher", text: "What does attention compute?" }], `the failed turn is not in the history: ${label}`);
	}
	// The opening turn: a notice and an open mic, not a session stuck on "connecting".
	const { ears, server, log } = session();
	server.answer({});
	await flush();
	assert.deepEqual(log.errors, [NOTICE]);
	assert.equal(log.phase(), "listening");
	assert.equal(ears.calls.listen, 1);
});

test("loop: a fatal mic error leaves typed turns working", async () => {
	const { clock, ears, server, log, driver, teacherSays } = session();
	await teacherSays("What does attention compute?");
	ears.fail("Microphone access was denied.", true);
	assert.equal(log.errors.length, 1);
	assert.match(log.errors[0]!, /Microphone access was denied/);
	assert.equal(log.phase(), "listening");
	clock.advance(IDLE_HANG_UP_MS * 2);
	assert.equal(log.phase(), "listening", "no idle hang-up without a mic");
	driver.finishUtterance();
	assert.equal(ears.calls.finish, 0);
	assert.equal(driver.sendText("weighted sums"), true);
	await teacherSays("Right. Next one?");
	assert.equal(log.phase(), "listening");
	assert.equal(ears.calls.listen, 1, "the mic is not reopened");
	assert.equal(driver.sendText("a cache of keys and values"), true);
	assert.equal(server.requests.at(-1)!.text, "a cache of keys and values");
	assert.equal(log.errors.length, 1, "one notice");
});

test("loop: a non-fatal mic notice keeps listening", async () => {
	const { ears, log, teacherSays } = session();
	await teacherSays("What does attention compute?");
	ears.fail("Speech recognition hiccuped.", false);
	assert.deepEqual(log.errors, ["Speech recognition hiccuped."]);
	assert.equal(ears.listening, true);
	ears.utter("weighted sums");
	assert.equal(log.phase(), "thinking");
});

test("loop: without speech recognition, one notice and typed turns", async () => {
	const { ears, server, log, driver, teacherSays } = session({ hears: false });
	assert.deepEqual(log.errors, [NO_RECOGNITION_NOTICE]);
	assert.equal(driver.capabilities.text, true);
	assert.equal(driver.capabilities.finishUtterance, false);
	await teacherSays("What does attention compute?");
	assert.equal(log.phase(), "listening");
	assert.equal(ears.calls.listen, 0);
	assert.equal(driver.sendText("weighted sums"), true);
	assert.equal(server.requests.at(-1)!.text, "weighted sums");
	assert.equal(log.errors.length, 1);
});

test("loop: without speech synthesis, replies still arrive as text", async () => {
	const { voice, log, teacherSays } = session({ speaks: false });
	assert.equal(log.errors.length, 1);
	await teacherSays("What does attention compute?");
	assert.equal(log.lines[0]!.text, "What does attention compute?");
	assert.equal(voice.said.length, 1);
	assert.equal(log.phase(), "listening");
});

test("loop: three minutes of listening with nothing heard hangs up", async () => {
	const { clock, ears, log, teacherSays } = session();
	await teacherSays("What does attention compute?");
	clock.advance(IDLE_HANG_UP_MS - 1);
	assert.equal(log.phase(), "listening");
	clock.advance(1);
	assert.equal(log.phase(), "ended");
	assert.deepEqual(log.errors, [IDLE_NOTICE]);
	assert.equal(ears.listening, false, "the mic is released");
});

test("loop: hearing something cancels the idle hang-up", async () => {
	const { clock, log, ears, teacherSays } = session();
	await teacherSays("What does attention compute?");
	clock.advance(IDLE_HANG_UP_MS - 1000);
	ears.partial("um, so");
	clock.advance(IDLE_HANG_UP_MS * 2);
	assert.equal(log.phase(), "listening");
	assert.deepEqual(log.errors, []);
});

test("loop: stop() is idempotent and silences everything", async () => {
	const { clock, ears, voice, server, log, driver, teacherSays } = session();
	await teacherSays("What does attention compute?");
	ears.utter("weighted sums");
	server.reply("Good. Next?");
	await flush();
	assert.equal(log.phase(), "speaking");
	await driver.stop();
	assert.equal(log.phase(), "ended");
	assert.equal(voice.speaking, false);
	assert.ok(voice.cancels >= 1);
	assert.ok(ears.calls.cancel >= 1);
	await driver.stop();
	assert.equal(log.phases.filter((p) => p === "ended").length, 1);
	clock.advance(IDLE_HANG_UP_MS * 2);
	assert.equal(ears.calls.listen, 1);
	assert.equal(driver.sendText("too late"), false);
	driver.interrupt();
	driver.finishUtterance();
	assert.equal(clock.pending(), 0);
});

test("loop: a reply that lands after stop() is not spoken, but its results are reported", async () => {
	const { ears, voice, server, log, driver, teacherSays } = session();
	await teacherSays("What does attention compute?");
	ears.utter("weighted sums");
	await driver.stop();
	const result = recordedItem("hf-2026-12-19#1", "correct");
	server.reply("Right. Next?", { recorded: [result] });
	await flush();
	assert.deepEqual(log.recorded, [result]);
	assert.equal(voice.said.length, 1, "nothing more is spoken");
	assert.equal(log.phase(), "ended");
	assert.equal(server.waiting, 0);
});

// ─── Provider loading ───────────────────────────────────────────────────────

test("startTeacherDriver loads the Inkling placeholder, which has no API yet", async () => {
	const inkling: InklingTeacherGrant = { provider: "inkling", startedAt: 1, topic: "t", queue: [] };
	await assert.rejects(startTeacherDriver(inkling, recorder().events, { patienceMs: 2000 }), /Inkling Interaction has no public API yet\./);
});

test("postJson posts JSON and surfaces the route's error message", async () => {
	const sent: { url: string; init: RequestInit }[] = [];
	const ok = await postJson<{ say: string }>("/api/quiz/teacher/turn", { text: "hi" }, async (url, init) => {
		sent.push({ url: String(url), init: init! });
		return Response.json({ say: "hello" });
	});
	assert.deepEqual(ok, { say: "hello" });
	assert.equal(sent[0]!.init.method, "POST");
	assert.equal(sent[0]!.init.body, JSON.stringify({ text: "hi" }));
	assert.deepEqual(sent[0]!.init.headers, { "Content-Type": "application/json" });
	await assert.rejects(postJson("/api/quiz/teacher/turn", {}, async () => Response.json({ error: "this session is out of date — start a new one" }, { status: 409 })), /out of date/);
	await assert.rejects(postJson("/api/quiz/teacher/turn", {}, async () => new Response("<html>", { status: 502 })), /\/api\/quiz\/teacher\/turn failed \(502\)/);
	// A failure body that carries no words of the server's gets the plain line, never a TypeError or "[object Object]".
	for (const body of ["null", "5", "\"down\"", "[]", "{}", "{\"error\":null}", "{\"error\":\"\"}", "{\"error\":{\"code\":7}}", "{\"error\":[\"x\"]}", "{\"error\":404}"]) {
		await assert.rejects(postJson("/api/quiz/teacher/turn", {}, async () => new Response(body, { status: 500 })), (err: any) => {
			assert.equal(err.message, "/api/quiz/teacher/turn failed (500)", body);
			return true;
		});
	}
});

// ─── The ElevenLabs record_answer client tool ───────────────────────────────

test("ElevenLabs tool: the route's words go back to the agent; a failure of any kind is `not recorded: …`, never a rejection", async () => {
	type ClientTool = (args: unknown) => Promise<unknown>;
	// The real driver, with the microphone and Conversation.startSession replaced: the tool is what is under test.
	const nav = globalThis.navigator as unknown as { mediaDevices?: unknown };
	const hadMedia = Object.getOwnPropertyDescriptor(nav, "mediaDevices");
	Object.defineProperty(nav, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [] }) } });
	const { Conversation } = await import("@elevenlabs/client");
	const originalStart = Conversation.startSession;
	const originalFetch = globalThis.fetch;
	let tools: Record<string, ClientTool> = {};
	(Conversation as unknown as { startSession: unknown }).startSession = async (options: { clientTools: Record<string, ClientTool> }) => {
		tools = options.clientTools;
		return { endSession: async () => {} };
	};
	let toolRoute: () => Promise<Response> = async () => Response.json({});
	const sent: { url: string; body: unknown }[] = [];
	globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
		sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
		return toolRoute();
	}) as typeof fetch;
	try {
		const { startElevenLabsTeacher } = await import("../components/teacher-driver-elevenlabs.ts");
		const log = recorder();
		const eleven: ElevenLabsTeacherGrant = { provider: "elevenlabs", startedAt: 5, topic: "Notes", queue: [{ id: "notes-a#1", question: "Q", kind: "new" }], conversationToken: "tok", prompt: "p", firstMessage: "f" };
		await startElevenLabsTeacher(eleven, log.events, { patienceMs: 2000 });
		const call = (verdict: string) => tools.record_answer!({ item_id: "notes-a#1", verdict });

		const recorded = recordedItem("notes-a#1", "correct");
		toolRoute = async () => Response.json({ ok: true, message: "recorded; next review tomorrow", recorded });
		assert.equal(await call("correct"), "recorded; next review tomorrow");
		assert.deepEqual(log.recorded, [recorded]);
		assert.deepEqual(sent, [{ url: "/api/quiz/teacher/tool", body: { startedAt: 5, queue: ["notes-a#1"], name: "record_answer", args: { item_id: "notes-a#1", verdict: "correct" } } }]);

		toolRoute = async () => Response.json({ error: "no quiz item notes-a#1" }, { status: 404 });
		assert.equal(await call("wrong"), "not recorded: no quiz item notes-a#1");

		// A request that rejects with something that is not an Error, or cannot be printed, still answers the agent.
		for (const [reason, words] of [[null, "null"], [undefined, "undefined"], ["offline", "offline"], [Object.create(null), "unknown error"]] as [unknown, string][]) {
			toolRoute = () => Promise.reject(reason);
			assert.equal(await call("wrong"), `not recorded: ${words}`);
		}
		assert.deepEqual(log.recorded, [recorded], "nothing more was reported");
	} finally {
		globalThis.fetch = originalFetch;
		(Conversation as unknown as { startSession: unknown }).startSession = originalStart;
		if (hadMedia) Object.defineProperty(nav, "mediaDevices", hadMedia);
		else delete nav.mediaDevices;
	}
});
