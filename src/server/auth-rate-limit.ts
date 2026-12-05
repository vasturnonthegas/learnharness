/**
 * Login brute-force limits (cloud web mode).
 *
 *  - Per IP: 5 failures in 15 minutes, then 429 until the oldest ages out.
 *  - Global: 20 failures in an hour across all IPs, then a cooldown for everyone.
 *
 * Serverless instances share nothing, so the failure log lives in a backend:
 * Upstash Redis REST (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) when
 * configured, else a private Vercel Blob (_auth/rate-limit.json) when
 * BLOB_READ_WRITE_TOKEN is set, else an in-memory Map (development, tests).
 * The whole log is one small JSON document, read-modify-written per attempt.
 */

type Env = Record<string, string | undefined>;

export const PER_IP_LIMIT = 5;
export const PER_IP_WINDOW_MS = 15 * 60_000;
export const GLOBAL_LIMIT = 20;
export const GLOBAL_WINDOW_MS = 60 * 60_000;

/** Failure timestamps (ms since the epoch). */
export interface RateState {
	ip: Record<string, number[]>;
	global: number[];
}

export interface RateLimitBackend {
	get(): Promise<RateState>;
	set(state: RateState): Promise<void>;
}

const emptyState = (): RateState => ({ ip: {}, global: [] });

function sanitizeState(raw: unknown): RateState {
	if (!raw || typeof raw !== "object") return emptyState();
	const record = raw as { ip?: unknown; global?: unknown };
	const numbers = (value: unknown) => (Array.isArray(value) ? value.filter((n): n is number => typeof n === "number" && Number.isFinite(n)) : []);
	const ip: Record<string, number[]> = {};
	if (record.ip && typeof record.ip === "object" && !Array.isArray(record.ip)) {
		for (const [key, value] of Object.entries(record.ip)) {
			const list = numbers(value);
			if (list.length) ip[key] = list;
		}
	}
	return { ip, global: numbers(record.global) };
}

export function createMemoryBackend(): RateLimitBackend {
	let current = emptyState();
	return {
		async get() { return structuredClone(current); },
		async set(next) { current = structuredClone(next); },
	};
}

const UPSTASH_KEY = "lh:auth-rate-limit";

function createUpstashBackend(url: string, token: string): RateLimitBackend {
	const base = url.replace(/\/+$/, "");
	const headers = { Authorization: `Bearer ${token}` };
	return {
		async get() {
			const response = await fetch(`${base}/get/${encodeURIComponent(UPSTASH_KEY)}`, { headers, cache: "no-store" });
			if (!response.ok) throw new Error(`Upstash GET failed (${response.status})`);
			const { result } = (await response.json()) as { result?: string | null };
			return result ? sanitizeState(JSON.parse(result)) : emptyState();
		},
		async set(state) {
			const ttl = Math.ceil(GLOBAL_WINDOW_MS / 1000);
			const response = await fetch(`${base}/set/${encodeURIComponent(UPSTASH_KEY)}?EX=${ttl}`, {
				method: "POST",
				headers,
				body: JSON.stringify(state),
			});
			if (!response.ok) throw new Error(`Upstash SET failed (${response.status})`);
		},
	};
}

const BLOB_KEY = "_auth/rate-limit.json";

function createBlobBackend(): RateLimitBackend {
	return {
		async get() {
			const { get } = await import("@vercel/blob");
			const result = await get(BLOB_KEY, { access: "private", useCache: false });
			if (!result || result.statusCode !== 200) return emptyState();
			try {
				return sanitizeState(JSON.parse(await new Response(result.stream).text()));
			} catch {
				return emptyState();
			}
		},
		async set(state) {
			const { put } = await import("@vercel/blob");
			await put(BLOB_KEY, JSON.stringify(state), {
				access: "private",
				allowOverwrite: true,
				addRandomSuffix: false,
				contentType: "application/json",
			});
		},
	};
}

export function selectRateLimitBackend(env: Env = process.env): RateLimitBackend {
	if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) return createUpstashBackend(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
	if (env.BLOB_READ_WRITE_TOKEN) return createBlobBackend();
	return createMemoryBackend();
}

interface LimiterGlobal { __lhAuthRateLimit?: RateLimitBackend }

function backend(): RateLimitBackend {
	const g = globalThis as typeof globalThis & LimiterGlobal;
	return (g.__lhAuthRateLimit ??= selectRateLimitBackend());
}

/** Tests: replace the backend, or pass null to select again from the environment. */
export function setRateLimitBackendForTests(next: RateLimitBackend | null): void {
	const g = globalThis as typeof globalThis & LimiterGlobal;
	if (next) g.__lhAuthRateLimit = next;
	else delete g.__lhAuthRateLimit;
}

function prune(state: RateState, now: number): RateState {
	const ip: Record<string, number[]> = {};
	for (const [key, list] of Object.entries(state.ip)) {
		const kept = list.filter((t) => now - t < PER_IP_WINDOW_MS);
		if (kept.length) ip[key] = kept;
	}
	return { ip, global: state.global.filter((t) => now - t < GLOBAL_WINDOW_MS) };
}

/** Seconds until the window holding `limit` failures frees a slot. */
function waitFor(failures: number[], limit: number, windowMs: number, now: number): number {
	if (failures.length < limit) return 0;
	const sorted = [...failures].sort((a, b) => a - b);
	const freesAt = sorted[sorted.length - limit]! + windowMs;
	return Math.max(1, Math.ceil((freesAt - now) / 1000));
}

export async function checkLoginAllowed(ip: string, now: number = Date.now()): Promise<{ allowed: true } | { allowed: false; retryAfterS: number }> {
	const state = prune(await backend().get(), now);
	const retryAfterS = Math.max(
		waitFor(state.ip[ip] ?? [], PER_IP_LIMIT, PER_IP_WINDOW_MS, now),
		waitFor(state.global, GLOBAL_LIMIT, GLOBAL_WINDOW_MS, now),
	);
	return retryAfterS > 0 ? { allowed: false, retryAfterS } : { allowed: true };
}

export async function recordLoginFailure(ip: string, now: number = Date.now()): Promise<void> {
	const state = prune(await backend().get(), now);
	state.ip[ip] = [...(state.ip[ip] ?? []), now];
	state.global.push(now);
	await backend().set(state);
}

/** A successful login clears that IP's failures. The global log stays. */
export async function recordLoginSuccess(ip: string, now: number = Date.now()): Promise<void> {
	const state = prune(await backend().get(), now);
	if (!(ip in state.ip)) return;
	delete state.ip[ip];
	await backend().set(state);
}

/** The first X-Forwarded-For entry on Vercel (set by its edge); elsewhere one shared "local" bucket. */
export function clientIpFor(request: Request, env: Env = process.env): string {
	if (env.VERCEL !== "1") return "local";
	return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
