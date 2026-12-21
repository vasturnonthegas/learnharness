/**
 * Safe Agent Delivery study track — registry and lookup helpers.
 * Pure and browser-safe: bundled statically so Vercel Preview works with zero Blob dependency.
 */
import { moduleToQuizSet, type StudyTrack, type StudyTrackModule } from "../../tracks.ts";
import type { QuizSet } from "../../quiz.ts";
import { module01ThreeLaneCicd } from "./m01-three-lane-cicd.ts";
import { module02Sandboxing } from "./m02-sandboxing.ts";
import { module03BlastRadius } from "./m03-blast-radius.ts";
import { module04KillSwitches } from "./m04-kill-switches.ts";
import { module05RollbackPaths } from "./m05-rollback-paths.ts";
import { module06GithubActions } from "./m06-github-actions.ts";
import { module07SoxAuditTrails } from "./m07-sox-audit-trails.ts";
import { module08AgentEvals } from "./m08-agent-evals.ts";
import { module09CapstonePolicyAdmin } from "./m09-capstone-policy-admin.ts";
import { SAMPLE_REPO_FILES } from "./sample-repo.ts";

export const SAFE_AGENT_DELIVERY_TRACK_ID = "safe-agent-delivery";

export const SAFE_AGENT_DELIVERY_TRACK: StudyTrack = {
	id: SAFE_AGENT_DELIVERY_TRACK_ID,
	title: "Safe Agent Delivery",
	subtitle: "3-lane CI/CD, sandboxing, blast radius, kill-switches, rollbacks, GitHub Actions, SOX audit trails, and agent evals.",
	audience: "Forward Deployed Engineers in regulated insurance software",
	description: "A 9-module voice-first study track grounded in policy-admin systems, rating tables, underwriting controls, and SOX ITGCs. Listen to each spoken lesson, inspect the diagram and sample workflows, then defend the concepts out loud to the live AI teacher.",
	modules: [
		module01ThreeLaneCicd,
		module02Sandboxing,
		module03BlastRadius,
		module04KillSwitches,
		module05RollbackPaths,
		module06GithubActions,
		module07SoxAuditTrails,
		module08AgentEvals,
		module09CapstonePolicyAdmin,
	],
	referenceFiles: [...SAMPLE_REPO_FILES],
};

export const STUDY_TRACKS: readonly StudyTrack[] = [SAFE_AGENT_DELIVERY_TRACK];

export function getStudyTrack(trackId: string): StudyTrack | null {
	return STUDY_TRACKS.find((t) => t.id === trackId) ?? null;
}

export function getTrackModule(moduleId: string): { track: StudyTrack; module: StudyTrackModule } | null {
	for (const track of STUDY_TRACKS) {
		const mod = track.modules.find((m) => m.id === moduleId);
		if (mod) return { track, module: mod };
	}
	return null;
}

export function getTrackModuleSet(moduleId: string): QuizSet | null {
	const found = getTrackModule(moduleId);
	return found ? moduleToQuizSet(found.track, found.module) : null;
}

export function getAllTrackModuleSets(): QuizSet[] {
	return STUDY_TRACKS.flatMap((track) => track.modules.map((mod) => moduleToQuizSet(track, mod)));
}
