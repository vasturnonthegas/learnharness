/**
 * Proxy in cloud web mode: pages redirect to /login with a safe `next`,
 * APIs answer JSON 401 with no-store, sessions slide forward (except on
 * the endless /api/events stream).
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy.ts";
import { hashPassword } from "../src/server/web-auth.ts";
import { SESSION_MAX_AGE_S, serializeSessionCookie, signSessionToken } from "../src/core/web-auth-token.ts";

const SECRET = "s".repeat(40);
const KEYS = ["LH_WEB_AUTH", "VERCEL", "LH_SESSION_SECRET", "LH_AUTH_PASSWORD_HASH", "LH_SESSION_VERSION", "LH_ALLOWED_HOSTS", "LH_DESKTOP_SERVER", "LH_DESKTOP_API_SECRET"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const HASH = hashPassword("pw", { N: 1024, r: 8, p: 1 });
const DAY = 86_400;

beforeEach(() => {
	for (const key of KEYS) delete process.env[key];
	Object.assign(process.env, { LH_WEB_AUTH: "1", LH_SESSION_SECRET: SECRET, LH_AUTH_PASSWORD_HASH: HASH });
});
afterEach(() => {
	for (const key of KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
});

async function cookie(ageDays = 0) {
	const now = Math.floor(Date.now() / 1000) - ageDays * DAY;
	const token = await signSessionToken(new TextEncoder().encode(SECRET), { now, version: "1" });
	return serializeSessionCookie(token, false).split(";")[0]!;
}

describe("pages", () => {
	it("redirect (302) to /login with the requested path as a safe next", async () => {
		const res = await proxy(new NextRequest("http://localhost:3000/chat/abc?prompt=hi"));
		assert.equal(res.status, 302);
		const location = new URL(res.headers.get("location")!);
		assert.equal(location.pathname, "/login");
		assert.equal(location.searchParams.get("next"), "/chat/abc?prompt=hi");
		assert.equal(res.headers.get("cache-control"), "no-store");
	});

	it("a protocol-relative-looking path still yields a same-site next", async () => {
		const res = await proxy(new NextRequest("http://localhost:3000//evil.example/x"));
		assert.equal(res.status, 302);
		const next = new URL(res.headers.get("location")!).searchParams.get("next")!;
		assert.ok(next.startsWith("/") && !next.startsWith("//"), next);
	});

	it("/login renders without a session; a signed-in page passes through", async () => {
		assert.equal((await proxy(new NextRequest("http://localhost:3000/login"))).headers.get("x-middleware-next"), "1");
		const res = await proxy(new NextRequest("http://localhost:3000/", { headers: { cookie: await cookie() } }));
		assert.equal(res.headers.get("x-middleware-next"), "1");
		assert.equal(res.headers.get("set-cookie"), null, "a fresh session is not renewed");
	});

	it("misconfiguration answers 503 instead of rendering", async () => {
		delete process.env.LH_SESSION_SECRET;
		assert.equal((await proxy(new NextRequest("http://localhost:3000/"))).status, 503);
	});
});

describe("API", () => {
	it("401 JSON with no-store without a session", async () => {
		const res = await proxy(new NextRequest("http://localhost:3000/api/settings"));
		assert.equal(res.status, 401);
		assert.equal(res.headers.get("cache-control"), "no-store");
		assert.deepEqual(await res.json(), { error: "Authentication required." });
	});

	it("authenticated responses are marked no-store", async () => {
		const res = await proxy(new NextRequest("http://localhost:3000/api/settings", { headers: { cookie: await cookie() } }));
		assert.equal(res.headers.get("x-middleware-next"), "1");
		assert.equal(res.headers.get("cache-control"), "no-store");
	});

	it("/api/auth/* passes without a session", async () => {
		const res = await proxy(new NextRequest("http://localhost:3000/api/auth/session"));
		assert.equal(res.headers.get("x-middleware-next"), "1");
	});
});

describe("sliding renewal", () => {
	it("re-issues a 30-day cookie once less than 15 days remain", async () => {
		const res = await proxy(new NextRequest("http://localhost:3000/api/settings", { headers: { cookie: await cookie(20) } }));
		assert.equal(res.headers.get("x-middleware-next"), "1");
		const renewed = res.headers.get("set-cookie") ?? "";
		assert.match(renewed, /^lh_session=[^;]+; Path=\/; Max-Age=(\d+); HttpOnly; SameSite=Lax$/);
		assert.equal(Number(renewed.match(/Max-Age=(\d+)/)![1]), SESSION_MAX_AGE_S);
		const page = await proxy(new NextRequest("http://localhost:3000/chat/new", { headers: { cookie: await cookie(20) } }));
		assert.ok(page.headers.get("set-cookie"), "pages renew too");
	});

	it("never renews on the /api/events stream", async () => {
		const res = await proxy(new NextRequest("http://localhost:3000/api/events", { headers: { cookie: await cookie(20) } }));
		assert.equal(res.headers.get("x-middleware-next"), "1");
		assert.equal(res.headers.get("set-cookie"), null);
	});
});

describe("web auth off", () => {
	it("pages pass straight through", async () => {
		delete process.env.LH_WEB_AUTH;
		const res = await proxy(new NextRequest("http://localhost:3000/chat/new"));
		assert.equal(res.headers.get("x-middleware-next"), "1");
		assert.equal(res.headers.get("cache-control"), null);
	});
});
