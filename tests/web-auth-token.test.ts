/**
 * Cloud web mode session tokens: HS256 JWTs with a 30-day life, sliding
 * renewal under 15 days left, and a hard 90-day cap from auth_time.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SignJWT } from "jose";
import {
	ABSOLUTE_MAX_S,
	clearSessionCookies,
	RENEW_BELOW_S,
	safeNextPath,
	serializeSessionCookie,
	SESSION_MAX_AGE_S,
	sessionCookieName,
	shouldRenew,
	signSessionToken,
	verifySessionToken,
} from "../src/core/web-auth-token.ts";

const secret = new TextEncoder().encode("s".repeat(48));
const other = new TextEncoder().encode("o".repeat(48));
const now = 1_800_000_000;
const DAY = 86_400;

describe("sign/verify", () => {
	it("round-trips the owner claims with a 30-day expiry", async () => {
		const token = await signSessionToken(secret, { now, version: "1" });
		const claims = await verifySessionToken(token, secret, { now, version: "1" });
		assert.ok(claims);
		assert.equal(claims.sub, "owner");
		assert.equal(claims.iat, now);
		assert.equal(claims.auth_time, now);
		assert.equal(claims.exp, now + SESSION_MAX_AGE_S);
		assert.equal(claims.ver, "1");
		assert.match(claims.jti, /^[0-9a-f-]{36}$/);
		assert.notEqual((await verifySessionToken(await signSessionToken(secret, { now, version: "1" }), secret, { now, version: "1" }))?.jti, claims.jti, "fresh jti per token");
	});

	it("rejects another secret, a different ver, and garbage", async () => {
		const token = await signSessionToken(secret, { now, version: "1" });
		assert.equal(await verifySessionToken(token, other, { now, version: "1" }), null);
		assert.equal(await verifySessionToken(token, secret, { now, version: "2" }), null, "bumping LH_SESSION_VERSION signs everyone out");
		assert.equal(await verifySessionToken("not.a.jwt", secret, { now, version: "1" }), null);
		assert.equal(await verifySessionToken("", secret, { now, version: "1" }), null);
	});

	it("rejects an expired token", async () => {
		const token = await signSessionToken(secret, { now, version: "1" });
		assert.ok(await verifySessionToken(token, secret, { now: now + SESSION_MAX_AGE_S - 1, version: "1" }));
		assert.equal(await verifySessionToken(token, secret, { now: now + SESSION_MAX_AGE_S + 1, version: "1" }), null);
	});

	it("caps exp at auth_time + 90 days, and refuses sessions past the cap", async () => {
		const authTime = now - 80 * DAY;
		const token = await signSessionToken(secret, { now, authTime, version: "1" });
		const claims = await verifySessionToken(token, secret, { now, version: "1" });
		assert.equal(claims?.exp, authTime + ABSOLUTE_MAX_S, "10 days left, not 30");
		const forged = await new SignJWT({ auth_time: now - ABSOLUTE_MAX_S - 1, ver: "1" })
			.setProtectedHeader({ alg: "HS256" }).setSubject("owner").setIssuedAt(now).setExpirationTime(now + DAY).setJti("x").sign(secret);
		assert.equal(await verifySessionToken(forged, secret, { now, version: "1" }), null);
	});

	it("only accepts HS256 and the owner subject", async () => {
		const hs512 = await new SignJWT({ auth_time: now, ver: "1" })
			.setProtectedHeader({ alg: "HS512" }).setSubject("owner").setIssuedAt(now).setExpirationTime(now + DAY).setJti("x").sign(secret);
		assert.equal(await verifySessionToken(hs512, secret, { now, version: "1" }), null);
		const stranger = await new SignJWT({ auth_time: now, ver: "1" })
			.setProtectedHeader({ alg: "HS256" }).setSubject("someone").setIssuedAt(now).setExpirationTime(now + DAY).setJti("x").sign(secret);
		assert.equal(await verifySessionToken(stranger, secret, { now, version: "1" }), null);
	});
});

describe("shouldRenew", () => {
	const claims = (iat: number, authTime = iat) => ({ sub: "owner" as const, iat, auth_time: authTime, exp: Math.min(iat + SESSION_MAX_AGE_S, authTime + ABSOLUTE_MAX_S), jti: "x", ver: "1" });

	it("renews only once less than 15 days remain", () => {
		assert.equal(shouldRenew(claims(now), now + 10 * DAY), false, "20 days left");
		assert.equal(shouldRenew(claims(now), now + SESSION_MAX_AGE_S - RENEW_BELOW_S + 1), true, "just under 15 days left");
	});

	it("never renews past the 90-day cap or when renewal would not extend the session", () => {
		const nearCap = claims(now, now - 85 * DAY); // exp = auth_time + 90d, 5 days away
		assert.equal(shouldRenew(nearCap, now), false, "a renewed token would expire at the same cap");
		assert.equal(shouldRenew(claims(now, now - 50 * DAY), now + 16 * DAY), true, "14 days left, the cap 24 days away: extends");
		assert.equal(shouldRenew(claims(now, now - 91 * DAY), now), false);
	});
});

describe("cookies", () => {
	it("uses __Host- over HTTPS and the plain name only for plain-HTTP localhost", () => {
		assert.equal(sessionCookieName(true), "__Host-lh_session");
		assert.equal(sessionCookieName(false), "lh_session");
	});

	it("sets HttpOnly, SameSite=Lax, Path=/, a 30-day Max-Age, and Secure with __Host-", () => {
		const secure = serializeSessionCookie("tok", true);
		assert.match(secure, /^__Host-lh_session=tok; /);
		for (const flag of ["Path=/", `Max-Age=${SESSION_MAX_AGE_S}`, "HttpOnly", "SameSite=Lax", "Secure"]) assert.ok(secure.split("; ").includes(flag), flag);
		assert.ok(!secure.includes("Domain="), "__Host- forbids Domain");
		const local = serializeSessionCookie("tok", false, 120);
		assert.match(local, /^lh_session=tok; /);
		assert.ok(local.includes("Max-Age=120"));
		assert.ok(!local.includes("Secure"));
	});

	it("clears both names with Max-Age=0", () => {
		const cleared = clearSessionCookies();
		assert.equal(cleared.length, 2);
		assert.ok(cleared.some((c) => c.startsWith("__Host-lh_session=;") && c.includes("Max-Age=0") && c.includes("Secure")));
		assert.ok(cleared.some((c) => c.startsWith("lh_session=;") && c.includes("Max-Age=0")));
	});
});

describe("safeNextPath", () => {
	it("keeps same-site relative paths", () => {
		for (const path of ["/", "/chat/new", "/chat/abc?prompt=hi%20there", "/plugins/x/y#top", "/a:b"]) assert.equal(safeNextPath(path), path);
	});

	it("rejects protocol-relative, backslash, absolute, scheme and control-character targets", () => {
		for (const path of ["//x", "//evil.example/path", "/\\x", "/\\evil.example", "https://x", "javascript:alert(1)", "x", "", "/a\nb", "/a\tb", null, undefined]) {
			assert.equal(safeNextPath(path), "/", String(path));
		}
	});
});
