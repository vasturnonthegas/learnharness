/**
 * GET /api/quiz/session?set=<setId>&limit=N → { queue, topic }: due reviews
 * across every set first, then unseen questions from the chosen set.
 * Reference answers ride along: single-owner app, and the text mode's
 * "Reveal & self-grade" needs them client-side.
 */
import { isSetId, quizSession, withBlobPersistence } from "@/src/server";
import { optionalLimit, quizErrorResponse } from "../http";

export const dynamic = "force-dynamic";

export const GET = withBlobPersistence(async (request: Request) => {
	try {
		const params = new URL(request.url).searchParams;
		const set = params.get("set");
		return Response.json(quizSession({ setId: isSetId(set) ? set : undefined, limit: optionalLimit(params.get("limit")) }));
	} catch (err) {
		return quizErrorResponse(err);
	}
});
