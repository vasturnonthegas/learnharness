/** Shared error → HTTP mapping for the /api/quiz routes. */
import { QuizModelError, QuizNotFoundError, QuizSourceError, QuizStorageError, VoiceUnavailableError } from "@/src/server";

export function quizErrorResponse(err: unknown): Response {
	if (err instanceof QuizSourceError || err instanceof QuizModelError || err instanceof QuizStorageError || err instanceof VoiceUnavailableError) {
		return Response.json({ error: err.message }, { status: err.status });
	}
	if (err instanceof QuizNotFoundError) return Response.json({ error: err.message }, { status: 404 });
	console.error("[quiz]", err);
	return Response.json({ error: "quiz request failed" }, { status: 500 });
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
	const body = await request.json().catch(() => null);
	return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
}

export const optionalString = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
export const optionalLimit = (v: unknown): number | undefined => {
	const n = typeof v === "string" ? Number(v) : v;
	return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined;
};
