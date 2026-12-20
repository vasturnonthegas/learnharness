import { NextResponse, type NextRequest } from "next/server";
import { apiRequestRefusal, apiRequestRefusalAsync, isAuthAPIPath, webAuthHostRefusal } from "./src/server/desktop-access.ts";
import { readSessionFromRequest, requestIsSecure, webAuthConfig, webAuthEnabled } from "./src/server/web-auth.ts";
import { ABSOLUTE_MAX_S, SESSION_MAX_AGE_S, safeNextPath, serializeSessionCookie, shouldRenew, signSessionToken, type SessionClaims } from "./src/core/web-auth-token.ts";

const NO_STORE = { "Cache-Control": "no-store" };

/** Protects API methods, including SSE and spending/settings routes. The one
 * streamed document route enforces the identical all-method request policy
 * inside its handler, avoiding Next's silently truncated Proxy body clone.
 * No public callback or worker bypass: legitimate self-HTTP still needs the capability.
 *
 * Cloud web mode (LH_WEB_AUTH=1 or VERCEL=1) also requires the owner's
 * session on pages and every API method. Pages without one redirect to
 * /login; APIs answer 401/403/503 JSON. Sessions slide forward here, except
 * on the endless /api/events stream. Without web auth, pages pass through
 * untouched and the API keeps the existing desktop/browser-only policy. */
export async function proxy(request: NextRequest) {
	const pathname = request.nextUrl.pathname;
	const isAPI = pathname === "/api" || pathname.startsWith("/api/");
	if (!webAuthEnabled()) {
		if (!isAPI) return NextResponse.next();
		const refusal = apiRequestRefusal(request);
		if (refusal) {
			return NextResponse.json(
				{ error: refusal },
				{ status: 403, headers: NO_STORE },
			);
		}
		return NextResponse.next();
	}
	return isAPI ? webAPI(request, pathname) : webPage(request, pathname);
}

async function webAPI(request: NextRequest, pathname: string) {
	const refusal = await apiRequestRefusalAsync(request);
	if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status, headers: NO_STORE });
	const response = NextResponse.next();
	response.headers.set("Cache-Control", "no-store");
	if (!isAuthAPIPath(pathname) && pathname !== "/api/events") await renewSession(request, response);
	return response;
}

async function webPage(request: NextRequest, pathname: string) {
	const config = webAuthConfig();
	if (!config.ok) return new NextResponse("Web authentication is not configured.", { status: 503, headers: NO_STORE });
	const hostRefusal = webAuthHostRefusal(request);
	if (hostRefusal) return new NextResponse(hostRefusal.error, { status: hostRefusal.status, headers: NO_STORE });
	if (pathname === "/login") return NextResponse.next();
	const session = await readSessionFromRequest(request);
	if (!session) {
		const next = safeNextPath(`${pathname}${request.nextUrl.search}`);
		const login = new URL("/login", request.url);
		login.searchParams.set("next", next);
		return NextResponse.redirect(login, { status: 302, headers: NO_STORE });
	}
	const response = NextResponse.next();
	await renewSession(request, response, session);
	return response;
}

/** Sliding renewal: re-issue a cookie once less than 15 days remain, capped at auth_time + 90 days. */
async function renewSession(request: NextRequest, response: NextResponse, known?: SessionClaims | null) {
	const config = webAuthConfig();
	if (!config.ok) return;
	const session = known ?? await readSessionFromRequest(request);
	if (!session) return;
	const now = Math.floor(Date.now() / 1000);
	if (!shouldRenew(session, now)) return;
	const token = await signSessionToken(config.secret, { now, authTime: session.auth_time, version: config.version });
	const exp = Math.min(now + SESSION_MAX_AGE_S, session.auth_time + ABSOLUTE_MAX_S);
	response.headers.append("Set-Cookie", serializeSessionCookie(token, requestIsSecure(request), exp - now));
}

export const config = {
	// Keep /api itself covered; exempt only the exact streamed endpoint, not
	// the documents subtree or other plugin routes. Pages are matched for the
	// web-auth gate (a pass-through without it); /_next, /favicon.ico and
	// public assets never match. Must remain static literals.
	matcher: [
		"/api",
		"/api/((?!plugins/[^/]+/documents/markdown/?$).*)",
		"/",
		"/chat/:path*",
		"/plugins/:path*",
		"/settings",
		"/quiz",
		"/login",
	],
};
