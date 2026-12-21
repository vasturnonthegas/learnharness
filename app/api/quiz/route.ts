/**
 * GET /api/quiz → the quiz dashboard: sources, generated sets with
 * seen/due counts, totals, the generation model and the live teacher's
 * providers (which one a new session would use, and why the others cannot).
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
