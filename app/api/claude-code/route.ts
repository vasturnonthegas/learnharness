import { claudeCodeInstallationResponse, cloudFeatureRefusal } from "@/src/server";

/** Installation/version only; never reads auth status or makes a model request.
 * Disabled (403) in cloud web mode: the server has no local Claude Code. */
export async function GET(request: Request) {
	return cloudFeatureRefusal() ?? claudeCodeInstallationResponse(request);
}
