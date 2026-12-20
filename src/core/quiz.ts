/**
 * Quiz teacher — the pure core.
 *
 * A quiz SET is a batch of free-recall questions generated once from one
 * source document bundle (an HF Daily digest day, a pasted article, …).
 * PROGRESS is one FSRS schedule per question, shared across sets. A
 * SESSION is an ordered queue: due reviews first, then unseen questions.
 *
 * Everything here is deterministic and IO-free; fetching, model calls and
 * persistence live in src/server/quiz*.ts.
 */

export type QuizVerdict = "correct" | "partial" | "wrong";

export interface QuizItem {
	/** Stable id: `<setId>#<n>`. */
	id: string;
	question: string;
	/** Reference answer the grader compares against (1–3 sentences). */
	answer: string;
	/** Teaching note read back after a miss (why the answer holds). */
	explanation: string;
	/** Which source document the question came from. */
	docTitle?: string;
	docUrl?: string;
}

export interface QuizSet {
	id: string;
	sourceId: string;
	title: string;
	/** ISO date the content belongs to (HF Daily day), when meaningful. */
	date?: string;
	createdAt: number;
	model?: string;
	items: QuizItem[];
}

export interface QuizSetSummary {
	id: string;
	sourceId: string;
	title: string;
	date?: string;
	createdAt: number;
	itemCount: number;
	seen: number;
	due: number;
}

/** FSRS schedule record (shape owned by plugins/flashcards/src/scheduler.cjs). */
export interface QuizSchedule {
	due: number;
	stability: number;
	difficulty: number;
	elapsed_days: number;
	scheduled_days: number;
	reps: number;
	lapses: number;
	learning_steps: number;
	state: number;
	last_review: number | null;
	dueDay?: string;
}

export interface QuizHistoryEntry {
	at: number;
	verdict: QuizVerdict;
	/** What the learner said or typed, trimmed (kept short). */
	response?: string;
}

export interface QuizItemProgress {
	schedule: QuizSchedule;
	history: QuizHistoryEntry[];
}

export interface QuizProgress {
	version: 1;
	items: Record<string, QuizItemProgress>;
}

export interface SourceDoc {
	title: string;
	url?: string;
	text: string;
}

export interface SourceBundle {
	title: string;
	date?: string;
	docs: SourceDoc[];
}

export const EMPTY_PROGRESS: QuizProgress = Object.freeze({ version: 1, items: {} }) as QuizProgress;

/** FSRS rating for a verdict: wrong → Again, partial → Hard, correct → Good. */
export function verdictRating(verdict: QuizVerdict): 1 | 2 | 3 {
	return verdict === "correct" ? 3 : verdict === "partial" ? 2 : 1;
}

export function isVerdict(value: unknown): value is QuizVerdict {
	return value === "correct" || value === "partial" || value === "wrong";
}

// ─── HTML → text ────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
	amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘",
	rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", hellip: "…", middot: "·", times: "×",
};

function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
		if (body[0] === "#") {
			const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
			return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
		}
		return ENTITIES[body.toLowerCase()] ?? whole;
	});
}

/** Readable text from an HTML page: drops script/style/svg/nav/header/footer,
 * turns block boundaries into newlines, decodes entities, collapses blanks. */
export function htmlToText(html: string): string {
	let t = html
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(/<(script|style|svg|noscript|template|nav|header|footer|form|button)\b[\s\S]*?<\/\1\s*>/gi, " ")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/?(p|div|section|article|li|ul|ol|h[1-6]|tr|table|blockquote|pre|figure|figcaption|dd|dt|main|aside)\b[^>]*>/gi, "\n")
		.replace(/<[^>]+>/g, " ");
	t = decodeEntities(t);
	return t
		.split("\n")
		.map((line) => line.replace(/[ \t\f\v\u00a0]+/g, " ").trim())
		.filter(Boolean)
		.join("\n");
}

/** The page <title>, entity-decoded, or undefined. */
export function htmlTitle(html: string): string | undefined {
	const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
	const title = m ? decodeEntities(m[1] ?? "").replace(/\s+/g, " ").trim() : "";
	return title || undefined;
}

// ─── HF Daily page structure ────────────────────────────────────────────────

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
	return typeof value === "string" && ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/** Every /days/YYYY-MM-DD/ link on the HF Daily home page, newest first. */
export function hfDailyDays(homeHtml: string): string[] {
	const days = new Set<string>();
	for (const m of homeHtml.matchAll(/href="\/days\/(\d{4}-\d{2}-\d{2})\/"/g)) { if (m[1]) days.add(m[1]); };
	return [...days].sort().reverse();
}

/** The per-idea and primer page paths linked from one day page, in page order. */
export function hfDailyDayPages(dayHtml: string, date: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`href="(/days/${date}/[a-z0-9-]+\\.html)"`, "g");
	for (const m of dayHtml.matchAll(re)) { const p = m[1]; if (p && !out.includes(p)) out.push(p); };
	return out;
}

/** Strip HF Daily's site chrome from one page's text: everything before the
 * page's own heading line and the trailing archive/footer boilerplate. */
export function trimHfDailyChrome(text: string): string {
	const lines = text.split("\n");
	const drop = new Set(["HF Daily", "Skip to content", "Today", "Learn", "News", "Archive", "Request changes"]);
	let start = 0;
	while (start < lines.length && drop.has(lines[start] ?? "")) start++;
	return lines.slice(start).join("\n").trim();
}

// ─── Generation prompt + parsing ────────────────────────────────────────────

export const MAX_SOURCE_CHARS = 60_000;
export const DEFAULT_QUESTION_COUNT = 12;

/** Clip each document so the bundle fits the budget, keeping every doc's head. */
export function clipBundle(bundle: SourceBundle, budget = MAX_SOURCE_CHARS): SourceDoc[] {
	if (!bundle.docs.length) return [];
	const per = Math.max(1500, Math.floor(budget / bundle.docs.length));
	return bundle.docs.map((d) => ({ ...d, text: d.text.length > per ? `${d.text.slice(0, per)}\n[…clipped]` : d.text }));
}

export function generationPrompt(bundle: SourceBundle, count = DEFAULT_QUESTION_COUNT): { system: string; user: string } {
	const docs = clipBundle(bundle);
	const system = [
		"You write spoken free-recall quiz questions for one learner who wants to retain what they read.",
		"Rules:",
		"- Each question must be answerable in one or two spoken sentences, without seeing the source.",
		"- Test the idea, mechanism, number or trade-off that matters — not trivia like author names, dates or page layout.",
		"- Mix kinds: why/how mechanism questions, key numbers or results, comparisons, and one application ('what would happen if…').",
		"- Phrase questions so they read well aloud: no tables, no code, no markdown, no 'according to the text'.",
		"- `answer` is the concise reference answer (≤ 40 words). `explanation` is a 1–3 sentence teaching note that makes the answer feel obviously true.",
		"- Spread questions across all documents. Never invent facts that are not in the source.",
		`Return ONLY JSON: {"questions":[{"question":"…","answer":"…","explanation":"…","doc":<1-based document number>}]} with exactly ${count} questions.`,
	].join("\n");
	const user = [
		`Source: ${bundle.title}${bundle.date ? ` (${bundle.date})` : ""}`,
		...docs.map((d, i) => `\n=== Document ${i + 1}: ${d.title}${d.url ? ` <${d.url}>` : ""} ===\n${d.text}`),
	].join("\n");
	return { system, user };
}

/** Pull the first JSON object out of a model reply (tolerates ```json fences and prose). */
export function extractJsonObject(raw: string): unknown {
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
	const body = fenced?.[1] ?? raw;
	const start = body.indexOf("{");
	const end = body.lastIndexOf("}");
	if (start < 0 || end <= start) throw new Error("model reply contained no JSON object");
	return JSON.parse(body.slice(start, end + 1));
}

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Validate the model's questions into QuizItems; drops malformed or duplicate entries. */
export function parseGeneratedItems(raw: unknown, setId: string, docs: SourceDoc[]): QuizItem[] {
	const list = (raw && typeof raw === "object" && Array.isArray((raw as { questions?: unknown }).questions))
		? (raw as { questions: unknown[] }).questions
		: Array.isArray(raw) ? raw : [];
	const items: QuizItem[] = [];
	const seen = new Set<string>();
	for (const entry of list) {
		if (!entry || typeof entry !== "object") continue;
		const e = entry as Record<string, unknown>;
		const question = str(e.question, 400);
		const answer = str(e.answer, 600);
		if (question.length < 8 || answer.length < 2) continue;
		const key = question.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		const docIndex = typeof e.doc === "number" ? Math.trunc(e.doc) - 1 : -1;
		const doc = docs[docIndex];
		items.push({
			id: `${setId}#${items.length + 1}`,
			question,
			answer,
			explanation: str(e.explanation, 800),
			...(doc ? { docTitle: doc.title, ...(doc.url ? { docUrl: doc.url } : {}) } : {}),
		});
	}
	return items;
}

// ─── Grading (text / browser-voice modes) ───────────────────────────────────

export function gradingPrompt(item: QuizItem, response: string): { system: string; user: string } {
	return {
		system: [
			"You grade one spoken free-recall answer against a reference answer. Be fair to paraphrase and speech-to-text slips;",
			"judge whether the learner has the core idea, not the wording.",
			"verdict: \"correct\" = core idea right; \"partial\" = on the right track but missing or blurring the key point; \"wrong\" = incorrect, empty, or 'I don't know'.",
			"feedback: ≤ 2 short spoken sentences addressed to the learner. On partial/wrong, teach the missing piece; on correct, add one sharpening detail.",
			"Return ONLY JSON: {\"verdict\":\"correct|partial|wrong\",\"feedback\":\"…\"}",
		].join("\n"),
		user: `Question: ${item.question}\nReference answer: ${item.answer}\nWhy: ${item.explanation}\nLearner's answer: ${response.trim() || "(no answer)"}`,
	};
}

export function parseGrade(raw: unknown): { verdict: QuizVerdict; feedback: string } {
	const r = (raw ?? {}) as Record<string, unknown>;
	const verdict = typeof r.verdict === "string" ? r.verdict.toLowerCase().trim() : "";
	if (!isVerdict(verdict)) throw new Error(`grader returned no valid verdict (${JSON.stringify(r.verdict)})`);
	return { verdict, feedback: str(r.feedback, 600) };
}

/** Plain-code shortcut: an empty or "don't know" answer is wrong without a model call. */
export function obviousMiss(response: string): boolean {
	const t = response.toLowerCase().replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim();
	return t === "" || /^(i )?(don'?t|do not) (know|remember)( it)?$/.test(t) || t === "no idea" || t === "skip" || t === "pass";
}

// ─── Session queue ──────────────────────────────────────────────────────────

export interface SessionQueueOptions {
	now: number;
	/** Restrict new (unseen) items to this set; reviews always span every set. */
	setId?: string;
	limit?: number;
	/** Max unseen items to introduce in one session. */
	newLimit?: number;
	isDue: (schedule: QuizSchedule, now: number) => boolean;
}

export interface QueuedItem extends QuizItem {
	setId: string;
	kind: "review" | "new";
}

/** Due reviews (most overdue first), then unseen items from the chosen set in order. */
export function buildSessionQueue(sets: QuizSet[], progress: QuizProgress, opts: SessionQueueOptions): QueuedItem[] {
	const limit = opts.limit ?? 10;
	const newLimit = opts.newLimit ?? limit;
	const reviews: { item: QueuedItem; due: number }[] = [];
	const fresh: QueuedItem[] = [];
	for (const set of sets) {
		for (const item of set.items) {
			const p = progress.items[item.id];
			if (p) {
				if (opts.isDue(p.schedule, opts.now)) reviews.push({ item: { ...item, setId: set.id, kind: "review" }, due: p.schedule.due });
			} else if (!opts.setId || opts.setId === set.id) {
				fresh.push({ ...item, setId: set.id, kind: "new" });
			}
		}
	}
	reviews.sort((a, b) => a.due - b.due);
	const queue = reviews.map((r) => r.item).slice(0, limit);
	for (const item of fresh.slice(0, newLimit)) {
		if (queue.length >= limit) break;
		queue.push(item);
	}
	return queue;
}

export function summarizeSet(set: QuizSet, progress: QuizProgress, now: number, isDue: SessionQueueOptions["isDue"]): QuizSetSummary {
	let seen = 0;
	let due = 0;
	for (const item of set.items) {
		const p = progress.items[item.id];
		if (!p) continue;
		seen++;
		if (isDue(p.schedule, now)) due++;
	}
	return { id: set.id, sourceId: set.sourceId, title: set.title, date: set.date, createdAt: set.createdAt, itemCount: set.items.length, seen, due };
}

// ─── Voice agent prompt ─────────────────────────────────────────────────────

/** The per-session system prompt handed to the voice agent (ElevenLabs override). */
export function voiceTutorPrompt(queue: QueuedItem[], topic: string): string {
	const lines = queue.map((q, i) => [
		`${i + 1}. item_id: ${q.id}${q.kind === "review" ? " (review)" : ""}`,
		`   Q: ${q.question}`,
		`   Reference answer: ${q.answer}`,
		q.explanation ? `   Why: ${q.explanation}` : "",
	].filter(Boolean).join("\n"));
	return [
		"You are Taj's spoken quiz teacher — warm, brisk, a little playful, never condescending.",
		`Today's material: ${topic}.`,
		"Run the quiz in order, one question at a time:",
		"1. Ask the question naturally (you may rephrase slightly for speech). Then stop and wait.",
		"2. Judge the answer against the reference: correct = has the core idea; partial = on track but missing the key point; wrong = incorrect or doesn't know. Be generous to paraphrase and transcription slips.",
		"3. IMMEDIATELY call the record_answer tool with that item_id and your verdict, before saying anything else about the answer.",
		"4. Give ≤ 2 sentences of feedback: on partial/wrong, teach the missing piece using the 'Why' note, then move on; on correct, add one sharpening detail.",
		"If he asks a follow-up question, answer briefly from the material, then continue. If he says skip, record verdict wrong and move on. If he wants to stop, wrap up.",
		"After the last question, give a one-sentence recap of what to review and say goodbye.",
		"Never read item_ids, numbering or the word 'reference' aloud. Keep every turn short — this is a conversation, not a lecture.",
		"",
		"Questions:",
		...lines,
	].join("\n");
}

/** GET /api/quiz payload. */
export interface QuizOverview {
	sources: { id: string; label: string; description: string; fields: string[] }[];
	sets: QuizSetSummary[];
	dueTotal: number;
	reviewedToday: number;
	seenTotal: number;
	model: string | null;
	voice: { elevenlabs: boolean };
}

/** GET /api/quiz/session payload. */
export interface QuizSessionPayload {
	queue: QueuedItem[];
	topic: string;
}

/** POST /api/quiz/voice payload. */
export interface QuizVoiceSession {
	conversationToken: string;
	prompt: string;
	firstMessage: string;
	queue: { id: string; question: string; kind: "review" | "new" }[];
	topic: string;
}

/** POST /api/quiz/grade payload. */
export interface QuizGradeResult {
	itemId: string;
	verdict: QuizVerdict;
	feedback: string;
	answer: string;
	explanation: string;
	due: number;
	scheduledDays: number;
	reps: number;
}
