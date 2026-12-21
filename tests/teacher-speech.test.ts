import assert from "node:assert/strict";
import { test } from "node:test";
import {
	createSpeechIn, createSpeechOut, pickVoice, utteranceWatchdogMs, SPEECH_RATE,
	type RecognizerLike, type SpeechIn, type SynthLike, type TeacherTimers, type UtteranceLike, type VoiceLike,
} from "../components/teacher-speech.ts";

// ─── Fakes ──────────────────────────────────────────────────────────────────

/** A fake clock: timers run only when the test advances time. */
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

/** A fake recognizer class; every instance the code under test creates is kept. */
function recognizers() {
	const instances: FakeRecognizer[] = [];
	class FakeRecognizer implements RecognizerLike {
		lang = "";
		continuous = false;
		interimResults = false;
		onresult: RecognizerLike["onresult"] = null;
		onerror: RecognizerLike["onerror"] = null;
		onend: RecognizerLike["onend"] = null;
		started = false;
		aborted = false;
		constructor() { instances.push(this); }
		start() { this.started = true; }
		stop() { this.onend?.(); }
		abort() {
			// Browsers still report the abort and the end.
			this.aborted = true;
			this.onerror?.({ error: "aborted" });
			this.onend?.();
		}
		/** All results of this recognizer so far, one transcript each. */
		hear(...transcripts: string[]) { this.onresult?.({ results: transcripts.map((transcript) => [{ transcript }]) }); }
		fail(error: string) { this.onerror?.({ error }); }
		end() { this.onend?.(); }
	}
	return { Recognizer: FakeRecognizer, instances, last: () => instances.at(-1)! };
}

function listener(speechIn: SpeechIn) {
	const partials: string[] = [];
	const utterances: string[] = [];
	const errors: { message: string; fatal: boolean }[] = [];
	speechIn.listen({
		onPartial: (text) => partials.push(text),
		onUtterance: (text) => utterances.push(text),
		onError: (message, fatal) => errors.push({ message, fatal }),
	});
	return { partials, utterances, errors };
}

function setup(patienceMs: number | (() => number) = 2000) {
	const clock = fakeClock();
	const kit = recognizers();
	const speechIn = createSpeechIn({ Recognizer: kit.Recognizer, timers: clock.timers, patienceMs });
	return { clock, kit, speechIn };
}

// ─── Speech in ──────────────────────────────────────────────────────────────

test("speech in: configures a continuous en-US recognizer with interim results", () => {
	const { kit, speechIn } = setup();
	assert.equal(speechIn.supported, true);
	listener(speechIn);
	const r = kit.last();
	assert.equal(r.started, true);
	assert.equal(r.continuous, true);
	assert.equal(r.interimResults, true);
	assert.equal(r.lang, "en-US");
});

test("speech in: the patience timer emits the turn once, after the pause", () => {
	const { clock, kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	kit.last().hear("gradient descent", " follows the slope");
	assert.deepEqual(heard.partials, ["gradient descent follows the slope"]);
	clock.advance(1999);
	assert.deepEqual(heard.utterances, []);
	clock.advance(1);
	assert.deepEqual(heard.utterances, ["gradient descent follows the slope"]);
	assert.equal(kit.last().aborted, true, "the mic closes with the turn");
	clock.advance(60_000);
	kit.last().hear("late words");
	assert.deepEqual(heard.utterances, ["gradient descent follows the slope"], "emits once");
	assert.equal(clock.pending(), 0);
});

test("speech in: every result restarts the patience timer", () => {
	const { clock, kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	const r = kit.last();
	r.hear("so the");
	clock.advance(1500);
	r.hear("so the idea");
	clock.advance(1500);
	r.hear("so the idea is", " that");
	clock.advance(1999);
	assert.deepEqual(heard.utterances, []);
	clock.advance(1);
	assert.deepEqual(heard.utterances, ["so the idea is that"]);
});

test("speech in: patience given as a function is read at every result", () => {
	let patience = 2000;
	const { clock, kit, speechIn } = setup(() => patience);
	const heard = listener(speechIn);
	patience = 3500;
	kit.last().hear("thinking out loud");
	clock.advance(3499);
	assert.deepEqual(heard.utterances, []);
	clock.advance(1);
	assert.deepEqual(heard.utterances, ["thinking out loud"]);
});

test("speech in: finish() emits what was heard now", () => {
	const { clock, kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	kit.last().hear("half an answer");
	speechIn.finish();
	assert.deepEqual(heard.utterances, ["half an answer"]);
	clock.advance(5000);
	assert.deepEqual(heard.utterances, ["half an answer"], "the patience timer no longer fires");
});

test("speech in: empty text never emits", () => {
	const { clock, kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	speechIn.finish();
	kit.last().hear("   ", "");
	clock.advance(10_000);
	speechIn.finish();
	assert.deepEqual(heard.utterances, []);
	assert.equal(kit.last().aborted, false, "still listening");
	kit.last().hear("now something");
	speechIn.finish();
	assert.deepEqual(heard.utterances, ["now something"]);
});

test("speech in: a recognizer that ends early is replaced, keeping the text heard", () => {
	const { clock, kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	const first = kit.last();
	first.hear("the first part");
	first.end();
	assert.equal(kit.instances.length, 2);
	const second = kit.last();
	assert.equal(second.started, true);
	assert.equal(second.continuous, true);
	second.hear("and the rest");
	assert.equal(heard.partials.at(-1), "the first part and the rest");
	clock.advance(2000);
	assert.deepEqual(heard.utterances, ["the first part and the rest"]);
});

test("speech in: the patience timer still fires across a restart", () => {
	const { clock, kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	kit.last().hear("an answer");
	clock.advance(1000);
	kit.last().end();
	clock.advance(1000);
	assert.deepEqual(heard.utterances, ["an answer"]);
});

test("speech in: no-speech and aborted errors are ignored", () => {
	const { clock, kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	const r = kit.last();
	r.fail("no-speech");
	r.fail("aborted");
	assert.deepEqual(heard.errors, []);
	assert.equal(r.aborted, false);
	r.end();
	kit.last().hear("still here");
	clock.advance(2000);
	assert.deepEqual(heard.utterances, ["still here"]);
});

for (const code of ["not-allowed", "service-not-allowed", "audio-capture"]) {
	test(`speech in: ${code} is fatal`, () => {
		const { clock, kit, speechIn } = setup(2000);
		const heard = listener(speechIn);
		const r = kit.last();
		r.hear("some words");
		r.fail(code);
		assert.equal(heard.errors.length, 1);
		assert.equal(heard.errors[0]!.fatal, true);
		assert.ok(heard.errors[0]!.message.length > 0);
		assert.equal(r.aborted, true);
		assert.equal(kit.instances.length, 1, "no restart after a fatal error");
		clock.advance(10_000);
		assert.deepEqual(heard.utterances, []);
	});
}

test("speech in: network errors are retried three times, then reported", () => {
	const { kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	for (let i = 0; i < 3; i++) {
		kit.last().fail("network");
		kit.last().end();
	}
	assert.equal(heard.errors.length, 0);
	assert.equal(kit.instances.length, 4);
	kit.last().fail("network");
	assert.equal(heard.errors.length, 1);
	assert.equal(heard.errors[0]!.fatal, true);
	assert.match(heard.errors[0]!.message, /network/);
	kit.last().end();
	assert.equal(kit.instances.length, 4, "no restart once reported");
});

test("speech in: a result resets the network retry count", () => {
	const { kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	for (let i = 0; i < 3; i++) {
		kit.last().fail("network");
		kit.last().end();
	}
	kit.last().hear("back online");
	for (let i = 0; i < 3; i++) {
		kit.last().fail("network");
		kit.last().end();
	}
	assert.deepEqual(heard.errors, []);
});

test("speech in: cancel() emits nothing and closes the mic", () => {
	const { clock, kit, speechIn } = setup(2000);
	const heard = listener(speechIn);
	const r = kit.last();
	r.hear("never mind");
	speechIn.cancel();
	assert.equal(r.aborted, true);
	clock.advance(10_000);
	speechIn.finish();
	assert.deepEqual(heard.utterances, []);
	assert.deepEqual(heard.errors, []);
	assert.equal(kit.instances.length, 1, "no restart after cancel");
	assert.equal(clock.pending(), 0);
});

test("speech in: a new listen starts a fresh turn", () => {
	const { clock, kit, speechIn } = setup(2000);
	const first = listener(speechIn);
	kit.last().hear("old words");
	const second = listener(speechIn);
	kit.last().hear("new words");
	clock.advance(2000);
	assert.deepEqual(first.utterances, []);
	assert.deepEqual(second.utterances, ["new words"]);
});

test("speech in: without a recognizer, listen reports a fatal error", () => {
	const clock = fakeClock();
	const speechIn = createSpeechIn({ Recognizer: null, timers: clock.timers, patienceMs: 2000 });
	assert.equal(speechIn.supported, false);
	const heard = listener(speechIn);
	assert.equal(heard.errors.length, 1);
	assert.equal(heard.errors[0]!.fatal, true);
	speechIn.finish();
	speechIn.cancel();
	assert.deepEqual(heard.utterances, []);
});

// ─── Speech out ─────────────────────────────────────────────────────────────

function synthesis(voices: VoiceLike[] = []) {
	const spoken: FakeUtterance[] = [];
	let cancels = 0;
	class FakeUtterance implements UtteranceLike {
		text: string;
		lang = "";
		rate = 1;
		volume = 1;
		voice: VoiceLike | null = null;
		onend: (() => void) | null = null;
		onerror: (() => void) | null = null;
		constructor(text: string) { this.text = text; }
	}
	const synth: SynthLike = {
		speak(u) { spoken.push(u as FakeUtterance); },
		cancel() { cancels++; },
		getVoices: () => voices,
	};
	return { synth, Utterance: FakeUtterance, spoken, cancels: () => cancels };
}

const voice = (name: string, lang: string, isDefault = false): VoiceLike => ({ name, lang, default: isDefault });

/** Lets settled promises run their callbacks. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("speech out: one utterance per sentence, in order, at rate 1.05", async () => {
	const clock = fakeClock();
	const kit = synthesis();
	const out = createSpeechOut({ synth: kit.synth, Utterance: kit.Utterance, timers: clock.timers });
	assert.equal(out.supported, true);
	let done = false;
	const speaking = out.speak("Good morning. What does attention compute? Take your time!").then(() => { done = true; });
	assert.deepEqual(kit.spoken.map((u) => u.text), ["Good morning."]);
	kit.spoken[0]!.onend!();
	assert.deepEqual(kit.spoken.map((u) => u.text), ["Good morning.", "What does attention compute?"]);
	kit.spoken[1]!.onerror!();
	assert.deepEqual(kit.spoken.map((u) => u.text), ["Good morning.", "What does attention compute?", "Take your time!"]);
	await flush();
	assert.equal(done, false);
	kit.spoken[2]!.onend!();
	await speaking;
	assert.equal(done, true);
	assert.ok(kit.spoken.every((u) => u.rate === SPEECH_RATE));
	assert.equal(SPEECH_RATE, 1.05);
	assert.equal(clock.pending(), 0, "no watchdog left behind");
});

test("speech out: a repeated end event does not skip a sentence", () => {
	const clock = fakeClock();
	const kit = synthesis();
	const out = createSpeechOut({ synth: kit.synth, Utterance: kit.Utterance, timers: clock.timers });
	void out.speak("One. Two. Three.");
	const first = kit.spoken[0]!;
	const end = first.onend!;
	end();
	end();
	assert.deepEqual(kit.spoken.map((u) => u.text), ["One.", "Two."]);
});

test("speech out: cancel() resolves and stops the queue", async () => {
	const clock = fakeClock();
	const kit = synthesis();
	const out = createSpeechOut({ synth: kit.synth, Utterance: kit.Utterance, timers: clock.timers });
	const speaking = out.speak("First sentence. Second sentence.");
	out.cancel();
	await speaking;
	assert.ok(kit.cancels() >= 1);
	kit.spoken[0]!.onend?.();
	assert.equal(kit.spoken.length, 1, "nothing more is spoken");
	assert.equal(clock.pending(), 0);
});

test("speech out: the watchdog moves past a stuck utterance", async () => {
	const clock = fakeClock();
	const kit = synthesis();
	const out = createSpeechOut({ synth: kit.synth, Utterance: kit.Utterance, timers: clock.timers });
	let done = false;
	const speaking = out.speak("This one never ends. Neither does this.").then(() => { done = true; });
	const first = "This one never ends.";
	assert.equal(utteranceWatchdogMs(first), 4000 + 90 * first.length);
	clock.advance(utteranceWatchdogMs(first) - 1);
	assert.equal(kit.spoken.length, 1);
	clock.advance(1);
	assert.equal(kit.cancels(), 1, "the stuck utterance is cancelled");
	assert.deepEqual(kit.spoken.map((u) => u.text), [first, "Neither does this."]);
	clock.advance(utteranceWatchdogMs("Neither does this."));
	await speaking;
	assert.equal(done, true);
});

test("speech out: a new speak replaces one still playing", async () => {
	const clock = fakeClock();
	const kit = synthesis();
	const out = createSpeechOut({ synth: kit.synth, Utterance: kit.Utterance, timers: clock.timers });
	const old = out.speak("Old reply.");
	const fresh = out.speak("New reply.");
	await old;
	assert.deepEqual(kit.spoken.map((u) => u.text), ["Old reply.", "New reply."]);
	kit.spoken[0]!.onend?.();
	assert.equal(kit.spoken.length, 2);
	kit.spoken[1]!.onend!();
	await fresh;
});

test("speech out: a sentence the browser refuses to build or queue is skipped; speak() still resolves", async () => {
	const clock = fakeClock();
	const kit = synthesis([voice("Samantha", "en-US")]);
	// The browser rejects the voice on the second sentence and the queueing of the third.
	class PickyUtterance implements UtteranceLike {
		lang = "";
		rate = 1;
		volume = 1;
		onend: (() => void) | null = null;
		onerror: (() => void) | null = null;
		#voice: VoiceLike | null = null;
		constructor(readonly text: string) {}
		get voice() { return this.#voice; }
		set voice(v: VoiceLike | null) {
			if (this.text === "Two.") throw new TypeError("Failed to set the 'voice' property");
			this.#voice = v;
		}
	}
	const spoken: PickyUtterance[] = [];
	const synth: SynthLike = {
		speak(u) {
			if ((u as PickyUtterance).text === "Three.") throw new Error("synthesis-failed");
			spoken.push(u as PickyUtterance);
		},
		cancel() {},
		getVoices: () => kit.synth.getVoices(),
	};
	const out = createSpeechOut({ synth, Utterance: PickyUtterance, timers: clock.timers });
	let done = false;
	const speaking = out.speak("One. Two. Three. Four.").then(() => { done = true; });
	assert.deepEqual(spoken.map((u) => u.text), ["One."]);
	spoken[0]!.onend!();
	assert.deepEqual(spoken.map((u) => u.text), ["One.", "Four."], "the two broken sentences are skipped");
	spoken[1]!.onend!();
	await speaking;
	assert.equal(done, true);
	assert.equal(clock.pending(), 0, "no watchdog left behind");

	// Every sentence broken: speak() resolves at once instead of hanging.
	class Broken extends PickyUtterance { constructor(text: string) { super(text); throw new Error("no utterances today"); } }
	await createSpeechOut({ synth, Utterance: Broken, timers: clock.timers }).speak("One. Two.");
	assert.equal(spoken.length, 2);
	assert.equal(clock.pending(), 0);
});

test("speech out: empty text resolves at once", async () => {
	const clock = fakeClock();
	const kit = synthesis();
	const out = createSpeechOut({ synth: kit.synth, Utterance: kit.Utterance, timers: clock.timers });
	await out.speak("   ");
	assert.equal(kit.spoken.length, 0);
});

test("speech out: unsupported resolves at once", async () => {
	const clock = fakeClock();
	const out = createSpeechOut({ synth: null, Utterance: null, timers: clock.timers });
	assert.equal(out.supported, false);
	out.prime();
	await out.speak("Nobody hears this. Or this.");
	out.cancel();
	assert.equal(clock.pending(), 0);
});

test("speech out: prime speaks a silent utterance", () => {
	const clock = fakeClock();
	const kit = synthesis();
	const out = createSpeechOut({ synth: kit.synth, Utterance: kit.Utterance, timers: clock.timers });
	out.prime();
	assert.equal(kit.spoken.length, 1);
	assert.equal(kit.spoken[0]!.volume, 0);
	assert.equal(kit.spoken[0]!.text, "");
});

test("speech out: utterances use the picked voice and its language", () => {
	const clock = fakeClock();
	const ava = voice("Ava (Premium)", "en-US");
	const kit = synthesis([voice("Alex", "en-US", true), ava]);
	const out = createSpeechOut({ synth: kit.synth, Utterance: kit.Utterance, timers: clock.timers });
	void out.speak("Hello.");
	assert.equal(kit.spoken[0]!.voice, ava);
	assert.equal(kit.spoken[0]!.lang, "en-US");
	const plain = synthesis([]);
	void createSpeechOut({ synth: plain.synth, Utterance: plain.Utterance, timers: clock.timers }).speak("Hello.");
	assert.equal(plain.spoken[0]!.voice, null);
	assert.equal(plain.spoken[0]!.lang, "en-US");
});

test("voice ranking: Premium/Enhanced English, Google US English, Samantha, default en-US, any English", () => {
	const alex = voice("Alex", "en-US", true);
	const daniel = voice("Daniel", "en-GB");
	const samantha = voice("Samantha", "en-US");
	const google = voice("Google US English", "en-US");
	const zoe = voice("Zoe (Enhanced)", "en-US");
	const amelie = voice("Amélie (Premium)", "fr-CA");
	const thomas = voice("Thomas", "fr-FR", true);
	assert.equal(pickVoice([alex, samantha, google, zoe, daniel]), zoe);
	assert.equal(pickVoice([amelie, alex, google]), google, "a Premium voice must be English");
	assert.equal(pickVoice([alex, samantha, google]), google);
	assert.equal(pickVoice([daniel, alex, samantha]), samantha);
	assert.equal(pickVoice([daniel, alex]), alex);
	assert.equal(pickVoice([thomas, daniel]), daniel);
	assert.equal(pickVoice([thomas, voice("Karen", "en_AU")])?.name, "Karen", "Android-style language tags count as English");
	assert.equal(pickVoice([thomas, amelie]), null);
	assert.equal(pickVoice([]), null);
});
