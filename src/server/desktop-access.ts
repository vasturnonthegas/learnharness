import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { readSessionFromRequest, vercelWebMode, webAuthConfig, webAuthEnabled } from "./web-auth.ts";

/** Browser-only mode: `next dev` / `next start` without the desktop shell's
 * per-launch secret. */
export function browserOnlyMode(env: Record<string, string | undefined> = process.env): boolean {
	return env.LH_DESKTOP_SERVER !== "1" && !env.LH_DESKTOP_API_SECRET;
}

/** Per-launch desktop HTTP capability. This is not an OS-user malware
 * boundary and is not an OAuth credential. Browser-only mode is checked by
 * browserAPIRefusal instead. */
export function desktopAPIAuthorized(
	headers: Headers,
	env: Record<string, string | undefined> = process.env,
): boolean {
	const expected = env.LH_DESKTOP_API_SECRET;
	if (browserOnlyMode(env)) return true;
	if (!expected || expected.length < 64) return false;
	const supplied = headers.get("x-learnharness-desktop");
	if (!supplied) return false;
	const actual = Buffer.from(supplied);
	const wanted = Buffer.from(expected);
	return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

/** Same-origin browser controls, not user authentication. Web/dev deliberately
 * retains the existing shared-server/API-key trust model. Never trust forwarded
 * origins or add CORS grants here. A public deployment needs its own access gate. */
export function subscriptionRequestOrigin(
	request: Request,
	env: Record<string, string | undefined> = process.env,
): string | undefined {
	try {
		const url = new URL(request.url);
		const host = request.headers.get("host") ?? url.host;
		// Vercel terminates TLS at the edge; internal request.url can carry http:.
		const protocol = vercelWebMode(env) ? "https:" : url.protocol;
		const addressed = new URL(`${protocol}//${host}`);
		if (!["http:", "https:"].includes(addressed.protocol) || addressed.username || addressed.password || addressed.pathname !== "/" || addressed.search || addressed.hash) return;
		return addressed.origin;
	} catch { return; }
}

/** DNS rebinding needs an attacker-owned DNS name, so localhost names and IP
 * literals are always safe. Any other name must be listed in LH_ALLOWED_HOSTS
 * (comma-separated, case-insensitive, port ignored). */
export function browserHostAllowed(host: string | null, env: Record<string, string | undefined> = process.env): boolean {
	if (!host) return false;
	let hostname: string;
	try {
		hostname = new URL(`http://${host}`).hostname.toLowerCase();
	} catch {
		return false;
	}
	if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;
	if (isIP(hostname.replace(/^\[|\]$/g, "")) !== 0) return true;
	const allowed = (env.LH_ALLOWED_HOSTS ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
	return allowed.includes(hostname);
}

/** Shared by Proxy and the streamed document route that deliberately bypasses
 * Proxy's truncated body clone. Check before any route-specific work. */
export function apiRequestRefusal(request: Request, env: Record<string, string | undefined> = process.env): string | undefined {
	if (browserOnlyMode(env)) return browserAPIRefusal(request, env);
	if (!desktopAPIAuthorized(request.headers, env)) return "Desktop API access requires the trusted LearnHarness window.";
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface APIRefusal {
	status: 401 | 403 | 503;
	error: string;
}

const CROSS_SITE = "Cross-site requests to the LearnHarness API are not allowed.";

/** Exact LH_ALLOWED_HOSTS names (comma-separated, case-insensitive). "*" is never a wildcard. */
function allowedHostNames(env: Record<string, string | undefined>): string[] {
	return (env.LH_ALLOWED_HOSTS ?? "").split(",").map((name) => name.trim().toLowerCase()).filter((name) => name && name !== "*");
}

/** Web-auth Host pinning. Reads the Host header only, never X-Forwarded-Host.
 * On Vercel the host must be listed in LH_ALLOWED_HOSTS, and an empty list
 * fails closed (503). Elsewhere localhost names and IP literals also pass. */
export function webAuthHostRefusal(request: Request, env: Record<string, string | undefined> = process.env): APIRefusal | undefined {
	const allowed = allowedHostNames(env);
	const onVercel = vercelWebMode(env);
	if (onVercel && allowed.length === 0) return { status: 503, error: "LH_ALLOWED_HOSTS must list this deployment's host names." };
	let host: string | null;
	try { host = request.headers.get("host") ?? new URL(request.url).host; } catch { host = null; }
	if (!host) return { status: 403, error: "This host name is not allowed." };
	let hostname: string;
	try { hostname = new URL(`http://${host}`).hostname.toLowerCase(); } catch { return { status: 403, error: "This host name is not allowed." }; }
	if (allowed.includes(hostname)) return;
	if (!onVercel && (hostname === "localhost" || hostname.endsWith(".localhost") || isIP(hostname.replace(/^\[|\]$/g, "")) !== 0)) return;
	return { status: 403, error: "This host name is not allowed. Add it to LH_ALLOWED_HOSTS." };
}

/** Web-auth CSRF rules for state-changing methods (anything but GET/HEAD/OPTIONS):
 * refuse when Sec-Fetch-Site is present and not same-origin, when Origin is
 * present and not this origin, or when both headers are absent. */
export function webAuthCsrfRefusal(
	request: Request,
	env: Record<string, string | undefined> = process.env,
): string | undefined {
	if (READ_METHODS.has(request.method.toUpperCase())) return;
	const site = request.headers.get("sec-fetch-site");
	const origin = request.headers.get("origin");
	if (site !== null && site !== "same-origin") return CROSS_SITE;
	if (origin !== null && origin !== subscriptionRequestOrigin(request, env)) return CROSS_SITE;
	if (site === null && origin === null) return CROSS_SITE;
}

/** True for /api/auth and everything under it: those routes answer without a session. */
export function isAuthAPIPath(pathname: string): boolean {
	return pathname === "/api/auth" || pathname.startsWith("/api/auth/");
}

/** The mode-aware API gate used by Proxy and the streamed document route.
 * Web auth is checked first: config (503), Host (403/503), session (401,
 * except /api/auth/*), then CSRF (403). Otherwise it delegates to the
 * unchanged synchronous apiRequestRefusal, as a 403. */
export async function apiRequestRefusalAsync(request: Request, env: Record<string, string | undefined> = process.env): Promise<APIRefusal | undefined> {
	if (!webAuthEnabled(env)) {
		const error = apiRequestRefusal(request, env);
		return error ? { status: 403, error } : undefined;
	}
	if (!webAuthConfig(env).ok) return { status: 503, error: "Web authentication is not configured." };
	const hostRefusal = webAuthHostRefusal(request, env);
	if (hostRefusal) return hostRefusal;
	let pathname = "/";
	try { pathname = new URL(request.url).pathname; } catch { /* treat as protected */ }
	if (!isAuthAPIPath(pathname) && !(await readSessionFromRequest(request, env))) {
		return { status: 401, error: "Authentication required." };
	}
	const csrf = webAuthCsrfRefusal(request, env);
	if (csrf) return { status: 403, error: csrf };
}

/** Browser-only API gate: a Host check against DNS rebinding and a
 * cross-site check on writes. Writes without Origin or Sec-Fetch-Site come
 * from non-browser clients and are allowed. Returns the refusal, if any. */
export function browserAPIRefusal(request: Request, env: Record<string, string | undefined> = process.env): string | undefined {
	if (!browserHostAllowed(request.headers.get("host") ?? new URL(request.url).host, env)) {
		return "This host name is not allowed. Use localhost or an IP address, or add the name to LH_ALLOWED_HOSTS.";
	}
	if (READ_METHODS.has(request.method.toUpperCase())) return;
	const site = request.headers.get("sec-fetch-site");
	const origin = request.headers.get("origin");
	if ((site !== null && site !== "same-origin") || (origin !== null && origin !== subscriptionRequestOrigin(request))) {
		return "Cross-site requests to the LearnHarness API are not allowed.";
	}
}
