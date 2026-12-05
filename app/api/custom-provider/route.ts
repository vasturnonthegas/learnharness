/** PR #62's single custom endpoint: discover/manual connect, offline pins,
 * and disconnect. Host boundaries and mutations live behind the server barrel.
 * Disabled (403) in cloud web mode: it would reach hosts from the server. */
import { cloudFeatureRefusal, customProviderGet, customProviderMutation } from "@/src/server";

export const dynamic = "force-dynamic";
export function GET(request: Request): Response {
	return cloudFeatureRefusal() ?? customProviderGet(request);
}
export async function POST(request: Request) {
	return cloudFeatureRefusal() ?? customProviderMutation(request);
}
export const PATCH = POST;
export const DELETE = POST;
