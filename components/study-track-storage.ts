"use client";

/**
 * Browser localStorage persistence for Study Tracks.
 * Safe when storage is unavailable, throws, or contains corrupt/prototype-polluted data.
 */
import {
	isVerdict,
	type QuizHistoryEntry,
	type QuizItemProgress,
	type QuizSchedule,
	type QuizVerdict,
	type TrackModuleLocalProgress,
	type TrackProgressStore,
} from "@/src/core";

export const STUDY_TRACK_STORAGE_KEY = "lh.study-track.progress.v1";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_HISTORY_ENTRIES = 20;
const MAX_RESPONSE_CHARS = 500;

function isSafeKey(key: string): boolean {
	return key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function emptyStore(): TrackProgressStore {
	return { version: 1, modules: {}, items: {} };
}

function finiteNumber(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sanitizeSchedule(raw: unknown): QuizSchedule | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const r = raw as Record<string, unknown>;
	if (typeof r.due !== "number" || !Number.isFinite(r.due)) return null;
	if (typeof r.scheduled_days !== "number" || !Number.isFinite(r.scheduled_days)) return null;
	if (typeof r.reps !== "number" || !Number.isFinite(r.reps)) return null;
	const lastReview = r.last_review === null
		? null
		: typeof r.last_review === "number" && Number.isFinite(r.last_review)
			? r.last_review
			: null;
	return {
		due: r.due,
		stability: finiteNumber(r.stability, 1),
		difficulty: finiteNumber(r.difficulty, 5),
		elapsed_days: finiteNumber(r.elapsed_days, 0),
		scheduled_days: r.scheduled_days,
		reps: r.reps,
		lapses: finiteNumber(r.lapses, 0),
		learning_steps: finiteNumber(r.learning_steps, 0),
		state: finiteNumber(r.state, 1),
		last_review: lastReview,
		...(typeof r.dueDay === "string" && r.dueDay.length > 0 ? { dueDay: r.dueDay } : {}),
	};
}

function sanitizeHistory(raw: unknown): QuizHistoryEntry[] {
	if (!Array.isArray(raw)) return [];
	const byKey = new Map<string, QuizHistoryEntry>();
	for (const entry of raw) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const e = entry as Record<string, unknown>;
		if (typeof e.at !== "number" || !Number.isFinite(e.at)) continue;
		if (!isVerdict(e.verdict)) continue;
		const response = typeof e.response === "string" ? e.response.trim().slice(0, MAX_RESPONSE_CHARS) : "";
		const clean: QuizHistoryEntry = {
			at: e.at,
			verdict: e.verdict,
			...(response ? { response } : {}),
		};
		const key = `${clean.at}:${clean.verdict}`;
		const existing = byKey.get(key);
		if (!existing || (!existing.response && clean.response)) {
			byKey.set(key, clean);
		}
	}
	const out = [...byKey.values()];
	out.sort((x, y) => x.at - y.at);
	return out.slice(-MAX_HISTORY_ENTRIES);
}

function sanitizeTrackProgress(raw: unknown): TrackProgressStore | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	if (obj.version !== 1) return null;

	const modules: Record<string, TrackModuleLocalProgress> = {};
	if (obj.modules && typeof obj.modules === "object" && !Array.isArray(obj.modules)) {
		const rawModules = obj.modules as Record<string, unknown>;
		for (const key of Object.keys(rawModules)) {
			if (!isSafeKey(key)) continue;
			const entry = rawModules[key];
			if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
			const completedAt = (entry as Record<string, unknown>).lessonCompletedAt;
			if (typeof completedAt === "number" && Number.isFinite(completedAt) && completedAt > 0) {
				modules[key] = { lessonCompletedAt: completedAt };
			}
		}
	}

	const items: Record<string, QuizItemProgress> = {};
	if (obj.items && typeof obj.items === "object" && !Array.isArray(obj.items)) {
		const rawItems = obj.items as Record<string, unknown>;
		for (const key of Object.keys(rawItems)) {
			if (!isSafeKey(key)) continue;
			const entry = rawItems[key];
			if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
			const e = entry as Record<string, unknown>;
			const schedule = sanitizeSchedule(e.schedule);
			if (!schedule) continue;
			items[key] = {
				schedule,
				history: sanitizeHistory(e.history),
			};
		}
	}

	return { version: 1, modules, items };
}

function getStorage(): Storage | null {
	if (typeof window === "undefined") return null;
	try {
		return window.localStorage ?? null;
	} catch {
		return null;
	}
}

/** Load local track progress from localStorage, falling back to an empty store. */
export function loadLocalTrackProgress(): TrackProgressStore {
	const storage = getStorage();
	if (!storage) return emptyStore();
	try {
		const raw = storage.getItem(STUDY_TRACK_STORAGE_KEY);
		if (!raw) return emptyStore();
		const parsed: unknown = JSON.parse(raw);
		return sanitizeTrackProgress(parsed) ?? emptyStore();
	} catch {
		return emptyStore();
	}
}

/** Persist a sanitized TrackProgressStore to localStorage; returns true only when saved. */
export function saveLocalTrackProgress(store: TrackProgressStore): boolean {
	const storage = getStorage();
	if (!storage) return false;
	const clean = sanitizeTrackProgress(store) ?? emptyStore();
	try {
		storage.setItem(STUDY_TRACK_STORAGE_KEY, JSON.stringify(clean));
		return true;
	} catch {
		return false;
	}
}

/** Set or clear a module's local lesson completion timestamp and persist. */
export function setLocalLessonComplete(moduleId: string, completed: boolean, now = Date.now()): TrackProgressStore {
	const store = loadLocalTrackProgress();
	if (!isSafeKey(moduleId)) return store;
	const modules: Record<string, TrackModuleLocalProgress> = { ...store.modules };
	if (completed) {
		modules[moduleId] = { lessonCompletedAt: Number.isFinite(now) && now > 0 ? now : Date.now() };
	} else {
		delete modules[moduleId];
	}
	const next: TrackProgressStore = { version: 1, modules, items: store.items };
	saveLocalTrackProgress(next);
	return next;
}

/** Mark one study track module's spoken lesson as heard and persist. */
export function recordLocalLessonComplete(moduleId: string, now = Date.now()): TrackProgressStore {
	return setLocalLessonComplete(moduleId, true, now);
}

/** Record one item's verdict + schedule snapshot locally, append history (capped at 20), and persist. */
export function recordLocalItemVerdict(
	itemId: string,
	verdict: QuizVerdict,
	due: number,
	scheduledDays: number,
	reps: number,
	response?: string,
	now = Date.now(),
): TrackProgressStore {
	const store = loadLocalTrackProgress();
	if (!isSafeKey(itemId) || !isVerdict(verdict)) return store;
	const ts = Number.isFinite(now) ? now : Date.now();
	const prior = Object.hasOwn(store.items, itemId) ? store.items[itemId] : undefined;
	if (prior?.history.some((h) => h.at === ts && h.verdict === verdict)) {
		return store;
	}
	const priorSchedule = prior?.schedule;
	const schedule: QuizSchedule = {
		stability: priorSchedule?.stability ?? 1,
		difficulty: priorSchedule?.difficulty ?? 5,
		elapsed_days: priorSchedule?.elapsed_days ?? 0,
		lapses: (priorSchedule?.lapses ?? 0) + (verdict === "wrong" ? 1 : 0),
		learning_steps: priorSchedule?.learning_steps ?? 0,
		state: priorSchedule?.state ?? (verdict === "correct" ? 2 : 1),
		...(priorSchedule?.dueDay ? { dueDay: priorSchedule.dueDay } : {}),
		due: Number.isFinite(due) ? due : ts,
		scheduled_days: Number.isFinite(scheduledDays) ? scheduledDays : 0,
		reps: Number.isFinite(reps) ? reps : (priorSchedule?.reps ?? 0) + 1,
		last_review: ts,
	};
	const trimmed = typeof response === "string" ? response.trim().slice(0, MAX_RESPONSE_CHARS) : "";
	const entry: QuizHistoryEntry = {
		at: ts,
		verdict,
		...(trimmed ? { response: trimmed } : {}),
	};
	const history = [...(prior?.history ?? []), entry].slice(-MAX_HISTORY_ENTRIES);
	const next: TrackProgressStore = {
		version: 1,
		modules: store.modules,
		items: {
			...store.items,
			[itemId]: { schedule, history },
		},
	};
	saveLocalTrackProgress(next);
	return next;
}

/** Serialize a TrackProgressStore to pretty-printed JSON. */
export function exportTrackProgressJson(store: TrackProgressStore): string {
	const clean = sanitizeTrackProgress(store) ?? emptyStore();
	return JSON.stringify(clean, null, 2);
}

/** Parse, validate, sanitize, and persist a JSON progress export; returns null on invalid input. */
export function importTrackProgressJson(raw: string): TrackProgressStore | null {
	if (typeof raw !== "string" || !raw.trim()) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		const clean = sanitizeTrackProgress(parsed);
		if (!clean) return null;
		return saveLocalTrackProgress(clean) ? clean : null;
	} catch {
		return null;
	}
}

/** Remove local study-track progress from localStorage. */
export function clearLocalTrackProgress(): void {
	const storage = getStorage();
	if (!storage) return;
	try {
		storage.removeItem(STUDY_TRACK_STORAGE_KEY);
	} catch {
		/* storage denied */
	}
}
