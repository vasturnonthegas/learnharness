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
	it("prefers Upstash, then Blob, then memory", async () => {
		const original = globalThis.fetch;
		const calls: string[] = [];
		globalThis.fetch = (async (url: string | URL | Request) => {
			calls.push(String(url));
			return Response.json({ result: JSON.stringify({ ip: { a: [t0] }, global: [t0] }) });
		}) as typeof fetch;
		try {
			const upstash = selectRateLimitBackend({ UPSTASH_REDIS_REST_URL: "https://redis.example/", UPSTASH_REDIS_REST_TOKEN: "t", BLOB_READ_WRITE_TOKEN: "b" });
			assert.deepEqual(await upstash.get(), { ip: { a: [t0] }, global: [t0] });
			assert.equal(calls[0], "https://redis.example/get/lh%3Aauth-rate-limit");
		} finally {
			globalThis.fetch = original;
		}
		const memory = selectRateLimitBackend({});
		await memory.set({ ip: { x: [1] }, global: [1] });
		assert.deepEqual(await memory.get(), { ip: { x: [1] }, global: [1] });
	});

	it("uses the first X-Forwarded-For entry only on Vercel", () => {
		const request = new Request("https://app.example/api/auth/login", { headers: { "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" } });
		assert.equal(clientIpFor(request, { VERCEL: "1" }), "203.0.113.7");
		assert.equal(clientIpFor(request, {}), "local", "spoofable elsewhere: one shared bucket");
		assert.equal(clientIpFor(new Request("https://app.example/"), { VERCEL: "1" }), "unknown");
	});
});
