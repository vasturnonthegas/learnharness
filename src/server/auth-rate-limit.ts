/**
 * Login brute-force limits (cloud web mode).
 *
 *  - Per IP: 5 failures in 15 minutes, then 429 until the window resets.
 *  - Global: 20 failures in an hour across all IPs, then a cooldown for everyone.
 *
 * Serverless instances share nothing, so the failure state lives in a backend:
 *  - Upstash Redis REST (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN):
 *    atomic INCR + EXPIRE NX pipelines per IP and global bucket.
 *  - Private Vercel Blob (_auth/rate-limit.json) when BLOB_READ_WRITE_TOKEN is set.
 *  - In-memory sliding window (development, tests).
 *
 * Backend errors propagate so /api/auth/login fails closed with 503.
 */

type Env = Record<string, string | undefined>;

export const PER_IP_LIMIT = 5;
export const PER_IP_WINDOW_MS = 15 * 60_000;
export const GLOBAL_LIMIT = 20;
export const GLOBAL_WINDOW_MS = 60 * 60_000;

const PER_IP_WINDOW_S = Math.ceil(PER_IP_WINDOW_MS / 1000);
const GLOBAL_WINDOW_S = Math.ceil(GLOBAL_WINDOW_MS / 1000);

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterS: number };

/** Failure timestamps (ms since the epoch) for state-backed stores. */
export interface RateState {
	ip: Record<string, number[]>;
	global: number[];
}

export interface RateLimitBackend {
	check(ip: string, now: number): Promise<RateLimitDecision>;
	/** Atomically reserve an attempt slot before password verification so
	 * concurrent requests cannot bypass the limit via check-then-increment. */
	consumeAttempt(ip: string, now: number): Promise<RateLimitDecision>;
	recordFailure(ip: string, now: number): Promise<RateLimitDecision>;
	recordSuccess(ip: string, now: number): Promise<void>;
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

function evaluateState(state: RateState, ip: string, now: number): RateLimitDecision {
	const retryAfterS = Math.max(
		waitFor(state.ip[ip] ?? [], PER_IP_LIMIT, PER_IP_WINDOW_MS, now),
		waitFor(state.global, GLOBAL_LIMIT, GLOBAL_WINDOW_MS, now),
	);
	return retryAfterS > 0 ? { allowed: false, retryAfterS } : { allowed: true };
}

export function createMemoryBackend(): RateLimitBackend {
	let current = emptyState();
	return {
		async check(ip, now) {
			current = prune(current, now);
			return evaluateState(current, ip, now);
		},
		async consumeAttempt(ip, now) {
			current = prune(current, now);
			const pre = evaluateState(current, ip, now);
			if (!pre.allowed) return pre;
			current.ip[ip] = [...(current.ip[ip] ?? []), now];
			current.global.push(now);
			return { allowed: true };
		},
		async recordFailure(ip, now) {
			current = prune(current, now);
			current.ip[ip] = [...(current.ip[ip] ?? []), now];
			current.global.push(now);
			return evaluateState(current, ip, now);
		},
		async recordSuccess(ip, now) {
			current = prune(current, now);
			delete current.ip[ip];
		},
	};
}

const UPSTASH_PREFIX = "lh:auth-rl";
const upstashIpKey = (ip: string) => `${UPSTASH_PREFIX}:ip:${ip}`;
const UPSTASH_GLOBAL_KEY = `${UPSTASH_PREFIX}:global`;

interface UpstashPipelineEntry {
	result?: unknown;
	error?: string;
}

async function upstashPipeline(base: string, token: string, commands: unknown[][]): Promise<unknown[]> {
	const response = await fetch(`${base}/pipeline`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(commands),
		cache: "no-store",
	});
	if (!response.ok) throw new Error(`Upstash pipeline failed (${response.status})`);
	const entries = (await response.json()) as UpstashPipelineEntry[];
	if (!Array.isArray(entries) || entries.length !== commands.length) {
		throw new Error("Upstash pipeline returned an unexpected response.");
	}
	return entries.map((entry) => {
		if (entry.error) throw new Error(`Upstash command failed: ${entry.error}`);
		return entry.result;
	});
}

function upstashDecision(ipCount: number, ipTtl: number, globalCount: number, globalTtl: number, strictGreater = false): RateLimitDecision {
	const ipBlocked = strictGreater ? ipCount > PER_IP_LIMIT : ipCount >= PER_IP_LIMIT;
	const globalBlocked = strictGreater ? globalCount > GLOBAL_LIMIT : globalCount >= GLOBAL_LIMIT;
	const ipWait = ipBlocked ? Math.max(1, ipTtl > 0 ? ipTtl : PER_IP_WINDOW_S) : 0;
	const globalWait = globalBlocked ? Math.max(1, globalTtl > 0 ? globalTtl : GLOBAL_WINDOW_S) : 0;
	const retryAfterS = Math.max(ipWait, globalWait);
	return retryAfterS > 0 ? { allowed: false, retryAfterS } : { allowed: true };
}

export function createUpstashBackend(url: string, token: string): RateLimitBackend {
	const base = url.replace(/\/+$/, "");
	return {
		async check(ip) {
			const ipKey = upstashIpKey(ip);
			const [ipRaw, ipTtlRaw, globalRaw, globalTtlRaw] = await upstashPipeline(base, token, [
				["GET", ipKey],
				["TTL", ipKey],
				["GET", UPSTASH_GLOBAL_KEY],
				["TTL", UPSTASH_GLOBAL_KEY],
			]);
			return upstashDecision(
				Number(ipRaw ?? 0),
				Number(ipTtlRaw ?? 0),
				Number(globalRaw ?? 0),
				Number(globalTtlRaw ?? 0),
			);
		},
		async consumeAttempt(ip) {
			const ipKey = upstashIpKey(ip);
			// Charge the per-IP bucket first so an already-blocked IP cannot
			// increment the shared global counter and lock out the owner.
			const [ipCountRaw, , ipTtlRaw] = await upstashPipeline(base, token, [
				["INCR", ipKey],
				["EXPIRE", ipKey, PER_IP_WINDOW_S, "NX"],
				["TTL", ipKey],
			]);
			const ipCount = Number(ipCountRaw ?? 0);
			const ipTtl = Number(ipTtlRaw ?? 0);
			if (ipCount > PER_IP_LIMIT) {
				return { allowed: false, retryAfterS: Math.max(1, ipTtl > 0 ? ipTtl : PER_IP_WINDOW_S) };
			}
			const [globalCountRaw, , globalTtlRaw] = await upstashPipeline(base, token, [
				["INCR", UPSTASH_GLOBAL_KEY],
				["EXPIRE", UPSTASH_GLOBAL_KEY, GLOBAL_WINDOW_S, "NX"],
				["TTL", UPSTASH_GLOBAL_KEY],
			]);
			return upstashDecision(
				ipCount,
				ipTtl,
				Number(globalCountRaw ?? 0),
				Number(globalTtlRaw ?? 0),
				true,
			);
		},
		async recordFailure(ip) {
			const ipKey = upstashIpKey(ip);
			const [ipCountRaw, , ipTtlRaw, globalCountRaw, , globalTtlRaw] = await upstashPipeline(base, token, [
				["INCR", ipKey],
				["EXPIRE", ipKey, PER_IP_WINDOW_S, "NX"],
				["TTL", ipKey],
				["INCR", UPSTASH_GLOBAL_KEY],
				["EXPIRE", UPSTASH_GLOBAL_KEY, GLOBAL_WINDOW_S, "NX"],
				["TTL", UPSTASH_GLOBAL_KEY],
			]);
			return upstashDecision(
				Number(ipCountRaw ?? 0),
				Number(ipTtlRaw ?? 0),
				Number(globalCountRaw ?? 0),
				Number(globalTtlRaw ?? 0),
			);
		},
		async recordSuccess(ip) {
			await upstashPipeline(base, token, [["DEL", upstashIpKey(ip)]]);
		},
	};
}

const BLOB_KEY = "_auth/rate-limit.json";

function createBlobBackend(): RateLimitBackend {
	async function readBlob(): Promise<RateState> {
		const { get } = await import("@vercel/blob");
		const result = await get(BLOB_KEY, { access: "private", useCache: false });
		if (!result || result.statusCode !== 200) return emptyState();
		try {
			return sanitizeState(JSON.parse(await new Response(result.stream).text()));
		} catch {
			return emptyState();
		}
	}
	async function writeBlob(state: RateState): Promise<void> {
		const { put } = await import("@vercel/blob");
		await put(BLOB_KEY, JSON.stringify(state), {
			access: "private",
			allowOverwrite: true,
			addRandomSuffix: false,
			contentType: "application/json",
		});
	}
	return {
		async check(ip, now) {
			return evaluateState(prune(await readBlob(), now), ip, now);
		},
		async consumeAttempt(ip, now) {
			const state = prune(await readBlob(), now);
			const pre = evaluateState(state, ip, now);
			if (!pre.allowed) return pre;
			state.ip[ip] = [...(state.ip[ip] ?? []), now];
			state.global.push(now);
			await writeBlob(state);
			return { allowed: true };
		},
		async recordFailure(ip, now) {
			const state = prune(await readBlob(), now);
			state.ip[ip] = [...(state.ip[ip] ?? []), now];
			state.global.push(now);
			await writeBlob(state);
			return evaluateState(state, ip, now);
		},
		async recordSuccess(ip, now) {
			const state = prune(await readBlob(), now);
			if (!(ip in state.ip)) return;
			delete state.ip[ip];
			await writeBlob(state);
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

export async function checkLoginAllowed(ip: string, now: number = Date.now()): Promise<RateLimitDecision> {
	return backend().check(ip, now);
}

export async function consumeLoginAttempt(ip: string, now: number = Date.now()): Promise<RateLimitDecision> {
	return backend().consumeAttempt(ip, now);
}

export async function recordLoginFailure(ip: string, now: number = Date.now()): Promise<RateLimitDecision> {
	return backend().recordFailure(ip, now);
}

/** A successful login clears that IP's failures. The global log stays. */
export async function recordLoginSuccess(ip: string, now: number = Date.now()): Promise<void> {
	await backend().recordSuccess(ip, now);
}

/** Trusted Vercel client IP (x-vercel-forwarded-for, then x-real-ip — never
 * raw spoofable x-forwarded-for). Elsewhere one shared "local" bucket. */
export function clientIpFor(request: Request, env: Env = process.env): string {
	if (env.VERCEL !== "1") return "local";
	const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
	if (vercelIp) return vercelIp;
	const realIp = request.headers.get("x-real-ip")?.trim();
	if (realIp) return realIp;
	return "unknown";
}
