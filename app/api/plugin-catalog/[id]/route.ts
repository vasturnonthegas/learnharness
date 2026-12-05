import { communityPluginCatalog, withBlobPersistence } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = withBlobPersistence(async (request: Request, context: { params: Promise<{ id: string }> }) => {
	return communityPluginCatalog.readme((await context.params).id, request);
});
// Install and uninstall answer 403 in cloud web mode (community-plugin-catalog.ts).
export const POST = withBlobPersistence(async (request: Request, context: { params: Promise<{ id: string }> }) => {
	return communityPluginCatalog.install((await context.params).id, request);
});
export const DELETE = withBlobPersistence(async (request: Request, context: { params: Promise<{ id: string }> }) => {
	return communityPluginCatalog.uninstall((await context.params).id, request);
});
