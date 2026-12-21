/**
 * Live AI teacher — provider registry, session grants, the one tool executor
 * and the built-in provider's model turn.
 *
 * Providers, in TEACHER_PROVIDER_ORDER: Inkling Interaction (registered, never
 * ready until its API is public), an ElevenLabs agent (browser ↔ ElevenLabs
 * WebRTC; this server only mints the token) and the built-in teacher (browser
 * speech; teacherTurn runs one Fireworks chat turn with tools per learner
 * utterance). Every record_answer, whoever makes it, ends in runTeacherTool →
 * recordAnswer (FSRS).
 *
 * Stateless: the browser echoes startedAt and the queue ids on every call, and
 * "this session" is the progress history written since startedAt.
 */
import {
	parseRecordArgs,
	sanitizeSpeech,
	teacherPrompt,
	TEACHER_OPENING_CUE,
	TEACHER_PROVIDER_ORDER,
	TEACHER_TOOLS,
	type TeacherGrant,
	type TeacherOverview,
	type TeacherProviderId,
	type TeacherProviderStatus,
	type TeacherQueueEntry,
	type TeacherRecorded,
	type TeacherToolRequest,
	type TeacherToolResult,
	type TeacherTurnMessage,
	type TeacherTurnRequest,
	type TeacherTurnResult,
} from "../core/teacher.ts";
import { isVerdict, type QueuedItem, type QuizProgress, type QuizSet, type QuizVerdict } from "../core/quiz.ts";
import { evaluateRubricKeyPoints } from "../core/tracks.ts";
import { keyValue } from "./keys.ts";
import { QuizSourceError, type Fetcher } from "./quiz-sources.ts";
import {
	fetchFailure,
	findItem,
	headerSafe,
	mintVoiceConversationToken,
	QuizModelError,
	quizSession,
	readProgress,
	readSet,
	recordAnswer,
	upstreamExcerpt,
	VoiceUnavailableError,
	type QuizDeps,
} from "./quiz.ts";

export interface TeacherDeps extends QuizDeps {
	/** Where LH_TEACHER_MODEL and LH_TEACHER_REASONING_EFFORT are read (default process.env). */
	env?: Record<string, string | undefined>;
}

// ─── Model ──────────────────────────────────────────────────────────────────

const DEFAULT_TEACHER_MODEL = "accounts/fireworks/models/inkling-2-mini";

/** LH_TEACHER_MODEL ("fireworks/<id>") wins, else Inkling 2 Mini. Only Fireworks is supported for now. */
export function teacherModel(env: Record<string, string | undefined> = process.env): { provider: "fireworks"; id: string } {
	const override = env.LH_TEACHER_MODEL?.trim() ?? "";
	const id = override.startsWith("fireworks/") ? override.slice("fireworks/".length).trim() : "";
	return { provider: "fireworks", id: id || DEFAULT_TEACHER_MODEL };
}

/** Default "low": default reasoning sometimes spends the whole budget thinking
 * and says nothing, and "none" hangs. "omit" leaves the field out. */
function reasoningEffort(env: Record<string, string | undefined>): string | undefined {
	const value = env.LH_TEACHER_REASONING_EFFORT?.trim();
	if (!value) return "low";
	return value === "omit" ? undefined : value;
}

// ─── Providers ──────────────────────────────────────────────────────────────

/** A session about to start: the queue, its topic and the server clock. */
export interface TeacherSession {
	queue: QueuedItem[];
	topic: string;
	startedAt: number;
}

export interface TeacherProvider {
	id: TeacherProviderId;
	label: string;
	status(): TeacherProviderStatus;
	start(session: TeacherSession, deps: TeacherDeps): Promise<TeacherGrant>;
}

const queueEntries = (queue: QueuedItem[]): TeacherQueueEntry[] => queue.map((q) => ({ id: q.id, question: q.question, kind: q.kind }));

/** True when the key is set. A value that is empty or only whitespace is not a key:
 * nothing could be sent, so it must not make a provider look ready. */
const hasKey = (id: string): boolean => Boolean(keyValue(id)?.trim());

const REGISTRY: Record<TeacherProviderId, TeacherProvider> = {
	inkling: {
		id: "inkling",
		label: "Inkling Interaction",
		status: () => ({
			id: "inkling",
			label: "Inkling Interaction",
			ready: false,
			reason: hasKey("INKLING_API_KEY")
				? "Key found, but the adapter is not written yet: the Interaction API has no public docs."
				: "Interaction API is a waitlist preview; no access yet.",
		}),
		// Never ready: once the Interaction API is documented, mint its session
		// here (teacherPrompt + TEACHER_TOOLS) and add the fields to InklingTeacherGrant.
		start: async () => {
			throw new VoiceUnavailableError(REGISTRY.inkling.status().reason ?? "Inkling Interaction is not available.");
		},
	},
	elevenlabs: {
		id: "elevenlabs",
		label: "ElevenLabs agent",
		status: () => hasKey("ELEVENLABS_API_KEY")
			? { id: "elevenlabs", label: "ElevenLabs agent", ready: true }
			: { id: "elevenlabs", label: "ElevenLabs agent", ready: false, reason: "Add ELEVENLABS_API_KEY to use the ElevenLabs agent." },
		start: async ({ queue, topic, startedAt }, deps) => ({
			provider: "elevenlabs",
			startedAt,
			topic,
			queue: queueEntries(queue),
			conversationToken: await mintVoiceConversationToken(deps),
			prompt: teacherPrompt(queue, topic, { canEndSession: false }),
			firstMessage: queue.length === 1 ? "Hey Taj — one question today. Ready?" : `Hey Taj — ${queue.length} questions on ${topic.split(" — ")[0]}. Ready?`,
		}),
	},
	builtin: {
		id: "builtin",
		label: "Built-in voice",
		status: () => {
			const { id } = teacherModel();
			const detail = `browser speech + ${id.slice(id.lastIndexOf("/") + 1)} on Fireworks`;
			return hasKey("FIREWORKS_API_KEY")
				? { id: "builtin", label: "Built-in voice", ready: true, detail }
				: { id: "builtin", label: "Built-in voice", ready: false, reason: "Add FIREWORKS_API_KEY to run the built-in teacher.", detail };
		},
		start: async ({ queue, topic, startedAt }, deps) => {
			const model = teacherModel(deps.env);
			return { provider: "builtin", startedAt, topic, queue: queueEntries(queue), model: `${model.provider}/${model.id}` };
		},
	},
};

/** The registry, in preference order. */
export const TEACHER_PROVIDERS: readonly TeacherProvider[] = TEACHER_PROVIDER_ORDER.map((id) => REGISTRY[id]);

function pickProvider(statuses: TeacherProviderStatus[], preferred?: TeacherProviderId): TeacherProviderId {
	const forced = preferred ?? (process.env.LH_TEACHER_PROVIDER?.trim() || undefined);
	if (forced) {
		const status = statuses.find((s) => s.id === forced);
		if (!status) throw new VoiceUnavailableError(`LH_TEACHER_PROVIDER "${forced}" is not a teacher provider (use ${TEACHER_PROVIDER_ORDER.join(", ")}).`);
		if (!status.ready) throw new VoiceUnavailableError(status.reason ?? `${status.label} is not ready.`);
		return status.id;
	}
	const ready = statuses.find((s) => s.ready);
	if (!ready) throw new VoiceUnavailableError(`No teacher provider is ready. ${statuses.map((s) => `${s.label}: ${s.reason}`).join(" ")}`, 503);
	return ready.id;
}

/** The provider a new session uses: `preferred` (the start request) or
 * LH_TEACHER_PROVIDER forces one and fails with its reason when it is not
 * ready; otherwise the first ready provider in TEACHER_PROVIDER_ORDER. */
export function resolveTeacherProvider(preferred?: TeacherProviderId): TeacherProvider {
	return REGISTRY[pickProvider(TEACHER_PROVIDERS.map((p) => p.status()), preferred)];
}

export function teacherOverview(): TeacherOverview {
	const providers = TEACHER_PROVIDERS.map((p) => p.status());
	let active: TeacherProviderId | null;
	try {
		active = pickProvider(providers);
	} catch {
		active = null;
	}
	return { active, providers };
}

/** Pick the provider, build the queue and hand back what the browser needs to run the session. */
export async function startTeacherSession(opts: { setId?: string; limit?: number; provider?: TeacherProviderId } = {}, deps: TeacherDeps = {}): Promise<TeacherGrant> {
	const provider = resolveTeacherProvider(opts.provider);
	const startedAt = (deps.now ?? Date.now)();
	const { queue, topic } = quizSession({ setId: opts.setId, limit: opts.limit, now: startedAt });
	if (!queue.length) throw new QuizSourceError("nothing to quiz — generate a set first", 409);
	return provider.start({ queue, topic, startedAt }, deps);
}

// ─── Tool executor ──────────────────────────────────────────────────────────

/** A record's own entry. Ids arrive from the browser, and one spelled like an
 * Object.prototype member ("constructor", "toString") must read as absent, not
 * as that member. */
const own = <T>(record: Record<string, T>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);
const isProtoKey = (k: string): boolean => k === "__proto__" || k === "constructor" || k === "prototype";

function statusFrom(progress: QuizProgress, queueIds: readonly string[], startedAt: number): Record<string, QuizVerdict> {
	const status: Record<string, QuizVerdict> = {};
	for (const id of queueIds) {
		const entry = own(progress.items, id)?.history.findLast((h) => h.at >= startedAt);
		if (entry) status[id] = entry.verdict;
	}
	return status;
}

/** Each queue item's verdict from this session (a history entry at or after
 * startedAt). Items without one are absent. */
export function sessionStatus(queueIds: readonly string[], startedAt: number): Record<string, QuizVerdict> {
	return statusFrom(readProgress(), queueIds, startedAt);
}

/** "in 6 minutes" / "tomorrow" / "in 3 days", from the schedule just written. */
function nextReview(recorded: TeacherRecorded, now: number): string {
	if (recorded.scheduledDays >= 2) return `in ${recorded.scheduledDays} days`;
	if (recorded.scheduledDays === 1) return "tomorrow";
	const minutes = Math.max(1, Math.round((recorded.due - now) / 60_000));
	return `in ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export interface TeacherToolContext extends TeacherToolRequest {
	/** What the learner just said (built-in provider); kept as the history response. */
	response?: string;
	/** Verdicts already known for this session (e.g. echoed from client across serverless cold starts). */
	knownStatus?: Record<string, QuizVerdict>;
}

/** The one executor for teacher tool calls, whichever provider makes them.
 * Validates the item against the session queue and records at most one
 * verdict per item per session. The message goes back to the model. */
export function runTeacherTool(ctx: TeacherToolContext, deps: TeacherDeps = {}): TeacherToolResult {
	if (ctx.name === "end_session") return { ok: true, message: "ok; the call ends after your next spoken reply. Give the recap and goodbye now.", ended: true };
	if (ctx.name !== "record_answer") return { ok: false, message: `error: unknown tool ${ctx.name}` };
	const args = parseRecordArgs(ctx.args);
	if ("error" in args) return { ok: false, message: `error: ${args.error}` };
	if (!ctx.queue.includes(args.itemId)) return { ok: false, message: `error: "${args.itemId}" is not one of this session's items; use an item_id exactly as listed` };
	const status = sessionStatus(ctx.queue, ctx.startedAt);
	const known = ctx.knownStatus ?? {};
	const prior = own(status, args.itemId) ?? own(known, args.itemId);
	if (prior) return { ok: true, message: `already recorded as ${prior} this session; do not record it again` };
	const now = (deps.now ?? Date.now)();
	const recorded: TeacherRecorded = recordAnswer(args.itemId, args.verdict, ctx.response, now);
	if (ctx.response) {
		const item = findItem(args.itemId)?.item;
		if (item?.rubricPoints?.length) {
			const m = evaluateRubricKeyPoints(
				{ question: item.question, answer: item.answer, explanation: item.explanation, rubricPoints: item.rubricPoints },
				ctx.response,
			);
			recorded.rubricMatch = {
				matchedPointIds: m.matchedPointIds,
				missingPointIds: m.missingPointIds,
				coverageRatio: m.coverageRatio,
			};
		}
	}
	const last = ctx.queue.every((id) => id === args.itemId || Boolean(own(status, id) ?? own(known, id)));
	const hint = last ? `. That was the last item. ${ctx.canEndSession ? "Call end_session now." : "Wrap up now."}` : "";
	return { ok: true, message: `recorded; next review ${nextReview(recorded, now)}${hint}`, recorded };
}

// ─── Built-in turn ──────────────────────────────────────────────────────────

const FIREWORKS_CHAT = "https://api.fireworks.ai/inference/v1/chat/completions";
const MAX_QUEUE = 25;
const MAX_TEXT = 4000;
const HISTORY_ENTRIES = 24;
const HISTORY_CLIP = 1200;
const MAX_MODEL_CALLS = 4;
const MODEL_TIMEOUT_MS = 20_000;
const LOST_THREAD = "Sorry, I lost my thread. Could you say that again?";

interface ToolCall {
	id: string;
	type: "function";
	function: { name: string; arguments: string };
}

type ChatMessage =
	| { role: "system" | "user"; content: string }
	| { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
	| { role: "tool"; tool_call_id: string; content: string };

interface ModelReply {
	content: string | null;
	toolCalls: ToolCall[];
}

/** One non-streamed chat completion. reasoning_content is never read, so it is never sent back. */
async function callTeacherModel(
	messages: ChatMessage[],
	opts: { modelId: string; fetcher: Fetcher; reasoningEffort?: string; toolChoice?: "none"; callIndex: number },
): Promise<ModelReply> {
	// The key travels trimmed: inside "Bearer <key>" a line break pasted in front of it would
	// sit in the middle of the header value, where fetch refuses it instead of dropping it.
	const key = headerSafe(keyValue("FIREWORKS_API_KEY") ?? "");
	if (key === "") throw new QuizModelError("FIREWORKS_API_KEY missing", 503);
	// Refused here, before any request: the platform's own error for such a header quotes the whole key.
	if (key === null) throw new QuizModelError("FIREWORKS_API_KEY cannot be sent: it holds a line break or another character a request header cannot carry. Paste the key again.", 503);
	let res: Response;
	let text: string;
	try {
		res = await opts.fetcher(FIREWORKS_CHAT, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "User-Agent": "learnharness-quiz/1.0" },
			body: JSON.stringify({
				model: opts.modelId,
				messages,
				tools: TEACHER_TOOLS.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
				...(opts.toolChoice ? { tool_choice: opts.toolChoice } : {}),
				temperature: 0.4,
				max_tokens: 1200,
				...(opts.reasoningEffort ? { reasoning_effort: opts.reasoningEffort } : {}),
			}),
			signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
		});
		text = await res.text();
	} catch (err) {
		const { timedOut, why } = fetchFailure(err);
		if (timedOut) throw new QuizModelError(`Fireworks ${opts.modelId} did not answer within ${MODEL_TIMEOUT_MS / 1000}s`, 504);
		throw new QuizModelError(`Fireworks ${opts.modelId} request failed: ${why}`);
	}
	if (!res.ok) throw new QuizModelError(`Fireworks ${opts.modelId} answered ${res.status}: ${upstreamExcerpt(text)}`);
	// Any JSON value can arrive with a 200 (null, a number, a list): one without a message reads as an empty reply.
	let data: { choices?: { message?: { content?: unknown; tool_calls?: unknown } }[] } | null;
	try {
		data = JSON.parse(text);
	} catch {
		throw new QuizModelError(`Fireworks ${opts.modelId} returned unparseable JSON`);
	}
	const message = data?.choices?.[0]?.message;
	const rawCalls: unknown[] = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
	const toolCalls = rawCalls.map((raw, i): ToolCall => {
		const call = (raw ?? {}) as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
		const args = call.function?.arguments;
		return {
			id: typeof call.id === "string" && call.id ? call.id : `call_${opts.callIndex}_${i}`,
			type: "function",
			function: {
				name: typeof call.function?.name === "string" ? call.function.name : "",
				arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}),
			},
		};
	});
	return { content: typeof message?.content === "string" ? message.content : null, toolCalls };
}

/** The session's items, or null when any id no longer exists. An item is a
 * review when it has history from before the session started. */
function sessionItems(ids: readonly string[], startedAt: number, progress: QuizProgress): QueuedItem[] | null {
	const sets = new Map<string, QuizSet | null>();
	const items: QueuedItem[] = [];
	for (const id of ids) {
		const setId = id.slice(0, Math.max(0, id.lastIndexOf("#")));
		if (!sets.has(setId)) sets.set(setId, setId ? readSet(setId) : null);
		const set = sets.get(setId);
		const item = set?.items.find((i) => i.id === id);
		if (!set || !item) return null;
		const review = own(progress.items, id)?.history.some((h) => h.at < startedAt) ?? false;
		items.push({ ...item, setId: set.id, kind: review ? "review" : "new" });
	}
	return items;
}

/** The built-in teacher's turn: the learner's words in, what to say out.
 * At most four model calls with tools, then one tool-free call if nothing was
 * said; never returns silence. A failure (the model, or a tool call that
 * throws) is an error only while nothing was written: after a verdict, the
 * turn returns it with what was said. */
export async function teacherTurn(request: TeacherTurnRequest, deps: TeacherDeps = {}): Promise<TeacherTurnResult> {
	if (request.text !== null && request.text.length > MAX_TEXT) throw new QuizSourceError(`text too long (${MAX_TEXT} characters max)`, 413);
	// Only null opens a session; a blank turn would reach the model as an empty message.
	if (request.text !== null && !request.text.trim()) throw new QuizSourceError("text is empty — send what the learner said, or null to open the session");
	const { startedAt, queue: ids } = request;
	const progress = readProgress();
	const items = ids.length >= 1 && ids.length <= MAX_QUEUE ? sessionItems(ids, startedAt, progress) : null;
	if (!items) throw new QuizSourceError("this session is out of date — start a new one", 409);
	const mergedStatus: Record<string, QuizVerdict> = {};
	if (request.recordedVerdicts) {
		for (const id of ids) {
			if (isProtoKey(id)) continue;
			const v = own(request.recordedVerdicts, id);
			if (v) mergedStatus[id] = v;
		}
	}
	const diskStatus = statusFrom(progress, ids, startedAt);
	for (const id of ids) {
		if (isProtoKey(id)) continue;
		const v = own(diskStatus, id);
		if (v) mergedStatus[id] = v;
	}
	const messages: ChatMessage[] = [
		{ role: "system", content: teacherPrompt(items, request.topic, { canEndSession: true, status: mergedStatus }) },
		...request.history.slice(-HISTORY_ENTRIES).map((m: TeacherTurnMessage): ChatMessage => ({ role: m.role === "teacher" ? "assistant" : "user", content: m.text.slice(0, HISTORY_CLIP) })),
		{ role: "user", content: request.text ?? TEACHER_OPENING_CUE },
	];
	const env = deps.env ?? process.env;
	const modelId = teacherModel(env).id;
	const call = (callIndex: number, toolChoice?: "none") => callTeacherModel(messages, {
		modelId,
		fetcher: deps.modelFetcher ?? fetch,
		reasoningEffort: reasoningEffort(env),
		toolChoice,
		callIndex,
	});
	const said: string[] = [];
	const recorded: TeacherRecorded[] = [];
	const recordedThisTurn = new Set<string>();
	let ended = false;
	/** Something failed after this turn had already written a verdict. */
	let cutShort = false;
	// A verdict written this turn must still reach the browser, whose chips mirror the
	// disk: once one exists, a failure (the model, or a tool call that throws because
	// its item vanished or the write failed) ends the turn with what there is instead
	// of an error that would drop it.
	const keepWritten = (err: unknown) => {
		if (!recorded.length) throw err;
		cutShort = true;
	};
	rounds: for (let n = 0; n < MAX_MODEL_CALLS; n++) {
		let reply: ModelReply;
		try {
			reply = await call(n);
		} catch (err) {
			keepWritten(err);
			break;
		}
		if (reply.content?.trim()) said.push(reply.content.trim());
		if (!reply.toolCalls.length) break;
		messages.push({ role: "assistant", content: reply.content, tool_calls: reply.toolCalls });
		for (const toolCall of reply.toolCalls) {
			let result: TeacherToolResult;
			try {
				result = runTeacherTool({
					startedAt,
					queue: ids,
					name: toolCall.function.name,
					args: toolCall.function.arguments,
					canEndSession: true,
					knownStatus: mergedStatus,
					...(request.text ? { response: request.text } : {}),
				}, deps);
			} catch (err) {
				keepWritten(err);
				break rounds;
			}
			if (result.recorded) {
				recorded.push(result.recorded);
				recordedThisTurn.add(result.recorded.itemId);
				if (!isProtoKey(result.recorded.itemId)) mergedStatus[result.recorded.itemId] = result.recorded.verdict;
			}
			if (result.ended) ended = true;
			messages.push({ role: "tool", tool_call_id: toolCall.id, content: result.message });
		}
	}
	let say = sanitizeSpeech(said.join(" "), ids);
	if (!say && !cutShort) {
		try {
			say = sanitizeSpeech((await call(MAX_MODEL_CALLS, "none")).content ?? "", ids);
		} catch (err) {
			keepWritten(err);
		}
	}
	if (!say) say = LOST_THREAD;
	// The closing read can fail too (the store turned unreadable mid-turn). With a verdict
	// already written the turn still answers; whether the session is complete is then unknown.
	let complete = false;
	try {
		const status = sessionStatus(ids, startedAt);
		complete = ids.every((id) => Boolean(own(status, id) ?? (request.recordedVerdicts ? own(mergedStatus, id) : undefined) ?? (recordedThisTurn.has(id) ? "recorded" : undefined)));
	} catch (err) {
		if (!recorded.length) throw err;
	}
	// Cut short, the goodbye was never spoken: the session stays open so the next turn can end it properly.
	return { say, recorded, ended: ended && !cutShort, complete };
}

// ─── Request bodies ─────────────────────────────────────────────────────────

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A POST /api/quiz/teacher/turn body, or null when it is malformed. */
export function parseTeacherTurnRequest(body: unknown): TeacherTurnRequest | null {
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	const b = body as Record<string, unknown>;
	if (!isTime(b.startedAt) || !isStringArray(b.queue) || typeof b.topic !== "string" || !Array.isArray(b.history)) return null;
	if (b.text !== null && typeof b.text !== "string") return null;
	const history: TeacherTurnMessage[] = [];
	for (const entry of b.history) {
		const m = (entry ?? {}) as Record<string, unknown>;
		if ((m.role !== "teacher" && m.role !== "learner") || typeof m.text !== "string") return null;
		history.push({ role: m.role, text: m.text });
	}
	let recordedVerdicts: Record<string, QuizVerdict> | undefined;
	if (b.recordedVerdicts !== undefined) {
		if (!b.recordedVerdicts || typeof b.recordedVerdicts !== "object" || Array.isArray(b.recordedVerdicts)) return null;
		const raw = b.recordedVerdicts as Record<string, unknown>;
		recordedVerdicts = {};
		for (const key of Object.keys(raw)) {
			const value = raw[key];
			if (!isVerdict(value)) return null;
			if (!isProtoKey(key)) recordedVerdicts[key] = value;
		}
	}
	return {
		startedAt: b.startedAt,
		queue: b.queue,
		topic: b.topic,
		history,
		text: b.text as string | null,
		...(recordedVerdicts !== undefined ? { recordedVerdicts } : {}),
	};
}

/** A POST /api/quiz/teacher/tool body, or null when it is malformed. */
export function parseTeacherToolRequest(body: unknown): TeacherToolRequest | null {
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	const b = body as Record<string, unknown>;
	if (!isTime(b.startedAt) || !isStringArray(b.queue) || typeof b.name !== "string") return null;
	if (b.canEndSession !== undefined && typeof b.canEndSession !== "boolean") return null;
	return { startedAt: b.startedAt, queue: b.queue, name: b.name, args: b.args, ...(b.canEndSession !== undefined ? { canEndSession: b.canEndSession } : {}) };
}
