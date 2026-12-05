import { communityPluginCatalog, withBlobPersistence } from "@/src/server";

export const GET = withBlobPersistence(handleGet);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handleGet(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.readmeImage((await context.params).id, request);
}
