/**
 * Cloud web mode configuration: scrypt passphrase hashes, fail-closed
 * config, and the activation matrix.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	cloudFeatureRefusal,
	hashPassword,
	parseScryptHash,
	readSessionFromRequest,
	requestIsSecure,
	verifyPassword,
	vercelWebMode,
	webAuthConfig,
	webAuthEnabled,
} from "../src/server/web-auth.ts";
import { serializeSessionCookie, signSessionToken } from "../src/core/web-auth-token.ts";

const FAST = { N: 1024, r: 8, p: 1 };
const secret = "k".repeat(32);

describe("passphrase hashing", () => {
	it("round-trips and rejects the wrong passphrase", async () => {
		const encoded = hashPassword("correct horse battery staple", FAST);
		assert.match(encoded, /^scrypt\$1024\$8\$1\$[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*$/);
		assert.equal(await verifyPassword("correct horse battery staple", encoded), true);
		assert.equal(await verifyPassword("correct horse battery stapl", encoded), false);
		assert.equal(await verifyPassword("", encoded), false);
		assert.notEqual(hashPassword("same", FAST), hashPassword("same", FAST), "random salt");
	});

	it("uses the strong default parameters", () => {
		assert.match(hashPassword("x"), /^scrypt\$32768\$8\$1\$/);
	});

	it("normalizes Unicode so composed and decomposed spellings match", async () => {
		const encoded = hashPassword("café", FAST);
		assert.equal(await verifyPassword("café", encoded), true);
	});

	it("treats malformed hashes as no match, never as a throw", async () => {
		for (const bad of ["", "plain", "scrypt$1024$8$1$c2FsdHNhbHQ=", "bcrypt$1024$8$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaA==", "scrypt$1000$8$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaA==", "scrypt$2097152$8$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaA==", "scrypt$1024$0$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaA==", "scrypt$1024$8$1$!!$aGFzaGhhc2hoYXNoaGFzaA=="]) {
			assert.equal(parseScryptHash(bad), undefined, bad);
			assert.equal(await verifyPassword("anything", bad), false, bad);
		}
	});
});

describe("webAuthConfig (fail closed)", () => {
	const hash = hashPassword("pw", FAST);

	it("accepts a 32-byte secret and a well-formed hash, defaulting ver to 1", () => {
		const config = webAuthConfig({ LH_SESSION_SECRET: secret, LH_AUTH_PASSWORD_HASH: hash });
		assert.equal(config.ok, true);
		if (config.ok) {
			assert.equal(config.version, "1");
			assert.equal(config.secret.byteLength, 32);
		}
		const bumped = webAuthConfig({ LH_SESSION_SECRET: secret, LH_AUTH_PASSWORD_HASH: hash, LH_SESSION_VERSION: "7" });
		assert.equal(bumped.ok && bumped.version, "7");
	});

	it("fails on a short or missing secret, or a missing or malformed hash", () => {
		assert.equal(webAuthConfig({ LH_SESSION_SECRET: "k".repeat(31), LH_AUTH_PASSWORD_HASH: hash }).ok, false);
		assert.equal(webAuthConfig({ LH_AUTH_PASSWORD_HASH: hash }).ok, false);
		assert.equal(webAuthConfig({ LH_SESSION_SECRET: secret }).ok, false);
		assert.equal(webAuthConfig({ LH_SESSION_SECRET: secret, LH_AUTH_PASSWORD_HASH: "scrypt$nope" }).ok, false);
	});
});

describe("activation", () => {
	it("webAuthEnabled: LH_WEB_AUTH=1 or VERCEL=1, nothing else", () => {
		const cases: [Record<string, string>, boolean][] = [
			[{}, false],
			[{ LH_WEB_AUTH: "1" }, true],
			[{ VERCEL: "1" }, true],
			[{ LH_WEB_AUTH: "1", VERCEL: "1" }, true],
			[{ LH_WEB_AUTH: "true" }, false],
			[{ LH_WEB_AUTH: "0" }, false],
			[{ VERCEL: "0" }, false],
			[{ LH_DESKTOP_SERVER: "1" }, false],
		];
		for (const [env, expected] of cases) assert.equal(webAuthEnabled(env), expected, JSON.stringify(env));
	});

	it("vercelWebMode follows VERCEL=1 only", () => {
		assert.equal(vercelWebMode({ VERCEL: "1" }), true);
		assert.equal(vercelWebMode({ LH_WEB_AUTH: "1" }), false);
	});

	it("cloudFeatureRefusal is a no-store 403 only in web-auth mode", async () => {
		assert.equal(cloudFeatureRefusal({}), undefined);
		const refused = cloudFeatureRefusal({ LH_WEB_AUTH: "1" });
		assert.equal(refused?.status, 403);
		assert.equal(refused?.headers.get("cache-control"), "no-store");
		assert.match((await refused!.json()).error, /disabled in cloud web mode/);
	});
});

describe("request session", () => {
	const hash = hashPassword("pw", FAST);
	const env = { LH_WEB_AUTH: "1", LH_SESSION_SECRET: secret, LH_AUTH_PASSWORD_HASH: hash };

	it("requestIsSecure: HTTPS, or anything but plain-HTTP localhost", () => {
		assert.equal(requestIsSecure(new Request("https://app.example/api")), true);
		assert.equal(requestIsSecure(new Request("http://localhost:3000/api")), false);
		assert.equal(requestIsSecure(new Request("http://127.0.0.1:3000/api")), false);
		assert.equal(requestIsSecure(new Request("http://app.example/api")), true);
		assert.equal(requestIsSecure(new Request("http://localhost:3000/api", { headers: { "x-forwarded-proto": "https" } })), false, "forwarded headers are ignored");
	});

	it("reads only the cookie for this transport, never a query token", async () => {
		const token = await signSessionToken(new TextEncoder().encode(secret), { now: Math.floor(Date.now() / 1000), version: "1" });
		const secureCookie = serializeSessionCookie(token, true).split(";")[0]!;
		const localCookie = serializeSessionCookie(token, false).split(";")[0]!;
		assert.ok(await readSessionFromRequest(new Request("https://app.example/", { headers: { cookie: secureCookie } }), env));
		assert.equal(await readSessionFromRequest(new Request("https://app.example/", { headers: { cookie: localCookie } }), env), null, "HTTPS needs the __Host- cookie");
		assert.ok(await readSessionFromRequest(new Request("http://localhost:3000/", { headers: { cookie: localCookie } }), env));
		assert.equal(await readSessionFromRequest(new Request(`https://app.example/?token=${token}&lh_session=${token}`), env), null);
		assert.equal(await readSessionFromRequest(new Request("https://app.example/", { headers: { cookie: secureCookie } }), { ...env, LH_SESSION_SECRET: "x".repeat(40) }), null);
	});
});
