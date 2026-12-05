/** POST /api/auth/logout — clears both session cookie names. */
import { logoutResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
	return logoutResponse(request);
}
