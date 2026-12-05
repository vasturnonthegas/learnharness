import { pluginTransport, withBlobPersistence } from "@/src/server";

export const GET = withBlobPersistence(handleGet);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handleGet(_request: Request, context: { params: Promise<{ id: string; file: string[] }> }) {
	const { id, file } = await context.params;
	return pluginTransport.asset(id, file);
}
