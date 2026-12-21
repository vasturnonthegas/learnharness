/**
 * Live AI teacher: the pure core (prompt, tool args, speech text), provider
 * status and selection, session grants (built-in and ElevenLabs), the one
 * tool executor, the built-in model turn and the three routes. Faked
 * Fireworks and ElevenLabs HTTP: no network, no real keys, a scratch data dir.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import type { QueuedItem, QuizSet } from "../src/core/quiz.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-teacher-"));
const originalEnv = process.env;
const originalFetch = globalThis.fetch;
fs.mkdirSync(path.join(scratch, "home"));
fs.writeFileSync(path.join(scratch, "auth.json"), "{}");
process.env = {
	...(originalEnv.NODE_TEST_CONTEXT ? { NODE_TEST_CONTEXT: originalEnv.NODE_TEST_CONTEXT } : {}),
	...(originalEnv.NODE_OPTIONS ? { NODE_OPTIONS: originalEnv.NODE_OPTIONS } : {}),
	NODE_ENV: "test",
	HOME: path.join(scratch, "home"),
	LH_DATA_DIR: path.join(scratch, "data"),
	LH_AUTH_FILE: path.join(scratch, "auth.json"),
	FIREWORKS_API_KEY: "fw-test-key",
};
globalThis.fetch = async () => { throw new Error("CLOSED: unexpected network request"); };
after(() => {
	process.env = originalEnv;
	globalThis.fetch = originalFetch;
	fs.rmSync(scratch, { recursive: true, force: true });
});

const core = await import("../src/core/teacher.ts");
const server = await import("../src/server/teacher.ts");
const quiz = await import("../src/server/quiz.ts");
const startRoute = await import("../app/api/quiz/teacher/route.ts");
const turnRoute = await import("../app/api/quiz/teacher/turn/route.ts");
const toolRoute = await import("../app/api/quiz/teacher/tool/route.ts");

// ─── Fixtures ───────────────────────────────────────────────────────────────

const T0 = Date.UTC(2026, 11, 20, 12);
const MINUTE = 60_000;
const DAY = 86_400_000;

/** Write a set straight to disk: item 2 has no explanation. */
function writeSet(id: string, n: number): QuizSet {
	const set: QuizSet = {
		id,
		sourceId: "text",
		title: `Notes ${id}`,
		createdAt: 1,
		items: Array.from({ length: n }, (_, i) => ({
			id: `${id}#${i + 1}`,
			question: `What does idea ${i + 1} of ${id} explain?`,
			answer: `Answer ${i + 1} of ${id}.`,
			explanation: i === 1 ? "" : `Why ${i + 1} of ${id}.`,
		})),
	};
	const dir = path.join(scratch, "data", "quiz", "sets");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(set));
	return set;
}

const asQueued = (set: QuizSet, kind: "review" | "new" = "new"): QueuedItem[] => set.items.map((item) => ({ ...item, setId: set.id, kind }));
const progressFile = () => path.join(scratch, "data", "quiz", "progress.json");

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T | Promise<T>): Promise<T> {
	const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
	const apply = (values: Record<string, string | undefined>) => {
		for (const [k, v] of Object.entries(values)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	};
	apply(vars);
	try {
		return await fn();
	} finally {
		apply(saved);
	}
}

type FakeReply = { content?: string | null; tool_calls?: unknown[]; reasoning_content?: string } | { status: number; body: string };

/** Fireworks chat completions: asserts the endpoint and key, logs each request body, replays scripted replies. */
function fireworks(replies: FakeReply[], log: any[] = []) {
	return async (url: string | URL | Request, init?: RequestInit) => {
		assert.equal(String(url), "https://api.fireworks.ai/inference/v1/chat/completions");
		assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer fw-test-key");
		log.push(JSON.parse(String(init?.body)));
		const reply = replies.shift();
		if (reply === undefined) throw new Error("unexpected extra model call");
		if ("status" in reply) return new Response(reply.body, { status: reply.status });
		return Response.json({ choices: [{ message: { role: "assistant", ...reply } }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
	};
}
const noModel = async () => { throw new Error("should not call the model"); };
const recordCall = (id: string, itemId: string, verdict: string) => ({ id, type: "function", function: { name: "record_answer", arguments: JSON.stringify({ item_id: itemId, verdict }) } });
const endCall = (id: string) => ({ id, type: "function", function: { name: "end_session", arguments: "{}" } });

// ─── Pure core ──────────────────────────────────────────────────────────────

describe("teacher core — prompt", () => {
	const items: QueuedItem[] = [
		{ id: "set-x#1", setId: "set-x", kind: "review", question: "Why does decoding stall?", answer: "Memory bandwidth bounds it.", explanation: "Each token reloads every weight." },
		{ id: "set-x#2", setId: "set-x", kind: "new", question: "What does speculative decoding add?", answer: "A small draft model.", explanation: "" },
	];
	const HEAD = [
		"You are Taj's teacher, talking with him out loud. Everything you write is spoken by a text-to-speech voice, so write plain spoken sentences: no markdown, no lists, no symbols, no emoji. Never say item ids, numbering, or the words \"reference answer\", and never mention grading, recording, tools or the app.",
		"Taj learns best by talking ideas through, so your job is to get him explaining, not to lecture. Be warm, brisk and direct. Keep every turn to one to three short sentences and end with a question or a clear handover, then stop and listen.",
		"",
		"Today's material: HF Daily · 2026-12-19.",
		"",
		"Work through the items below in order. For each one:",
		"1. Ask it as an open question in your own words, and invite him to reason out loud.",
		"2. Listen. Judge his explanation against the reference: does he have the core idea? Be generous to paraphrase, half-finished sentences and speech-recognition slips.",
		"3. If his answer is vague, partly right or missing the key point, give exactly one nudge: a short hint or a \"say more about why\" question. Do not reveal the answer in the nudge. Then listen again.",
		"4. Grade once per item: after the first answer if it was clearly right or clearly a miss, otherwise after the nudge. correct = he had the core idea without help. partial = he got there only after the nudge, or still misses part of it. wrong = he did not know, or was incorrect even after the nudge.",
		"5. Call record_answer with that item_id and verdict. Call it exactly once per item, as soon as you have graded and before you say anything else.",
		"6. Then teach in one or two sentences: on partial or wrong, explain the missing piece using the \"Why\" note; on correct, add one sharpening detail. Then ask the next item.",
		"",
		"If he asks you something, answer briefly from the material and what you know, then return to the item. If he says skip or \"I don't know\", record wrong, teach it in a sentence or two, and move on.",
		"",
	];
	const ITEMS_AND_STATE = [
		"",
		"Items:",
		"1. item_id: set-x#1 (review)",
		"   Question: Why does decoding stall?",
		"   Reference answer: Memory bandwidth bounds it.",
		"   Why: Each token reloads every weight.",
		"2. item_id: set-x#2",
		"   Question: What does speculative decoding add?",
		"   Reference answer: A small draft model.",
		"",
		"Session state (authoritative; maintained by the app):",
		"- set-x#1: recorded as partial",
		"- set-x#2: not yet recorded",
	];

	it("is exactly the approved text, with the end_session ending when the provider has the tool", () => {
		const prompt = core.teacherPrompt(items, "HF Daily · 2026-12-19", { canEndSession: true, status: { "set-x#1": "partial" } });
		assert.equal(prompt, [
			...HEAD,
			"Ending the session: when the session state shows every item recorded, or when he says he wants to stop, call end_session first. After it returns, say one sentence on what to revisit and a short goodbye, and nothing else.",
			...ITEMS_AND_STATE,
		].join("\n"));
	});

	it("without end_session, the ending never mentions the tool", () => {
		const prompt = core.teacherPrompt(items, "HF Daily · 2026-12-19", { canEndSession: false, status: { "set-x#1": "partial" } });
		assert.equal(prompt, [
			...HEAD,
			"Ending the session: when every item is recorded, or when he says he wants to stop, say one sentence on what to revisit and a short goodbye, and nothing else.",
			...ITEMS_AND_STATE,
		].join("\n"));
		assert.ok(!prompt.includes("end_session"));
	});

	it("lists every item id, question, answer and Why; marks reviews; ends with the state block", () => {
		const set = writeSet("prompt-set", 3);
		const queue = asQueued(set).map((q, i) => ({ ...q, kind: i === 2 ? "review" as const : "new" as const }));
		const prompt = core.teacherPrompt(queue, "Notes", { canEndSession: true });
		for (const item of set.items) {
			assert.ok(prompt.includes(`   Question: ${item.question}\n   Reference answer: ${item.answer}`), item.id);
			if (item.explanation) assert.ok(prompt.includes(`   Reference answer: ${item.answer}\n   Why: ${item.explanation}`), item.id);
		}
		assert.ok(prompt.includes("1. item_id: prompt-set#1\n"));
		assert.ok(prompt.includes("2. item_id: prompt-set#2\n   Question:"));
		assert.ok(prompt.includes(`   Reference answer: ${set.items[1]!.answer}\n3. item_id: prompt-set#3 (review)\n`), "no Why line for an empty explanation");
		assert.equal(prompt.match(/\(review\)/g)?.length, 1);
		assert.ok(prompt.endsWith([
			"Session state (authoritative; maintained by the app):",
			"- prompt-set#1: not yet recorded",
			"- prompt-set#2: not yet recorded",
			"- prompt-set#3: not yet recorded",
		].join("\n")), "no status = nothing recorded; the state block is last");
		assert.ok(prompt.indexOf("Items:") < prompt.indexOf("Session state"));
	});

	it("an item id spelled like an Object.prototype member is not yet recorded until the status names it", () => {
		const ids = ["constructor", "hasOwnProperty", "toString", "valueOf", "__proto__"];
		const queue: QueuedItem[] = ids.map((id) => ({ id, setId: "s", kind: "new", question: "Q?", answer: "A.", explanation: "" }));
		const statuses: (Record<string, "correct" | "partial" | "wrong"> | undefined)[] = [undefined, {}, { "other#1": "correct" }];
		for (const status of statuses) {
			const prompt = core.teacherPrompt(queue, "T", { canEndSession: true, status });
			for (const id of ids) assert.ok(prompt.includes(`- ${id}: not yet recorded`), `${id} with status ${JSON.stringify(status)}`);
			assert.ok(!prompt.includes("recorded as"), "no verdict was given, so none is printed");
		}
		// An entry of its own under such a name still counts.
		const prompt = core.teacherPrompt(queue, "T", { canEndSession: true, status: JSON.parse("{\"constructor\":\"wrong\",\"__proto__\":\"partial\"}") });
		assert.ok(prompt.includes("- constructor: recorded as wrong"));
		assert.ok(prompt.includes("- __proto__: recorded as partial"));
		assert.ok(prompt.includes("- toString: not yet recorded"));
	});

	it("opening cue and tool specs are the approved strings", () => {
		assert.equal(core.TEACHER_OPENING_CUE, "(The call just connected. Greet him briefly and ask the first item.)");
		assert.deepEqual(core.TEACHER_PROVIDER_ORDER, ["inkling", "elevenlabs", "builtin"]);
		const [record, end] = core.TEACHER_TOOLS;
		assert.equal(core.TEACHER_TOOLS.length, 2);
		assert.equal(record!.name, "record_answer");
		assert.equal(record!.description, "Record the learner's result for one item into his spaced-repetition schedule. Call it exactly once per item, right after grading and before you say anything else.");
		assert.deepEqual(record!.parameters.required, ["item_id", "verdict"]);
		assert.deepEqual((record!.parameters.properties as any).verdict.enum, ["correct", "partial", "wrong"]);
		assert.equal((record!.parameters.properties as any).item_id.type, "string");
		assert.equal(end!.name, "end_session");
		assert.equal(end!.description, "End the spoken session. Call it before your closing recap and goodbye, once every item is recorded or as soon as the learner wants to stop.");
		assert.deepEqual(end!.parameters, { type: "object", properties: {} });
	});
});

describe("teacher core — record_answer args", () => {
	it("accepts an object or its JSON text, trimming the id and normalizing the verdict", () => {
		assert.deepEqual(core.parseRecordArgs({ item_id: "set#1", verdict: "correct" }), { itemId: "set#1", verdict: "correct" });
		assert.deepEqual(core.parseRecordArgs('{"item_id":"set#2","verdict":"wrong"}'), { itemId: "set#2", verdict: "wrong" });
		assert.deepEqual(core.parseRecordArgs({ item_id: "  set#3 ", verdict: " Partial " }), { itemId: "set#3", verdict: "partial" });
	});
	it("a missing, empty or non-string item_id, or args that are not an object, is item_id is required", () => {
		for (const args of [{ verdict: "correct" }, { item_id: "", verdict: "correct" }, { item_id: "  ", verdict: "correct" }, { item_id: 7, verdict: "correct" }, null, undefined, [], 42, "not json", "[1]"]) {
			assert.deepEqual(core.parseRecordArgs(args), { error: "item_id is required" }, JSON.stringify(args));
		}
	});
	it("a missing or unknown verdict is rejected", () => {
		for (const args of [{ item_id: "set#1" }, { item_id: "set#1", verdict: "great" }, { item_id: "set#1", verdict: 1 }]) {
			assert.deepEqual(core.parseRecordArgs(args), { error: "verdict must be correct, partial or wrong" }, JSON.stringify(args));
		}
	});
});

describe("teacher core — speech text", () => {
	it("sanitizeSpeech drops markdown markers, headings and bullets, and collapses whitespace", () => {
		assert.equal(core.sanitizeSpeech("**Great** job, _really_ `nice`."), "Great job, really nice.");
		assert.equal(core.sanitizeSpeech("# Recap\n- first point\n* second point\n  + third\n• fourth"), "Recap first point second point third fourth");
		assert.equal(core.sanitizeSpeech("  Hello \n\n there\t friend  "), "Hello there friend");
		assert.equal(core.sanitizeSpeech("We're #1 and C# is fine - really."), "We're #1 and C# is fine - really.");
		assert.equal(core.sanitizeSpeech(""), "");
	});
	it("sanitizeSpeech removes the given item ids and anything shaped like word#12", () => {
		assert.equal(core.sanitizeSpeech("Next up, hf-daily-2026-12-19#3: why?", []), "Next up, : why?");
		assert.equal(core.sanitizeSpeech("Item foo#12 and bar_baz#4 done."), "Item and done.");
		assert.equal(core.sanitizeSpeech("Try weird.id#3 now", ["weird.id#3"]), "Try now");
		assert.equal(core.sanitizeSpeech("See odd.id#12 next", ["odd.id#1", "odd.id#12"]), "See next", "the longer id wins over its prefix");
		assert.equal(core.sanitizeSpeech("Ask **set-a#1** first", ["set-a#1"]), "Ask first");
	});
	it("sanitizeSpeech strips stacked line markers and sanitizing twice changes nothing more", () => {
		assert.equal(core.sanitizeSpeech("- # Title\n*# Next*\n-\nlast"), "Title Next last");
		assert.equal(core.sanitizeSpeech("It was -5 degrees, a + b, and #1."), "It was -5 degrees, a + b, and #1.", "markers only count at the start of a line");
		for (const text of ["*# heading", "- # x", "abc*#12 done", "-\nfoo", "\u00a0- item", "a#1#2#3 b", "_x_#4 y", "•\t+ # z"]) {
			const once = core.sanitizeSpeech(text);
			assert.equal(core.sanitizeSpeech(once), once, JSON.stringify(text));
			assert.doesNotMatch(once, /[*_`]|[\w-]+#\d+|^(?:#|[-+•](?: |$))/, JSON.stringify(text));
		}
	});
	it("failureText puts any thrown value into words and never throws", () => {
		assert.equal(core.failureText(new Error("the model timed out")), "the model timed out");
		assert.equal(core.failureText(new TypeError("")), "");
		assert.equal(core.failureText(null), "null");
		assert.equal(core.failureText(undefined), "undefined");
		assert.equal(core.failureText("offline"), "offline");
		assert.equal(core.failureText(42), "42");
		assert.equal(core.failureText({ code: 7 }), "[object Object]");
		assert.equal(core.failureText(Symbol("s")), "Symbol(s)");
		// Values that cannot be printed, or even read.
		assert.equal(core.failureText(Object.create(null)), "unknown error");
		assert.equal(core.failureText({ toString() { throw new Error("no"); } }), "unknown error");
		assert.equal(core.failureText(new Proxy({}, { get() { throw new Error("no reading"); } })), "unknown error");
		assert.equal(core.failureText(Object.assign(new Error("x"), { message: { toString() { throw new Error("no"); } } })), "unknown error");
	});

	it("splitSentences splits after . ! ? followed by whitespace and keeps the punctuation", () => {
		assert.deepEqual(core.splitSentences("Hello there. How are you? Great!"), ["Hello there.", "How are you?", "Great!"]);
		assert.deepEqual(core.splitSentences("It costs 3.5 dollars. Fine"), ["It costs 3.5 dollars.", "Fine"]);
		assert.deepEqual(core.splitSentences("Wait... what?! Really.\n\nNext line"), ["Wait...", "what?!", "Really.", "Next line"]);
		assert.deepEqual(core.splitSentences("no terminal punctuation here"), ["no terminal punctuation here"]);
		assert.deepEqual(core.splitSentences("Trailing space.  "), ["Trailing space."]);
		assert.deepEqual(core.splitSentences(""), []);
		assert.deepEqual(core.splitSentences("   "), []);
	});
});

// ─── Providers ──────────────────────────────────────────────────────────────

describe("teacher providers — status and selection", () => {
	it("lists providers in order; only the built-in one is ready on a Fireworks key", () => {
		const overview = server.teacherOverview();
		assert.deepEqual(overview, {
			active: "builtin",
			providers: [
				{ id: "inkling", label: "Inkling Interaction", ready: false, reason: "Interaction API is a waitlist preview; no access yet." },
				{ id: "elevenlabs", label: "ElevenLabs agent", ready: false, reason: "Add ELEVENLABS_API_KEY to use the ElevenLabs agent." },
				{ id: "builtin", label: "Built-in voice", ready: true, detail: "browser speech + inkling-2-mini on Fireworks" },
			],
		});
		assert.deepEqual(server.TEACHER_PROVIDERS.map((p) => p.id), ["inkling", "elevenlabs", "builtin"]);
		assert.equal(server.resolveTeacherProvider().id, "builtin");
	});

	it("a key that is empty or only whitespace is not set: it makes no provider ready", async () => {
		for (const blank of ["", " ", "\n", " \r\n\t "]) {
			await withEnv({ FIREWORKS_API_KEY: blank, ELEVENLABS_API_KEY: blank, INKLING_API_KEY: blank }, async () => {
				const { active, providers } = server.teacherOverview();
				assert.equal(active, null, JSON.stringify(blank));
				assert.deepEqual(providers.map((p) => p.ready), [false, false, false], JSON.stringify(blank));
				assert.deepEqual(providers.map((p) => p.reason), [
					"Interaction API is a waitlist preview; no access yet.",
					"Add ELEVENLABS_API_KEY to use the ElevenLabs agent.",
					"Add FIREWORKS_API_KEY to run the built-in teacher.",
				], JSON.stringify(blank));
				await assert.rejects(server.startTeacherSession({ setId: "start-set", limit: 1 }, { fetcher: noModel, modelFetcher: noModel }), (err: any) => err instanceof quiz.VoiceUnavailableError && err.status === 503);
				// Asked for directly, with nothing stored: the same answer, and no request.
				await assert.rejects(quiz.mintVoiceConversationToken({ fetcher: noModel }), (err: any) =>
					err instanceof quiz.VoiceUnavailableError && err.status === 503 && err.message.startsWith("ELEVENLABS_API_KEY is not set"));
			});
		}
		// Whitespace around a real key does not unset it.
		await withEnv({ FIREWORKS_API_KEY: "\n fw-test-key \n" }, async () => {
			assert.equal(server.teacherOverview().active, "builtin");
		});
	});

	it("an Inkling key changes the reason but not readiness", async () => {
		await withEnv({ INKLING_API_KEY: "ink-test" }, () => {
			const overview = server.teacherOverview();
			assert.deepEqual(overview.providers[0], { id: "inkling", label: "Inkling Interaction", ready: false, reason: "Key found, but the adapter is not written yet: the Interaction API has no public docs." });
			assert.equal(overview.active, "builtin");
		});
	});

	it("the first ready provider wins: ElevenLabs before built-in", async () => {
		await withEnv({ ELEVENLABS_API_KEY: "xi-test" }, () => {
			const overview = server.teacherOverview();
			assert.deepEqual(overview.providers[1], { id: "elevenlabs", label: "ElevenLabs agent", ready: true });
			assert.equal(overview.active, "elevenlabs");
			assert.equal(server.resolveTeacherProvider().id, "elevenlabs");
		});
	});

	it("LH_TEACHER_PROVIDER or the request forces a ready provider; the request wins", async () => {
		await withEnv({ ELEVENLABS_API_KEY: "xi-test", LH_TEACHER_PROVIDER: "builtin" }, () => {
			assert.equal(server.teacherOverview().active, "builtin");
			assert.equal(server.resolveTeacherProvider().id, "builtin");
			assert.equal(server.resolveTeacherProvider("elevenlabs").id, "elevenlabs");
		});
		await withEnv({ ELEVENLABS_API_KEY: "xi-test" }, () => {
			assert.equal(server.resolveTeacherProvider("builtin").id, "builtin");
		});
	});

	it("a forced provider that is not ready fails with its reason", async () => {
		await withEnv({ LH_TEACHER_PROVIDER: "elevenlabs" }, () => {
			assert.throws(() => server.resolveTeacherProvider(), (err: any) => err instanceof quiz.VoiceUnavailableError && err.status === 503 && err.message === "Add ELEVENLABS_API_KEY to use the ElevenLabs agent.");
			assert.equal(server.teacherOverview().active, null);
		});
		assert.throws(() => server.resolveTeacherProvider("inkling"), (err: any) => err instanceof quiz.VoiceUnavailableError && err.message === "Interaction API is a waitlist preview; no access yet.");
		await withEnv({ LH_TEACHER_PROVIDER: "gemini-live" }, () => {
			assert.throws(() => server.resolveTeacherProvider(), /LH_TEACHER_PROVIDER "gemini-live" is not a teacher provider/);
			assert.equal(server.teacherOverview().active, null);
		});
	});

	it("none ready is a 503 that says what to add", async () => {
		await withEnv({ FIREWORKS_API_KEY: undefined }, () => {
			const overview = server.teacherOverview();
			assert.equal(overview.active, null);
			assert.deepEqual(overview.providers[2], { id: "builtin", label: "Built-in voice", ready: false, reason: "Add FIREWORKS_API_KEY to run the built-in teacher.", detail: "browser speech + inkling-2-mini on Fireworks" });
			assert.throws(() => server.resolveTeacherProvider(), (err: any) => err instanceof quiz.VoiceUnavailableError && err.status === 503
				&& /^No teacher provider is ready\./.test(err.message) && err.message.includes("Add FIREWORKS_API_KEY to run the built-in teacher."));
		});
	});

	it("teacherModel: Inkling 2 Mini unless LH_TEACHER_MODEL names another Fireworks model", async () => {
		assert.deepEqual(server.teacherModel({}), { provider: "fireworks", id: "accounts/fireworks/models/inkling-2-mini" });
		assert.deepEqual(server.teacherModel({ LH_TEACHER_MODEL: "fireworks/accounts/fireworks/models/kimi-k3" }), { provider: "fireworks", id: "accounts/fireworks/models/kimi-k3" });
		assert.deepEqual(server.teacherModel({ LH_TEACHER_MODEL: "google/gemini-3.5-flash" }), { provider: "fireworks", id: "accounts/fireworks/models/inkling-2-mini" }, "only Fireworks is supported");
		await withEnv({ LH_TEACHER_MODEL: "fireworks/accounts/fireworks/models/kimi-k3" }, () => {
			assert.equal(server.teacherOverview().providers[2]!.detail, "browser speech + kimi-k3 on Fireworks");
		});
	});
});

// ─── Sessions ───────────────────────────────────────────────────────────────

describe("teacher sessions — startTeacherSession", () => {
	const set = writeSet("start-set", 3);

	it("the built-in grant carries the server clock, topic, queue and model", async () => {
		const grant = await server.startTeacherSession({ setId: set.id, limit: 2 }, { now: () => T0 });
		assert.deepEqual(grant, {
			provider: "builtin",
			startedAt: T0,
			topic: "Notes start-set",
			queue: set.items.slice(0, 2).map((i) => ({ id: i.id, question: i.question, kind: "new" })),
			model: "fireworks/accounts/fireworks/models/inkling-2-mini",
		});
	});

	it("an empty queue is the existing 409; a forced provider that is not ready fails first", async () => {
		await assert.rejects(server.startTeacherSession({ setId: "no-such-set" }, { now: () => T0 }), (err: any) => err.status === 409 && /nothing to quiz/.test(err.message));
		await assert.rejects(server.startTeacherSession({ setId: set.id, provider: "inkling" }), quiz.VoiceUnavailableError);
	});
});

// ─── Tool executor ──────────────────────────────────────────────────────────

describe("teacher tool — runTeacherTool", () => {
	const set = writeSet("tool-set", 3);
	const queue = set.items.map((i) => i.id);
	const tool = (name: string, args: unknown, extra: { canEndSession?: boolean; startedAt?: number; response?: string } = {}, at = T0 + MINUTE) =>
		server.runTeacherTool({ startedAt: extra.startedAt ?? T0, queue, name, args, ...(extra.canEndSession !== undefined ? { canEndSession: extra.canEndSession } : {}), ...(extra.response ? { response: extra.response } : {}) }, { now: () => at });

	it("records into FSRS and says when the next review is", () => {
		const result = tool("record_answer", { item_id: queue[0], verdict: "correct" }, { response: "x".repeat(600) });
		assert.equal(result.ok, true);
		assert.equal(result.message, "recorded; next review in 10 minutes");
		assert.deepEqual({ ...result.recorded!, due: undefined }, { itemId: queue[0], verdict: "correct", due: undefined, scheduledDays: 0, reps: 1 });
		assert.equal(result.recorded!.due, T0 + 11 * MINUTE);
		const history = quiz.readProgress().items[queue[0]!]!.history;
		assert.equal(history.length, 1);
		assert.equal(history[0]!.at, T0 + MINUTE);
		assert.equal(history[0]!.response!.length, 500, "the learner's words are kept, clipped");
		assert.deepEqual(server.sessionStatus(queue, T0), { [queue[0]!]: "correct" });
		assert.deepEqual(server.sessionStatus(queue, T0 + 2 * MINUTE), {}, "a verdict before startedAt is another session's");
	});

	it("a second verdict for the same item in the same session writes nothing", () => {
		const before = fs.readFileSync(progressFile(), "utf-8");
		for (const args of [{ item_id: queue[0], verdict: "wrong" }, JSON.stringify({ item_id: queue[0], verdict: "partial" })]) {
			assert.deepEqual(tool("record_answer", args), { ok: true, message: "already recorded as correct this session; do not record it again" });
		}
		assert.equal(fs.readFileSync(progressFile(), "utf-8"), before);
	});

	it("rejects items outside the session, bad verdicts, malformed args and unknown tools", () => {
		const before = fs.readFileSync(progressFile(), "utf-8");
		assert.deepEqual(tool("record_answer", { item_id: "tool-set#99", verdict: "correct" }), { ok: false, message: "error: \"tool-set#99\" is not one of this session's items; use an item_id exactly as listed" });
		assert.deepEqual(tool("record_answer", { item_id: "start-set#1", verdict: "correct" }), { ok: false, message: "error: \"start-set#1\" is not one of this session's items; use an item_id exactly as listed" });
		assert.deepEqual(tool("record_answer", { item_id: queue[1], verdict: "excellent" }), { ok: false, message: "error: verdict must be correct, partial or wrong" });
		assert.deepEqual(tool("record_answer", { verdict: "correct" }), { ok: false, message: "error: item_id is required" });
		assert.deepEqual(tool("record_answer", "{not json"), { ok: false, message: "error: item_id is required" });
		assert.deepEqual(tool("give_hint", {}), { ok: false, message: "error: unknown tool give_hint" });
		assert.equal(fs.readFileSync(progressFile(), "utf-8"), before);
	});

	it("end_session ends the call and writes nothing", () => {
		const before = fs.readFileSync(progressFile(), "utf-8");
		assert.deepEqual(tool("end_session", {}), { ok: true, message: "ok; the call ends after your next spoken reply. Give the recap and goodbye now.", ended: true });
		assert.equal(fs.readFileSync(progressFile(), "utf-8"), before);
	});

	it("an id spelled like an Object.prototype member reads as absent, never as that member", () => {
		const names = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];
		assert.deepEqual(server.sessionStatus(names, T0), {});
		const before = fs.readFileSync(progressFile(), "utf-8");
		for (const name of names) {
			// In the queue but not an item: the same answer as any other id whose item is gone.
			assert.throws(
				() => server.runTeacherTool({ startedAt: T0, queue: [name], name: "record_answer", args: { item_id: name, verdict: "correct" } }, { now: () => T0 + MINUTE }),
				(err: any) => err instanceof quiz.QuizNotFoundError,
				name,
			);
		}
		assert.equal(fs.readFileSync(progressFile(), "utf-8"), before);
		// Beside a real item it has no verdict, so the real item is not the last one.
		const real = writeSet("tool-proto", 1).items[0]!.id;
		const result = server.runTeacherTool({ startedAt: T0, queue: [real, "constructor"], name: "record_answer", args: { item_id: real, verdict: "partial" } }, { now: () => T0 + MINUTE });
		assert.equal(result.recorded?.itemId, real);
		assert.match(result.message, /^recorded; next review in \d+ minutes?$/, "no wrap-up hint");
	});

	it("the last unrecorded item gets the wrap-up hint, with or without end_session", () => {
		assert.equal(tool("record_answer", { item_id: queue[1], verdict: "partial" }, { canEndSession: true }).message, "recorded; next review in 6 minutes");
		assert.equal(tool("record_answer", { item_id: queue[2], verdict: "wrong" }, { canEndSession: true }).message, "recorded; next review in 1 minute. That was the last item. Call end_session now.");
		// A later session: the same items can be graded again, and the hint has no end_session.
		const later = T0 + DAY;
		const next = (itemId: string, verdict: string) => tool("record_answer", { item_id: itemId, verdict }, { startedAt: later }, later + MINUTE);
		const first = next(queue[0]!, "correct");
		assert.equal(first.ok, true);
		assert.ok(first.recorded!.scheduledDays >= 1, "a second correct answer graduates to days");
		assert.equal(first.message, `recorded; next review ${first.recorded!.scheduledDays === 1 ? "tomorrow" : `in ${first.recorded!.scheduledDays} days`}`);
		next(queue[1]!, "correct");
		assert.match(next(queue[2]!, "correct").message, /^recorded; next review .+\. That was the last item\. Wrap up now\.$/);
		assert.equal(quiz.readProgress().items[queue[0]!]!.history.length, 2);
	});
});

// ─── Built-in turn ──────────────────────────────────────────────────────────

describe("teacher turn — built-in provider", () => {
	const turn = (set: QuizSet, fetcher: ReturnType<typeof fireworks>, over: Partial<import("../src/core/teacher.ts").TeacherTurnRequest> = {}, env: Record<string, string | undefined> = {}, at = T0 + MINUTE) =>
		server.teacherTurn({ startedAt: T0, queue: set.items.map((i) => i.id), topic: "Notes on decoding", history: [], text: "my answer", ...over }, { modelFetcher: fetcher, now: () => at, env });

	it("the opening turn sends the cue after the full prompt, with the request settings", async () => {
		const set = writeSet("turn-open", 2);
		const log: any[] = [];
		const result = await turn(set, fireworks([{ content: "Hi Taj! What does idea one explain?", reasoning_content: "plan: greet" }], log), { text: null });
		assert.deepEqual(result, { say: "Hi Taj! What does idea one explain?", recorded: [], ended: false, complete: false });
		assert.equal(log.length, 1);
		const body = log[0];
		assert.equal(body.model, "accounts/fireworks/models/inkling-2-mini");
		assert.equal(body.temperature, 0.4);
		assert.equal(body.max_tokens, 1200);
		assert.equal(body.reasoning_effort, "low");
		assert.equal(body.stream, undefined);
		assert.equal(body.tool_choice, undefined);
		assert.deepEqual(body.tools, core.TEACHER_TOOLS.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })));
		assert.deepEqual(body.messages, [
			{ role: "system", content: core.teacherPrompt(asQueued(set), "Notes on decoding", { canEndSession: true, status: {} }) },
			{ role: "user", content: core.TEACHER_OPENING_CUE },
		]);
	});

	it("a tool round trip records progress, returns it, and never sends reasoning back", async () => {
		const set = writeSet("turn-trip", 2);
		const [a] = set.items.map((i) => i.id);
		const log: any[] = [];
		const result = await turn(set, fireworks([
			{ content: null, reasoning_content: "SECRET-THOUGHTS", tool_calls: [recordCall("call_a", a!, "correct")] },
			{ content: "Exactly right. Next, what does idea two explain?", reasoning_content: "SECRET-THOUGHTS" },
		], log), { history: [{ role: "teacher", text: "What does idea one explain?" }], text: "It explains memory bandwidth" });
		assert.equal(result.say, "Exactly right. Next, what does idea two explain?");
		assert.deepEqual(result.recorded.map((r) => `${r.itemId}:${r.verdict}`), [`${a}:correct`]);
		assert.equal(result.ended, false);
		assert.equal(result.complete, false);
		const stored = quiz.readProgress().items[a!]!.history.at(-1)!;
		assert.deepEqual(stored, { at: T0 + MINUTE, verdict: "correct", response: "It explains memory bandwidth" });
		assert.equal(log.length, 2);
		assert.deepEqual(log[1].messages.slice(1), [
			{ role: "assistant", content: "What does idea one explain?" },
			{ role: "user", content: "It explains memory bandwidth" },
			{ role: "assistant", content: null, tool_calls: [{ id: "call_a", type: "function", function: { name: "record_answer", arguments: JSON.stringify({ item_id: a, verdict: "correct" }) } }] },
			{ role: "tool", tool_call_id: "call_a", content: "recorded; next review in 10 minutes" },
		]);
		assert.ok(!JSON.stringify(log).includes("SECRET-THOUGHTS"));
	});

	it("end_session sets ended; complete flips once every item has a verdict", async () => {
		const set = writeSet("turn-end", 2);
		const [a, b] = set.items.map((i) => i.id);
		server.runTeacherTool({ startedAt: T0, queue: [a!, b!], name: "record_answer", args: { item_id: a, verdict: "partial" } }, { now: () => T0 + 1000 });
		const log: any[] = [];
		const result = await turn(set, fireworks([
			{ content: "", tool_calls: [recordCall("c1", b!, "wrong")] },
			{ content: null, tool_calls: [endCall("c2")] },
			{ content: "Revisit idea two. Bye, Taj!" },
		], log), { text: "No idea" });
		assert.deepEqual(result, {
			say: "Revisit idea two. Bye, Taj!",
			recorded: [{ itemId: b, verdict: "wrong", due: result.recorded[0]!.due, scheduledDays: 0, reps: 1 }],
			ended: true,
			complete: true,
		});
		assert.ok(log[0].messages[0].content.endsWith(`- ${a}: recorded as partial\n- ${b}: not yet recorded`), "the prompt shows this session's verdicts");
		assert.equal(log[1].messages.at(-1).content, "recorded; next review in 1 minute. That was the last item. Call end_session now.");
		assert.equal(log[2].messages.at(-1).content, "ok; the call ends after your next spoken reply. Give the recap and goodbye now.");
	});

	it("a reply with both content and a tool call keeps both parts", async () => {
		const set = writeSet("turn-both", 2);
		const [a] = set.items.map((i) => i.id);
		const log: any[] = [];
		const result = await turn(set, fireworks([
			{ content: "Nice, that's the core idea.", tool_calls: [recordCall("c1", a!, "correct")] },
			{ content: "Now, what does idea two explain?" },
		], log));
		assert.equal(result.say, "Nice, that's the core idea. Now, what does idea two explain?");
		assert.equal(result.recorded.length, 1);
		assert.equal(log[1].messages.at(-2).content, "Nice, that's the core idea.");
	});

	it("stops after four model calls with tools, still runs their tool calls, then asks once without tools", async () => {
		const set = writeSet("turn-cap", 2);
		const [a] = set.items.map((i) => i.id);
		const log: any[] = [];
		const looping = Array.from({ length: 4 }, (_, i) => ({ content: null, tool_calls: [recordCall(`c${i}`, a!, "correct")] }));
		const result = await turn(set, fireworks([...looping, { content: "Let's keep going: idea two?" }], log));
		assert.equal(log.length, 5);
		assert.deepEqual(log.map((b) => b.tool_choice), [undefined, undefined, undefined, undefined, "none"]);
		assert.equal(log[4].messages.filter((m: any) => m.role === "tool").length, 4, "the fourth reply's tool call ran before the last call");
		assert.equal(result.say, "Let's keep going: idea two?");
		assert.equal(result.recorded.length, 1, "the repeats were deduped");
		assert.equal(quiz.readProgress().items[a!]!.history.length, 1);
	});

	it("never silent: an empty or unspeakable reply gets one tool-free retry, then the fallback line", async () => {
		const set = writeSet("turn-quiet", 2);
		const log: any[] = [];
		const retried = await turn(set, fireworks([{ content: "" }, { content: "Sorry, go on." }], log));
		assert.equal(retried.say, "Sorry, go on.");
		assert.deepEqual(log.map((b) => b.tool_choice), [undefined, "none"]);
		const unspeakable = await turn(set, fireworks([{ content: `**${set.items[0]!.id}**` }, { content: "Go ahead." }]));
		assert.equal(unspeakable.say, "Go ahead.");
		const fallback = await turn(set, fireworks([{ content: "   " }, { content: null }]));
		assert.equal(fallback.say, "Sorry, I lost my thread. Could you say that again?");
	});

	it("maps history to chat roles, keeps the last 24 entries and clips each to 1,200 characters", async () => {
		const set = writeSet("turn-history", 2);
		const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "learner" as const : "teacher" as const, text: i === 29 ? "y".repeat(1500) : `line ${i}` }));
		const log: any[] = [];
		await turn(set, fireworks([{ content: "Go on." }], log), { history, text: "z".repeat(4000) });
		const messages = log[0].messages;
		assert.equal(messages.length, 26);
		assert.deepEqual(messages[1], { role: "assistant", content: "line 6" });
		assert.deepEqual(messages[2], { role: "user", content: "line 7" });
		assert.deepEqual(messages[24], { role: "user", content: "y".repeat(1200) });
		assert.deepEqual(messages[25], { role: "user", content: "z".repeat(4000) }, "the new utterance is not clipped");
	});

	it("reasoning_effort: low by default, LH_TEACHER_REASONING_EFFORT overrides, omit leaves it out; LH_TEACHER_MODEL picks the model", async () => {
		const set = writeSet("turn-effort", 2);
		const log: any[] = [];
		await turn(set, fireworks([{ content: "a" }], log), {}, {});
		await turn(set, fireworks([{ content: "b" }], log), {}, { LH_TEACHER_REASONING_EFFORT: "medium" });
		await turn(set, fireworks([{ content: "c" }], log), {}, { LH_TEACHER_REASONING_EFFORT: "omit", LH_TEACHER_MODEL: "fireworks/accounts/fireworks/models/kimi-k3" });
		assert.equal(log[0].reasoning_effort, "low");
		assert.equal(log[1].reasoning_effort, "medium");
		assert.ok(!("reasoning_effort" in log[2]));
		assert.equal(log[2].model, "accounts/fireworks/models/kimi-k3");
	});

	it("marks items reviewed before this session as reviews in the prompt", async () => {
		const set = writeSet("turn-review", 2);
		const [a, b] = set.items.map((i) => i.id);
		quiz.recordAnswer(a!, "correct", undefined, T0 - DAY);
		const log: any[] = [];
		await turn(set, fireworks([{ content: "Hi." }], log), { text: null });
		const system = log[0].messages[0].content as string;
		assert.ok(system.includes(`1. item_id: ${a} (review)\n`));
		assert.ok(system.includes(`2. item_id: ${b}\n`));
		assert.ok(system.endsWith(`- ${a}: not yet recorded\n- ${b}: not yet recorded`), "an earlier session's verdict is not this session's");
	});

	it("a stale or oversized queue is 409 and an over-long utterance is 413, before any model call", async () => {
		const set = writeSet("turn-stale", 2);
		const stale = (queue: string[]) => server.teacherTurn({ startedAt: T0, queue, topic: "t", history: [], text: "hi" }, { modelFetcher: noModel, env: {} });
		const is409 = (err: any) => err instanceof quiz.QuizSourceError && err.status === 409 && err.message === "this session is out of date — start a new one";
		await assert.rejects(stale([set.items[0]!.id, "gone-set#1"]), is409);
		await assert.rejects(stale([`${set.id}#9`]), is409);
		await assert.rejects(stale(["no-hash"]), is409);
		await assert.rejects(stale([]), is409);
		await assert.rejects(stale(Array.from({ length: 26 }, () => set.items[0]!.id)), is409);
		await assert.rejects(turn(set, noModel as never, { text: "x".repeat(4001) }), (err: any) => err instanceof quiz.QuizSourceError && err.status === 413);
	});

	it("a blank utterance is 400 before any model call; only null opens the session", async () => {
		const set = writeSet("turn-blank", 2);
		const is400 = (err: any) => err instanceof quiz.QuizSourceError && err.status === 400 && /text is empty/.test(err.message);
		await assert.rejects(turn(set, noModel as never, { text: "" }), is400);
		await assert.rejects(turn(set, noModel as never, { text: " \n\t " }), is400);
		assert.deepEqual(server.sessionStatus(set.items.map((i) => i.id), T0), {});
	});

	it("a model HTTP error or network failure surfaces as QuizModelError", async () => {
		const set = writeSet("turn-error", 2);
		await assert.rejects(turn(set, fireworks([{ status: 500, body: "upstream exploded" }])), (err: any) =>
			err instanceof quiz.QuizModelError && err.status === 502 && err.message === "Fireworks accounts/fireworks/models/inkling-2-mini answered 500: upstream exploded");
		const timeout = async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); };
		await assert.rejects(turn(set, timeout as never), (err: any) => err instanceof quiz.QuizModelError && err.status === 504);
		await assert.rejects(turn(set, (async () => new Response("not json", { status: 200 })) as never), (err: any) => err instanceof quiz.QuizModelError && /unparseable/.test(err.message));
		await withEnv({ FIREWORKS_API_KEY: undefined }, async () => {
			await assert.rejects(turn(set, noModel as never), (err: any) => err instanceof quiz.QuizModelError && err.status === 503);
		});
	});

	it("a model failure after a verdict was written still returns that verdict, with the fallback line", async () => {
		const set = writeSet("turn-cut", 2);
		const [a] = set.items.map((i) => i.id);
		const log: any[] = [];
		const result = await turn(set, fireworks([
			{ content: null, tool_calls: [recordCall("c1", a!, "correct")] },
			{ status: 500, body: "upstream exploded" },
		], log));
		assert.deepEqual(result, {
			say: "Sorry, I lost my thread. Could you say that again?",
			recorded: [{ itemId: a, verdict: "correct", due: result.recorded[0]!.due, scheduledDays: 0, reps: 1 }],
			ended: false,
			complete: false,
		});
		assert.equal(log.length, 2, "no tool-free retry against a model that just failed");
		assert.equal(quiz.readProgress().items[a!]!.history.length, 1);
	});

	it("a failure after a verdict keeps what the teacher already said and leaves the session open", async () => {
		const set = writeSet("turn-cut-said", 1);
		const [a] = set.items.map((i) => i.id);
		const timeout = async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); };
		const replies = fireworks([{ content: "Nice, that's it.", tool_calls: [recordCall("c1", a!, "correct"), endCall("c2")] }]);
		let calls = 0;
		const result = await turn(set, (async (url: string | URL | Request, init?: RequestInit) => (++calls === 1 ? replies(url, init) : timeout())) as never);
		assert.equal(result.say, "Nice, that's it.");
		assert.equal(result.recorded.length, 1);
		assert.equal(result.complete, true);
		assert.equal(result.ended, false, "the goodbye was never spoken, so the call is not ended");
	});

	it("the tool-free retry failing after a verdict also returns the verdict", async () => {
		const set = writeSet("turn-cut-retry", 2);
		const [a] = set.items.map((i) => i.id);
		const log: any[] = [];
		const result = await turn(set, fireworks([
			{ content: null, tool_calls: [recordCall("c1", a!, "partial")] },
			{ content: "" },
			{ status: 503, body: "busy" },
		], log));
		assert.deepEqual(log.map((b) => b.tool_choice), [undefined, undefined, "none"]);
		assert.equal(result.say, "Sorry, I lost my thread. Could you say that again?");
		assert.deepEqual(result.recorded.map((r) => `${r.itemId}:${r.verdict}`), [`${a}:partial`]);
	});

	it("a tool call that throws after a verdict was written (its set was deleted mid-turn) still returns that verdict", async () => {
		const kept = writeSet("turn-gone-a", 1);
		const gone = writeSet("turn-gone-b", 1);
		const [a, b] = [kept.items[0]!.id, gone.items[0]!.id];
		const replies = fireworks([
			{ content: null, tool_calls: [recordCall("c1", a, "correct")] },
			{ content: null, tool_calls: [recordCall("c2", b, "wrong")] },
		]);
		let calls = 0;
		const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
			if (++calls === 2) assert.equal(quiz.deleteSet(gone.id), true, "the second set disappears while the model is thinking");
			return replies(url, init);
		};
		const result = await server.teacherTurn({ startedAt: T0, queue: [a, b], topic: "t", history: [], text: "my answer" }, { modelFetcher: fetcher as never, now: () => T0 + MINUTE, env: {} });
		assert.equal(calls, 2, "no model call after the failed tool call");
		assert.deepEqual(result.recorded.map((r) => `${r.itemId}:${r.verdict}`), [`${a}:correct`]);
		assert.equal(result.say, "Sorry, I lost my thread. Could you say that again?");
		assert.equal(result.ended, false);
		assert.equal(result.complete, false);
		assert.equal(quiz.readProgress().items[a]!.history.length, 1);
		// The next turn sees the stale queue and says so.
		await assert.rejects(server.teacherTurn({ startedAt: T0, queue: [a, b], topic: "t", history: [], text: "again" }, { modelFetcher: noModel, env: {} }), (err: any) => err instanceof quiz.QuizSourceError && err.status === 409);
	});

	it("a tool call that throws with nothing written is still an error", async () => {
		const gone = writeSet("turn-gone-c", 1);
		const c = gone.items[0]!.id;
		const replies = fireworks([{ content: null, tool_calls: [recordCall("c1", c, "correct")] }]);
		const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
			quiz.deleteSet(gone.id);
			return replies(url, init);
		};
		await assert.rejects(server.teacherTurn({ startedAt: T0, queue: [c], topic: "t", history: [], text: "my answer" }, { modelFetcher: fetcher as never, now: () => T0 + MINUTE, env: {} }), (err: any) => err instanceof quiz.QuizNotFoundError);
	});

	it("a 200 whose body is not a chat completion reads as an empty reply: one tool-free retry, then the fallback line", async () => {
		const set = writeSet("turn-shape", 1);
		for (const body of ["null", "5", "\"ok\"", "true", "[]", "{\"choices\":null}", "{\"choices\":[null]}", "{\"choices\":[{\"message\":\"hi\"}]}"]) {
			const log: any[] = [];
			const result = await turn(set, fireworks([{ status: 200, body }, { status: 200, body }], log));
			assert.deepEqual(result, { say: "Sorry, I lost my thread. Could you say that again?", recorded: [], ended: false, complete: false }, body);
			assert.equal(log.length, 2, body);
			assert.equal(log[1].tool_choice, "none", body);
		}
	});

	it("a key never reaches an error message: an upstream body that echoes it is redacted, also across the 300-character cut", async () => {
		const set = writeSet("turn-echo", 1);
		const KEY = "fw-echo-SECRET-5c1e9a7742";
		const echo = (body: string) => (async () => new Response(body, { status: 401 })) as never;
		await withEnv({ FIREWORKS_API_KEY: KEY }, async () => {
			await assert.rejects(turn(set, echo(`{"error":"Invalid API key: ${KEY}"}`)), (err: any) =>
				err instanceof quiz.QuizModelError && err.status === 502
				&& err.message === "Fireworks accounts/fireworks/models/inkling-2-mini answered 401: {\"error\":\"Invalid API key: [redacted]\"}");
			// The key straddles the cut: redacted first, so its first half is not left behind.
			await assert.rejects(turn(set, echo(`${"x".repeat(290)}${KEY}`)), (err: any) =>
				err instanceof quiz.QuizModelError && !err.message.includes("fw-echo") && err.message.endsWith(`${"x".repeat(290)}[redacted]`));
			// A network error that quotes the key is covered too.
			const throws = (async () => { throw new TypeError(`Headers.append: "Bearer ${KEY}" is an invalid header value.`); }) as never;
			await assert.rejects(turn(set, throws), (err: any) =>
				err instanceof quiz.QuizModelError && err.status === 502 && err.message.endsWith("request failed: Headers.append: \"Bearer [redacted]\" is an invalid header value."));
		});
		// Stored with a stray line break at the end: the echo carries the trimmed form.
		await withEnv({ FIREWORKS_API_KEY: `${KEY}\n` }, async () => {
			await assert.rejects(turn(set, echo(`bad key ${KEY}`)), (err: any) => err instanceof quiz.QuizModelError && err.message.endsWith("answered 401: bad key [redacted]"));
		});
		assert.equal(quiz.redactSecrets("nothing secret here"), "nothing secret here");
	});

	it("a key that cannot be a header value is refused before any request, without quoting it", async () => {
		const set = writeSet("turn-badkey", 1);
		const KEY = "fw-bad-SECRET-77aa01c3";
		for (const bad of [`${KEY}\nX-Injected: 1`, `${KEY}\rmore`, `${KEY}\0more`, `${KEY}\u2019`]) {
			await withEnv({ FIREWORKS_API_KEY: bad }, async () => {
				await assert.rejects(turn(set, noModel as never), (err: any) =>
					err instanceof quiz.QuizModelError && err.status === 503 && !err.message.includes("SECRET") && err.message.startsWith("FIREWORKS_API_KEY cannot be sent"), JSON.stringify(bad));
			});
		}
		// Whitespace at the ends is what fetch drops anyway: such a key is still sent.
		await withEnv({ FIREWORKS_API_KEY: `${KEY}\n` }, async () => {
			let requests = 0;
			const fetcher = async () => {
				requests++;
				return Response.json({ choices: [{ message: { role: "assistant", content: "Hello." } }] });
			};
			assert.equal((await turn(set, fetcher as never)).say, "Hello.");
			assert.equal(requests, 1);
		});
	});

	it("a key stored with line breaks or spaces around it is sent trimmed; one that is only whitespace is missing", async () => {
		const set = writeSet("turn-trim", 1);
		const KEY = "fw-trim-SECRET-9d2c66b0";
		for (const stored of [`\n${KEY}`, `\r\n${KEY}\r\n`, `\r${KEY}`, `  ${KEY}  `, `\t${KEY}\n`, KEY]) {
			await withEnv({ FIREWORKS_API_KEY: stored }, async () => {
				const sent: string[] = [];
				const fetcher = async (_url: string | URL | Request, init?: RequestInit) => {
					sent.push((init?.headers as Record<string, string>).Authorization!);
					return Response.json({ choices: [{ message: { role: "assistant", content: "Hello." } }] });
				};
				assert.equal((await turn(set, fetcher as never)).say, "Hello.", JSON.stringify(stored));
				// A line break in front of the key would sit inside "Bearer <key>", where fetch refuses the header.
				assert.deepEqual(sent, [`Bearer ${KEY}`], JSON.stringify(stored));
				assert.doesNotThrow(() => new Headers({ Authorization: sent[0]! }));
			});
		}
		for (const blank of ["", " ", "\n", " \r\n\t "]) {
			await withEnv({ FIREWORKS_API_KEY: blank }, async () => {
				await assert.rejects(turn(set, noModel as never), (err: any) =>
					err instanceof quiz.QuizModelError && err.status === 503 && err.message === "FIREWORKS_API_KEY missing", JSON.stringify(blank));
			});
		}
	});

	it("keys that overlap are redacted whole: none of either is left in the message", async () => {
		const INNER = "fw-over-SECRET-1a2b3c4d";
		await withEnv({ FIREWORKS_API_KEY: INNER, ELEVENLABS_API_KEY: `xi-head-${INNER}-tail-55e0`, GEMINI_API_KEY: undefined, INKLING_API_KEY: undefined }, () => {
			// One key inside another: replacing the inner one first would leave the outer one's ends behind.
			assert.equal(quiz.redactSecrets(`bad key xi-head-${INNER}-tail-55e0.`), "bad key [redacted].");
			assert.equal(quiz.redactSecrets(`a ${INNER} b xi-head-${INNER}-tail-55e0 c ${INNER}`), "a [redacted] b [redacted] c [redacted]");
			assert.equal(new quiz.QuizModelError(`401: xi-head-${INNER}-tail-55e0`).message, "401: [redacted]");
		});
		// Two keys that share a middle: the text holds both, overlapping.
		await withEnv({ FIREWORKS_API_KEY: "AAAA-1111-shared-2222", ELEVENLABS_API_KEY: "shared-2222-BBBB-3333", GEMINI_API_KEY: undefined, INKLING_API_KEY: undefined }, () => {
			assert.equal(quiz.redactSecrets("x AAAA-1111-shared-2222-BBBB-3333 y"), "x [redacted] y");
			assert.equal(new quiz.VoiceUnavailableError("x AAAA-1111-shared-2222-BBBB-3333 y").message, "x [redacted] y");
		});
		// Side by side, twice over, and a key that overlaps itself.
		await withEnv({ FIREWORKS_API_KEY: "abababab", ELEVENLABS_API_KEY: "xi-plain-key-0001", GEMINI_API_KEY: undefined, INKLING_API_KEY: undefined }, () => {
			assert.equal(quiz.redactSecrets("xi-plain-key-0001xi-plain-key-0001"), "[redacted][redacted]");
			assert.equal(quiz.redactSecrets("<ababababab>"), "<[redacted]>");
			assert.equal(quiz.redactSecrets("no key in here"), "no key in here");
		});
	});

	it("a model fetch that rejects with anything at all is a QuizModelError: 504 for the timeout, 502 otherwise", async () => {
		const set = writeSet("turn-reject", 1);
		const unprintable = Object.create(null) as object;
		const unreadable = new Proxy({}, { get() { throw new Error("no reading"); } });
		const cases: [unknown, string][] = [
			[null, "request failed: null"],
			[undefined, "request failed: undefined"],
			["socket hang up", "request failed: socket hang up"],
			[42, "request failed: 42"],
			[{ code: "ECONNRESET" }, "request failed: [object Object]"],
			[unprintable, "request failed: unknown error"],
			[unreadable, "request failed: unknown error"],
			[new TypeError("fetch failed"), "request failed: fetch failed"],
		];
		for (const [reason, ending] of cases) {
			const rejects = (() => Promise.reject(reason)) as never;
			await assert.rejects(turn(set, rejects), (err: any) => {
				assert.ok(err instanceof quiz.QuizModelError, `${ending}: ${String(err?.constructor?.name)}`);
				assert.equal(err.status, 502, ending);
				assert.equal(err.message, `Fireworks accounts/fireworks/models/inkling-2-mini ${ending}`);
				return true;
			});
		}
		// The timeout is told by its name, on an Error or on anything else that carries one.
		for (const reason of [Object.assign(new Error("aborted"), { name: "TimeoutError" }), { name: "TimeoutError" }]) {
			await assert.rejects(turn(set, (() => Promise.reject(reason)) as never), (err: any) =>
				err instanceof quiz.QuizModelError && err.status === 504 && err.message === "Fireworks accounts/fireworks/models/inkling-2-mini did not answer within 20s");
		}
		assert.deepEqual(server.sessionStatus(set.items.map((i) => i.id), T0), {});
	});

	it("the store turning unreadable after a verdict was written still returns that verdict", async () => {
		const set = writeSet("turn-corrupt", 2);
		const [a, b] = set.items.map((i) => i.id);
		const request = (text: string) => ({ startedAt: T0, queue: [a!, b!], topic: "t", history: [], text });
		let good = "";
		/** Runs `replies`, breaking the progress file just before model call number `at`. */
		const breaking = (replies: ReturnType<typeof fireworks>, at: number) => {
			let calls = 0;
			return (async (url: string | URL | Request, init?: RequestInit) => {
				if (++calls === at) {
					good = fs.readFileSync(progressFile(), "utf-8");
					fs.writeFileSync(progressFile(), "{not json");
				}
				return replies(url, init);
			}) as never;
		};
		try {
			// The verdict is written, the store breaks, the model then only speaks: the closing read fails.
			const result = await server.teacherTurn(request("my answer"), {
				modelFetcher: breaking(fireworks([{ content: null, tool_calls: [recordCall("c1", a!, "correct")] }, { content: "Good. Next question?" }]), 2),
				now: () => T0 + MINUTE,
				env: {},
			});
			assert.deepEqual(result.recorded.map((r) => `${r.itemId}:${r.verdict}`), [`${a}:correct`]);
			assert.equal(result.say, "Good. Next question?");
			assert.equal(result.ended, false);
			assert.equal(result.complete, false, "unknown, so not claimed");
			fs.writeFileSync(progressFile(), good);
			assert.deepEqual(server.sessionStatus([a!, b!], T0), { [a!]: "correct" }, "the verdict is on disk");
			// With nothing written this turn the same failure is still an error.
			await assert.rejects(
				server.teacherTurn(request("go on"), { modelFetcher: breaking(fireworks([{ content: "Tell me more." }]), 1), now: () => T0 + 2 * MINUTE, env: {} }),
				(err: any) => err instanceof quiz.QuizStorageError && err.status === 500,
			);
		} finally {
			if (good) fs.writeFileSync(progressFile(), good);
		}
	});

	it("a model failure with nothing written is still an error, even after end_session", async () => {
		const set = writeSet("turn-cut-none", 2);
		await assert.rejects(turn(set, fireworks([{ content: null, tool_calls: [endCall("c1")] }, { status: 500, body: "x" }])), (err: any) => err instanceof quiz.QuizModelError && err.status === 502);
		await assert.rejects(turn(set, fireworks([{ content: "" }, { status: 500, body: "x" }])), (err: any) => err instanceof quiz.QuizModelError && err.status === 502);
		assert.deepEqual(server.sessionStatus(set.items.map((i) => i.id), T0), {});
	});
});

// ─── ElevenLabs ─────────────────────────────────────────────────────────────

describe("teacher providers — ElevenLabs grant", () => {
	it("creates the tool + agent once, stores the id, then mints a WebRTC token with the shared prompt", async () => {
		await withEnv({ ELEVENLABS_API_KEY: "xi-test" }, async () => {
			const calls: { method: string; url: string; body?: any; key?: string }[] = [];
			const xiFetch = async (url: string | URL | Request, init?: RequestInit) => {
				const u = String(url);
				calls.push({ method: init?.method ?? "GET", url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined, key: (init?.headers as Record<string, string>)["xi-api-key"] });
				if (u.endsWith("/v1/convai/tools")) return Response.json({ id: "tool_1" });
				if (u.endsWith("/v1/convai/agents/create")) return Response.json({ agent_id: "agent_1" });
				if (u.includes("/v1/convai/conversation/token")) return Response.json({ token: "tok_1" });
				return new Response("?", { status: 404 });
			};
			const grant = await server.startTeacherSession({ setId: "start-set", limit: 3 }, { fetcher: xiFetch, modelFetcher: noModel, now: () => T0 + 2 * DAY });
			assert.equal(grant.provider, "elevenlabs");
			if (grant.provider !== "elevenlabs") return;
			assert.equal(grant.conversationToken, "tok_1");
			assert.equal(grant.startedAt, T0 + 2 * DAY);
			assert.equal(grant.topic, "Notes start-set");
			assert.equal(grant.queue.length, 3);
			for (const entry of grant.queue) assert.ok(grant.prompt.includes(`item_id: ${entry.id}`), entry.id);
			assert.ok(grant.prompt.includes("Today's material: Notes start-set."));
			assert.ok(grant.prompt.includes("Ending the session: when every item is recorded"));
			assert.ok(!grant.prompt.includes("end_session"), "ElevenLabs has no end_session tool");
			assert.equal(grant.firstMessage, "Hey Taj — 3 questions on Notes start-set. Ready?");
			assert.deepEqual(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [
				"POST /v1/convai/tools", "POST /v1/convai/agents/create", "GET /v1/convai/conversation/token",
			]);
			assert.ok(calls.every((c) => c.key === "xi-test"));
			const agentBody = calls[1]!.body;
			assert.deepEqual(agentBody.conversation_config.agent.prompt.tool_ids, ["tool_1"]);
			assert.equal(agentBody.conversation_config.conversation.max_duration_seconds, 600);
			assert.equal(agentBody.platform_settings.overrides.conversation_config_override.agent.prompt.prompt, true);
			assert.equal(new URL(calls[2]!.url).searchParams.get("agent_id"), "agent_1");

			calls.length = 0;
			await server.startTeacherSession({ setId: "start-set", limit: 1 }, { fetcher: xiFetch, now: () => T0 + 2 * DAY });
			assert.deepEqual(calls.map((c) => new URL(c.url).pathname), ["/v1/convai/conversation/token"], "agent is reused, not re-created");
		});
	});

	it("an ElevenLabs error that echoes the key is redacted", async () => {
		const KEY = "xi-echo-SECRET-0b7d44e1";
		await withEnv({ ELEVENLABS_API_KEY: KEY }, async () => {
			const refuses = async () => new Response(`{"detail":"Invalid API key ${KEY}"}`, { status: 401 });
			await assert.rejects(server.startTeacherSession({ setId: "start-set", limit: 1 }, { fetcher: refuses as never, now: () => T0 + 2 * DAY }), (err: any) =>
				err instanceof quiz.VoiceUnavailableError && err.status === 502 && !err.message.includes("SECRET")
				&& err.message === "ElevenLabs GET /v1/convai/conversation/token answered 401: {\"detail\":\"Invalid API key [redacted]\"}");
		});
	});
});

// A16: what ElevenLabs answers is checked before it is stored or handed to the browser.
describe("teacher providers — ElevenLabs answers and failures", () => {
	const agentPath = () => path.join(scratch, "data", "quiz", "voice-agent.json");
	const KEY = "xi-shape-SECRET-41c7e2aa";
	const GOOD: Record<string, string> = { tools: "{\"id\":\"tool_9\"}", agents: "{\"agent_id\":\"agent_9\"}", token: "{\"token\":\"tok_9\"}" };
	/** ElevenLabs answering 200 with `bodies` (GOOD where not given); logs each call's path and key. */
	const xiAnswers = (bodies: Partial<Record<"tools" | "agents" | "token", string>>, log: { path: string; key: string }[] = []) =>
		(async (url: string | URL | Request, init?: RequestInit) => {
			const { pathname } = new URL(String(url));
			log.push({ path: pathname, key: (init?.headers as Record<string, string>)["xi-api-key"]! });
			const which = pathname.endsWith("/tools") ? "tools" : pathname.endsWith("/agents/create") ? "agents" : "token";
			return new Response(bodies[which] ?? GOOD[which], { status: 200, headers: { "Content-Type": "application/json" } });
		}) as never;
	const start = (fetcher: never) => server.startTeacherSession({ setId: "start-set", limit: 1, provider: "elevenlabs" }, { fetcher, modelFetcher: noModel, now: () => T0 + 2 * DAY });
	const is502 = (message: string) => (err: any) => {
		assert.ok(err instanceof quiz.VoiceUnavailableError, String(err));
		assert.equal(err.status, 502);
		assert.equal(err.message, message);
		return true;
	};
	const NOT_OBJECTS = ["null", "5", "\"tool_1\"", "true", "[]", "[{\"id\":\"tool_1\"}]", "not json", ""];

	it("a 200 without a usable tool id or agent id is a 502 and stores no agent", async () => {
		await withEnv({ ELEVENLABS_API_KEY: KEY }, async () => {
			for (const body of [...NOT_OBJECTS, "{}", "{\"id\":5}", "{\"id\":{\"a\":1}}", "{\"id\":\"\"}", "{\"id\":null,\"tool_id\":7}", "{\"tool_id\":[\"x\"]}", "{\"id\":\"  \"}"]) {
				fs.rmSync(agentPath(), { force: true });
				const log: { path: string; key: string }[] = [];
				await assert.rejects(start(xiAnswers({ tools: body }, log)), is502("ElevenLabs tool creation returned no id"), body);
				assert.deepEqual(log.map((c) => c.path), ["/v1/convai/tools"], `${body}: nothing is created on top of a tool that has no id`);
				assert.equal(fs.existsSync(agentPath()), false, body);
			}
			for (const body of [...NOT_OBJECTS, "{}", "{\"agent_id\":7}", "{\"agent_id\":{\"a\":1}}", "{\"agent_id\":\"\"}", "{\"agent_id\":true}", "{\"agent_id\":\" \\n\"}"]) {
				fs.rmSync(agentPath(), { force: true });
				await assert.rejects(start(xiAnswers({ agents: body })), is502("ElevenLabs agent creation returned no agent_id"), body);
				assert.equal(fs.existsSync(agentPath()), false, body);
			}
			// Either spelling of the tool id is taken when it is text.
			fs.rmSync(agentPath(), { force: true });
			const grant = await start(xiAnswers({ tools: "{\"id\":7,\"tool_id\":\"tool_alt\"}" }));
			assert.equal(grant.provider === "elevenlabs" && grant.conversationToken, "tok_9");
			assert.deepEqual(JSON.parse(fs.readFileSync(agentPath(), "utf-8")), { agentId: "agent_9", toolId: "tool_alt", configVersion: quiz.VOICE_AGENT_CONFIG_VERSION, createdAt: T0 + 2 * DAY });
		});
	});

	it("a 200 without a text token is a 502: nothing that is not a string reaches the browser as the token", async () => {
		await withEnv({ ELEVENLABS_API_KEY: KEY }, async () => {
			fs.rmSync(agentPath(), { force: true });
			for (const body of [...NOT_OBJECTS, "{}", "{\"token\":5}", "{\"token\":true}", "{\"token\":[\"tok\"]}", "{\"token\":{\"value\":\"tok\"}}", "{\"token\":\"\"}", "{\"token\":null}", "{\"token\":\"   \"}"]) {
				await assert.rejects(start(xiAnswers({ token: body })), is502("ElevenLabs returned no conversation token"), body);
			}
		});
	});

	it("a stored agent id that is not text is not reused: the agent is provisioned again", async () => {
		await withEnv({ ELEVENLABS_API_KEY: KEY }, async () => {
			for (const agentId of [7, { id: "agent_1" }, "", null, ["agent_1"]]) {
				fs.writeFileSync(agentPath(), JSON.stringify({ agentId, configVersion: quiz.VOICE_AGENT_CONFIG_VERSION, createdAt: 1 }));
				const log: { path: string; key: string }[] = [];
				const grant = await start(xiAnswers({}, log));
				assert.equal(grant.provider === "elevenlabs" && grant.conversationToken, "tok_9", JSON.stringify(agentId));
				assert.deepEqual(log.map((c) => c.path), ["/v1/convai/tools", "/v1/convai/agents/create", "/v1/convai/conversation/token"], JSON.stringify(agentId));
				assert.equal(JSON.parse(fs.readFileSync(agentPath(), "utf-8")).agentId, "agent_9");
			}
		});
	});

	it("the key is sent trimmed; one that cannot be a header value is refused before any request, without quoting it", async () => {
		fs.rmSync(agentPath(), { force: true });
		await withEnv({ ELEVENLABS_API_KEY: `\n ${KEY}\r\n` }, async () => {
			const log: { path: string; key: string }[] = [];
			await start(xiAnswers({}, log));
			assert.equal(log.length, 3);
			assert.ok(log.every((c) => c.key === KEY), JSON.stringify(log));
		});
		for (const stored of [undefined, "agent"]) {
			for (const bad of [`${KEY}\nX-Injected: 1`, `${KEY}\rmore`, `${KEY}\0more`, `${KEY}\u2019`]) {
				if (stored) fs.writeFileSync(agentPath(), JSON.stringify({ agentId: "agent_9", configVersion: quiz.VOICE_AGENT_CONFIG_VERSION, createdAt: 1 }));
				else fs.rmSync(agentPath(), { force: true });
				await withEnv({ ELEVENLABS_API_KEY: bad }, async () => {
					const log: { path: string; key: string }[] = [];
					await assert.rejects(start(xiAnswers({}, log)), (err: any) =>
						err instanceof quiz.VoiceUnavailableError && err.status === 503 && !err.message.includes("SECRET") && err.message.startsWith("ELEVENLABS_API_KEY cannot be sent"), JSON.stringify(bad));
					assert.equal(log.length, 0, JSON.stringify(bad));
				});
			}
		}
	});

	it("the key is read again for the token: one removed or blanked while the agent was provisioned is 503, with no token request", async () => {
		for (const [what, change] of [["removed", () => { delete process.env.ELEVENLABS_API_KEY; }], ["blanked", () => { process.env.ELEVENLABS_API_KEY = "  \n "; }]] as [string, () => void][]) {
			fs.rmSync(agentPath(), { force: true });
			await withEnv({ ELEVENLABS_API_KEY: KEY }, async () => {
				const log: { path: string; key: string }[] = [];
				const answers = xiAnswers({}, log) as unknown as (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
				// Provisioning takes two calls; the key changes while the second one is in flight.
				const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
					const res = await answers(url, init);
					if (String(url).endsWith("/agents/create")) change();
					return res;
				}) as never;
				await assert.rejects(quiz.mintVoiceConversationToken({ fetcher }), (err: any) => {
					assert.ok(err instanceof quiz.VoiceUnavailableError, `${what}: ${String(err)}`);
					assert.equal(err.status, 503, what);
					assert.ok(err.message.startsWith("ELEVENLABS_API_KEY is not set"), `${what}: ${err.message}`);
					return true;
				});
				assert.deepEqual(log.map((c) => `${c.path} [${c.key}]`), [`/v1/convai/tools [${KEY}]`, `/v1/convai/agents/create [${KEY}]`], `${what}: no token request without a key`);
			});
		}
		// A key swapped for another one in that window is simply the key of the moment.
		fs.rmSync(agentPath(), { force: true });
		await withEnv({ ELEVENLABS_API_KEY: KEY }, async () => {
			const log: { path: string; key: string }[] = [];
			const answers = xiAnswers({}, log) as unknown as (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
			const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
				const res = await answers(url, init);
				if (String(url).endsWith("/agents/create")) process.env.ELEVENLABS_API_KEY = "\n xi-rotated-0011aabb \n";
				return res;
			}) as never;
			assert.equal(await quiz.mintVoiceConversationToken({ fetcher }), "tok_9");
			assert.deepEqual(log.map((c) => c.key), [KEY, KEY, "xi-rotated-0011aabb"]);
		});
	});

	it("a token that holds a live key is refused, not handed to the browser", async () => {
		const FW = "fw-token-SECRET-7e1d09ab";
		await withEnv({ ELEVENLABS_API_KEY: KEY, FIREWORKS_API_KEY: FW }, async () => {
			fs.rmSync(agentPath(), { force: true });
			for (const token of [KEY, FW, ` ${KEY} `, `prefix.${FW}.suffix`, `${KEY}${FW}`]) {
				await assert.rejects(start(xiAnswers({ token: JSON.stringify({ token }) })), (err: any) => {
					assert.ok(err instanceof quiz.VoiceUnavailableError, String(err));
					assert.equal(err.status, 502);
					assert.equal(err.message, "ElevenLabs returned a conversation token that holds an API key; it was not passed on", JSON.stringify(token));
					return true;
				});
			}
			// An ordinary token still comes through, untouched.
			const grant = await start(xiAnswers({ token: "{\"token\":\"eyJhbGciOi.payload.signature\"}" }));
			assert.equal(grant.provider === "elevenlabs" && grant.conversationToken, "eyJhbGciOi.payload.signature");
			assert.ok(!JSON.stringify(grant).includes("SECRET"));
		});
		// A key too short to be redacted (under 8 characters) is not looked for: such a token is passed on.
		await withEnv({ ELEVENLABS_API_KEY: "k3y-abc" }, async () => {
			const grant = await start(xiAnswers({ token: "{\"token\":\"tok.k3y-abc.sig\"}" }));
			assert.equal(grant.provider === "elevenlabs" && grant.conversationToken, "tok.k3y-abc.sig");
		});
	});

	it("a request that fails or times out is a VoiceUnavailableError, never a bare rejection", async () => {
		await withEnv({ ELEVENLABS_API_KEY: KEY }, async () => {
			const cases: [unknown, number, string][] = [
				[new TypeError("fetch failed"), 502, "request failed: fetch failed"],
				[null, 502, "request failed: null"],
				[undefined, 502, "request failed: undefined"],
				[Object.create(null), 502, "request failed: unknown error"],
				[Object.assign(new Error("aborted"), { name: "TimeoutError" }), 504, "did not answer within 20s"],
				[new TypeError(`Headers.append: "${KEY}" is an invalid header value.`), 502, "request failed: Headers.append: \"[redacted]\" is an invalid header value."],
			];
			for (const [reason, status, ending] of cases) {
				// With no stored agent the first call is the tool; with one it is the token.
				fs.rmSync(agentPath(), { force: true });
				await assert.rejects(start((() => Promise.reject(reason)) as never), (err: any) => {
					assert.ok(err instanceof quiz.VoiceUnavailableError, `${ending}: ${String(err?.constructor?.name)}`);
					assert.equal(err.status, status, ending);
					assert.equal(err.message, `ElevenLabs POST /v1/convai/tools ${ending}`);
					return true;
				});
				assert.equal(fs.existsSync(agentPath()), false, ending);
				fs.writeFileSync(agentPath(), JSON.stringify({ agentId: "agent_9", configVersion: quiz.VOICE_AGENT_CONFIG_VERSION, createdAt: 1 }));
				await assert.rejects(start((() => Promise.reject(reason)) as never), (err: any) =>
					err instanceof quiz.VoiceUnavailableError && err.status === status && err.message === `ElevenLabs GET /v1/convai/conversation/token ${ending}`, ending);
			}
		});
	});

	it("through the start route these are 502 with the reason, not a bare 500", async () => {
		const post = (body: unknown) => new Request("http://localhost/api/quiz/teacher", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
		const closed = globalThis.fetch;
		await withEnv({ ELEVENLABS_API_KEY: KEY }, async () => {
			try {
				fs.rmSync(agentPath(), { force: true });
				globalThis.fetch = xiAnswers({ tools: "null" });
				const noTool = await startRoute.POST(post({ set: "start-set", limit: 1, provider: "elevenlabs" }));
				assert.equal(noTool.status, 502);
				assert.deepEqual(await noTool.json(), { error: "ElevenLabs tool creation returned no id" });
				globalThis.fetch = xiAnswers({ token: "{\"token\":5}" });
				const noToken = await startRoute.POST(post({ set: "start-set", limit: 1, provider: "elevenlabs" }));
				assert.equal(noToken.status, 502);
				assert.deepEqual(await noToken.json(), { error: "ElevenLabs returned no conversation token" });
				globalThis.fetch = (() => Promise.reject(new TypeError("fetch failed"))) as never;
				const down = await startRoute.POST(post({ set: "start-set", limit: 1, provider: "elevenlabs" }));
				assert.equal(down.status, 502);
				assert.deepEqual(await down.json(), { error: "ElevenLabs GET /v1/convai/conversation/token request failed: fetch failed" });
			} finally {
				globalThis.fetch = closed;
				fs.rmSync(agentPath(), { force: true });
			}
		});
	});
});

// ─── Routes ─────────────────────────────────────────────────────────────────

describe("teacher routes", () => {
	const post = (url: string, body: unknown) => new Request(`http://localhost${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
	const set = writeSet("route-set", 2);
	const queue = set.items.map((i) => i.id);

	it("POST /api/quiz/teacher starts a session; GET is 405; a bad provider is 400; an unready one is 503", async () => {
		const get = startRoute.GET();
		assert.equal(get.status, 405);
		assert.equal(get.headers.get("Allow"), "POST");
		const ok = await startRoute.POST(post("/api/quiz/teacher", { set: "route-set", limit: 1 }));
		assert.equal(ok.status, 200);
		const grant = await ok.json();
		assert.equal(grant.provider, "builtin");
		assert.equal(grant.queue.length, 1);
		assert.equal(typeof grant.startedAt, "number");
		assert.equal((await startRoute.POST(post("/api/quiz/teacher", { provider: "gemini" }))).status, 400);
		const inkling = await startRoute.POST(post("/api/quiz/teacher", { provider: "inkling" }));
		assert.equal(inkling.status, 503);
		assert.deepEqual(await inkling.json(), { error: "Interaction API is a waitlist preview; no access yet." });
	});

	it("POST /api/quiz/teacher/turn: malformed bodies are 400, a stale queue is 409", async () => {
		const good = { startedAt: T0, queue, topic: "t", history: [{ role: "teacher", text: "Hi" }], text: "hello" };
		for (const bad of ["not json", [], {}, { ...good, startedAt: "now" }, { ...good, queue: [1] }, { ...good, topic: 3 }, { ...good, text: undefined }, { ...good, text: 5 }, { ...good, history: [{ role: "system", text: "x" }] }, { ...good, history: [{ role: "learner" }] }, { ...good, history: "x" }]) {
			assert.equal((await turnRoute.POST(post("/api/quiz/teacher/turn", bad))).status, 400, JSON.stringify(bad));
		}
		const stale = await turnRoute.POST(post("/api/quiz/teacher/turn", { ...good, queue: ["gone-set#1"] }));
		assert.equal(stale.status, 409);
		assert.deepEqual(await stale.json(), { error: "this session is out of date — start a new one" });
	});

	it("POST /api/quiz/teacher/tool: malformed bodies are 400; tool results are 200 whether ok or not", async () => {
		for (const bad of ["not json", {}, { startedAt: T0, queue, args: {} }, { startedAt: T0, queue: "x", name: "end_session" }, { startedAt: null, queue, name: "end_session" }, { startedAt: T0, queue, name: "end_session", canEndSession: "yes" }]) {
			assert.equal((await toolRoute.POST(post("/api/quiz/teacher/tool", bad))).status, 400, JSON.stringify(bad));
		}
		const recorded = await toolRoute.POST(post("/api/quiz/teacher/tool", { startedAt: Date.now(), queue, name: "record_answer", args: { item_id: queue[0], verdict: "correct" } }));
		assert.equal(recorded.status, 200);
		const body = await recorded.json();
		assert.equal(body.ok, true);
		assert.equal(body.recorded.itemId, queue[0]);
		assert.match(body.message, /^recorded; next review in 10 minutes$/);
		const outside = await toolRoute.POST(post("/api/quiz/teacher/tool", { startedAt: T0, queue, name: "record_answer", args: { item_id: "tool-set#1", verdict: "correct" } }));
		assert.equal(outside.status, 200);
		assert.equal((await outside.json()).ok, false);
		const gone = await toolRoute.POST(post("/api/quiz/teacher/tool", { startedAt: T0, queue: ["gone-set#1"], name: "record_answer", args: { item_id: "gone-set#1", verdict: "correct" } }));
		assert.equal(gone.status, 404);
	});
});
