/**
 * Reversible configuration switches for built-in study tracks.
 *
 * Every decision Taj might want to overrule (lesson format, grading method,
 * progress storage, and sample reference repo visibility) resolves here so
 * changing defaults later is a single env var or UI switch.
 */

export type LessonFormatMode = "script-only" | "script-diagram" | "script-lab";
export type GradingMode = "llm-rubric" | "keypoint" | "hybrid";
export type ProgressStoreMode = "local" | "server" | "hybrid";

export interface StudyTrackConfig {
	lessonFormat: LessonFormatMode;
	gradingMode: GradingMode;
	progressStore: ProgressStoreMode;
	includeSampleRepo: boolean;
}

export const DEFAULT_TRACK_CONFIG: StudyTrackConfig = Object.freeze({
	lessonFormat: "script-diagram",
	gradingMode: "hybrid",
	progressStore: "hybrid",
	includeSampleRepo: true,
});

const LESSON_FORMATS: readonly LessonFormatMode[] = ["script-only", "script-diagram", "script-lab"];
const GRADING_MODES: readonly GradingMode[] = ["llm-rubric", "keypoint", "hybrid"];
const PROGRESS_MODES: readonly ProgressStoreMode[] = ["local", "server", "hybrid"];

function pickEnum<T extends string>(raw: string | undefined, allowed: readonly T[], fallback: T): T {
	const value = raw?.trim().toLowerCase();
	return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Resolve track config from environment variables, falling back cleanly on invalid/absent values. */
export function resolveTrackConfig(env: Record<string, string | undefined> = {}): StudyTrackConfig {
	const sampleRaw = env.LH_TRACK_SAMPLE_REPO?.trim().toLowerCase();
	const includeSampleRepo = sampleRaw === "0" || sampleRaw === "false"
		? false
		: sampleRaw === "1" || sampleRaw === "true"
			? true
			: DEFAULT_TRACK_CONFIG.includeSampleRepo;
	return {
		lessonFormat: pickEnum(env.LH_TRACK_LESSON_FORMAT, LESSON_FORMATS, DEFAULT_TRACK_CONFIG.lessonFormat),
		gradingMode: pickEnum(env.LH_TRACK_GRADING_MODE, GRADING_MODES, DEFAULT_TRACK_CONFIG.gradingMode),
		progressStore: pickEnum(env.LH_TRACK_PROGRESS_STORE, PROGRESS_MODES, DEFAULT_TRACK_CONFIG.progressStore),
		includeSampleRepo,
	};
}
