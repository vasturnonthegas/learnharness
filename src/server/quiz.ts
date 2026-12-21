/**
 * Quiz teacher — persistence, question generation, grading, voice agent.
 *
 * Storage (under PATHS.data/quiz, mirrored to Vercel Blob by the atomic
 * writer like every other data file):
 *   sets/<setId>.json   one generated QuizSet (cached forever; regenerate = delete)
 *   progress.json       FSRS schedule + short history per item id
 *   voice-agent.json    the auto-provisioned ElevenLabs agent/tool ids
 *
 * Model calls are plain fetches to Gemini or Fireworks (one JSON-mode call
 * per set, one tiny call per text-mode grade). The live teacher
 * (src/server/teacher.ts) grades in-conversation and reports through its
 * record_answer tool, which lands in recordAnswer() below; its ElevenLabs
 * provider uses the agent provisioning and token mint at the end of this file.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";
import { deleteFileFromBlob } from "./blob-sync.ts";
import {
	buildSessionQueue,
	extractJsonObject,
	generationPrompt,
	gradingPrompt,
	isVerdict,
	obviousMiss,
	parseGeneratedItems,
	parseGrade,
	summarizeSet,
	verdictRating,
	DEFAULT_QUESTION_COUNT,
	type QueuedItem,
	type QuizGradeResult,
	type QuizItem,
	type QuizOverview,
	type QuizProgress,
	type QuizSchedule,
	type QuizSet,
	type QuizSetSummary,
	type QuizVerdict,
	type SourceBundle,
} from "../core/quiz.ts";
import { failureText } from "../core/teacher.ts";
import { resolveTrackConfig } from "../core/track-config.ts";
import { combineHybridVerdict, evaluateRubricKeyPoints, summarizeStudyTrack } from "../core/tracks.ts";
import { getTrackModuleSet, STUDY_TRACKS } from "../core/tracks/safe-agent-delivery/index.ts";
import { QUIZ_SOURCES, QuizSourceError, quizSource, type Fetcher, type QuizSourceRequest } from "./quiz-sources.ts";
import { keyValue } from "./keys.ts";
import { teacherOverview } from "./teacher.ts";
import scheduler from "../../plugins/flashcards/src/scheduler.cjs";

export { QuizSourceError } from "./quiz-sources.ts";

const fsrs = scheduler as {
	createSchedule(now?: number): QuizSchedule;
	rate(schedule: QuizSchedule, rating: number, now?: number): QuizSchedule;
	isDue(schedule: QuizSchedule, now?: number): boolean;
};

export const quizIsDue = (schedule: QuizSchedule, now: number) => fsrs.isDue(schedule, now);

// ─── Paths + store ──────────────────────────────────────────────────────────

const quizDir = () => path.join(/* turbopackIgnore: true */ PATHS.data, "quiz");
const setsDir = () => path.join(/* turbopackIgnore: true */ quizDir(), "sets");
const progressFile = () => path.join(/* turbopackIgnore: true */ quizDir(), "progress.json");
const agentFile = () => path.join(/* turbopackIgnore: true */ quizDir(), "voice-agent.json");

const SET_ID = /^[a-z0-9][a-z0-9-]{2,80}$/;
export const isSetId = (id: unknown): id is string => typeof id === "string" && SET_ID.test(id);

function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomicSync(file, `${JSON.stringify(value, null, "\t")}\n`);
}

function readJson<T>(file: string): T | null {
	try {
		return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
	} catch {
		return null;
	}
}

export function readSet(id: string): QuizSet | null {
	if (!isSetId(id)) return null;
	// Built-in track modules take precedence so disk files cannot shadow or tamper with them.
	const builtIn = getTrackModuleSet(id);
	if (builtIn) return builtIn;
	const set = readJson<QuizSet>(path.join(/* turbopackIgnore: true */ setsDir(), `${id}.json`));
	if (set && Array.isArray(set.items)) return set;
	return null;
}

export function listSets(): QuizSet[] {
	let names: string[] = [];
	try {
		names = fs.readdirSync(setsDir());
	} catch {
		return [];
	}
	return names
		.filter((n) => n.endsWith(".json"))
		.map((n) => n.slice(0, -5))
		.filter((id) => !getTrackModuleSet(id))
		.map((id) => readSet(id))
		.filter((s): s is QuizSet => s !== null)
		.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.createdAt - a.createdAt);
}

/** Delete a set and its items' progress (a regenerated set reuses the same
 * item ids, so stale schedules must not carry over to new questions). */
export function deleteSet(id: string): boolean {
	if (!isSetId(id)) return false;
	if (getTrackModuleSet(id)) return false;
	const file = path.join(/* turbopackIgnore: true */ setsDir(), `${id}.json`);
	if (!fs.existsSync(file)) return false;
	const progress = readProgress();
	const prefix = `${id}#`;
	const kept = Object.fromEntries(Object.entries(progress.items).filter(([itemId]) => !itemId.startsWith(prefix)));
	if (Object.keys(kept).length !== Object.keys(progress.items).length) writeJson(progressFile(), { version: 1, items: kept });
	fs.rmSync(file);
	deleteFileFromBlob(file);
	return true;
}

export class QuizStorageError extends Error {
	readonly status = 500;
}

/** Missing file = fresh start. Any other failure (corrupt JSON, IO error)
 * throws, so a later write can never replace real history with an empty map. */
export function readProgress(): QuizProgress {
	let text: string;
	try {
		text = fs.readFileSync(progressFile(), "utf-8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, items: {} };
		console.error("[quiz] progress read failed", err);
		throw new QuizStorageError(`quiz progress unreadable (${(err as NodeJS.ErrnoException).code ?? "io error"})`);
	}
	let p: QuizProgress;
	try {
		p = JSON.parse(text) as QuizProgress;
	} catch (err) {
		throw new QuizStorageError(`quiz progress is corrupt: ${(err as Error).message}`);
	}
	if (p?.version !== 1 || !p.items || typeof p.items !== "object" || Array.isArray(p.items)) throw new QuizStorageError("quiz progress has an unknown shape");
	return p;
}

// ─── Model calls ────────────────────────────────────────────────────────────

export interface ModelRef {
	provider: "google" | "fireworks";
	id: string;
}

const DEFAULT_GEMINI = "gemini-3.5-flash";
const DEFAULT_FIREWORKS = "accounts/fireworks/models/deepseek-v4p1-flash";

function usableKey(raw: string | undefined): boolean {
	if (!raw) return false;
	const safe = headerSafe(raw);
	return safe !== null && safe.length > 0;
}

/** LH_QUIZ_MODEL ("google/<id>" | "fireworks/<id>") wins; else Gemini if keyed, else Fireworks. */
export function quizModel(env: Record<string, string | undefined> = process.env, key: (id: string) => string | undefined = keyValue): ModelRef | null {
	const override = env.LH_QUIZ_MODEL?.trim();
	if (override) {
		const slash = override.indexOf("/");
		const provider = override.slice(0, slash);
		const id = override.slice(slash + 1);
		if ((provider === "google" || provider === "fireworks") && id) return { provider, id };
	}
	if (usableKey(key("GEMINI_API_KEY"))) return { provider: "google", id: DEFAULT_GEMINI };
	if (usableKey(key("FIREWORKS_API_KEY"))) return { provider: "fireworks", id: DEFAULT_FIREWORKS };
	return null;
}

export interface JsonCallResult {
	value: unknown;
	model: string;
	inputTokens?: number;
	outputTokens?: number;
}

/** Keys this module sends upstream. Their live values never belong in an error message. */
const SECRET_KEY_IDS = ["FIREWORKS_API_KEY", "GEMINI_API_KEY", "ELEVENLABS_API_KEY", "INKLING_API_KEY"] as const;

/** `text` with every live key value replaced by "[redacted]". Error messages
 * reach the browser (quizErrorResponse), and a provider can quote the key
 * back: a 401 body that echoes it, a platform error that prints the header. */
export function redactSecrets(text: string): string {
	// Where each live key occurs, as [start, end) spans of `text`.
	const spans: [number, number][] = [];
	for (const id of SECRET_KEY_IDS) {
		// Trimmed: that is the form a key is sent in, so that is the form an echo carries.
		const value = keyValue(id)?.trim();
		// Short values are skipped: replacing them would shred ordinary words and map out the key.
		if (!value || value.length < 8) continue;
		for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + 1)) spans.push([at, at + value.length]);
	}
	// Keys can overlap (one sits inside another, or they share an end). Overlapping spans are
	// replaced as one: key by key, the first replacement would cut the other key in two and
	// leave its ends in the message.
	spans.sort((x, y) => x[0] - y[0]);
	let out = "";
	/** Everything before this index is already copied or replaced. */
	let done = 0;
	for (const [start, end] of spans) {
		if (start >= done) out += `${text.slice(done, start)}[redacted]`;
		if (end > done) done = end;
	}
	return out + text.slice(done);
}

/** `value` as a request header carries it, or null when fetch would refuse it: a NUL
 * or a line break inside it, or a character past Latin-1. Whitespace around a stored
 * key (a pasted line break) is not part of the key and is dropped. */
export function headerSafe(value: string): string | null {
	const sent = value.trim();
	return sent.includes("\0") || /[\r\n\u0100-\uffff]/.test(sent) ? null : sent;
}

/** The start of a provider's error body for an error message: redacted before
 * it is cut, so a key that straddles the cut cannot leave its first half behind. */
export const upstreamExcerpt = (body: string): string => redactSecrets(body).slice(0, 300);

/** What a rejected fetch says about itself: whether it was the timeout, and its
 * reason in words. A rejection can carry anything (null, a string, an object that
 * cannot be read or printed), so nothing about it is assumed. */
export function fetchFailure(err: unknown): { timedOut: boolean; why: string } {
	let timedOut = false;
	try {
		timedOut = (err as { name?: unknown } | null | undefined)?.name === "TimeoutError";
	} catch {
		// Unreadable: it is still a failed request.
	}
	return { timedOut, why: failureText(err) };
}

export class QuizModelError extends Error {
	constructor(message: string, readonly status = 502) {
		super(redactSecrets(message));
	}
}

/** One JSON-mode completion. `fetcher` is injectable for tests. */
export async function callJsonModel(
	prompt: { system: string; user: string },
	opts: { fetcher?: Fetcher; model?: ModelRef | null; maxTokens?: number; temperature?: number; timeoutMs?: number } = {},
): Promise<JsonCallResult> {
	const model = opts.model === undefined ? quizModel() : opts.model;
	if (!model) throw new QuizModelError("No model key: set GEMINI_API_KEY or FIREWORKS_API_KEY (or LH_QUIZ_MODEL).", 503);
	const fetcher = opts.fetcher ?? fetch;
	const maxTokens = opts.maxTokens ?? 4096;
	const temperature = opts.temperature ?? 0.4;
	let text = "";
	let inputTokens: number | undefined;
	let outputTokens: number | undefined;
	const timeoutMs = opts.timeoutMs ?? 100_000;
	if (model.provider === "google") {
		const key = headerSafe(keyValue("GEMINI_API_KEY") ?? "");
		if (key === "") throw new QuizModelError("GEMINI_API_KEY missing", 503);
		if (key === null) throw new QuizModelError("GEMINI_API_KEY cannot be sent: it holds a line break or another character a request header cannot carry. Paste the key again.", 503);
		let res: Response;
		let bodyText: string;
		try {
			res = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.id)}:generateContent`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "x-goog-api-key": key },
				body: JSON.stringify({
					systemInstruction: { parts: [{ text: prompt.system }] },
					contents: [{ role: "user", parts: [{ text: prompt.user }] }],
					generationConfig: { responseMimeType: "application/json", temperature, maxOutputTokens: maxTokens },
				}),
				signal: AbortSignal.timeout(timeoutMs),
			});
			bodyText = await res.text();
		} catch (err) {
			const { timedOut, why } = fetchFailure(err);
			if (timedOut) throw new QuizModelError(`Gemini ${model.id} did not answer within ${timeoutMs / 1000}s`, 504);
			throw new QuizModelError(`Gemini ${model.id} request failed: ${why}`);
		}
		if (!res.ok) throw new QuizModelError(`Gemini ${model.id} answered ${res.status}: ${upstreamExcerpt(bodyText)}`);
		const data = JSON.parse(bodyText) as {
			candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
			usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
		};
		text = (data.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
		inputTokens = data.usageMetadata?.promptTokenCount;
		outputTokens = data.usageMetadata?.candidatesTokenCount;
	} else {
		const key = headerSafe(keyValue("FIREWORKS_API_KEY") ?? "");
		if (key === "") throw new QuizModelError("FIREWORKS_API_KEY missing", 503);
		if (key === null) throw new QuizModelError("FIREWORKS_API_KEY cannot be sent: it holds a line break or another character a request header cannot carry. Paste the key again.", 503);
		let res: Response;
		let bodyText: string;
		try {
			res = await fetcher("https://api.fireworks.ai/inference/v1/chat/completions", {
				method: "POST",
				headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "User-Agent": "learnharness-quiz/1.0" },
				body: JSON.stringify({
					model: model.id,
					messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }],
					response_format: { type: "json_object" },
					temperature,
					max_tokens: maxTokens,
				}),
				signal: AbortSignal.timeout(timeoutMs),
			});
			bodyText = await res.text();
		} catch (err) {
			const { timedOut, why } = fetchFailure(err);
			if (timedOut) throw new QuizModelError(`Fireworks ${model.id} did not answer within ${timeoutMs / 1000}s`, 504);
			throw new QuizModelError(`Fireworks ${model.id} request failed: ${why}`);
		}
		if (!res.ok) throw new QuizModelError(`Fireworks ${model.id} answered ${res.status}: ${upstreamExcerpt(bodyText)}`);
		const data = JSON.parse(bodyText) as {
			choices?: { message?: { content?: string } }[];
			usage?: { prompt_tokens?: number; completion_tokens?: number };
		};
		text = data.choices?.[0]?.message?.content ?? "";
		inputTokens = data.usage?.prompt_tokens;
		outputTokens = data.usage?.completion_tokens;
	}
	let value: unknown;
	try {
		value = extractJsonObject(text);
	} catch (err) {
		console.warn(`[quiz] ${model.provider}/${model.id} unparseable JSON (${text.length} chars): …${text.slice(Math.max(0, text.length - 200))}`);
		throw new QuizModelError(`${model.provider}/${model.id} returned unparseable JSON: ${(err as Error).message}`);
	}
	return { value, model: `${model.provider}/${model.id}`, inputTokens, outputTokens };
}

// ─── Sets ───────────────────────────────────────────────────────────────────

const inflight = new Map<string, Promise<QuizSet>>();

export interface QuizDeps {
	fetcher?: Fetcher;
	modelFetcher?: Fetcher;
	now?: () => number;
}

/** Build (or return the cached) quiz set for a source request. */
export async function ensureQuizSet(sourceId: string, req: QuizSourceRequest, deps: QuizDeps = {}): Promise<{ set: QuizSet; cached: boolean }> {
	const source = quizSource(sourceId);
	if (!source) throw new QuizSourceError(`unknown source "${sourceId}"`);
	const peek = source.peekSetId?.(req);
	if (peek) {
		const existing = readSet(peek);
		if (existing) return { set: existing, cached: true };
	}
	const { setId, bundle } = await source.load(req, { fetch: deps.fetcher ?? fetch });
	const existing = readSet(setId);
	if (existing) return { set: existing, cached: true };
	let job = inflight.get(setId);
	if (!job) {
		job = generateSet(setId, sourceId, bundle, deps).finally(() => inflight.delete(setId));
		inflight.set(setId, job);
	}
	return { set: await job, cached: false };
}

async function generateSet(setId: string, sourceId: string, bundle: SourceBundle, deps: QuizDeps): Promise<QuizSet> {
	if (!bundle.docs.some((d) => d.text.trim().length > 0)) throw new QuizSourceError("source had no text", 422);
	const count = Math.min(20, Math.max(4, bundle.docs.length * 2 + 2, DEFAULT_QUESTION_COUNT));
	const prompt = generationPrompt(bundle, count);
	const call = () => callJsonModel(prompt, { fetcher: deps.modelFetcher, maxTokens: 8192 });
	// One retry on a malformed reply: cheap models occasionally emit broken JSON on long outputs.
	const result = await call().catch((err) => {
		if (err instanceof QuizModelError && /unparseable JSON/.test(err.message)) return call();
		throw err;
	});
	const items = parseGeneratedItems(result.value, setId, bundle.docs);
	if (items.length < 3) throw new QuizModelError(`model produced only ${items.length} usable questions`);
	const set: QuizSet = {
		id: setId,
		sourceId,
		title: bundle.title,
		...(bundle.date ? { date: bundle.date } : {}),
		createdAt: (deps.now ?? Date.now)(),
		model: result.model,
		items,
	};
	writeJson(path.join(/* turbopackIgnore: true */ setsDir(), `${setId}.json`), set);
	return set;
}

// ─── Progress ───────────────────────────────────────────────────────────────

export function findItem(itemId: string): { set: QuizSet; item: QuizItem } | null {
	if (typeof itemId !== "string") return null;
	const hash = itemId.lastIndexOf("#");
	if (hash <= 0) return null;
	const set = readSet(itemId.slice(0, hash));
	const item = set?.items.find((i) => i.id === itemId);
	return set && item ? { set, item } : null;
}

export class QuizNotFoundError extends Error {}

/** Apply one verdict to an item's FSRS schedule and history. */
export function recordAnswer(itemId: string, verdict: QuizVerdict, response?: string, now = Date.now()) {
	if (!isVerdict(verdict)) throw new QuizSourceError("verdict must be correct, partial or wrong");
	if (!findItem(itemId)) throw new QuizNotFoundError(`no quiz item ${itemId}`);
	const progress = readProgress();
	const prior = progress.items[itemId];
	const schedule = fsrs.rate(prior?.schedule ?? fsrs.createSchedule(now), verdictRating(verdict), now);
	const history = [...(prior?.history ?? []), { at: now, verdict, ...(response ? { response: response.trim().slice(0, 500) } : {}) }].slice(-20);
	progress.items[itemId] = { schedule, history };
	writeJson(progressFile(), progress);
	return { itemId, verdict, due: schedule.due, scheduledDays: schedule.scheduled_days, reps: schedule.reps };
}

export function quizOverview(now = Date.now()): QuizOverview {
	const progress = readProgress();
	const sets = listSets().map((s) => summarizeSet(s, progress, now, quizIsDue));
	const midnight = new Date(now);
	midnight.setHours(0, 0, 0, 0);
	let reviewedToday = 0;
	for (const p of Object.values(progress.items)) if (p.history.some((h) => h.at >= +midnight)) reviewedToday++;
	const model = quizModel();
	return {
		sources: QUIZ_SOURCES.map((s) => ({ id: s.id, label: s.label, description: s.description, fields: s.fields })),
		sets,
		dueTotal: sets.reduce((n, s) => n + s.due, 0),
		reviewedToday,
		seenTotal: Object.keys(progress.items).length,
		model: model ? `${model.provider}/${model.id}` : null,
		teacher: teacherOverview(),
		tracks: STUDY_TRACKS.map((track) => summarizeStudyTrack(track, { version: 1, modules: {}, items: progress.items }, now, quizIsDue)),
		trackConfig: resolveTrackConfig(process.env),
	};
}

export function quizSession(opts: { setId?: string; limit?: number; now?: number } = {}): { queue: QueuedItem[]; topic: string } {
	const now = opts.now ?? Date.now();
	const limit = Math.min(25, Math.max(1, opts.limit ?? 8));
	const trackSet = opts.setId ? getTrackModuleSet(opts.setId) : null;
	if (trackSet) {
		const queue = buildSessionQueue([trackSet], readProgress(), { now, setId: trackSet.id, limit, isDue: quizIsDue });
		return { queue, topic: trackSet.title };
	}
	const sets = listSets();
	const queue = buildSessionQueue(sets, readProgress(), { now, setId: opts.setId, limit, isDue: quizIsDue });
	const chosen = opts.setId ? sets.find((s) => s.id === opts.setId) : undefined;
	const topic = chosen?.title ?? (queue.length ? "spaced review across everything you've studied" : "nothing queued");
	return { queue, topic };
}

/** Text / browser-voice mode: grade a typed or dictated answer, then record it. */
export async function gradeAndRecord(itemId: string, response: string, deps: QuizDeps = {}): Promise<QuizGradeResult> {
	const found = findItem(itemId);
	if (!found) throw new QuizNotFoundError(`no quiz item ${itemId}`);
	const { item } = found;
	if (item.rubricPoints?.length) {
		const mode = resolveTrackConfig(process.env).gradingMode;
		const rubric = evaluateRubricKeyPoints(
			{ question: item.question, answer: item.answer, explanation: item.explanation, rubricPoints: item.rubricPoints },
			response,
		);
		let verdict: QuizVerdict;
		let feedback: string;
		if (obviousMiss(response)) {
			verdict = "wrong";
			feedback = rubric.feedback || item.explanation || item.answer;
		} else if (mode === "keypoint") {
			verdict = rubric.suggestedVerdict;
			feedback = rubric.feedback;
		} else {
			try {
				const graded = parseGrade((await callJsonModel(gradingPrompt(item, response), { fetcher: deps.modelFetcher, maxTokens: 400, temperature: 0, timeoutMs: 25_000 })).value);
				const combined = combineHybridVerdict(graded, rubric);
				verdict = combined.verdict;
				feedback = combined.feedback;
			} catch (err) {
				if (mode === "hybrid" && err instanceof QuizModelError && err.status === 503) {
					verdict = rubric.suggestedVerdict;
					feedback = rubric.feedback;
				} else {
					throw err;
				}
			}
		}
		const recorded = recordAnswer(itemId, verdict, response, (deps.now ?? Date.now)());
		return {
			...recorded,
			feedback,
			answer: item.answer,
			explanation: item.explanation,
			rubric: {
				matchedPointIds: rubric.matchedPointIds,
				missingPointIds: rubric.missingPointIds,
				coverageRatio: rubric.coverageRatio,
				gradingMode: mode,
			},
		};
	}
	let verdict: QuizVerdict;
	let feedback: string;
	if (obviousMiss(response)) {
		verdict = "wrong";
		feedback = item.explanation || item.answer;
	} else {
		const graded = parseGrade((await callJsonModel(gradingPrompt(item, response), { fetcher: deps.modelFetcher, maxTokens: 400, temperature: 0, timeoutMs: 25_000 })).value);
		verdict = graded.verdict;
		feedback = graded.feedback;
	}
	const recorded = recordAnswer(itemId, verdict, response, (deps.now ?? Date.now)());
	return { ...recorded, feedback, answer: item.answer, explanation: item.explanation };
}

// ─── ElevenLabs voice agent ─────────────────────────────────────────────────

const XI = "https://api.elevenlabs.io";
/** Bump when the agent/tool config below changes so a stored agent is re-provisioned. */
export const VOICE_AGENT_CONFIG_VERSION = 1;

interface StoredAgent {
	agentId: string;
	toolId?: string;
	configVersion: number;
	createdAt: number;
}

export class VoiceUnavailableError extends Error {
	constructor(message: string, readonly status = 503) {
		super(redactSecrets(message));
	}
}

export function recordAnswerToolConfig() {
	return {
		tool_config: {
			type: "client",
			name: "record_answer",
			description: "Record the learner's result for one quiz question. Call it right after judging each answer, before giving feedback.",
			expects_response: true,
			response_timeout_secs: 20,
			parameters: {
				type: "object",
				required: ["item_id", "verdict"],
				properties: {
					item_id: { type: "string", description: "The item_id of the question just answered, exactly as listed in your instructions." },
					verdict: { type: "string", description: "One of: correct, partial, wrong." },
				},
			},
		},
	};
}

export function voiceAgentConfig(toolId: string, env: Record<string, string | undefined> = process.env) {
	return {
		name: "LearnHarness Quiz Teacher",
		conversation_config: {
			agent: {
				first_message: "Hey Taj — ready for a quick quiz?",
				language: "en",
				prompt: {
					prompt: "You are a spoken quiz teacher. Session-specific instructions arrive as an override.",
					llm: env.ELEVENLABS_AGENT_LLM?.trim() || "gemini-2.5-flash",
					temperature: 0.4,
					tool_ids: [toolId],
				},
			},
			tts: { model_id: env.ELEVENLABS_TTS_MODEL?.trim() || "eleven_flash_v2_5", voice_id: env.ELEVENLABS_VOICE_ID?.trim() || "cjVigY5qzO86Huf0OWal" },
			conversation: { max_duration_seconds: Number(env.LH_QUIZ_MAX_CALL_SECONDS) > 0 ? Number(env.LH_QUIZ_MAX_CALL_SECONDS) : 600 },
		},
		platform_settings: {
			overrides: { conversation_config_override: { agent: { first_message: true, prompt: { prompt: true } } } },
		},
	};
}

const XI_TIMEOUT_MS = 20_000;

/** One ElevenLabs call. The answer's fields, or {} when a 200 carries anything but a
 * JSON object (null, a number, a list, text that is not JSON): the callers then
 * report the field they did not get. Every failure is a VoiceUnavailableError:
 * 504 for the timeout, 502 for any other failed request or a non-2xx answer. */
async function xi(fetcher: Fetcher, key: string, pathname: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
	// Refused here, before any request: the platform's own error for such a header quotes the whole key.
	const sent = headerSafe(key);
	if (sent === null) throw new VoiceUnavailableError("ELEVENLABS_API_KEY cannot be sent: it holds a line break or another character a request header cannot carry. Paste the key again.");
	const call = `ElevenLabs ${init.method ?? "GET"} ${pathname.split("?")[0]}`;
	let res: Response;
	let text: string;
	try {
		res = await fetcher(`${XI}${pathname}`, {
			...init,
			headers: { "xi-api-key": sent, "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) },
			signal: AbortSignal.timeout(XI_TIMEOUT_MS),
		});
		text = await res.text();
	} catch (err) {
		const { timedOut, why } = fetchFailure(err);
		throw timedOut
			? new VoiceUnavailableError(`${call} did not answer within ${XI_TIMEOUT_MS / 1000}s`, 504)
			: new VoiceUnavailableError(`${call} request failed: ${why}`, 502);
	}
	if (!res.ok) throw new VoiceUnavailableError(`${call} answered ${res.status}: ${upstreamExcerpt(text)}`, 502);
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return {};
	}
	return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
}

/** An id or token from a provider's answer: a string that holds more than whitespace, or nothing. */
const textField = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);

/** The ElevenLabs key as stored. Empty or only whitespace is not a key: there is
 * nothing to send. Read at each use, so a key removed between two calls is seen. */
function elevenLabsKey(): string {
	const key = keyValue("ELEVENLABS_API_KEY");
	if (!key?.trim()) throw new VoiceUnavailableError("ELEVENLABS_API_KEY is not set — add it to Vercel env vars or .env.local.");
	return key;
}

let provisioning: Promise<string> | null = null;

/** The agent id: ELEVENLABS_AGENT_ID, else the stored agent, else create one (deduped across concurrent calls). */
export function ensureVoiceAgent(deps: QuizDeps = {}): Promise<string> {
	provisioning ??= provisionVoiceAgent(deps).finally(() => { provisioning = null; });
	return provisioning;
}

async function provisionVoiceAgent(deps: QuizDeps): Promise<string> {
	const key = elevenLabsKey();
	const pinned = process.env.ELEVENLABS_AGENT_ID?.trim();
	if (pinned) return pinned;
	const stored = readJson<StoredAgent>(agentFile());
	const storedId = textField(stored?.agentId);
	if (storedId && stored?.configVersion === VOICE_AGENT_CONFIG_VERSION) return storedId;
	const fetcher = deps.fetcher ?? fetch;
	// Ids are checked as non-empty strings, not for truthiness: a number or an object must not be stored or sent on.
	const tool = await xi(fetcher, key, "/v1/convai/tools", { method: "POST", body: JSON.stringify(recordAnswerToolConfig()) });
	const toolId = textField(tool.id) ?? textField(tool.tool_id);
	if (!toolId) throw new VoiceUnavailableError("ElevenLabs tool creation returned no id", 502);
	const agent = await xi(fetcher, key, "/v1/convai/agents/create", { method: "POST", body: JSON.stringify(voiceAgentConfig(toolId)) });
	const agentId = textField(agent.agent_id);
	if (!agentId) throw new VoiceUnavailableError("ElevenLabs agent creation returned no agent_id", 502);
	writeJson(agentFile(), { agentId, toolId, configVersion: VOICE_AGENT_CONFIG_VERSION, createdAt: (deps.now ?? Date.now)() } satisfies StoredAgent);
	return agentId;
}

/** A short-lived WebRTC conversation token for the quiz agent, provisioning
 * the agent on first use. The API key never leaves the server. */
export async function mintVoiceConversationToken(deps: QuizDeps = {}): Promise<string> {
	const agentId = await ensureVoiceAgent(deps);
	// Read again, and checked again: provisioning can take a minute, and the key may be gone by now.
	const key = elevenLabsKey();
	const fetcher = deps.fetcher ?? fetch;
	const token = textField((await xi(fetcher, key, `/v1/convai/conversation/token?agent_id=${encodeURIComponent(agentId)}`)).token);
	if (!token) throw new VoiceUnavailableError("ElevenLabs returned no conversation token", 502);
	// The token is the one provider value the browser gets. One that holds a live key is not a
	// token to pass on: refuse it rather than hand a key to the page.
	if (redactSecrets(token) !== token) throw new VoiceUnavailableError("ElevenLabs returned a conversation token that holds an API key; it was not passed on", 502);
	return token;
}
