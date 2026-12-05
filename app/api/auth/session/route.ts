/** GET /api/auth/session — { authenticated, webAuth } for the client's probe. */
import { sessionResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
	return sessionResponse(request);
}
