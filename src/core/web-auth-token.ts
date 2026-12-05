/**
 * Stateless single-owner web session tokens (cloud web mode).
 *
 * An HS256 JWT in an HttpOnly cookie. Claims: { sub: "owner", iat, exp,
 * auth_time, jti, ver }. `ver` must match LH_SESSION_VERSION, so bumping it
 * signs every session out. A session lives 30 days, slides forward when less
 * than 15 days remain, and never outlives auth_time + 90 days.
 *
 * Pure: jose only, no node imports. Times are whole seconds since the epoch.
 * Tokens are only ever read from the cookie, never from a query string.
 */
import { jwtVerify, SignJWT } from "jose";

export const SESSION_MAX_AGE_S = 2_592_000; // 30 days
export const RENEW_BELOW_S = 1_296_000; // 15 days
export const ABSOLUTE_MAX_S = 7_776_000; // 90 days

export const SECURE_SESSION_COOKIE = "__Host-lh_session";
export const LOCAL_SESSION_COOKIE = "lh_session";

export interface SessionClaims {
	sub: "owner";
	iat: number;
	exp: number;
	auth_time: number;
	jti: string;
	ver: string;
}

/** exp = min(now + 30d, auth_time + 90d). */
function expiryFor(now: number, authTime: number): number {
	return Math.min(now + SESSION_MAX_AGE_S, authTime + ABSOLUTE_MAX_S);
}

export async function signSessionToken(
	secret: Uint8Array,
	opts: { now: number; authTime?: number; version: string },
): Promise<string> {
	const authTime = opts.authTime ?? opts.now;
	return new SignJWT({ auth_time: authTime, ver: opts.version })
		.setProtectedHeader({ alg: "HS256", typ: "JWT" })
		.setSubject("owner")
		.setIssuedAt(opts.now)
		.setExpirationTime(expiryFor(opts.now, authTime))
		.setJti(crypto.randomUUID())
		.sign(secret);
}

/** The verified claims, or null for anything else: a bad signature, another
 * algorithm, an expired token, a wrong `ver`, or a session past 90 days. */
export async function verifySessionToken(
	token: string,
	secret: Uint8Array,
	opts: { now: number; version: string },
): Promise<SessionClaims | null> {
	try {
		const { payload } = await jwtVerify(token, secret, {
			algorithms: ["HS256"],
			subject: "owner",
			currentDate: new Date(opts.now * 1000),
		});
		const { iat, exp, auth_time: authTime, jti, ver } = payload as Record<string, unknown>;
		if (typeof iat !== "number" || typeof exp !== "number" || typeof authTime !== "number") return null;
		if (typeof jti !== "string" || ver !== opts.version) return null;
		if (opts.now - authTime >= ABSOLUTE_MAX_S) return null;
		return { sub: "owner", iat, exp, auth_time: authTime, jti, ver };
	} catch {
		return null;
	}
}

/** Renew when less than 15 days remain, the 90-day cap has not passed, and a
 * fresh token would actually last longer than the current one. */
export function shouldRenew(claims: SessionClaims, now: number): boolean {
	if (now - claims.auth_time >= ABSOLUTE_MAX_S) return false;
	if (claims.exp - now >= RENEW_BELOW_S) return false;
	return expiryFor(now, claims.auth_time) > claims.exp;
}

export function sessionCookieName(secure: boolean): "__Host-lh_session" | "lh_session" {
	return secure ? SECURE_SESSION_COOKIE : LOCAL_SESSION_COOKIE;
}

/** HttpOnly, SameSite=Lax, Path=/, and Secure under the __Host- name.
 * The plain name is only used for plain-HTTP localhost. */
export function serializeSessionCookie(token: string, secure: boolean, maxAge: number = SESSION_MAX_AGE_S): string {
	const parts = [`${sessionCookieName(secure)}=${token}`, "Path=/", `Max-Age=${Math.max(0, Math.floor(maxAge))}`, "HttpOnly", "SameSite=Lax"];
	if (secure) parts.push("Secure");
	return parts.join("; ");
}

/** Clears both cookie names. */
export function clearSessionCookies(): string[] {
	return [
		`${SECURE_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure`,
		`${LOCAL_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
	];
}

/** A same-site relative path to return to after login, or "/". The path must
 * start with "/", must not start with "//", must contain no backslash, and must
 * have no ":" before its first "/" (no scheme). */
export function safeNextPath(raw: string | null | undefined): string {
	if (typeof raw !== "string" || raw.length === 0) return "/";
	if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
	if (raw.includes("\\")) return "/";
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return "/"; // control characters
	}
	const firstSlash = raw.indexOf("/");
	const colon = raw.indexOf(":");
	if (colon !== -1 && colon < firstSlash) return "/";
	return raw;
}
