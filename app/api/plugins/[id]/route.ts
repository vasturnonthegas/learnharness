import { pluginTransport, withBlobPersistence } from "@/src/server";

export const PUT = withBlobPersistence(handlePut);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handlePut(request: Request, context: { params: Promise<{ id: string }> }) {
	return pluginTransport.setEnabled((await context.params).id, request);
}
