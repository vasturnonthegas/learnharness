/**
 * Study tracks — pure, browser-safe contracts, rubric scoring, and progress merge.
 *
 * A StudyTrack groups ordered StudyTrackModules, each convertible into a
 * standard QuizSet (`moduleToQuizSet`) so the existing voice teacher, hands-free
 * loop, text grader, and FSRS scheduler run unchanged.
 */
import { obviousMiss, type QuizHistoryEntry, type QuizItem, type QuizItemProgress, type QuizProgress, type QuizSchedule, type QuizSet, type QuizVerdict } from "./quiz.ts";

export interface RubricKeyPoint {
	id: string;
	label: string;
	/** Lowercase words or short phrases matching spoken paraphrases. */
	keywords: string[];
	/** When true, missing this point caps deterministic grading below "correct". */
	required?: boolean;
}

export interface TrackCitation {
	label: string;
	source: string;
	url?: string;
	/** True for published standards/docs; false for illustrative enterprise heuristics. */
	verified: boolean;
	note?: string;
}

export interface TrackQuizItem extends QuizItem {
	rubricPoints: RubricKeyPoint[];
	rubricSummary: {
		correct: string;
		partial: string;
		wrong: string;
	};
	difficulty: "core" | "applied" | "capstone";
}

export interface TrackLessonDiagram {
	title: string;
	caption: string;
	/** Pele-compatible Mermaid source (no `$$`, no HTML tags). */
	mermaid: string;
}

export interface TrackWorkedExample {
	title: string;
	scenario: string;
	steps: string[];
	takeaway: string;
}

export interface TrackMiniLab {
	title: string;
	objective: string;
	steps: string[];
	reflectionPrompt: string;
}

export interface TrackReferenceFile {
	path: string;
	language: "yaml" | "json" | "markdown" | "javascript" | "text";
	summary: string;
	content: string;
}

export interface StudyTrackModule {
	/** Matches QuizSet id rules (`/^[a-z0-9][a-z0-9-]{2,80}$/`). */
	id: string;
	/** 1-based sequence number. */
	number: number;
	title: string;
	shortTitle: string;
	summary: string;
	estimatedMinutes: number;
	isCapstone?: boolean;
	/** Plain spoken prose (no markdown) for 3–5 min Web Speech playback. */
	spokenScript: string;
	diagram: TrackLessonDiagram;
	workedExample: TrackWorkedExample;
	miniLab: TrackMiniLab;
	/** Paths inside `examples/safe-agent-delivery-cicd/` relevant to this module. */
	referenceFilePaths: string[];
	citations: TrackCitation[];
	items: TrackQuizItem[];
}

export interface StudyTrack {
	id: string;
	title: string;
	subtitle: string;
	audience: string;
	description: string;
	modules: StudyTrackModule[];
	referenceFiles: TrackReferenceFile[];
}

export interface RubricMatchResult {
	matchedPointIds: string[];
	missingPointIds: string[];
	requiredMissingIds: string[];
	coverageRatio: number;
	suggestedVerdict: QuizVerdict;
	feedback: string;
}

export interface TrackModuleLocalProgress {
	lessonCompletedAt?: number;
}

export interface TrackProgressStore {
	version: 1;
	modules: Record<string, TrackModuleLocalProgress>;
	items: Record<string, QuizItemProgress>;
}

export interface TrackModuleProgressSummary {
	id: string;
	number: number;
	title: string;
	shortTitle: string;
	summary: string;
	estimatedMinutes: number;
	isCapstone: boolean;
	itemCount: number;
	seen: number;
	mastered: number;
	due: number;
	lessonCompleted: boolean;
	lessonCompletedAt?: number;
	latestVerdicts: Record<string, QuizVerdict>;
}

export interface StudyTrackOverview {
	id: string;
	title: string;
	subtitle: string;
	audience: string;
	description: string;
	moduleCount: number;
	itemCount: number;
	seenTotal: number;
	masteredTotal: number;
	dueTotal: number;
	lessonsCompleted: number;
	completionPct: number;
	modules: TrackModuleProgressSummary[];
}

export const EMPTY_TRACK_PROGRESS: TrackProgressStore = Object.freeze({
	version: 1 as const,
	modules: {},
	items: {},
});

/** Convert one track module into a standard QuizSet for the existing quiz/teacher engine. */
export function moduleToQuizSet(track: StudyTrack, mod: StudyTrackModule): QuizSet {
	return {
		id: mod.id,
		sourceId: `track:${track.id}`,
		title: `Module ${mod.number}: ${mod.title}`,
		createdAt: 0,
		items: mod.items,
	};
}

const own = <T>(record: Record<string, T> | undefined | null, key: string): T | undefined =>
	record && Object.hasOwn(record, key) ? record[key] : undefined;

function normalizeForMatch(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9\s]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function escapeRegex(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function keywordMatches(normalized: string, rawKeyword: string): boolean {
	const kw = normalizeForMatch(rawKeyword);
	if (!kw) return false;
	// Phrase match on token boundaries, allowing simple English suffixes on single words >= 4 chars.
	if (kw.includes(" ")) return normalized.includes(kw);
	const pattern = kw.length >= 4 ? `\\b${escapeRegex(kw)}` : `\\b${escapeRegex(kw)}\\b`;
	return new RegExp(pattern).test(normalized);
}

/** Deterministic key-point matcher for rubric grading and zero-cost fallback. */
export function evaluateRubricKeyPoints(
	item: Pick<TrackQuizItem, "question" | "answer" | "explanation" | "rubricPoints">,
	response: string,
): RubricMatchResult {
	const points = item.rubricPoints ?? [];
	if (obviousMiss(response) || !points.length) {
		const missingPointIds = points.map((p) => p.id);
		const requiredMissingIds = points.filter((p) => p.required).map((p) => p.id);
		return {
			matchedPointIds: [],
			missingPointIds,
			requiredMissingIds,
			coverageRatio: 0,
			suggestedVerdict: "wrong",
			feedback: item.explanation || item.answer,
		};
	}

	const normalized = normalizeForMatch(response);
	const matched: RubricKeyPoint[] = [];
	const missing: RubricKeyPoint[] = [];
	for (const point of points) {
		if (point.keywords.some((kw) => keywordMatches(normalized, kw))) matched.push(point);
		else missing.push(point);
	}
	const requiredMissingIds = missing.filter((p) => p.required).map((p) => p.id);
	const coverageRatio = Number((matched.length / points.length).toFixed(3));

	let suggestedVerdict: QuizVerdict;
	if (coverageRatio >= 0.75 && requiredMissingIds.length === 0) {
		suggestedVerdict = "correct";
	} else if (matched.length >= 1 && coverageRatio >= 0.3) {
		suggestedVerdict = "partial";
	} else {
		suggestedVerdict = "wrong";
	}

	let feedback: string;
	if (suggestedVerdict === "correct") {
		const covered = matched.slice(0, 2).map((p) => p.label).join(" and ");
		const extra = missing[0] ? ` Also keep in mind: ${missing[0].label}.` : "";
		feedback = `Strong explanation covering ${covered}.${extra}`;
	} else if (suggestedVerdict === "partial") {
		const missText = missing.slice(0, 2).map((p) => p.label).join("; ");
		feedback = `Good start on ${matched[0]!.label}. Add ${missText} to make it complete.`;
	} else {
		const missText = missing.slice(0, 2).map((p) => p.label).join("; ");
		feedback = `${item.explanation || item.answer}${missText ? ` Focus on: ${missText}.` : ""}`;
	}

	return {
		matchedPointIds: matched.map((p) => p.id),
		missingPointIds: missing.map((p) => p.id),
		requiredMissingIds,
		coverageRatio,
		suggestedVerdict,
		feedback: feedback.slice(0, 600),
	};
}

/** Combine an LLM rubric grade (authoritative on natural speech) with deterministic key-point coverage. */
export function combineHybridVerdict(
	llm: { verdict: QuizVerdict; feedback: string },
	rubric: RubricMatchResult,
): {
	verdict: QuizVerdict;
	feedback: string;
	matchedPointIds: string[];
	missingPointIds: string[];
	coverageRatio: number;
} {
	return {
		verdict: llm.verdict,
		feedback: llm.feedback,
		matchedPointIds: rubric.matchedPointIds,
		missingPointIds: rubric.missingPointIds,
		coverageRatio: rubric.coverageRatio,
	};
}

function latestHistoryAt(entry: QuizItemProgress | undefined): number {
	if (!entry) return -1;
	const fromHistory = entry.history.reduce((max, h) => Math.max(max, Number.isFinite(h.at) ? h.at : -1), -1);
	const fromSchedule = typeof entry.schedule?.last_review === "number" && Number.isFinite(entry.schedule.last_review)
		? entry.schedule.last_review
		: -1;
	return Math.max(fromHistory, fromSchedule);
}

function mergeHistory(a: QuizHistoryEntry[], b: QuizHistoryEntry[]): QuizHistoryEntry[] {
	const seen = new Set<string>();
	const out: QuizHistoryEntry[] = [];
	for (const entry of [...a, ...b]) {
		if (!entry || typeof entry.at !== "number" || !Number.isFinite(entry.at)) continue;
		const key = `${entry.at}:${entry.verdict}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(entry);
	}
	out.sort((x, y) => x.at - y.at);
	return out.slice(-20);
}

/** Merge server QuizProgress and client TrackProgressStore cleanly (own-keys-only, newest schedule wins). */
export function mergeProgressRecords(server: QuizProgress, local: TrackProgressStore): TrackProgressStore {
	const items: Record<string, QuizItemProgress> = {};
	const keys = new Set<string>([
		...Object.keys(server?.items ?? {}),
		...Object.keys(local?.items ?? {}),
	]);
	for (const id of keys) {
		if (id === "__proto__" || id === "constructor" || id === "prototype") continue;
		const sEntry = own(server?.items, id);
		const lEntry = own(local?.items, id);
		if (sEntry && !lEntry) {
			items[id] = { schedule: sEntry.schedule, history: [...sEntry.history] };
		} else if (lEntry && !sEntry) {
			items[id] = { schedule: lEntry.schedule, history: [...lEntry.history] };
		} else if (sEntry && lEntry) {
			const winner = latestHistoryAt(lEntry) > latestHistoryAt(sEntry) ? lEntry : sEntry;
			items[id] = {
				schedule: winner.schedule,
				history: mergeHistory(sEntry.history ?? [], lEntry.history ?? []),
			};
		}
	}
	const modules: Record<string, TrackModuleLocalProgress> = {};
	for (const modId of Object.keys(local?.modules ?? {})) {
		if (modId === "__proto__" || modId === "constructor" || modId === "prototype") continue;
		const m = own(local.modules, modId);
		if (m) modules[modId] = { ...m };
	}
	return { version: 1, modules, items };
}

/** Summarize one module's progress against a TrackProgressStore. */
export function summarizeTrackModule(
	mod: StudyTrackModule,
	progress: TrackProgressStore,
	now: number,
	isDue: (schedule: QuizSchedule, now: number) => boolean,
): TrackModuleProgressSummary {
	let seen = 0;
	let mastered = 0;
	let due = 0;
	const latestVerdicts: Record<string, QuizVerdict> = {};
	for (const item of mod.items) {
		const entry = own(progress.items, item.id);
		if (!entry) continue;
		seen++;
		if (entry.schedule && isDue(entry.schedule, now)) due++;
		const last = entry.history?.[entry.history.length - 1];
		if (last) {
			latestVerdicts[item.id] = last.verdict;
			if (last.verdict === "correct") mastered++;
		}
	}
	const modLocal = own(progress.modules, mod.id);
	const lessonCompletedAt = modLocal?.lessonCompletedAt;
	return {
		id: mod.id,
		number: mod.number,
		title: mod.title,
		shortTitle: mod.shortTitle,
		summary: mod.summary,
		estimatedMinutes: mod.estimatedMinutes,
		isCapstone: Boolean(mod.isCapstone),
		itemCount: mod.items.length,
		seen,
		mastered,
		due,
		lessonCompleted: typeof lessonCompletedAt === "number" && lessonCompletedAt > 0,
		...(typeof lessonCompletedAt === "number" && lessonCompletedAt > 0 ? { lessonCompletedAt } : {}),
		latestVerdicts,
	};
}

/** Summarize a full study track across all its modules. */
export function summarizeStudyTrack(
	track: StudyTrack,
	progress: TrackProgressStore,
	now: number,
	isDue: (schedule: QuizSchedule, now: number) => boolean,
): StudyTrackOverview {
	const modules = track.modules.map((m) => summarizeTrackModule(m, progress, now, isDue));
	const itemCount = modules.reduce((n, m) => n + m.itemCount, 0);
	const seenTotal = modules.reduce((n, m) => n + m.seen, 0);
	const masteredTotal = modules.reduce((n, m) => n + m.mastered, 0);
	const dueTotal = modules.reduce((n, m) => n + m.due, 0);
	const lessonsCompleted = modules.filter((m) => m.lessonCompleted).length;
	const denominator = itemCount + modules.length;
	const completionPct = denominator > 0 ? Math.round(((masteredTotal + lessonsCompleted) / denominator) * 100) : 0;
	return {
		id: track.id,
		title: track.title,
		subtitle: track.subtitle,
		audience: track.audience,
		description: track.description,
		moduleCount: modules.length,
		itemCount,
		seenTotal,
		masteredTotal,
		dueTotal,
		lessonsCompleted,
		completionPct,
		modules,
	};
}
