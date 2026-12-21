/**
 * POST /api/quiz/teacher/tool — body { startedAt, queue, name, args, canEndSession? }
 *   → 200 { ok, message, recorded?, ended? }.
 * Tool calls from providers whose model runs elsewhere (the ElevenLabs
 * agent's record_answer). Plain code, no model call; `message` goes back to
 * the model, so tool-level errors are 200 with ok: false.
 */
import { parseTeacherToolRequest, runTeacherTool, withBlobPersistence } from "@/src/server";
import { quizErrorResponse, readJsonBody } from "../../http";

export const dynamic = "force-dynamic";

export const POST = withBlobPersistence(async (request: Request) => {
	const body = parseTeacherToolRequest(await readJsonBody(request));
	if (!body) return Response.json({ error: "body must be { startedAt, queue, name, args, canEndSession? }" }, { status: 400 });
	try {
		return Response.json(runTeacherTool(body));
	} catch (err) {
		return quizErrorResponse(err);
	}
});
