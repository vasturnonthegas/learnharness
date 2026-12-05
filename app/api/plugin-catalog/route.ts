import { communityPluginCatalog, withBlobPersistence } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = withBlobPersistence((request: Request) => communityPluginCatalog.list(request));
