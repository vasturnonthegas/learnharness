import { pluginTransport, withBlobPersistence } from "@/src/server";

export const POST = withBlobPersistence(handlePost);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handlePost(request: Request, context: { params: Promise<{ id: string }> }) {
	return pluginTransport.call((await context.params).id, request);
}
