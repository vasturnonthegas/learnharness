/**
 * POST /api/quiz/voice — body { set?, limit? } → 200 { conversationToken, prompt, firstMessage, queue, topic }.
 * Mints a short-lived ElevenLabs WebRTC token (the API key stays server-side),
 * auto-provisioning the quiz agent on first use. POST only: it spends quota.
 */
import { isSetId, startVoiceSession, withBlobPersistence } from "@/src/server";
import { optionalLimit, quizErrorResponse, readJsonBody } from "../http";

export const dynamic = "force-dynamic";
export const maxDuration = 90; // first call provisions tool + agent (3 sequential ElevenLabs calls, 20s cap each)

export function GET() {
	return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export const POST = withBlobPersistence(async (request: Request) => {
	const body = (await readJsonBody(request)) ?? {};
	try {
		return Response.json(await startVoiceSession({
			setId: isSetId(body.set) ? body.set : undefined,
			limit: optionalLimit(body.limit),
		}));
	} catch (err) {
		return quizErrorResponse(err);
	}
});
