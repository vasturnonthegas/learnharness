import { pluginTransport, withBlobPersistence } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = withBlobPersistence(() => pluginTransport.list());
export const POST = withBlobPersistence((request: Request) => pluginTransport.refresh(request));
// The community toggle answers 403 in cloud web mode (plugin-transport.ts).
export const PUT = withBlobPersistence((request: Request) => pluginTransport.setCommunityEnabled(request));
