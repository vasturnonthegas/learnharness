"use client";

/**
 * Study Tracks workspace (/quiz, "Study tracks" view).
 * Renders the Safe Agent Delivery 9-module curriculum overview and per-module
 * workspace (spoken Lesson player, Pele Mermaid diagram, worked example,
 * mini-lab, reference 3-lane pipeline files, citations, live Voice Quiz,
 * and Rubric reference).
 */
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
	ArrowLeftIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	DownloadIcon,
	ExternalLinkIcon,
	FileCode2Icon,
	MicIcon,
} from "lucide-react";
import { LessonPlayer } from "@/components/lesson-player";
import { LiveTeacher } from "@/components/live-teacher";
import { TutorLoop, VerdictChip } from "@/components/quiz-teacher";
import { StudyTrackDiagram } from "@/components/study-track-diagram";
import {
	exportTrackProgressJson,
	loadLocalTrackProgress,
	recordLocalItemVerdict,
	recordLocalLessonComplete,
	setLocalLessonComplete,
} from "@/components/study-track-storage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
	EMPTY_TRACK_PROGRESS,
	getStudyTrack,
	getTrackModule,
	summarizeStudyTrack,
	type GradingMode,
	type LessonFormatMode,
	type ProgressStoreMode,
	type QuizGradeResult,
	type QuizSchedule,
	type QuizVerdict,
	type RubricKeyPoint,
	type StudyTrack,
	type StudyTrackConfig,
	type StudyTrackModule,
	type StudyTrackOverview,
	type TeacherOverview,
	type TeacherRecorded,
	type TrackModuleProgressSummary,
	type TrackProgressStore,
	type TrackReferenceFile,
} from "@/src/core";

export interface StudyTrackViewProps {
	tracks: StudyTrackOverview[];
	serverTrackConfig: StudyTrackConfig;
	teacher: TeacherOverview;
	onRefreshOverview: () => void;
}

type ModuleTab = "lesson" | "quiz" | "rubric";
type QuizMode = "teacher" | "handsfree" | "text";

const LESSON_FORMAT_OPTIONS: readonly { id: LessonFormatMode; label: string }[] = [
	{ id: "script-diagram", label: "Script + diagram" },
	{ id: "script-only", label: "Script only" },
	{ id: "script-lab", label: "Script + lab" },
];

const GRADING_LABELS: Record<GradingMode, string> = {
	hybrid: "Hybrid",
	"llm-rubric": "LLM rubric",
	keypoint: "Key-point",
};

const STORAGE_LABELS: Record<ProgressStoreMode, string> = {
	hybrid: "Hybrid",
	local: "Browser local",
	server: "Server",
};

const DIFFICULTY_LABELS: Record<"core" | "applied" | "capstone", string> = {
	core: "Core",
	applied: "Applied",
	capstone: "Capstone",
};

const simpleIsDue = (schedule: QuizSchedule, now: number): boolean => schedule.due <= now;

function isSafeHttpUrl(url: string | undefined): url is string {
	return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

function teacherUnavailableReason(teacher: TeacherOverview): string {
	const reasons = teacher.providers.filter((p) => !p.ready && p.reason).map((p) => `${p.label}: ${p.reason}`);
	return reasons.length ? reasons.join(" ") : "No live teacher provider is ready.";
}

function moduleStatus(summary: TrackModuleProgressSummary): { dotClass: string; label: string } {
	if (summary.itemCount > 0 && summary.mastered >= summary.itemCount) {
		return { dotClass: "bg-success", label: "Mastered" };
	}
	if (summary.due > 0) {
		return { dotClass: "bg-warning", label: "Due" };
	}
	if (summary.seen > 0 || summary.lessonCompleted) {
		return { dotClass: "bg-warning", label: "In progress" };
	}
	return { dotClass: "bg-muted-foreground/40", label: "Not started" };
}

function mergeTrackOverview(
	track: StudyTrack,
	serverOverview: StudyTrackOverview | undefined,
	localProgress: TrackProgressStore,
	now: number,
	progressStore: ProgressStoreMode,
): StudyTrackOverview {
	const localOverview = summarizeStudyTrack(track, localProgress, now, simpleIsDue);
	if (progressStore === "local") return localOverview;
	if (progressStore === "server" && serverOverview) return serverOverview;
	const serverByModId = new Map((serverOverview?.modules ?? []).map((m) => [m.id, m]));

	const modules: TrackModuleProgressSummary[] = track.modules.map((mod, idx) => {
		const localMod = localOverview.modules[idx]!;
		const serverMod = serverByModId.get(mod.id);
		const latestVerdicts: Record<string, QuizVerdict> = {};
		let mastered = 0;

		for (const item of mod.items) {
			const localVerdict = Object.hasOwn(localMod.latestVerdicts, item.id) ? localMod.latestVerdicts[item.id] : undefined;
			const serverVerdict = serverMod && Object.hasOwn(serverMod.latestVerdicts, item.id) ? serverMod.latestVerdicts[item.id] : undefined;
			const verdict = localVerdict ?? serverVerdict;
			if (verdict) {
				latestVerdicts[item.id] = verdict;
				if (verdict === "correct") mastered++;
			}
		}

		const seen = Math.max(Object.keys(latestVerdicts).length, localMod.seen, serverMod?.seen ?? 0);
		const due = localMod.seen > 0 ? localMod.due : (serverMod?.due ?? 0);
		const lessonCompleted = localMod.lessonCompleted || Boolean(serverMod?.lessonCompleted);
		const lessonCompletedAt = localMod.lessonCompletedAt ?? serverMod?.lessonCompletedAt;

		return {
			id: mod.id,
			number: mod.number,
			title: mod.title,
			shortTitle: mod.shortTitle,
			summary: mod.summary,
			estimatedMinutes: mod.estimatedMinutes,
			isCapstone: Boolean(mod.isCapstone),
			itemCount: mod.items.length,
			seen,
			mastered,
			due,
			lessonCompleted,
			...(typeof lessonCompletedAt === "number" && lessonCompletedAt > 0 ? { lessonCompletedAt } : {}),
			latestVerdicts,
		};
	});

	const itemCount = modules.reduce((n, m) => n + m.itemCount, 0);
	const seenTotal = modules.reduce((n, m) => n + m.seen, 0);
	const masteredTotal = modules.reduce((n, m) => n + m.mastered, 0);
	const dueTotal = modules.reduce((n, m) => n + m.due, 0);
	const lessonsCompleted = modules.filter((m) => m.lessonCompleted).length;
	const denominator = itemCount + modules.length;
	const completionPct = denominator > 0 ? Math.round(((masteredTotal + lessonsCompleted) / denominator) * 100) : 0;

	return {
		id: track.id,
		title: track.title,
		subtitle: track.subtitle,
		audience: track.audience,
		description: track.description,
		moduleCount: modules.length,
		itemCount,
		seenTotal,
		masteredTotal,
		dueTotal,
		lessonsCompleted,
		completionPct,
		modules,
	};
}

function updateUrl(trackId: string | null, moduleNumber: number | null) {
	if (typeof window === "undefined") return;
	try {
		const url = new URL(window.location.href);
		if (trackId && moduleNumber !== null) {
			url.searchParams.set("track", trackId);
			url.searchParams.set("module", String(moduleNumber));
		} else {
			url.searchParams.delete("track");
			url.searchParams.delete("module");
		}
		const target = url.pathname + (url.search ? url.search : "") + url.hash;
		window.history.replaceState(null, "", target);
	} catch {
		/* history API restricted */
	}
}

export function StudyTrackView({ tracks, serverTrackConfig, teacher, onRefreshOverview }: StudyTrackViewProps) {
	const [selectedTrackId, setSelectedTrackId] = useState<string>(() => tracks[0]?.id ?? "");
	const [activeModuleId, setActiveModuleId] = useState<string | null>(null);
	const [activeTab, setActiveTab] = useState<ModuleTab>("lesson");
	const [lessonFormat, setLessonFormat] = useState<LessonFormatMode>(serverTrackConfig.lessonFormat);
	const [localProgress, setLocalProgress] = useState<TrackProgressStore>(EMPTY_TRACK_PROGRESS);
	const [now, setNow] = useState<number>(0);
	const [quizMode, setQuizMode] = useState<QuizMode>(() => (teacher.active ? "teacher" : "handsfree"));
	const formatGroupLabelId = useId();

	const serverOverview = useMemo(
		() => tracks.find((t) => t.id === selectedTrackId) ?? tracks[0],
		[tracks, selectedTrackId],
	);

	const track = useMemo(
		() => (serverOverview ? getStudyTrack(serverOverview.id) : null),
		[serverOverview],
	);

	// Hydrate localStorage progress and URL deep-link (?track=...&module=...) after mount.
	useEffect(() => {
		setLocalProgress(loadLocalTrackProgress());
		setNow(Date.now());

		try {
			const params = new URLSearchParams(window.location.search);
			const trackParam = params.get("track");
			const moduleParam = params.get("module");
			const matchedTrack = (trackParam ? getStudyTrack(trackParam) : null)
				?? (tracks[0] ? getStudyTrack(tracks[0].id) : null);

			if (matchedTrack) {
				setSelectedTrackId(matchedTrack.id);
				if (moduleParam) {
					const num = Number(moduleParam);
					const byNum = Number.isInteger(num) ? matchedTrack.modules.find((m) => m.number === num) : undefined;
					const byId = getTrackModule(moduleParam)?.module;
					const target = byNum ?? (byId && matchedTrack.modules.some((m) => m.id === byId.id) ? byId : undefined);
					if (target) {
						setActiveModuleId(target.id);
						setActiveTab("lesson");
					}
				}
			}
		} catch {
			/* ignore malformed query strings */
		}
	}, [tracks]);

	const mergedOverview = useMemo(() => {
		if (!track) return serverOverview ?? null;
		return mergeTrackOverview(track, serverOverview, localProgress, now, serverTrackConfig.progressStore);
	}, [track, serverOverview, localProgress, now, serverTrackConfig.progressStore]);

	const openModule = useCallback((mod: StudyTrackModule, initialTab: ModuleTab = "lesson") => {
		setActiveModuleId(mod.id);
		setActiveTab(initialTab);
		if (track) updateUrl(track.id, mod.number);
	}, [track]);

	const closeModule = useCallback(() => {
		setActiveModuleId(null);
		setActiveTab("lesson");
		updateUrl(null, null);
		onRefreshOverview();
	}, [onRefreshOverview]);

	const handleExportProgress = useCallback(() => {
		const json = exportTrackProgressJson(localProgress);
		try {
			const blob = new Blob([json], { type: "application/json" });
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = "safe-agent-delivery-progress.json";
			document.body.appendChild(a);
			a.click();
			a.remove();
			URL.revokeObjectURL(url);
		} catch {
			/* download blocked */
		}
	}, [localProgress]);

	const handleRecorded = useCallback((result: TeacherRecorded) => {
		const ts = Date.now();
		setNow(ts);
		setLocalProgress(recordLocalItemVerdict(result.itemId, result.verdict, result.due, result.scheduledDays, result.reps, undefined, ts));
	}, []);

	const handleGraded = useCallback((result: QuizGradeResult) => {
		const ts = Date.now();
		setNow(ts);
		setLocalProgress(recordLocalItemVerdict(result.itemId, result.verdict, result.due, result.scheduledDays, result.reps, undefined, ts));
	}, []);

	const handleLessonComplete = useCallback((moduleId: string) => {
		const ts = Date.now();
		setNow(ts);
		setLocalProgress(recordLocalLessonComplete(moduleId, ts));
	}, []);

	const handleToggleLessonComplete = useCallback((moduleId: string, currentlyCompleted: boolean) => {
		const ts = Date.now();
		setNow(ts);
		setLocalProgress(setLocalLessonComplete(moduleId, !currentlyCompleted, ts));
	}, []);

	if (!track || !mergedOverview) {
		return (
			<div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
				No study tracks available.
			</div>
		);
	}

	const activeModule = activeModuleId ? track.modules.find((m) => m.id === activeModuleId) ?? null : null;
	const activeModuleSummary = activeModule
		? mergedOverview.modules.find((m) => m.id === activeModule.id) ?? null
		: null;

	if (activeModule && activeModuleSummary) {
		const moduleIndex = track.modules.findIndex((m) => m.id === activeModule.id);
		const prevMod = moduleIndex > 0 ? track.modules[moduleIndex - 1] ?? null : null;
		const nextMod = moduleIndex >= 0 && moduleIndex < track.modules.length - 1 ? track.modules[moduleIndex + 1] ?? null : null;

		return (
			<ModuleWorkspace
				track={track}
				mod={activeModule}
				summary={activeModuleSummary}
				prevMod={prevMod}
				nextMod={nextMod}
				tab={activeTab}
				onTabChange={setActiveTab}
				lessonFormat={lessonFormat}
				includeSampleRepo={serverTrackConfig.includeSampleRepo}
				teacher={teacher}
				quizMode={quizMode}
				onQuizModeChange={setQuizMode}
				onBack={closeModule}
				onSelectModule={(next) => openModule(next, "lesson")}
				onLessonComplete={() => handleLessonComplete(activeModule.id)}
				onToggleLessonComplete={() => handleToggleLessonComplete(activeModule.id, activeModuleSummary.lessonCompleted)}
				onRecorded={handleRecorded}
				onGraded={handleGraded}
				onRefreshOverview={onRefreshOverview}
			/>
		);
	}

	const nextIncomplete = mergedOverview.modules.find((m) => !m.lessonCompleted || m.mastered < m.itemCount);
	const continueSummary = nextIncomplete ?? mergedOverview.modules[mergedOverview.modules.length - 1]!;
	const continueModule = track.modules.find((m) => m.id === continueSummary.id) ?? track.modules[0]!;

	return (
		<div className="flex min-w-0 flex-col gap-5">
			{/* Track Header */}
			<section className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-5">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div className="flex min-w-0 flex-1 flex-col gap-1.5">
						<div className="flex flex-wrap items-center gap-2">
							<h2 className="text-xl font-semibold tracking-tight text-foreground">{track.title}</h2>
							<span className="rounded-md border bg-background px-2 py-0.5 text-xs text-muted-foreground">
								{track.audience}
							</span>
						</div>
						<p className="break-words text-sm text-muted-foreground">{track.subtitle}</p>
					</div>
					<Button
						type="button"
						onClick={() => openModule(continueModule, "lesson")}
						data-testid="track-continue-button"
					>
						Continue Module {continueModule.number}
					</Button>
				</div>

				{/* Overall progress bar */}
				<div className="flex flex-col gap-1.5">
					<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
						<span className="tabular-nums">
							{mergedOverview.lessonsCompleted}/{mergedOverview.moduleCount} lessons · {mergedOverview.masteredTotal}/{mergedOverview.itemCount} mastered
						</span>
						<span className="tabular-nums font-medium text-foreground">{mergedOverview.completionPct}%</span>
					</div>
					<div className="h-2 w-full overflow-hidden rounded-full bg-accent">
						<div
							className="h-full rounded-full bg-primary transition-all"
							style={{ width: `${Math.min(100, Math.max(0, mergedOverview.completionPct))}%` }}
						/>
					</div>
				</div>

				{/* Reversible config strip */}
				<div className="flex flex-wrap items-center gap-2 border-t pt-3">
					<span id={formatGroupLabelId} className="text-xs text-muted-foreground">Format</span>
					<div
						className="flex flex-wrap gap-1 rounded-md border bg-background p-0.5"
						role="radiogroup"
						aria-labelledby={formatGroupLabelId}
					>
						{LESSON_FORMAT_OPTIONS.map((opt) => (
							<button
								key={opt.id}
								type="button"
								role="radio"
								aria-checked={lessonFormat === opt.id}
								onClick={() => setLessonFormat(opt.id)}
								className={cn(
									"rounded px-2 py-1 text-xs transition-colors",
									lessonFormat === opt.id
										? "bg-accent text-foreground"
										: "text-muted-foreground hover:bg-accent/50",
								)}
							>
								{opt.label}
							</button>
						))}
					</div>

					<span className="rounded-md border bg-background px-2 py-1 text-xs text-muted-foreground">
						Grading: {GRADING_LABELS[serverTrackConfig.gradingMode]}
					</span>
					<span className="rounded-md border bg-background px-2 py-1 text-xs text-muted-foreground">
						Storage: {STORAGE_LABELS[serverTrackConfig.progressStore]}
					</span>

					<Button
						type="button"
						size="xs"
						variant="outline"
						className="ml-auto"
						onClick={handleExportProgress}
						data-testid="track-export-progress"
					>
						<DownloadIcon />
						Export JSON
					</Button>
				</div>
			</section>

			{/* Responsive 9-module grid */}
			<section className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3" aria-label="Study track modules">
				{track.modules.map((mod, idx) => {
					const summary = mergedOverview.modules[idx]!;
					const status = moduleStatus(summary);
					const masteryPct = summary.itemCount > 0 ? Math.round((summary.mastered / summary.itemCount) * 100) : 0;

					return (
						<button
							key={mod.id}
							type="button"
							onClick={() => openModule(mod, "lesson")}
							data-testid={`track-module-${mod.id}`}
							className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 text-left transition-colors hover:bg-accent/50"
						>
							<div className="flex w-full items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<span className="font-mono text-xs font-medium tabular-nums text-muted-foreground">
										{String(mod.number).padStart(2, "0")}
									</span>
									{mod.isCapstone && (
										<span className="rounded-md border bg-background px-1.5 py-0.5 text-xs font-medium text-foreground">
											Capstone
										</span>
									)}
								</div>
								<span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
									<span className={cn("size-2 shrink-0 rounded-full", status.dotClass)} aria-hidden="true" />
									<span>{status.label}</span>
								</span>
							</div>

							<div className="flex min-w-0 flex-1 flex-col gap-1">
								<h3 className="break-words text-sm font-semibold text-foreground">{mod.title}</h3>
								<p className="line-clamp-2 break-words text-xs text-muted-foreground">{mod.summary}</p>
							</div>

							<div className="flex w-full flex-col gap-1.5 pt-1">
								<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
									<div className="flex items-center gap-2">
										<span className="tabular-nums">~{mod.estimatedMinutes} min</span>
										{summary.lessonCompleted && (
											<span className="inline-flex items-center gap-1 rounded-md border bg-background px-1.5 py-0.5 text-xs text-foreground">
												<span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
												heard
											</span>
										)}
									</div>
									<span className="tabular-nums">{summary.mastered}/{summary.itemCount}</span>
								</div>
								<div className="h-1.5 w-full overflow-hidden rounded-full bg-accent">
									<div
										className="h-full rounded-full bg-primary transition-all"
										style={{ width: `${masteryPct}%` }}
									/>
								</div>
							</div>
						</button>
					);
				})}
			</section>
		</div>
	);
}

// ─── Module Workspace ───────────────────────────────────────────────────────

interface ModuleWorkspaceProps {
	track: StudyTrack;
	mod: StudyTrackModule;
	summary: TrackModuleProgressSummary;
	prevMod: StudyTrackModule | null;
	nextMod: StudyTrackModule | null;
	tab: ModuleTab;
	onTabChange: (tab: ModuleTab) => void;
	lessonFormat: LessonFormatMode;
	includeSampleRepo: boolean;
	teacher: TeacherOverview;
	quizMode: QuizMode;
	onQuizModeChange: (mode: QuizMode) => void;
	onBack: () => void;
	onSelectModule: (mod: StudyTrackModule) => void;
	onLessonComplete: () => void;
	onToggleLessonComplete: () => void;
	onRecorded: (result: TeacherRecorded) => void;
	onGraded: (result: QuizGradeResult) => void;
	onRefreshOverview: () => void;
}

function ModuleWorkspace(props: ModuleWorkspaceProps) {
	const {
		track,
		mod,
		summary,
		prevMod,
		nextMod,
		tab,
		onTabChange,
		lessonFormat,
		includeSampleRepo,
		teacher,
		quizMode,
		onQuizModeChange,
		onBack,
		onSelectModule,
		onLessonComplete,
		onToggleLessonComplete,
		onRecorded,
		onGraded,
		onRefreshOverview,
	} = props;

	const status = moduleStatus(summary);

	const referencedFiles = useMemo(() => {
		const byPath = new Map<string, TrackReferenceFile>(track.referenceFiles.map((f) => [f.path, f]));
		return mod.referenceFilePaths
			.map((p) => byPath.get(p))
			.filter((f): f is TrackReferenceFile => f !== undefined);
	}, [track.referenceFiles, mod.referenceFilePaths]);

	const [selectedFilePath, setSelectedFilePath] = useState<string>(() => referencedFiles[0]?.path ?? "");

	useEffect(() => {
		setSelectedFilePath(referencedFiles[0]?.path ?? "");
	}, [mod.id, referencedFiles]);

	const activeFile = referencedFiles.find((f) => f.path === selectedFilePath) ?? referencedFiles[0] ?? null;

	const rubricPointsByItem = useMemo(() => {
		const map: Record<string, RubricKeyPoint[]> = {};
		for (const item of mod.items) {
			map[item.id] = item.rubricPoints;
		}
		return map;
	}, [mod.items]);

	const quizModes: { id: QuizMode; label: string; disabled?: string }[] = [
		{ id: "teacher", label: "Live teacher", disabled: teacher.active ? undefined : teacherUnavailableReason(teacher) },
		{ id: "handsfree", label: "Hands-free" },
		{ id: "text", label: "Text" },
	];

	const effectiveQuizMode: QuizMode = quizMode === "teacher" && !teacher.active ? "handsfree" : quizMode;

	const handleQuizExit = useCallback(() => {
		onRefreshOverview();
		onTabChange("lesson");
	}, [onRefreshOverview, onTabChange]);

	return (
		<div className="flex min-w-0 flex-col gap-5">
			{/* Top bar */}
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Button type="button" size="sm" variant="ghost" onClick={onBack} data-testid="module-back">
					<ArrowLeftIcon />
					All modules
				</Button>
				<span className="text-xs tabular-nums text-muted-foreground">
					Module {mod.number} of {track.modules.length}
				</span>
				<div className="flex items-center gap-1.5">
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={!prevMod}
						onClick={() => prevMod && onSelectModule(prevMod)}
					>
						<ChevronLeftIcon />
						Prev
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={!nextMod}
						onClick={() => nextMod && onSelectModule(nextMod)}
					>
						Next
						<ChevronRightIcon />
					</Button>
				</div>
			</div>

			{/* Module header */}
			<header className="flex min-w-0 flex-col gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<h2 className="break-words text-xl font-semibold tracking-tight text-foreground">{mod.title}</h2>
					{mod.isCapstone && (
						<span className="rounded-md border bg-card px-2 py-0.5 text-xs font-medium text-foreground">
							Capstone
						</span>
					)}
					<span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
						<span className={cn("size-2 shrink-0 rounded-full", status.dotClass)} aria-hidden="true" />
						<span>{status.label}</span>
					</span>
				</div>
				<p className="break-words text-sm text-muted-foreground">{mod.summary}</p>
			</header>

			{/* 3-tab bar */}
			<div className="flex flex-wrap gap-1 rounded-lg border bg-card p-1" role="tablist" aria-label="Module sections">
				{(
					[
						{ id: "lesson", label: "Lesson", testId: "module-tab-lesson" },
						{ id: "quiz", label: "Voice Quiz", testId: "module-tab-quiz" },
						{ id: "rubric", label: "Rubric", testId: "module-tab-rubric" },
					] as const
				).map((t) => (
					<button
						key={t.id}
						type="button"
						role="tab"
						aria-selected={tab === t.id}
						data-testid={t.testId}
						onClick={() => onTabChange(t.id)}
						className={cn(
							"rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
							tab === t.id ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50",
						)}
					>
						{t.label}
					</button>
				))}
			</div>

			{/* Lesson Tab */}
			{tab === "lesson" && (
				<div className="flex min-w-0 flex-col gap-5">
					<LessonPlayer
						script={mod.spokenScript}
						completed={summary.lessonCompleted}
						onComplete={onLessonComplete}
						onToggleComplete={onToggleLessonComplete}
					/>

					{lessonFormat !== "script-only" && (
						<>
							<StudyTrackDiagram diagram={mod.diagram} idPrefix={`track-${mod.id}`} />

							{/* Worked Example */}
							<section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
								<div className="flex flex-col gap-1">
									<span className="text-xs uppercase tracking-wider text-muted-foreground">Worked example</span>
									<h3 className="break-words text-base font-semibold text-foreground">{mod.workedExample.title}</h3>
								</div>
								<p className="break-words font-sans text-sm text-muted-foreground">{mod.workedExample.scenario}</p>
								<ol className="flex flex-col gap-2 pl-5 font-sans text-sm text-foreground list-decimal">
									{mod.workedExample.steps.map((step, i) => (
										<li key={i} className="break-words pl-1">{step}</li>
									))}
								</ol>
								<div className="rounded-lg border bg-background p-3 font-sans text-sm text-foreground">
									<span className="font-semibold">Takeaway: </span>
									<span className="text-muted-foreground">{mod.workedExample.takeaway}</span>
								</div>
							</section>
						</>
					)}

					{/* Mini-Lab */}
					{lessonFormat === "script-lab" && (
						<section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
							<MiniLabBody mod={mod} />
						</section>
					)}
					{lessonFormat === "script-diagram" && (
						<details className="rounded-xl border bg-card p-4">
							<summary className="cursor-pointer select-none text-sm font-semibold text-foreground">
								Mini-lab: {mod.miniLab.title}
							</summary>
							<div className="mt-3 flex min-w-0 flex-col gap-3">
								<MiniLabBody mod={mod} />
							</div>
						</details>
					)}

					{/* Reference 3-Lane Pipeline Files */}
					{includeSampleRepo && referencedFiles.length > 0 && activeFile && (
						<section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
							<div className="flex flex-col gap-1">
								<span className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted-foreground">
									<FileCode2Icon className="size-3.5" />
									Reference 3-lane pipeline files
								</span>
							</div>
							<div className="flex flex-wrap gap-1.5">
								{referencedFiles.map((file) => (
									<button
										key={file.path}
										type="button"
										onClick={() => setSelectedFilePath(file.path)}
										className={cn(
											"rounded-md border px-2.5 py-1 font-mono text-xs transition-colors",
											activeFile.path === file.path
												? "bg-accent text-foreground"
												: "bg-background text-muted-foreground hover:bg-accent/50",
										)}
									>
										{file.path}
									</button>
								))}
							</div>
							<div className="flex min-w-0 flex-col gap-2">
								<div className="flex flex-wrap items-baseline justify-between gap-2">
									<span className="break-all font-mono text-xs font-medium text-foreground">{activeFile.path}</span>
									<span className="break-words text-xs text-muted-foreground">{activeFile.summary}</span>
								</div>
								<pre className="overflow-x-auto rounded-lg border bg-background p-3 font-mono text-xs text-foreground">
									<code>{activeFile.content}</code>
								</pre>
							</div>
						</section>
					)}

					{/* Sources & Accuracy Citations */}
					{mod.citations.length > 0 && (
						<section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
							<h3 className="text-xs uppercase tracking-wider text-muted-foreground">
								Sources & accuracy citations
							</h3>
							<ul className="flex flex-col gap-3">
								{mod.citations.map((c, idx) => (
									<li key={idx} className="flex min-w-0 flex-col gap-1 border-b pb-3 last:border-b-0 last:pb-0">
										<div className="flex flex-wrap items-center gap-2">
											<span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
												<span
													className={cn("size-2 shrink-0 rounded-full", c.verified ? "bg-success" : "bg-warning")}
													aria-hidden="true"
												/>
												<span>{c.verified ? "Verified source" : "Illustrative pattern"}</span>
											</span>
											{isSafeHttpUrl(c.url) ? (
												<a
													href={c.url}
													target="_blank"
													rel="noreferrer"
													className="inline-flex min-w-0 items-center gap-1 break-words text-xs font-medium text-foreground underline-offset-4 hover:underline"
												>
													<span>{c.label}</span>
													<ExternalLinkIcon className="size-3 shrink-0 text-muted-foreground" />
												</a>
											) : (
												<span className="break-words text-xs font-medium text-foreground">{c.label}</span>
											)}
										</div>
										<p className="break-words text-xs text-muted-foreground">{c.source}</p>
										{c.note && <p className="break-words font-sans text-xs text-muted-foreground">{c.note}</p>}
									</li>
								))}
							</ul>
						</section>
					)}

					{/* Bottom CTA */}
					<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
						<div className="flex flex-col gap-0.5">
							<span className="text-sm font-medium text-foreground">Ready to defend this out loud?</span>
							<span className="text-xs text-muted-foreground">
								Switch to the voice quiz for {mod.items.length} open-ended rubric questions.
							</span>
						</div>
						<Button
							type="button"
							onClick={() => onTabChange("quiz")}
							data-testid="module-start-voice-quiz"
						>
							<MicIcon />
							Quiz me by voice
						</Button>
					</div>
				</div>
			)}

			{/* Voice Quiz Tab */}
			{tab === "quiz" && (
				<div className="flex min-w-0 flex-col gap-4">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-xs text-muted-foreground">
							Module {mod.number} · {summary.mastered}/{summary.itemCount} mastered
						</span>
						<div className="flex flex-wrap gap-1 rounded-md border p-0.5" role="tablist" aria-label="Module quiz mode">
							{quizModes.map((m) => (
								<button
									key={m.id}
									type="button"
									role="tab"
									aria-selected={effectiveQuizMode === m.id}
									disabled={m.disabled !== undefined}
									title={m.disabled}
									onClick={() => onQuizModeChange(m.id)}
									className={cn(
										"rounded px-2 py-1 text-xs transition-colors disabled:opacity-40",
										effectiveQuizMode === m.id
											? "bg-accent text-foreground"
											: "text-muted-foreground hover:bg-accent/50",
									)}
								>
									{m.label}
								</button>
							))}
						</div>
					</div>

					{effectiveQuizMode === "teacher" ? (
						<LiveTeacher
							key={`teacher:${mod.id}`}
							setId={mod.id}
							teacher={teacher}
							onRecorded={onRecorded}
							rubricPointsByItem={rubricPointsByItem}
							onExit={handleQuizExit}
						/>
					) : (
						<TutorLoop
							key={`${effectiveQuizMode}:${mod.id}`}
							setId={mod.id}
							handsFree={effectiveQuizMode === "handsfree"}
							onGraded={onGraded}
							onExit={handleQuizExit}
						/>
					)}
				</div>
			)}

			{/* Rubric Tab */}
			{tab === "rubric" && (
				<ol className="flex min-w-0 flex-col gap-3">
					{mod.items.map((item, idx) => {
						const verdict = Object.hasOwn(summary.latestVerdicts, item.id) ? summary.latestVerdicts[item.id] : undefined;
						return (
							<li key={item.id} className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-4">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex items-center gap-2">
										<span className="font-mono text-xs tabular-nums text-muted-foreground">Q{idx + 1}</span>
										<span className="rounded-md border bg-background px-1.5 py-0.5 text-xs text-muted-foreground">
											{DIFFICULTY_LABELS[item.difficulty]}
										</span>
									</div>
									{verdict && <VerdictChip verdict={verdict} />}
								</div>
								<p className="break-words font-sans text-sm font-medium text-foreground">{item.question}</p>
								<details className="text-xs text-muted-foreground">
									<summary className="cursor-pointer select-none transition-colors hover:text-foreground">
										Reveal reference answer & rubric
									</summary>
									<div className="mt-3 flex flex-col gap-3 rounded-lg border bg-background p-3 font-sans text-sm">
										<div className="break-words text-foreground">
											<span className="font-semibold">Reference answer: </span>
											{item.answer}
										</div>
										{item.explanation && (
											<div className="break-words text-muted-foreground">
												<span className="font-semibold text-foreground">Why: </span>
												{item.explanation}
											</div>
										)}
										{item.rubricPoints.length > 0 && (
											<div className="flex flex-col gap-1.5">
												<span className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
													Rubric key points
												</span>
												<ul className="flex flex-col gap-1.5">
													{item.rubricPoints.map((pt) => (
														<li key={pt.id} className="flex flex-wrap items-center gap-2 text-xs text-foreground">
															<span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden="true" />
															<span className="min-w-0 flex-1 break-words">{pt.label}</span>
															{pt.required && (
																<span className="rounded-md border bg-card px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
																	Required
																</span>
															)}
														</li>
													))}
												</ul>
											</div>
										)}
									</div>
								</details>
							</li>
						);
					})}
				</ol>
			)}
		</div>
	);
}

function MiniLabBody({ mod }: { mod: StudyTrackModule }) {
	return (
		<>
			<div className="flex flex-col gap-1">
				<span className="text-xs uppercase tracking-wider text-muted-foreground">Mini-lab</span>
				<h3 className="break-words text-base font-semibold text-foreground">{mod.miniLab.title}</h3>
			</div>
			<p className="break-words font-sans text-sm text-muted-foreground">{mod.miniLab.objective}</p>
			<ol className="flex flex-col gap-2 pl-5 font-sans text-sm text-foreground list-decimal">
				{mod.miniLab.steps.map((step, i) => (
					<li key={i} className="break-words pl-1">{step}</li>
				))}
			</ol>
			<div className="rounded-lg border bg-background p-3 font-sans text-sm text-foreground">
				<span className="font-semibold">Reflection prompt: </span>
				<span className="text-muted-foreground">{mod.miniLab.reflectionPrompt}</span>
			</div>
		</>
	);
}
