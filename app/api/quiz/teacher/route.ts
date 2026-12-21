/**
 * POST /api/quiz/teacher — body { set?, limit?, provider? } → 200 TeacherGrant.
 * Picks the teacher provider (`provider` or LH_TEACHER_PROVIDER forces one),
 * builds the session queue and returns what the browser needs to run the
 * session; provider keys stay server-side. POST only: it can spend quota.
 */
import { TEACHER_PROVIDER_ORDER, type TeacherProviderId } from "@/src/core";
import { isSetId, startTeacherSession, withBlobPersistence } from "@/src/server";
import { optionalLimit, quizErrorResponse, readJsonBody } from "../http";

export const dynamic = "force-dynamic";
export const maxDuration = 90; // a first ElevenLabs session provisions tool + agent (3 sequential calls, 20s cap each)

export function GET() {
	return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export const POST = withBlobPersistence(async (request: Request) => {
	const body = (await readJsonBody(request)) ?? {};
	const provider = body.provider ?? undefined;
	if (provider !== undefined && !TEACHER_PROVIDER_ORDER.includes(provider as TeacherProviderId)) {
		return Response.json({ error: `provider must be one of ${TEACHER_PROVIDER_ORDER.join(", ")}` }, { status: 400 });
	}
	try {
		return Response.json(await startTeacherSession({
			setId: isSetId(body.set) ? body.set : undefined,
			limit: optionalLimit(body.limit),
			provider: provider as TeacherProviderId | undefined,
		}));
	} catch (err) {
		return quizErrorResponse(err);
	}
});
