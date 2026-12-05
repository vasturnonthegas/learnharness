/**
 * Cloud web mode: the single-owner passphrase gate.
 *
 * Active when LH_WEB_AUTH=1 or VERCEL=1. It fails closed: a missing or
 * malformed LH_SESSION_SECRET / LH_AUTH_PASSWORD_HASH refuses access (503).
 * It never falls back to the browser-only trust model.
 *
 *   LH_SESSION_SECRET      at least 32 bytes, signs the HS256 session cookie
 *   LH_AUTH_PASSWORD_HASH  scrypt$N$r$p$<salt_b64>$<hash_b64>
 *                          (generate with scripts/hash-password.mjs)
 *   LH_SESSION_VERSION     optional, default "1"; bump to sign everyone out
 */
import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import {
	LOCAL_SESSION_COOKIE,
	SECURE_SESSION_COOKIE,
	safeNextPath,
	sessionCookieName,
	verifySessionToken,
	type SessionClaims,
} from "../core/web-auth-token.ts";

type Env = Record<string, string | undefined>;

export function webAuthEnabled(env: Env = process.env): boolean {
	return env.LH_WEB_AUTH === "1" || env.VERCEL === "1";
}

export function vercelWebMode(env: Env = process.env): boolean {
	return env.VERCEL === "1";
}

export interface ScryptHash {
	N: number;
	r: number;
	p: number;
	salt: Buffer;
	hash: Buffer;
}

const MIN_SECRET_BYTES = 32;
const DEFAULT_SCRYPT = { N: 2 ** 15, r: 8, p: 1 } as const;
const HASH_PATTERN = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9+/]+={0,2})\$([A-Za-z0-9+/]+={0,2})$/;

/** Parse `scrypt$N$r$p$<salt_b64>$<hash_b64>`, or undefined when malformed.
 * Bounds keep a hostile or mistyped value from exhausting memory. */
export function parseScryptHash(encoded: string | undefined): ScryptHash | undefined {
	const match = encoded?.trim().match(HASH_PATTERN);
	if (!match) return;
	const [N, r, p] = [Number(match[1]), Number(match[2]), Number(match[3])];
	if (!Number.isSafeInteger(N) || N < 2 || N > 2 ** 20 || (N & (N - 1)) !== 0) return;
	if (!Number.isSafeInteger(r) || r < 1 || r > 32) return;
	if (!Number.isSafeInteger(p) || p < 1 || p > 16) return;
	const salt = Buffer.from(match[4]!, "base64");
	const hash = Buffer.from(match[5]!, "base64");
	if (salt.length < 8 || hash.length < 16) return;
	return { N, r, p, salt, hash };
}

function derive(password: string, salt: Buffer, keylen: number, params: { N: number; r: number; p: number }): Buffer {
	return scryptSync(password.normalize("NFC"), salt, keylen, { ...params, maxmem: 256 * params.N * params.r * params.p + 1024 * 1024 });
}

function deriveAsync(password: string, salt: Buffer, keylen: number, params: { N: number; r: number; p: number }): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		scrypt(password.normalize("NFC"), salt, keylen, { ...params, maxmem: 256 * params.N * params.r * params.p + 1024 * 1024 }, (err, derived) => {
			if (err) reject(err);
			else resolve(derived);
		});
	});
}

export function hashPassword(password: string, params: { N: number; r: number; p: number } = DEFAULT_SCRYPT): string {
	const salt = randomBytes(16);
	const hash = derive(password, salt, 32, params);
	return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

/** Async constant-time comparison so scrypt never blocks the event loop. False for a malformed hash. */
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
	const parsed = parseScryptHash(encoded);
	if (!parsed) return false;
	const actual = await deriveAsync(password, parsed.salt, parsed.hash.length, parsed);
	return actual.length === parsed.hash.length && timingSafeEqual(actual, parsed.hash);
}

export type WebAuthConfig = { ok: true; secret: Uint8Array; hash: ScryptHash; encodedHash: string; version: string } | { ok: false };

export function webAuthConfig(env: Env = process.env): WebAuthConfig {
	const secret = env.LH_SESSION_SECRET;
	if (!secret || Buffer.byteLength(secret, "utf8") < MIN_SECRET_BYTES) return { ok: false };
	const encodedHash = env.LH_AUTH_PASSWORD_HASH?.trim();
	const hash = parseScryptHash(encodedHash);
	if (!hash || !encodedHash) return { ok: false };
	return { ok: true, secret: new TextEncoder().encode(secret), hash, encodedHash, version: env.LH_SESSION_VERSION?.trim() || "1" };
}

function isLocalHostname(hostname: string): boolean {
	const bare = hostname.toLowerCase().replace(/^\[|\]$/g, "");
	return bare === "localhost" || bare.endsWith(".localhost") || bare === "127.0.0.1" || bare === "::1" || (isIP(bare) === 4 && bare.startsWith("127."));
}

/** HTTPS, unless this is plain-HTTP localhost (local development). Uses the
 * request URL and the Host header, never X-Forwarded-*. */
export function requestIsSecure(request: Request): boolean {
	let url: URL;
	try { url = new URL(request.url); } catch { return true; }
	if (url.protocol === "https:") return true;
	const host = request.headers.get("host") ?? url.host;
	let hostname: string;
	try { hostname = new URL(`http://${host}`).hostname; } catch { return true; }
	return !isLocalHostname(hostname);
}

export function readCookie(header: string | null, name: string): string | undefined {
	if (!header) return;
	for (const part of header.split(";")) {
		const index = part.indexOf("=");
		if (index === -1) continue;
		if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
	}
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** The verified session from the request's cookie, or null. The cookie is
 * the only source: tokens in the query string are never accepted. */
export async function readSessionFromRequest(request: Request, env: Env = process.env): Promise<SessionClaims | null> {
	const config = webAuthConfig(env);
	if (!config.ok) return null;
	const token = readCookie(request.headers.get("cookie"), sessionCookieName(requestIsSecure(request)));
	if (!token) return null;
	return verifySessionToken(token, config.secret, { now: nowSeconds(), version: config.version });
}

export class WebAuthMisconfiguredError extends Error {
	readonly status = 503;
	constructor() {
		super("Web authentication is not configured. Set LH_SESSION_SECRET and LH_AUTH_PASSWORD_HASH.");
	}
}

/** True when web auth is off or the current server component request carries
 * a valid session cookie. Never throws or redirects. */
export async function hasWebPageSession(): Promise<boolean> {
	if (!webAuthEnabled()) return true;
	const config = webAuthConfig();
	if (!config.ok) return false;
	const { cookies, headers } = await import("next/headers");
	const jar = await cookies();
	const host = (await headers()).get("host") ?? "";
	let local = false;
	try { local = isLocalHostname(new URL(`http://${host}`).hostname); } catch { /* not local */ }
	const names = local ? [LOCAL_SESSION_COOKIE, SECURE_SESSION_COOKIE] : [SECURE_SESSION_COOKIE];
	for (const name of names) {
		const token = jar.get(name)?.value;
		if (token && await verifySessionToken(token, config.secret, { now: nowSeconds(), version: config.version })) return true;
	}
	return false;
}

/** Server-component guard: a no-op when web auth is off. Otherwise it
 * redirects to /login?next=… without a valid session, and throws when the
 * configuration is missing (Proxy has already answered those with 503). */
export async function requireWebPageSession(pathname: string): Promise<void> {
	if (!webAuthEnabled()) return;
	const config = webAuthConfig();
	if (!config.ok) throw new WebAuthMisconfiguredError();
	if (await hasWebPageSession()) return;
	const { redirect } = await import("next/navigation");
	redirect(`/login?next=${encodeURIComponent(safeNextPath(pathname))}`);
}

export const CLOUD_FEATURE_DISABLED = "This feature is disabled in cloud web mode.";

/** 403 for features that touch the server's machine or install code. */
export function cloudFeatureRefusal(env: Env = process.env): Response | undefined {
	if (!webAuthEnabled(env)) return;
	return Response.json({ error: CLOUD_FEATURE_DISABLED }, { status: 403, headers: { "Cache-Control": "no-store" } });
}
