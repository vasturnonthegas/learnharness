/**
 * GET /api/quiz → the quiz dashboard: sources, generated sets with
 * seen/due counts, totals, the generation model and voice availability.
 */
import { quizOverview, withBlobPersistence } from "@/src/server";
import { quizErrorResponse } from "./http";

export const dynamic = "force-dynamic";

export const GET = withBlobPersistence(async () => {
	try {
		return Response.json(quizOverview());
	} catch (err) {
		return quizErrorResponse(err);
	}
});
