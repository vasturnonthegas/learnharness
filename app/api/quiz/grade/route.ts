/**
 * POST /api/quiz/grade — body { itemId, response } → 200 { verdict, feedback, answer, explanation, due, … }.
 * Text and browser-voice modes: one tiny model call grades a free-recall
 * answer ("don't know" skips the model), then FSRS records it.
 */
import { gradeAndRecord, withBlobPersistence } from "@/src/server";
import { quizErrorResponse, readJsonBody } from "../http";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // grader call times out at 25s

export const POST = withBlobPersistence(async (request: Request) => {
	const body = await readJsonBody(request);
	if (!body || typeof body.itemId !== "string" || typeof body.response !== "string") {
		return Response.json({ error: "body must be { itemId, response }" }, { status: 400 });
	}
	if (body.response.length > 4000) return Response.json({ error: "response too long" }, { status: 413 });
	try {
		return Response.json(await gradeAndRecord(body.itemId, body.response));
	} catch (err) {
		return quizErrorResponse(err);
	}
});
