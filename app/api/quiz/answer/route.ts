/**
 * POST /api/quiz/answer — body { itemId, verdict: "correct"|"partial"|"wrong", response? }
 *   → 200 { itemId, verdict, due, scheduledDays, reps }.
 * The voice agent's record_answer client tool lands here (plain code, no model call).
 */
import { recordAnswer, withBlobPersistence } from "@/src/server";
import { isVerdict } from "@/src/core";
import { optionalString, quizErrorResponse, readJsonBody } from "../http";

export const dynamic = "force-dynamic";

export const POST = withBlobPersistence(async (request: Request) => {
	const body = await readJsonBody(request);
	if (!body || typeof body.itemId !== "string" || !isVerdict(body.verdict)) {
		return Response.json({ error: "body must be { itemId, verdict: correct|partial|wrong }" }, { status: 400 });
	}
	try {
		return Response.json(recordAnswer(body.itemId, body.verdict, optionalString(body.response)));
	} catch (err) {
		return quizErrorResponse(err);
	}
});
