/**
 * POST /api/quiz/teacher/turn — body { startedAt, queue, topic, history, text }
 *   → 200 { say, recorded, ended, complete }.
 * The built-in teacher's turn: one chat turn with tools (Inkling 2 Mini on
 * Fireworks) per learner utterance; its record_answer calls land in FSRS.
 */
import { parseTeacherTurnRequest, teacherTurn, withBlobPersistence } from "@/src/server";
import { quizErrorResponse, readJsonBody } from "../../http";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // worst case: 4 tool rounds + 1 tool-free retry, each capped at 20s

export const POST = withBlobPersistence(async (request: Request) => {
	const body = parseTeacherTurnRequest(await readJsonBody(request));
	if (!body) return Response.json({ error: "body must be { startedAt, queue, topic, history, text }" }, { status: 400 });
	try {
		return Response.json(await teacherTurn(body));
	} catch (err) {
		return quizErrorResponse(err);
	}
});
