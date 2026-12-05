/**
 * /api/auth/{login,logout,session}: status codes, cookies, the 250 ms
 * failure floor, and no-store on every response.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createMemoryBackend, setRateLimitBackendForTests } from "../src/server/auth-rate-limit.ts";
import { hashPassword } from "../src/server/web-auth.ts";

const { POST: login } = await import("../app/api/auth/login/route.ts");
const { POST: logout } = await import("../app/api/auth/logout/route.ts");
const { GET: session } = await import("../app/api/auth/session/route.ts");

const PASSPHRASE = "correct horse battery staple";
const KEYS = ["LH_WEB_AUTH", "VERCEL", "LH_SESSION_SECRET", "LH_AUTH_PASSWORD_HASH", "LH_SESSION_VERSION", "LH_ALLOWED_HOSTS", "UPSTASH_REDIS_REST_URL", "BLOB_READ_WRITE_TOKEN"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const HASH = hashPassword(PASSPHRASE, { N: 1024, r: 8, p: 1 });

function configure(values: Partial<Record<(typeof KEYS)[number], string>>) {
	for (const key of KEYS) delete process.env[key];
	Object.assign(process.env, values);
}

const webEnv = { LH_WEB_AUTH: "1", LH_SESSION_SECRET: "s".repeat(40), LH_AUTH_PASSWORD_HASH: HASH };

function loginRequest(password: unknown, init: { url?: string; headers?: Record<string, string> } = {}) {
	const url = init.url ?? "http://localhost:3000/api/auth/login";
	return new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json", origin: new URL(url).origin, "sec-fetch-site": "same-origin", ...init.headers },
		body: JSON.stringify({ password }),
	});
}

beforeEach(() => {
	configure(webEnv);
	setRateLimitBackendForTests(createMemoryBackend());
});
afterEach(() => {
	setRateLimitBackendForTests(null);
	for (const key of KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
});

describe("POST /api/auth/login", () => {
	it("200 sets the session cookie (lh_session on plain-HTTP localhost)", async () => {
		const res = await login(loginRequest(PASSPHRASE));
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { ok: true });
		assert.equal(res.headers.get("cache-control"), "no-store");
		const cookie = res.headers.get("set-cookie") ?? "";
		assert.match(cookie, /^lh_session=[^;]+; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax$/);
	});

	it("uses __Host-lh_session with Secure over HTTPS", async () => {
		configure({ ...webEnv, LH_ALLOWED_HOSTS: "app.example" });
		const res = await login(loginRequest(PASSPHRASE, { url: "https://app.example/api/auth/login" }));
		assert.equal(res.status, 200);
		assert.match(res.headers.get("set-cookie") ?? "", /^__Host-lh_session=[^;]+;.*; Secure$/);
	});

	it("401 with a generic message, no cookie, and at least 250 ms", async () => {
		const started = Date.now();
		const res = await login(loginRequest("wrong"));
		assert.ok(Date.now() - started >= 245, "the failure floor");
		assert.equal(res.status, 401);
		assert.deepEqual(await res.json(), { error: "Invalid credentials" });
		assert.equal(res.headers.get("cache-control"), "no-store");
		assert.equal(res.headers.get("set-cookie"), null);
		assert.equal((await login(loginRequest(42))).status, 401, "a non-string password");
	});

	it("429 with Retry-After after five failures, even for the right passphrase", async () => {
		for (let i = 0; i < 5; i++) assert.equal((await login(loginRequest(`wrong-${i}`))).status, 401);
		const res = await login(loginRequest(PASSPHRASE));
		assert.equal(res.status, 429);
		const retry = Number(res.headers.get("retry-after"));
		assert.ok(retry > 0 && retry <= 900, String(retry));
		assert.equal(res.headers.get("cache-control"), "no-store");
	});

	it("503 when the secret or hash is missing or malformed (never falls back)", async () => {
		for (const env of [{ LH_WEB_AUTH: "1" }, { ...webEnv, LH_SESSION_SECRET: "short" }, { ...webEnv, LH_AUTH_PASSWORD_HASH: "scrypt$bad" }]) {
			configure(env);
			const res = await login(loginRequest(PASSPHRASE));
			assert.equal(res.status, 503, JSON.stringify(env));
			assert.equal(res.headers.get("cache-control"), "no-store");
		}
	});

	it("403 for cross-site or header-less posts", async () => {
		assert.equal((await login(loginRequest(PASSPHRASE, { headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }))).status, 403);
		const bare = new Request("http://localhost:3000/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSPHRASE }) });
		assert.equal((await login(bare)).status, 403);
	});

	it("403 on plain HTTP non-loopback self-hosted login", async () => {
		configure({ ...webEnv, LH_ALLOWED_HOSTS: "app.example" });
		const httpNonLoopback = new Request("http://app.example/api/auth/login", {
			method: "POST",
			headers: { "content-type": "application/json", origin: "http://app.example", "sec-fetch-site": "same-origin" },
			body: JSON.stringify({ password: PASSPHRASE }),
		});
		assert.equal((await login(httpNonLoopback)).status, 403);
	});

	it("503 when the rate-limiter backend fails (fail closed)", async () => {
		setRateLimitBackendForTests({
			async check() { throw new Error("redis down"); },
			async consumeAttempt() { throw new Error("redis down"); },
			async recordFailure() { throw new Error("redis down"); },
			async recordSuccess() { throw new Error("redis down"); },
		});
		const res = await login(loginRequest(PASSPHRASE));
		assert.equal(res.status, 503);
		assert.equal(res.headers.get("cache-control"), "no-store");
	});
});

describe("POST /api/auth/logout", () => {
	it("clears both cookie names", async () => {
		const res = await logout(new Request("http://localhost:3000/api/auth/logout", { method: "POST", headers: { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" } }));
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { ok: true });
		assert.equal(res.headers.get("cache-control"), "no-store");
		const cookies = res.headers.getSetCookie();
		assert.equal(cookies.length, 2);
		assert.ok(cookies.some((c) => c.startsWith("__Host-lh_session=;") && c.includes("Max-Age=0")));
		assert.ok(cookies.some((c) => c.startsWith("lh_session=;") && c.includes("Max-Age=0")));
	});
});

describe("GET /api/auth/session", () => {
	it("reports { authenticated, webAuth } with no-store", async () => {
		const anonymous = await session(new Request("http://localhost:3000/api/auth/session"));
		assert.deepEqual(await anonymous.json(), { authenticated: false, webAuth: true });
		assert.equal(anonymous.headers.get("cache-control"), "no-store");

		const loggedIn = await login(loginRequest(PASSPHRASE));
		const cookie = (loggedIn.headers.get("set-cookie") ?? "").split(";")[0]!;
		const authed = await session(new Request("http://localhost:3000/api/auth/session", { headers: { cookie } }));
		assert.deepEqual(await authed.json(), { authenticated: true, webAuth: true });

		configure({});
		const local = await session(new Request("http://localhost:3000/api/auth/session"));
		assert.deepEqual(await local.json(), { authenticated: false, webAuth: false });
	});
});
