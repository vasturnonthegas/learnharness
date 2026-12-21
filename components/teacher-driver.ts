/**
 * The live teacher's client driver (PLAN.md section 4.5): one interface over
 * every provider. The UI (components/live-teacher.tsx) talks only to this;
 * each provider's module is loaded on demand when a session starts.
 *
 *   builtin     browser speech in → POST /api/quiz/teacher/turn → browser speech out
 *   elevenlabs  WebRTC straight to ElevenLabs; record_answer → POST /api/quiz/teacher/tool
 *   inkling     placeholder until the Interaction API is public
 */
import type { TeacherGrant, TeacherRecorded } from "@/src/core";

export type TeacherPhase = "connecting" | "speaking" | "listening" | "thinking" | "ended";

export interface TeacherLine {
	id: string;
	role: "teacher" | "you";
	text: string;
	/** false while the learner is still talking (live caption); the same id is re-sent as it grows. */
	final: boolean;
}

export interface TeacherDriverEvents {
	onPhase(phase: TeacherPhase): void;
	onLine(line: TeacherLine): void;
	onRecorded(result: TeacherRecorded): void;
	/** A notice. The session goes on unless the phase becomes "ended". */
	onError(message: string): void;
}

export interface TeacherDriverOptions {
	/** How long a pause ends the learner's turn (built-in provider). */
	patienceMs: number;
}

export interface TeacherDriver {
	readonly capabilities: { interrupt: boolean; finishUtterance: boolean; text: boolean };
	/** Hang up: stop audio both ways and release the mic. Idempotent. */
	stop(): Promise<void>;
	/** Stop the teacher mid-sentence and listen. */
	interrupt(): void;
	/** Take what the learner has said so far as the whole turn, now. */
	finishUtterance(): void;
	/** Send a typed turn. False when the provider cannot take text or is busy. */
	sendText(text: string): boolean;
}

export type TeacherDriverFactory = (grant: TeacherGrant, events: TeacherDriverEvents, options: TeacherDriverOptions) => Promise<TeacherDriver>;

/** Loads the driver for grant.provider on demand and starts it. */
export async function startTeacherDriver(grant: TeacherGrant, events: TeacherDriverEvents, options: TeacherDriverOptions): Promise<TeacherDriver> {
	const start: TeacherDriverFactory = grant.provider === "builtin"
		? (await import("./teacher-driver-builtin")).startBuiltinTeacher
		: grant.provider === "elevenlabs"
			? (await import("./teacher-driver-elevenlabs")).startElevenLabsTeacher
			: (await import("./teacher-driver-inkling")).startInklingTeacher;
	return start(grant, events, options);
}

/** POST JSON to a quiz route. A failed response's `error` becomes the thrown
 * message, as with the quiz page's `api()` helper. */
export async function postJson<T>(path: string, body: unknown, request: typeof fetch = fetch): Promise<T> {
	const res = await request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
	const data: unknown = await res.json().catch(() => ({}));
	if (!res.ok) {
		// The server's own words when it sent some; any other failure body (null, a list, an error that is not text) gets the plain line.
		const error = data && typeof data === "object" ? (data as { error?: unknown }).error : undefined;
		throw new Error(typeof error === "string" && error ? error : `${path} failed (${res.status})`);
	}
	return data as T;
}
