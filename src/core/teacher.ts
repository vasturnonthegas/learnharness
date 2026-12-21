/**
 * Live AI teacher — the pure core every provider shares.
 *
 * A teacher session is one spoken conversation over a quiz queue. Providers
 * (Inkling Interaction, an ElevenLabs agent, the built-in browser-speech
 * loop) differ only in transport: they get the same prompt and tools, and
 * every record_answer call ends in the one server executor
 * (src/server/teacher.ts), which writes FSRS progress.
 *
 * Pure and browser-safe: the shell imports the types and speech helpers.
 */
import { isVerdict } from "./quiz.ts";
import type { QueuedItem, QuizVerdict } from "./quiz.ts";

export type TeacherProviderId = "inkling" | "elevenlabs" | "builtin";

/** Preference order when no provider is forced. */
export const TEACHER_PROVIDER_ORDER: readonly TeacherProviderId[] = ["inkling", "elevenlabs", "builtin"];

export interface TeacherProviderStatus {
	id: TeacherProviderId;
	label: string;
	ready: boolean;
	/** Why it cannot run, when !ready. Shown in the UI. */
	reason?: string;
	/** What runs, in one line. Shown in the UI. */
	detail?: string;
}

export interface TeacherOverview {
	/** The provider a new session would use, or null when none is ready. */
	active: TeacherProviderId | null;
	providers: TeacherProviderStatus[];
}

export interface TeacherQueueEntry {
	id: string;
	question: string;
	kind: "review" | "new";
}

interface TeacherGrantBase {
	provider: TeacherProviderId;
	/** Server clock at session start (ms). Echoed on every turn and tool call; one verdict per item per session. */
	startedAt: number;
	topic: string;
	queue: TeacherQueueEntry[];
}
export interface BuiltinTeacherGrant extends TeacherGrantBase { provider: "builtin"; model: string }
export interface ElevenLabsTeacherGrant extends TeacherGrantBase { provider: "elevenlabs"; conversationToken: string; prompt: string; firstMessage: string }
/** Placeholder: gains the session fields once the Interaction API documents them. */
export interface InklingTeacherGrant extends TeacherGrantBase { provider: "inkling" }
export type TeacherGrant = BuiltinTeacherGrant | ElevenLabsTeacherGrant | InklingTeacherGrant;

export type TeacherToolName = "record_answer" | "end_session";
export interface TeacherToolSpec {
	name: TeacherToolName;
	description: string;
	/** JSON Schema for the arguments. */
	parameters: Record<string, unknown>;
}
export const TEACHER_TOOLS: readonly TeacherToolSpec[] = [
	{
		name: "record_answer",
		description: "Record the learner's result for one item into his spaced-repetition schedule. Call it exactly once per item, right after grading and before you say anything else.",
		parameters: {
			type: "object",
			properties: {
				item_id: { type: "string", description: "The item_id of the question just answered, exactly as listed in your instructions." },
				verdict: { type: "string", enum: ["correct", "partial", "wrong"] },
			},
			required: ["item_id", "verdict"],
		},
	},
	{
		name: "end_session",
		description: "End the spoken session. Call it before your closing recap and goodbye, once every item is recorded or as soon as the learner wants to stop.",
		parameters: { type: "object", properties: {} },
	},
];

export interface TeacherRecorded {
	itemId: string;
	verdict: QuizVerdict;
	due: number;
	scheduledDays: number;
	reps: number;
	rubricMatch?: { matchedPointIds: string[]; missingPointIds: string[]; coverageRatio: number };
}

/** POST /api/quiz/teacher/tool */
export interface TeacherToolRequest {
	startedAt: number;
	/** The session's item ids, in order. */
	queue: string[];
	name: string;
	args: unknown;
	/** The provider also has end_session (changes the last-item hint). Default false. */
	canEndSession?: boolean;
}
export interface TeacherToolResult {
	ok: boolean;
	/** Text handed back to the model. */
	message: string;
	recorded?: TeacherRecorded;
	ended?: boolean;
}

/** POST /api/quiz/teacher/turn (built-in provider) */
export interface TeacherTurnMessage { role: "teacher" | "learner"; text: string }
export interface TeacherTurnRequest {
	startedAt: number;
	queue: string[];
	topic: string;
	/** What was spoken so far, oldest first. */
	history: TeacherTurnMessage[];
	/** What the learner just said; null opens the session. */
	text: string | null;
	recordedVerdicts?: Record<string, QuizVerdict>;
}
export interface TeacherTurnResult {
	say: string;
	recorded: TeacherRecorded[];
	/** The teacher called end_session: hang up after speaking `say`. */
	ended: boolean;
	/** Every queue item has a verdict from this session. */
	complete: boolean;
}

export const TEACHER_OPENING_CUE: string = "(The call just connected. Greet him briefly and ask the first item.)";

/** The system prompt for every provider. The session-state block comes last
 * so the long static part stays cacheable across turns. */
export function teacherPrompt(queue: QueuedItem[], topic: string, opts: { canEndSession: boolean; status?: Record<string, QuizVerdict> }): string {
	const items = queue.map((q, i) => [
		`${i + 1}. item_id: ${q.id}${q.kind === "review" ? " (review)" : ""}`,
		`   Question: ${q.question}`,
		`   Reference answer: ${q.answer}`,
		...(q.explanation ? [`   Why: ${q.explanation}`] : []),
		...(q.rubricPoints?.length ? [`   Key points: ${q.rubricPoints.map((p) => p.label).join("; ")}`] : []),
	].join("\n"));
	const state = queue.map((q) => {
		// Own keys only: an id spelled like an Object.prototype member ("constructor") has no verdict.
		const verdict = opts.status && Object.hasOwn(opts.status, q.id) ? opts.status[q.id] : undefined;
		return `- ${q.id}: ${verdict ? `recorded as ${verdict}` : "not yet recorded"}`;
	});
	return [
		"You are Taj's teacher, talking with him out loud. Everything you write is spoken by a text-to-speech voice, so write plain spoken sentences: no markdown, no lists, no symbols, no emoji. Never say item ids, numbering, or the words \"reference answer\", and never mention grading, recording, tools or the app.",
		"Taj learns best by talking ideas through, so your job is to get him explaining, not to lecture. Be warm, brisk and direct. Keep every turn to one to three short sentences and end with a question or a clear handover, then stop and listen.",
		"",
		`Today's material: ${topic}.`,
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
		opts.canEndSession
			? "Ending the session: when the session state shows every item recorded, or when he says he wants to stop, call end_session first. After it returns, say one sentence on what to revisit and a short goodbye, and nothing else."
			: "Ending the session: when every item is recorded, or when he says he wants to stop, say one sentence on what to revisit and a short goodbye, and nothing else.",
		"",
		"Items:",
		...items,
		"",
		"Session state (authoritative; maintained by the app):",
		...state,
	].join("\n");
}

/** Validate record_answer arguments: an object, or its JSON text (some
 * providers deliver tool arguments as a string). */
export function parseRecordArgs(args: unknown): { itemId: string; verdict: QuizVerdict } | { error: string } {
	let value = args;
	if (typeof value === "string") {
		try {
			value = JSON.parse(value);
		} catch {
			value = null;
		}
	}
	const a = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
	const itemId = typeof a.item_id === "string" ? a.item_id.trim() : "";
	if (!itemId) return { error: "item_id is required" };
	const verdict = typeof a.verdict === "string" ? a.verdict.toLowerCase().trim() : "";
	if (!isVerdict(verdict)) return { error: "verdict must be correct, partial or wrong" };
	return { itemId, verdict };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A heading or list marker at the start of a line: "# ", "##", "- ", "+ ", "• " (a "* " bullet loses its star with the other markers). */
const LINE_MARKER = /^ ?(?:#+ ?|[-+•](?: |$))/gm;

function sanitizeSpeechOnce(text: string, ids: readonly string[]): string {
	let t = text;
	for (const id of ids) t = t.replace(new RegExp(`${escapeRegExp(id)}(?!\\d)`, "g"), "");
	t = t
		.replace(/[*_`]/g, "")
		.replace(/[\w-]+#\d+/g, "")
		// Spaces and tabs first, so every line starts with at most one space.
		.replace(/[^\S\n]+/g, " ");
	// Stacked markers ("- # Title") come off one layer at a time.
	for (let stripped = t.replace(LINE_MARKER, ""); stripped !== t; stripped = t.replace(LINE_MARKER, "")) t = stripped;
	return t.replace(/\s+/g, " ").trim();
}

/** Make model text safe to speak: no markdown markers, no item ids, one line.
 * Runs to a fixed point, so sanitizing twice changes nothing more. */
export function sanitizeSpeech(text: string, itemIds: readonly string[] = []): string {
	// Longest first, and never a prefix of a longer id ("set#1" inside "set#12").
	const ids = [...itemIds].filter(Boolean).sort((a, b) => b.length - a.length);
	let t = text;
	// Every pass that changes the text shortens it once whitespace is normalized, so this ends.
	for (let next = sanitizeSpeechOnce(t, ids); next !== t; next = sanitizeSpeechOnce(t, ids)) t = next;
	return t;
}

/** What a thrown or rejected value says about itself, for an error message or a
 * notice. It can be anything (null, a string, an object that cannot be read or
 * printed), so nothing about it is assumed: an Error gives its message, anything
 * else its string form, and a value that cannot be printed "unknown error". */
export function failureText(err: unknown): string {
	try {
		return String(err instanceof Error ? err.message : err);
	} catch {
		return "unknown error";
	}
}

/** Sentence-sized pieces for speech synthesis: split after . ! ? that are
 * followed by whitespace, keeping the punctuation. */
export function splitSentences(text: string): string[] {
	const out: string[] = [];
	let start = 0;
	for (const m of text.matchAll(/[.!?]\s+/g)) {
		out.push(text.slice(start, m.index + 1));
		start = m.index + m[0].length;
	}
	out.push(text.slice(start));
	return out.map((s) => s.trim()).filter(Boolean);
}
