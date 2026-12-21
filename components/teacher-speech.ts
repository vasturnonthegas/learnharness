"use client";

/**
 * Browser speech for the built-in teacher (PLAN.md section 5): the Web Speech
 * API's recognizer for the learner's turns and speechSynthesis for the
 * teacher's replies.
 *
 * The recognizer class, the speechSynthesis object and the timers are
 * parameters, so every rule here is unit-tested without a browser
 * (tests/teacher-speech.test.ts). Nothing touches window, document or
 * navigator at import time; `browserSpeechIn` / `browserSpeechOut` bind the
 * real objects when called.
 */
import { splitSentences } from "@/src/core";

// ─── Shared ─────────────────────────────────────────────────────────────────

/** setTimeout / clearTimeout, injectable so tests drive a fake clock. */
export interface TeacherTimers {
	setTimeout(callback: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

export const browserTimers: TeacherTimers = {
	setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
	clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const oneLine = (...parts: string[]) => parts.join(" ").replace(/\s+/g, " ").trim();

// ─── Speech in ──────────────────────────────────────────────────────────────

export interface SpeechIn {
	readonly supported: boolean;
	/** Capture one learner turn. onUtterance fires once, with non-empty text. */
	listen(handlers: { onPartial(text: string): void; onUtterance(text: string): void; onError(message: string, fatal: boolean): void }): void;
	/** Emit what has been heard so far, now. */
	finish(): void;
	/** Stop without emitting. */
	cancel(): void;
}

type SpeechInHandlers = Parameters<SpeechIn["listen"]>[0];

/** The part of SpeechRecognition / webkitSpeechRecognition used here. */
export interface RecognizerLike {
	lang: string;
	continuous: boolean;
	interimResults: boolean;
	onresult: ((event: { readonly results: ArrayLike<ArrayLike<{ readonly transcript: string }>> }) => void) | null;
	onerror: ((event: { readonly error: string }) => void) | null;
	onend: (() => void) | null;
	start(): void;
	stop(): void;
	abort(): void;
}
export type RecognizerClass = new () => RecognizerLike;

export interface SpeechInDeps {
	/** The recognizer class, or null where the browser has none. */
	Recognizer: RecognizerClass | null;
	timers: TeacherTimers;
	/** How long a pause ends the learner's turn. A function is read at every
	 * result, so a change made mid-session applies from the next pause. */
	patienceMs: number | (() => number);
	lang?: string;
}

/** Errors the recognizer raises in normal use (silence, our own abort). */
const IGNORED_ERRORS = new Set(["no-speech", "aborted"]);
const NETWORK_RETRIES = 3;

function recognitionError(code: string): string {
	switch (code) {
		case "not-allowed": return "Microphone access was denied.";
		case "service-not-allowed": return "Speech recognition is turned off in this browser.";
		case "audio-capture": return "No microphone was found.";
		case "network": return "Speech recognition lost its network connection.";
		default: return `Speech recognition stopped working (${code}).`;
	}
}

/** Everything one recognizer has heard, final and interim, as one line. */
function transcriptOf(results: ArrayLike<ArrayLike<{ readonly transcript: string }>>): string {
	const parts: string[] = [];
	for (let i = 0; i < results.length; i++) parts.push(results[i]?.[0]?.transcript ?? "");
	return oneLine(...parts);
}

/**
 * Patience, not the recognizer, ends the turn: every result restarts a
 * `patienceMs` timer, and when it fires with text the turn is emitted. A
 * recognizer that ends on its own (Chrome does after silence or a network
 * blip) is replaced, keeping the text already heard.
 */
export function createSpeechIn(deps: SpeechInDeps): SpeechIn {
	const { Recognizer, timers } = deps;
	const patience = typeof deps.patienceMs === "function" ? deps.patienceMs : () => deps.patienceMs as number;
	let handlers: SpeechInHandlers | null = null;
	let recognizer: RecognizerLike | null = null;
	/** Text from this turn's recognizers that already ended. */
	let heard = "";
	/** Text from the live recognizer. */
	let current = "";
	let timer: unknown = null;
	let networkErrors = 0;

	const text = () => oneLine(heard, current);

	function clearTimer() {
		if (timer !== null) timers.clearTimeout(timer);
		timer = null;
	}

	/** Stop listening and forget the turn; returns the handlers that were listening. */
	function end(): SpeechInHandlers | null {
		const was = handlers;
		handlers = null;
		clearTimer();
		const r = recognizer;
		recognizer = null;
		if (r) {
			// Detach first: an aborted recognizer still fires error and end.
			r.onresult = null;
			r.onerror = null;
			r.onend = null;
			try { r.abort(); } catch { /* already stopped */ }
		}
		heard = "";
		current = "";
		return was;
	}

	function emit() {
		const t = text();
		if (!handlers || !t) return;
		end()?.onUtterance(t);
	}

	function fail(message: string) {
		end()?.onError(message, true);
	}

	function startRecognizer() {
		if (!Recognizer || !handlers) return;
		let r: RecognizerLike;
		try {
			r = new Recognizer();
		} catch {
			fail("Speech recognition could not start.");
			return;
		}
		r.lang = deps.lang ?? "en-US";
		r.continuous = true;
		r.interimResults = true;
		r.onresult = (event) => {
			if (recognizer !== r || !handlers) return;
			networkErrors = 0;
			current = transcriptOf(event.results);
			handlers.onPartial(text());
			clearTimer();
			timer = timers.setTimeout(() => { timer = null; emit(); }, patience());
		};
		r.onerror = (event) => {
			if (recognizer !== r || !handlers) return;
			if (IGNORED_ERRORS.has(event.error)) return;
			// A network blip: the recognizer ends next and onend starts a new one.
			if (event.error === "network" && ++networkErrors <= NETWORK_RETRIES) return;
			fail(recognitionError(event.error));
		};
		r.onend = () => {
			if (recognizer !== r || !handlers) return;
			heard = text();
			current = "";
			recognizer = null;
			startRecognizer();
		};
		recognizer = r;
		try {
			r.start();
		} catch {
			if (recognizer === r) fail("Speech recognition could not start.");
		}
	}

	return {
		supported: Recognizer !== null,
		listen(next) {
			end();
			if (!Recognizer) {
				next.onError("This browser has no speech recognition.", true);
				return;
			}
			handlers = next;
			networkErrors = 0;
			startRecognizer();
		},
		finish: emit,
		cancel() { end(); },
	};
}

function browserRecognizer(): RecognizerClass | null {
	if (typeof window === "undefined") return null;
	// Electron exposes webkitSpeechRecognition, but it has no speech service
	// behind it: every start fails with a network error.
	if (typeof navigator !== "undefined" && navigator.userAgent.includes("Electron")) return null;
	const w = window as unknown as { SpeechRecognition?: RecognizerClass; webkitSpeechRecognition?: RecognizerClass };
	return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Speech in through the browser's own recognizer (Chrome, Edge, Safari). */
export function browserSpeechIn(patienceMs: number | (() => number)): SpeechIn {
	return createSpeechIn({ Recognizer: browserRecognizer(), timers: browserTimers, patienceMs });
}

// ─── Speech out ─────────────────────────────────────────────────────────────

export interface SpeechOut {
	readonly supported: boolean;
	/** Call inside the click that starts the session (unlocks audio on iOS / Safari). */
	prime(): void;
	/** Resolves when finished or cancelled. Never rejects, never hangs. */
	speak(text: string): Promise<void>;
	cancel(): void;
}

/** The parts of SpeechSynthesisVoice, SpeechSynthesisUtterance and speechSynthesis used here. */
export interface VoiceLike {
	readonly name: string;
	readonly lang: string;
	readonly default: boolean;
}
export interface UtteranceLike {
	lang: string;
	rate: number;
	volume: number;
	voice: VoiceLike | null;
	onend: (() => void) | null;
	onerror: (() => void) | null;
}
export interface SynthLike {
	speak(utterance: UtteranceLike): void;
	cancel(): void;
	getVoices(): readonly VoiceLike[];
}
export type UtteranceClass = new (text: string) => UtteranceLike;

export interface SpeechOutDeps {
	/** speechSynthesis, or null where the browser has none. */
	synth: SynthLike | null;
	Utterance: UtteranceClass | null;
	timers: TeacherTimers;
}

export const SPEECH_RATE = 1.05;

/** How long one utterance may take before the watchdog moves on. */
export function utteranceWatchdogMs(text: string): number {
	return 4_000 + 90 * text.length;
}

const isEnglish = (voice: VoiceLike) => /^en(?:[-_]|$)/i.test(voice.lang);

/** The first match of: an English "Premium" or "Enhanced" voice; "Google US
 * English"; "Samantha"; the default en-US voice; any English voice. */
export function pickVoice(voices: readonly VoiceLike[]): VoiceLike | null {
	const english = voices.filter(isEnglish);
	return english.find((v) => /premium|enhanced/i.test(v.name))
		?? voices.find((v) => v.name === "Google US English")
		?? voices.find((v) => v.name === "Samantha")
		?? voices.find((v) => v.default && /^en[-_]us$/i.test(v.lang))
		?? english[0]
		?? null;
}

interface SpeakJob {
	done: boolean;
	resolve(): void;
	timer: unknown;
	utterance: UtteranceLike | null;
}

/** One utterance per sentence (Chrome cuts off long utterances), each under
 * a watchdog so a lost `onend` cannot freeze the conversation. */
export function createSpeechOut(deps: SpeechOutDeps): SpeechOut {
	const { synth, Utterance, timers } = deps;
	let job: SpeakJob | null = null;

	function release(j: SpeakJob) {
		if (j.timer !== null) timers.clearTimeout(j.timer);
		j.timer = null;
		if (j.utterance) {
			j.utterance.onend = null;
			j.utterance.onerror = null;
		}
		j.utterance = null;
	}

	/** End the job in progress, if any, and resolve its promise. */
	function stopJob(silence: boolean) {
		const j = job;
		job = null;
		if (j) {
			j.done = true;
			release(j);
		}
		if (silence && synth) {
			try { synth.cancel(); } catch { /* nothing to cancel */ }
		}
		j?.resolve();
	}

	return {
		supported: synth !== null && Utterance !== null,
		prime() {
			if (!synth || !Utterance) return;
			try {
				const u = new Utterance("");
				u.volume = 0;
				synth.speak(u);
				synth.getVoices(); // starts Chrome's asynchronous voice load
			} catch { /* priming is best effort */ }
		},
		speak(text) {
			stopJob(job !== null);
			const sentences = splitSentences(text);
			if (!synth || !Utterance || sentences.length === 0) return Promise.resolve();
			return new Promise<void>((resolve) => {
				const j: SpeakJob = { done: false, resolve, timer: null, utterance: null };
				job = j;
				const say = (index: number) => {
					if (j.done) return;
					release(j);
					const sentence = sentences[index];
					if (sentence === undefined) {
						j.done = true;
						if (job === j) job = null;
						resolve();
						return;
					}
					let settled = false;
					const next = () => {
						if (settled) return;
						settled = true;
						say(index + 1);
					};
					// Anything the browser throws while building or queueing the
					// utterance skips that sentence: speak() never rejects.
					try {
						const u = new Utterance(sentence);
						u.rate = SPEECH_RATE;
						const voice = pickVoice(synth.getVoices());
						u.lang = voice?.lang ?? "en-US";
						if (voice) u.voice = voice;
						u.onend = next;
						u.onerror = next;
						j.utterance = u;
						j.timer = timers.setTimeout(() => {
							j.timer = null;
							u.onend = null;
							u.onerror = null;
							try { synth.cancel(); } catch { /* already silent */ }
							next();
						}, utteranceWatchdogMs(sentence));
						synth.speak(u);
					} catch {
						next();
					}
				};
				say(0);
			});
		},
		cancel() { stopJob(true); },
	};
}

/** Speech out through the browser's speechSynthesis. */
export function browserSpeechOut(): SpeechOut {
	const hasSynth = typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
	return createSpeechOut({
		synth: hasSynth ? window.speechSynthesis as unknown as SynthLike : null,
		Utterance: hasSynth ? SpeechSynthesisUtterance as unknown as UtteranceClass : null,
		timers: browserTimers,
	});
}

/** Unlock speech synthesis. Call it in the click that starts a session,
 * before the first await, or Safari and iOS stay silent. */
export function primeTeacherAudio(): void {
	browserSpeechOut().prime();
}
