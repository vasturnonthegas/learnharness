import { cloudFeatureRefusal, subscriptionBrowserResponse } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Disabled (403) in cloud web mode: it drives a browser on the server. */
export async function GET(request: Request) {
	return cloudFeatureRefusal() ?? subscriptionBrowserResponse(request);
}
export const POST = GET;
