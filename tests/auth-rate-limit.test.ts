/**
 * Login brute-force limits: 5 failures / 15 min per IP, 20 / hour globally,
 * with Retry-After from the oldest failure in the full window.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	checkLoginAllowed,
	clientIpFor,
	createMemoryBackend,
	GLOBAL_WINDOW_MS,
	PER_IP_WINDOW_MS,
	recordLoginFailure,
	recordLoginSuccess,
	selectRateLimitBackend,
	setRateLimitBackendForTests,
} from "../src/server/auth-rate-limit.ts";

const t0 = 1_800_000_000_000;

beforeEach(() => setRateLimitBackendForTests(createMemoryBackend()));
afterEach(() => setRateLimitBackendForTests(null));

describe("per-IP limit", () => {
	it("allows 4 failures, blocks after the 5th, with Retry-After until the oldest ages out", async () => {
		for (let i = 0; i < 4; i++) {
			await recordLoginFailure("1.1.1.1", t0 + i * 1000);
			assert.deepEqual(await checkLoginAllowed("1.1.1.1", t0 + i * 1000), { allowed: true });
		}
		await recordLoginFailure("1.1.1.1", t0 + 4000);
		const blocked = await checkLoginAllowed("1.1.1.1", t0 + 5000);
		assert.equal(blocked.allowed, false);
		if (!blocked.allowed) assert.equal(blocked.retryAfterS, Math.ceil((t0 + PER_IP_WINDOW_MS - (t0 + 5000)) / 1000));
		assert.deepEqual(await checkLoginAllowed("2.2.2.2", t0 + 5000), { allowed: true }, "other IPs are unaffected");
	});

	it("unblocks once the window passes", async () => {
		for (let i = 0; i < 5; i++) await recordLoginFailure("1.1.1.1", t0);
		assert.equal((await checkLoginAllowed("1.1.1.1", t0 + PER_IP_WINDOW_MS - 1)).allowed, false);
		assert.equal((await checkLoginAllowed("1.1.1.1", t0 + PER_IP_WINDOW_MS)).allowed, true);
	});

	it("a success clears that IP's failures", async () => {
		for (let i = 0; i < 4; i++) await recordLoginFailure("1.1.1.1", t0);
		await recordLoginSuccess("1.1.1.1", t0 + 1);
		await recordLoginFailure("1.1.1.1", t0 + 2);
		assert.equal((await checkLoginAllowed("1.1.1.1", t0 + 3)).allowed, true);
	});
});

describe("global limit", () => {
	it("blocks every IP after 20 failures in an hour, until the oldest ages out", async () => {
		for (let i = 0; i < 20; i++) await recordLoginFailure(`10.0.0.${i}`, t0 + i * 60_000);
		const blocked = await checkLoginAllowed("9.9.9.9", t0 + 20 * 60_000);
		assert.equal(blocked.allowed, false);
		if (!blocked.allowed) assert.equal(blocked.retryAfterS, Math.ceil((t0 + GLOBAL_WINDOW_MS - (t0 + 20 * 60_000)) / 1000));
		assert.equal((await checkLoginAllowed("9.9.9.9", t0 + GLOBAL_WINDOW_MS)).allowed, true, "the first failure aged out");
	});

	it("a success does not reset the global log", async () => {
		for (let i = 0; i < 20; i++) await recordLoginFailure(`10.0.0.${i}`, t0);
		await recordLoginSuccess("10.0.0.1", t0 + 1);
		assert.equal((await checkLoginAllowed("9.9.9.9", t0 + 2)).allowed, false);
	});
});

describe("backend selection and client IP", () => {
	it("prefers Upstash atomic pipeline, and a blocked IP does not charge global quota", async () => {
		const original = globalThis.fetch;
		const calls: { url: string; body?: unknown }[] = [];
		let ipHits = 0;
		globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
			const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown[][]) : [];
			calls.push({ url: String(url), body });
			if (body[0]?.[1] === "lh:auth-rl:ip:1.2.3.4") {
				ipHits += 1;
				return Response.json([{ result: ipHits }, { result: 1 }, { result: 900 }]);
			}
			return Response.json([{ result: 1 }, { result: 1 }, { result: 3600 }]);
		}) as typeof fetch;
		try {
			const upstash = selectRateLimitBackend({ UPSTASH_REDIS_REST_URL: "https://redis.example/", UPSTASH_REDIS_REST_TOKEN: "t", BLOB_READ_WRITE_TOKEN: "b" });
			assert.deepEqual(await upstash.consumeAttempt("1.2.3.4", t0), { allowed: true });
			assert.equal(calls.length, 2, "allowed attempt charges IP then global");
			assert.equal(calls[0]?.url, "https://redis.example/pipeline");
			assert.deepEqual((calls[0]?.body as unknown[][])[0], ["INCR", "lh:auth-rl:ip:1.2.3.4"]);
			assert.deepEqual((calls[0]?.body as unknown[][])[1], ["EXPIRE", "lh:auth-rl:ip:1.2.3.4", 900, "NX"]);
			ipHits = 5;
			const blocked = await upstash.consumeAttempt("1.2.3.4", t0);
			assert.deepEqual(blocked, { allowed: false, retryAfterS: 900 });
			assert.equal(calls.length, 3, "blocked IP returns immediately without charging global quota");
		} finally {
			globalThis.fetch = original;
		}
		const memory = selectRateLimitBackend({});
		assert.deepEqual(await memory.consumeAttempt("x", t0), { allowed: true });
		assert.deepEqual(await memory.check("x", t0), { allowed: true });
	});

	it("uses Vercel's trusted IP headers only on Vercel, never raw x-forwarded-for", () => {
		const vercelReq = new Request("https://app.example/api/auth/login", {
			headers: { "x-vercel-forwarded-for": " 203.0.113.7 , 10.0.0.1", "x-forwarded-for": "198.51.100.9" },
		});
		assert.equal(clientIpFor(vercelReq, { VERCEL: "1" }), "203.0.113.7");
		const realIpReq = new Request("https://app.example/api/auth/login", {
			headers: { "x-real-ip": "203.0.113.8", "x-forwarded-for": "198.51.100.9" },
		});
		assert.equal(clientIpFor(realIpReq, { VERCEL: "1" }), "203.0.113.8");
		const spoofedOnly = new Request("https://app.example/api/auth/login", {
			headers: { "x-forwarded-for": "198.51.100.9" },
		});
		assert.equal(clientIpFor(spoofedOnly, { VERCEL: "1" }), "unknown", "raw x-forwarded-for is not trusted");
		assert.equal(clientIpFor(vercelReq, {}), "local", "non-Vercel uses one shared local bucket");
		assert.equal(clientIpFor(new Request("https://app.example/"), { VERCEL: "1" }), "unknown");
	});
});
