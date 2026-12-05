import { ensureBlobHydrated, flushAfterTurnSettles, handleChatRequest } from "@/src/server";

// A teaching turn streams for minutes; Vercel's default limit would cut it off.
export const maxDuration = 300;

export async function POST(req: Request) {
	await ensureBlobHydrated();
	// The turn persists while the response streams: flush to Vercel Blob once
	// it settles (Next's after()). A no-op without Blob sync.
	await flushAfterTurnSettles();
	return handleChatRequest(req);
}
