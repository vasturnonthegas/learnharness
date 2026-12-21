"use client";

/**
 * The built-in teacher's conversation loop (PLAN.md section 5): browser
 * speech in → POST /api/quiz/teacher/turn → browser speech out.
 *
 *   start      → "connecting" → turn(text: null) → say
 *   say        → "speaking" → speechOut.speak() → 250 ms → listen   (or hang up when the turn said ended)
 *   listen     → "listening" → live caption from onPartial → onUtterance(text) → turn
 *   turn(text) → "thinking" → POST /api/quiz/teacher/turn → onRecorded for each result → say
 *
 * Half-duplex on purpose: the mic is closed while the teacher speaks, because
 * the browser's echo cancellation does not cover speechSynthesis and the
 * teacher would hear itself. The driver holds the spoken history and sends it
 * with every turn; the server is stateless.
 *
 * Speech in, speech out, the turn request and the timers are injected, so
 * the loop is unit-tested with fakes (tests/teacher-driver.test.ts).
 */
import { failureText, isVerdict, type BuiltinTeacherGrant, type QuizVerdict, type TeacherTurnMessage, type TeacherTurnRequest, type TeacherTurnResult } from "@/src/core";
import { postJson, type TeacherDriver, type TeacherDriverEvents, type TeacherDriverFactory, type TeacherPhase } from "./teacher-driver";
import { browserSpeechIn, browserSpeechOut, browserTimers, type SpeechIn, type SpeechOut, type TeacherTimers } from "./teacher-speech";

export interface BuiltinTeacherDeps {
	speechIn: SpeechIn;
	speechOut: SpeechOut;
	postTurn(request: TeacherTurnRequest): Promise<TeacherTurnResult>;
	timers: TeacherTimers;
}

/** Quiet time after the teacher stops speaking before the mic opens. */
export const LISTEN_GAP_MS = 250;
/** Listening this long with nothing heard hangs up, so a forgotten tab does not keep the mic open. */
export const IDLE_HANG_UP_MS = 3 * 60_000;

export const NO_RECOGNITION_NOTICE = "This browser can't hear you: speech recognition needs Chrome, Edge or Safari. Type your answers; the teacher still speaks.";
export const NO_SYNTHESIS_NOTICE = "This browser can't speak, so the teacher's replies appear as text only.";
export const IDLE_NOTICE = "Hung up after 3 minutes without hearing anything.";

/** A turn answer as the server sends it. Every field the loop and the page read is checked:
 * a string that is not a boolean in `ended` would hang up, a verdict that is not one would not render. */
function isTurnResult(value: unknown): value is TeacherTurnResult {
	if (!value || typeof value !== "object") return false;
	const { say, recorded, ended } = value as Record<string, unknown>;
	return typeof say === "string" && typeof ended === "boolean" && Array.isArray(recorded) && recorded.every((entry) => {
		if (!entry || typeof entry !== "object") return false;
		const r = entry as Record<string, unknown>;
		return typeof r.itemId === "string"
			&& isVerdict(r.verdict)
			&& typeof r.due === "number" && Number.isFinite(r.due)
			&& typeof r.scheduledDays === "number" && Number.isFinite(r.scheduledDays)
			&& typeof r.reps === "number" && Number.isFinite(r.reps);
	});
}

const FORBIDDEN_VERDICT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Runs one built-in session with the given speech, transport and timers. */
export function runBuiltinTeacher(grant: BuiltinTeacherGrant, events: TeacherDriverEvents, deps: BuiltinTeacherDeps): TeacherDriver {
	const { speechIn, speechOut, postTurn, timers } = deps;
	const queue = grant.queue.map((q) => q.id);
	const history: TeacherTurnMessage[] = [];
	const recordedVerdicts: Record<string, QuizVerdict> = Object.create(null);
	let phase: TeacherPhase | null = null;
	let stopped = false;
	/** The last turn called end_session: hang up once its reply is spoken. */
	let closing = false;
	/** False with no recognizer or after a fatal mic error: typed turns only. */
	let micOpen = speechIn.supported;
	/** Bumped whenever speaking or listening is cut short, so stale continuations stand down. */
	let step = 0;
	let lineCount = 0;
	let gapTimer: unknown = null;
	let idleTimer: unknown = null;

	const lineId = () => `line-${++lineCount}`;

	function setPhase(next: TeacherPhase) {
		if (phase === next) return;
		phase = next;
		events.onPhase(next);
	}

	function clearGap() {
		if (gapTimer !== null) timers.clearTimeout(gapTimer);
		gapTimer = null;
	}

	function clearIdle() {
		if (idleTimer !== null) timers.clearTimeout(idleTimer);
		idleTimer = null;
	}

	async function turn(text: string | null) {
		setPhase(text === null ? "connecting" : "thinking");
		let result: TeacherTurnResult;
		try {
			const request: TeacherTurnRequest & { recordedVerdicts?: Record<string, QuizVerdict> } = {
				startedAt: grant.startedAt,
				queue,
				topic: grant.topic,
				history: [...history],
				text,
				...(Object.keys(recordedVerdicts).length > 0 ? { recordedVerdicts: { ...recordedVerdicts } } : {}),
			};
			result = await postTurn(request);
			// A 2xx answer that is not a turn (a proxy's page, a server from another version) is a failed turn too.
			if (!isTurnResult(result)) throw new Error("the server's answer was not a teacher turn");
		} catch (err) {
			if (stopped) return;
			// failureText never throws: a rejection that cannot be printed must still end in a notice and a return to listening.
			events.onError(`Couldn't reach the teacher: ${failureText(err)}`);
			listen();
			return;
		}
		// Recorded results are written on the server: report them even after a hang-up.
		for (const recorded of result.recorded) {
			if (!FORBIDDEN_VERDICT_KEYS.has(recorded.itemId)) recordedVerdicts[recorded.itemId] = recorded.verdict;
			events.onRecorded(recorded);
		}
		if (stopped) return;
		if (text !== null) history.push({ role: "learner", text });
		const say = result.say.trim();
		if (say) {
			history.push({ role: "teacher", text: say });
			events.onLine({ id: lineId(), role: "teacher", text: say, final: true });
		}
		closing = result.ended;
		await speak(say);
	}

	async function speak(say: string) {
		const mine = ++step;
		setPhase("speaking");
		await speechOut.speak(say);
		if (stopped || mine !== step) return;
		if (closing) {
			await stop();
			return;
		}
		gapTimer = timers.setTimeout(() => {
			gapTimer = null;
			if (!stopped && mine === step) listen();
		}, LISTEN_GAP_MS);
	}

	function listen() {
		if (stopped) return;
		step++;
		clearIdle();
		setPhase("listening");
		if (!micOpen) return;
		const id = lineId();
		const mine = step;
		const live = () => !stopped && mine === step;
		idleTimer = timers.setTimeout(() => {
			idleTimer = null;
			if (!live()) return;
			events.onError(IDLE_NOTICE);
			void stop();
		}, IDLE_HANG_UP_MS);
		speechIn.listen({
			onPartial(text) {
				if (!live() || !text) return;
				clearIdle();
				events.onLine({ id, role: "you", text, final: false });
			},
			onUtterance(text) {
				if (!live()) return;
				clearIdle();
				events.onLine({ id, role: "you", text, final: true });
				void turn(text);
			},
			onError(message, fatal) {
				if (!live()) return;
				if (!fatal) {
					events.onError(message);
					return;
				}
				micOpen = false;
				clearIdle();
				events.onError(`${message} Type your answers; the teacher still speaks.`);
			},
		});
	}

	async function stop() {
		if (stopped) return;
		stopped = true;
		step++;
		clearGap();
		clearIdle();
		speechIn.cancel();
		speechOut.cancel();
		setPhase("ended");
	}

	const driver: TeacherDriver = {
		capabilities: { interrupt: true, finishUtterance: speechIn.supported, text: true },
		stop,
		interrupt() {
			if (stopped || phase !== "speaking") return;
			// Cutting off the goodbye ends the call; there is nothing left to answer.
			if (closing) {
				void stop();
				return;
			}
			step++;
			clearGap();
			speechOut.cancel();
			listen();
		},
		finishUtterance() {
			if (!stopped && phase === "listening" && micOpen) speechIn.finish();
		},
		sendText(text) {
			const said = text.trim();
			if (!said || stopped || closing || (phase !== "speaking" && phase !== "listening")) return false;
			step++;
			clearGap();
			clearIdle();
			if (phase === "speaking") speechOut.cancel();
			else speechIn.cancel();
			events.onLine({ id: lineId(), role: "you", text: said, final: true });
			void turn(said);
			return true;
		},
	};

	if (!speechIn.supported) events.onError(NO_RECOGNITION_NOTICE);
	if (!speechOut.supported) events.onError(NO_SYNTHESIS_NOTICE);
	void turn(null);
	return driver;
}

export const startBuiltinTeacher: TeacherDriverFactory = async (grant, events, options) => {
	if (grant.provider !== "builtin") throw new Error(`The built-in teacher cannot run a ${grant.provider} session.`);
	return runBuiltinTeacher(grant, events, {
		// Read at every pause, so changing "Pause before I answer" applies mid-session.
		speechIn: browserSpeechIn(() => options.patienceMs),
		speechOut: browserSpeechOut(),
		postTurn: (request) => postJson<TeacherTurnResult>("/api/quiz/teacher/turn", request),
		timers: browserTimers,
	});
};
