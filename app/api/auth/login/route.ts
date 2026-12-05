/** POST /api/auth/login — the owner's passphrase → session cookie (cloud web mode). */
import { loginResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
	return loginResponse(request);
}
