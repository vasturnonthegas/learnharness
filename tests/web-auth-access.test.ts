/**
 * apiRequestRefusalAsync in cloud web mode: session on every method, the
 * three CSRF rules, Host pinning (never X-Forwarded-Host), and delegation
 * to the unchanged synchronous policy when web auth is off.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { apiRequestRefusal, apiRequestRefusalAsync, webAuthCsrfRefusal } from "../src/server/desktop-access.ts";
import { hashPassword } from "../src/server/web-auth.ts";
import { serializeSessionCookie, signSessionToken } from "../src/core/web-auth-token.ts";

const SECRET = "s".repeat(40);
const env = { LH_WEB_AUTH: "1", LH_SESSION_SECRET: SECRET, LH_AUTH_PASSWORD_HASH: hashPassword("pw", { N: 1024, r: 8, p: 1 }) };
const vercelEnv = { ...env, LH_WEB_AUTH: undefined, VERCEL: "1", LH_ALLOWED_HOSTS: "Learn.Example.com, other.example" };

async function cookieFor(secure: boolean) {
	const token = await signSessionToken(new TextEncoder().encode(SECRET), { now: Math.floor(Date.now() / 1000), version: "1" });
	return serializeSessionCookie(token, secure).split(";")[0]!;
}

function req(url: string, method = "GET", headers: Record<string, string> = {}) {
	return new Request(url, { method, headers });
}

describe("session requirement", () => {
	it("every method without a cookie is 401, including GET and HEAD", async () => {
		for (const method of ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]) {
			assert.deepEqual(await apiRequestRefusalAsync(req("http://localhost:3000/api/settings", method), env), { status: 401, error: "Authentication required." }, method);
		}
	});

	it("a valid cookie passes reads; /api/auth/* needs no session", async () => {
		const cookie = await cookieFor(false);
		assert.equal(await apiRequestRefusalAsync(req("http://localhost:3000/api/settings", "GET", { cookie }), env), undefined);
		assert.equal(await apiRequestRefusalAsync(req("http://localhost:3000/api/auth/session"), env), undefined);
		assert.equal(await apiRequestRefusalAsync(req("http://localhost:3000/api/auth/login", "POST", { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }), env), undefined);
	});

	it("a token in the query string is ignored", async () => {
		const cookie = await cookieFor(false);
		const token = cookie.split("=")[1];
		assert.equal((await apiRequestRefusalAsync(req(`http://localhost:3000/api/settings?lh_session=${token}&token=${token}`), env))?.status, 401);
	});

	it("misconfiguration fails closed with 503, never the browser-only policy", async () => {
		assert.equal((await apiRequestRefusalAsync(req("http://localhost:3000/api/settings"), { LH_WEB_AUTH: "1" }))?.status, 503);
		assert.equal((await apiRequestRefusalAsync(req("http://localhost:3000/api/settings"), { ...env, LH_SESSION_SECRET: "short" }))?.status, 503);
	});
});

describe("CSRF on state-changing methods", () => {
	it("rejects a non-same-origin Sec-Fetch-Site, a foreign Origin, and both headers missing", async () => {
		const cookie = await cookieFor(false);
		const url = "http://localhost:3000/api/chats";
		for (const headers of <Record<string, string>[]>[
			{ cookie, "sec-fetch-site": "same-site" },
			{ cookie, "sec-fetch-site": "cross-site", origin: "http://localhost:3000" },
			{ cookie, origin: "https://evil.example" },
			{ cookie, origin: "null" },
			{ cookie },
		]) {
			assert.deepEqual(await apiRequestRefusalAsync(req(url, "POST", headers), env), { status: 403, error: "Cross-site requests to the LearnHarness API are not allowed." }, JSON.stringify(headers));
		}
		assert.equal(await apiRequestRefusalAsync(req(url, "POST", { cookie, origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }), env), undefined);
		assert.equal(await apiRequestRefusalAsync(req(url, "DELETE", { cookie, "sec-fetch-site": "same-origin" }), env), undefined, "Sec-Fetch-Site alone suffices");
		assert.equal(await apiRequestRefusalAsync(req(url, "PUT", { cookie, origin: "http://localhost:3000" }), env), undefined, "Origin alone suffices");
	});

	it("webAuthCsrfRefusal leaves reads alone", () => {
		for (const method of ["GET", "HEAD", "OPTIONS"]) assert.equal(webAuthCsrfRefusal(req("http://localhost/api/x", method)), undefined);
	});
});

describe("Host pinning", () => {
	it("on Vercel only LH_ALLOWED_HOSTS names pass (case-insensitive, port ignored); never X-Forwarded-Host", async () => {
		const cookie = await cookieFor(true);
		assert.equal(await apiRequestRefusalAsync(req("https://learn.example.com/api/settings", "GET", { cookie }), vercelEnv), undefined);
		assert.equal(await apiRequestRefusalAsync(req("https://learn.example.com:443/api/settings", "GET", { cookie, host: "LEARN.example.com:443" }), vercelEnv), undefined);
		assert.equal((await apiRequestRefusalAsync(req("https://evil.example/api/settings", "GET", { cookie, "x-forwarded-host": "learn.example.com" }), vercelEnv))?.status, 403);
		assert.equal((await apiRequestRefusalAsync(req("https://localhost/api/settings", "GET", { cookie }), vercelEnv))?.status, 403, "no localhost on Vercel");
		assert.equal((await apiRequestRefusalAsync(req("https://127.0.0.1/api/settings", "GET", { cookie }), vercelEnv))?.status, 403, "no IP literals on Vercel");
	});

	it("on Vercel forces https: origin matching even if internal request.url is http:", async () => {
		const cookie = await cookieFor(true);
		const behindProxy = req("http://learn.example.com/api/chats", "POST", {
			cookie,
			host: "learn.example.com",
			origin: "https://learn.example.com",
			"sec-fetch-site": "same-origin",
		});
		assert.equal(await apiRequestRefusalAsync(behindProxy, vercelEnv), undefined);
		const httpOrigin = req("http://learn.example.com/api/chats", "POST", {
			cookie,
			host: "learn.example.com",
			origin: "http://learn.example.com",
			"sec-fetch-site": "same-origin",
		});
		assert.equal((await apiRequestRefusalAsync(httpOrigin, vercelEnv))?.status, 403);
	});

	it("on Vercel an unset or wildcard-only list fails closed with 503", async () => {
		const cookie = await cookieFor(true);
		for (const hosts of [undefined, "", " , ", "*"]) {
			assert.equal((await apiRequestRefusalAsync(req("https://learn.example.com/api/settings", "GET", { cookie }), { ...vercelEnv, LH_ALLOWED_HOSTS: hosts }))?.status, 503, String(hosts));
		}
	});

	it("off Vercel, localhost and IP literals also pass, other names must be listed", async () => {
		const cookie = await cookieFor(true);
		assert.equal((await apiRequestRefusalAsync(req("https://rebind.example/api/settings", "GET", { cookie }), env))?.status, 403);
		assert.equal(await apiRequestRefusalAsync(req("https://rebind.example/api/settings", "GET", { cookie }), { ...env, LH_ALLOWED_HOSTS: "rebind.example" }), undefined);
		assert.equal(await apiRequestRefusalAsync(req("https://192.168.1.5/api/settings", "GET", { cookie }), env), undefined);
	});
});

describe("web auth off", () => {
	it("delegates to the synchronous policy as a 403", async () => {
		const cases = [
			{ request: req("http://rebind.attacker.example/api/settings"), env: {} },
			{ request: req("http://localhost/api/chats", "POST", { origin: "https://evil.example" }), env: {} },
			{ request: req("http://localhost/api/chats", "POST"), env: { LH_DESKTOP_SERVER: "1", LH_DESKTOP_API_SECRET: "a".repeat(64) } },
			{ request: req("http://localhost/api/chats", "POST"), env: {} },
		];
		for (const { request, env: e } of cases) {
			const sync = apiRequestRefusal(request, e);
			assert.deepEqual(await apiRequestRefusalAsync(request, e), sync ? { status: 403, error: sync } : undefined);
		}
	});
});
