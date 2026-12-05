import { subscriptionControlsResponse, withBlobPersistence } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = withBlobPersistence(subscriptionControlsResponse);
export const POST = withBlobPersistence(subscriptionControlsResponse);
