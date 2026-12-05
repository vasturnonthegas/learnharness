/**
 * The /api/auth/* handlers (cloud web mode). Every response is no-store.
 *
 *  POST /api/auth/login   { password } → { ok: true } + session cookie
 *    Order: configuration (503), same-origin (403), rate limit (429 with
 *    Retry-After), passphrase check (401, never sooner than 250 ms).
 *  POST /api/auth/logout  → { ok: true }, clearing both cookie names
 *  GET  /api/auth/session → { authenticated, webAuth }
 */
import { clearSessionCookies, serializeSessionCookie, signSessionToken } from "../core/web-auth-token.ts";
import { clientIpFor, consumeLoginAttempt, recordLoginSuccess } from "./auth-rate-limit.ts";
import { webAuthCsrfRefusal, webAuthHostRefusal } from "./desktop-access.ts";
import { readSessionFromRequest, requestIsSecure, vercelWebMode, verifyPassword, webAuthConfig, webAuthEnabled } from "./web-auth.ts";

const NO_STORE = { "Cache-Control": "no-store" } as const;
export const LOGIN_FAILURE_FLOOR_MS = 250;
const MAX_PASSWORD_LENGTH = 1024;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	Response.json(body, { status, headers: { ...NO_STORE, ...headers } });

async function passwordFrom(request: Request): Promise<string | undefined> {
	try {
		const type = request.headers.get("content-type") ?? "";
		if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
			const value = (await request.formData()).get("password");
			return typeof value === "string" ? value : undefined;
		}
		const body = (await request.json()) as { password?: unknown };
		return typeof body?.password === "string" ? body.password : undefined;
	} catch {
		return undefined;
	}
}

export async function loginResponse(request: Request): Promise<Response> {
	const started = Date.now();
	if (!webAuthEnabled()) return json({ error: "Web authentication is not enabled." }, 404);
	const config = webAuthConfig();
	if (!config.ok) return json({ error: "Web authentication is not configured." }, 503);
	const hostRefusal = webAuthHostRefusal(request);
	if (hostRefusal) return json({ error: hostRefusal.error }, hostRefusal.status);
	// Refuse plain-HTTP login on non-loopback self-hosted origins (Vercel terminates TLS at the edge).
	if (requestIsSecure(request) && !vercelWebMode()) {
		let protocol = "";
		try { protocol = new URL(request.url).protocol; } catch { /* refuse below */ }
		if (protocol !== "https:") return json({ error: "Login requires HTTPS." }, 403);
	}
	const csrf = webAuthCsrfRefusal(request);
	if (csrf) return json({ error: csrf }, 403);

	const ip = clientIpFor(request);
	let gate;
	try {
		gate = await consumeLoginAttempt(ip);
	} catch (error) {
		console.error("[auth] rate limit check failed:", error);
		return json({ error: "Authentication rate limiter is unavailable." }, 503);
	}
	if (!gate.allowed) {
		return json({ error: "Too many attempts. Try again later.", retryAfter: gate.retryAfterS }, 429, { "Retry-After": String(gate.retryAfterS) });
	}

	const password = await passwordFrom(request);
	const valid = typeof password === "string" && password.length > 0 && password.length <= MAX_PASSWORD_LENGTH && await verifyPassword(password, config.encodedHash);
	if (!valid) {
		const wait = LOGIN_FAILURE_FLOOR_MS - (Date.now() - started);
		if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
		return json({ error: "Invalid credentials" }, 401);
	}

	try {
		await recordLoginSuccess(ip);
	} catch (error) {
		console.error("[auth] rate limit clear failed:", error);
	}
	const now = Math.floor(Date.now() / 1000);
	const token = await signSessionToken(config.secret, { now, version: config.version });
	return json({ ok: true }, 200, { "Set-Cookie": serializeSessionCookie(token, requestIsSecure(request)) });
}

export async function logoutResponse(request: Request): Promise<Response> {
	if (webAuthEnabled()) {
		const csrf = webAuthCsrfRefusal(request);
		if (csrf) return json({ error: csrf }, 403);
	}
	const headers = new Headers(NO_STORE);
	for (const cookie of clearSessionCookies()) headers.append("Set-Cookie", cookie);
	return Response.json({ ok: true }, { headers });
}

export async function sessionResponse(request: Request): Promise<Response> {
	const webAuth = webAuthEnabled();
	const authenticated = webAuth ? Boolean(await readSessionFromRequest(request)) : false;
	return json({ authenticated, webAuth });
}
