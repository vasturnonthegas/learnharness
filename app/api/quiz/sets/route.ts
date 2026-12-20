/**
 * POST /api/quiz/sets — body { source: "hf-daily" | "url" | "text", date?, url?, text?, title? }
 *   → 200 { set, cached }. Generates questions once per source input (one
 *   cheap model call), then serves the cached set.
 * DELETE /api/quiz/sets?id=<setId> → 204 (progress for its items is kept).
 */
import { deleteSet, ensureQuizSet, isSetId, withBlobPersistence } from "@/src/server";
import { optionalString, quizErrorResponse, readJsonBody } from "../http";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // page fetches + up to two ~100s model calls

export const POST = withBlobPersistence(async (request: Request) => {
	const body = await readJsonBody(request);
	if (!body || typeof body.source !== "string") return Response.json({ error: "body must be JSON with a source" }, { status: 400 });
	try {
		const result = await ensureQuizSet(body.source, {
			date: optionalString(body.date),
			url: optionalString(body.url),
			text: optionalString(body.text),
			title: optionalString(body.title),
		});
		return Response.json(result);
	} catch (err) {
		return quizErrorResponse(err);
	}
});

export const DELETE = withBlobPersistence(async (request: Request) => {
	const id = new URL(request.url).searchParams.get("id");
	if (!isSetId(id)) return Response.json({ error: "id required" }, { status: 400 });
	return deleteSet(id) ? new Response(null, { status: 204 }) : Response.json({ error: "not found" }, { status: 404 });
});
