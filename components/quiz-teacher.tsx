"use client";

/**
 * THE QUIZ TEACHER (/quiz). Three ways through the same FSRS-backed queue:
 *  - Live teacher (components/live-teacher.tsx): an AI teacher asks open
 *    questions, nudges, teaches and records each verdict. The server picks the
 *    provider (Inkling Interaction, an ElevenLabs agent, or the built-in
 *    browser-speech teacher); every one reports through record_answer.
 *  - Hands-free: the browser's own speech synthesis + recognition, graded by
 *    one cheap model call per answer (free voice, works without ElevenLabs).
 *  - Text: type answers (or reveal and self-grade — zero model calls).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpenCheckIcon, CheckIcon, Loader2Icon, MicIcon, MicOffIcon, SparklesIcon, Trash2Icon, Volume2Icon, XIcon } from "lucide-react";
import { LiveTeacher } from "@/components/live-teacher";
import { StudyTrackView } from "@/components/study-track-view";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
	DEFAULT_TRACK_CONFIG,
	type QueuedItem,
	type QuizGradeResult,
	type QuizOverview,
	type QuizSessionPayload,
	type QuizSetSummary,
	type QuizVerdict,
	type StudyTrackConfig,
	type StudyTrackOverview,
	type TeacherOverview,
} from "@/src/core";

type Mode = "teacher" | "handsfree" | "text";
type QuizView = "tracks" | "free";
type QuizOverviewWithTracks = QuizOverview & {
	tracks?: StudyTrackOverview[];
	trackConfig?: StudyTrackConfig;
};

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error((data as { error?: string }).error ?? `${path} failed (${res.status})`);
	return data as T;
}

const VERDICT_STYLE: Record<QuizVerdict, string> = {
	correct: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
	partial: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
	wrong: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

export function VerdictChip({ verdict }: { verdict: QuizVerdict }) {
	return <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium uppercase tracking-wide", VERDICT_STYLE[verdict])}>{verdict}</span>;
}

export function dueLabel(due: number): string {
	const mins = Math.round((due - Date.now()) / 60_000);
	if (mins < 60) return `back in ${Math.max(1, mins)} min`;
	const days = Math.round(mins / 1440);
	return days <= 1 ? "back tomorrow" : `back in ${days} days`;
}

/** Why the live teacher cannot start: every provider's reason, in preference order. */
function teacherUnavailable(teacher: TeacherOverview): string {
	const reasons = teacher.providers.filter((p) => !p.ready && p.reason).map((p) => `${p.label}: ${p.reason}`);
	return reasons.length ? reasons.join(" ") : "No teacher provider is ready.";
}

/** "Built-in voice — browser speech + inkling-2-mini on Fireworks". */
function teacherSummary(teacher: TeacherOverview): string {
	const active = teacher.providers.find((p) => p.id === teacher.active);
	if (!active) return "none ready";
	return active.detail ? `${active.label} — ${active.detail}` : active.label;
}

// ─── Page ───────────────────────────────────────────────────────────────────

export function QuizTeacher({ initial }: { initial: QuizOverview }) {
	const [overview, setOverview] = useState(initial);
	const initialTracks = (initial as QuizOverviewWithTracks).tracks;
	const [view, setView] = useState<QuizView>(() => (initialTracks?.length ? "tracks" : "free"));
	const [active, setActive] = useState<{ mode: Mode; setId?: string; title: string } | null>(null);
	const refresh = useCallback(async () => setOverview(await api<QuizOverview>("/api/quiz")), []);
	const defaultMode: Mode = overview.teacher.active ? "teacher" : "handsfree";
	const inkling = overview.teacher.providers.find((p) => p.id === "inkling");
	const overviewWithTracks = overview as QuizOverviewWithTracks;
	const tracks = overviewWithTracks.tracks;
	const hasTracks = Boolean(tracks?.length);
	const activeView: QuizView = hasTracks ? view : "free";
	const serverTrackConfig = overviewWithTracks.trackConfig ?? DEFAULT_TRACK_CONFIG;

	if (active) {
		return (
			<QuizSession
				key={`${active.mode}:${active.setId ?? "due"}`}
				{...active}
				teacher={overview.teacher}
				onModeChange={(mode) => setActive({ ...active, mode })}
				onExit={() => { setActive(null); void refresh(); }}
			/>
		);
	}

	return (
		<div className={cn("mx-auto flex w-full min-w-0 flex-col gap-6 overflow-y-auto px-4 py-6 md:px-8 md:py-10", activeView === "tracks" ? "max-w-5xl" : "max-w-3xl")}>
			<header className="flex flex-wrap items-start justify-between gap-3">
				<div className="flex min-w-0 flex-col gap-1">
					<h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><BookOpenCheckIcon className="size-6 shrink-0" />Quiz teacher</h1>
					<p className="text-sm text-muted-foreground">
						Free-recall questions from what you read, spaced so they stick.
						{" "}{overview.dueTotal > 0 ? <strong className="text-foreground">{overview.dueTotal} due for review.</strong> : "Nothing due."}
						{" "}{overview.reviewedToday > 0 && `${overview.reviewedToday} answered today.`}
					</p>
				</div>
				{hasTracks && (
					<div className="flex shrink-0 gap-1 rounded-md border bg-card p-0.5" role="tablist" aria-label="Quiz view">
						<button
							type="button"
							role="tab"
							aria-selected={activeView === "tracks"}
							data-testid="quiz-tab-tracks"
							onClick={() => setView("tracks")}
							className={cn("rounded px-2.5 py-1 text-xs font-medium transition-colors", activeView === "tracks" ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50")}
						>Study tracks</button>
						<button
							type="button"
							role="tab"
							aria-selected={activeView === "free"}
							data-testid="quiz-tab-free"
							onClick={() => setView("free")}
							className={cn("rounded px-2.5 py-1 text-xs font-medium transition-colors", activeView === "free" ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50")}
						>Free quiz</button>
					</div>
				)}
			</header>

			{activeView === "tracks" && tracks ? (
				<StudyTrackView
					tracks={tracks}
					serverTrackConfig={serverTrackConfig}
					teacher={overview.teacher}
					onRefreshOverview={() => { void refresh(); }}
				/>
			) : (
				<>
					{overview.dueTotal > 0 && (
						<div className="flex flex-wrap items-center gap-2 rounded-lg border bg-accent/30 p-3">
							<span className="mr-auto text-sm">Review everything that's due across all sets.</span>
							<Button size="sm" onClick={() => setActive({ mode: defaultMode, title: "Spaced review" })}><MicIcon />Review by voice</Button>
							<Button size="sm" variant="outline" onClick={() => setActive({ mode: "text", title: "Spaced review" })}>Text</Button>
						</div>
					)}

					<NewSetPanel overview={overview} onCreated={async (set) => { await refresh(); setActive({ mode: defaultMode, setId: set.id, title: set.title }); }} />

					<section className="flex flex-col gap-2">
						<h2 className="text-xs uppercase tracking-widest text-muted-foreground/70">Your sets</h2>
						{overview.sets.length === 0 && <p className="text-sm text-muted-foreground">No sets yet — load today's HF Daily above.</p>}
						{overview.sets.map((s) => (
							<SetRow key={s.id} set={s} defaultMode={defaultMode} onStart={(mode) => setActive({ mode, setId: s.id, title: s.title })} onDeleted={refresh} />
						))}
					</section>
				</>
			)}

			<footer className="flex flex-col gap-0.5 text-xs text-muted-foreground/70">
				<span>Questions: {overview.model ?? "no model key configured"} · Teacher: {teacherSummary(overview.teacher)}</span>
				{inkling && !inkling.ready && inkling.reason && <span>{inkling.label}: {inkling.reason}</span>}
			</footer>
		</div>
	);
}

function SetRow({ set, defaultMode, onStart, onDeleted }: { set: QuizSetSummary; defaultMode: Mode; onStart: (mode: Mode) => void; onDeleted: () => void }) {
	const fresh = set.itemCount - set.seen;
	return (
		<div className="flex flex-wrap items-center gap-2 rounded-lg border p-3" data-testid="quiz-set">
			<div className="mr-auto min-w-0 flex-1">
				<div className="truncate text-sm font-medium" title={set.title}>{set.title}</div>
				<div className="text-xs text-muted-foreground">{set.itemCount} questions · {fresh} new · {set.due} due</div>
			</div>
			<Button size="sm" onClick={() => onStart(defaultMode)} disabled={fresh === 0 && set.due === 0}><MicIcon />Quiz me</Button>
			<Button size="sm" variant="outline" onClick={() => onStart("text")} disabled={fresh === 0 && set.due === 0}>Text</Button>
			<Button
				size="icon-sm"
				variant="ghost"
				aria-label={`Delete ${set.title}`}
				onClick={async () => {
					if (!confirm(`Delete "${set.title}"? Your review history is kept.`)) return;
					await fetch(`/api/quiz/sets?id=${encodeURIComponent(set.id)}`, { method: "DELETE" });
					onDeleted();
				}}
			><Trash2Icon /></Button>
		</div>
	);
}

function NewSetPanel({ overview, onCreated }: { overview: QuizOverview; onCreated: (set: { id: string; title: string }) => void | Promise<void> }) {
	const [sourceId, setSourceId] = useState(overview.sources[0]?.id ?? "hf-daily");
	const [fields, setFields] = useState<Record<string, string>>({});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const source = overview.sources.find((s) => s.id === sourceId);
	const set = (k: string, v: string) => setFields((f) => ({ ...f, [k]: v }));

	async function generate() {
		setBusy(true);
		setError(null);
		try {
			const body = { source: sourceId, ...Object.fromEntries(Object.entries(fields).filter(([k]) => source?.fields.includes(k))) };
			const { set: created } = await api<{ set: { id: string; title: string } }>("/api/quiz/sets", { method: "POST", body: JSON.stringify(body) });
			setFields({});
			await onCreated(created);
		} catch (err) {
			setError((err as Error).message);
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className="flex flex-col gap-3 rounded-lg border p-4">
			<div className="flex flex-wrap gap-1" role="tablist" aria-label="Quiz source">
				{overview.sources.map((s) => (
					<button
						key={s.id}
						role="tab"
						aria-selected={s.id === sourceId}
						onClick={() => { setSourceId(s.id); setError(null); }}
						className={cn("rounded-md px-2.5 py-1 text-xs uppercase tracking-wider transition-colors", s.id === sourceId ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50")}
					>{s.label}</button>
				))}
			</div>
			<p className="text-xs text-muted-foreground">{source?.description}</p>
			{source?.fields.includes("date") && (
				<div className="flex items-center gap-2">
					<Input type="date" aria-label="Digest date" value={fields.date ?? ""} onChange={(e) => set("date", e.target.value)} className="w-44" />
					<span className="text-xs text-muted-foreground">blank = newest digest</span>
				</div>
			)}
			{source?.fields.includes("url") && <Input type="url" placeholder="https://…" aria-label="Page URL" value={fields.url ?? ""} onChange={(e) => set("url", e.target.value)} />}
			{source?.fields.includes("title") && <Input placeholder="Title (optional)" aria-label="Title" value={fields.title ?? ""} onChange={(e) => set("title", e.target.value)} />}
			{source?.fields.includes("text") && <Textarea placeholder="Paste notes, a transcript, an article…" aria-label="Text" rows={6} value={fields.text ?? ""} onChange={(e) => set("text", e.target.value)} />}
			<div className="flex items-center gap-3">
				<Button onClick={generate} disabled={busy || !overview.model} data-testid="quiz-generate">
					{busy ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />}
					{busy ? "Writing questions…" : sourceId === "hf-daily" ? "Quiz me on HF Daily" : "Make a quiz"}
				</Button>
				{!overview.model && <span className="text-xs text-rose-600">Add GEMINI_API_KEY or FIREWORKS_API_KEY to generate questions.</span>}
			</div>
			{error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
		</section>
	);
}

// ─── Session ────────────────────────────────────────────────────────────────

interface SessionProps {
	mode: Mode;
	setId?: string;
	title: string;
	teacher: TeacherOverview;
	onModeChange: (mode: Mode) => void;
	onExit: () => void;
}

function QuizSession(props: SessionProps) {
	const { mode, title, teacher, onModeChange, onExit } = props;
	const modes: { id: Mode; label: string; disabled?: string }[] = [
		{ id: "teacher", label: "Live teacher", disabled: teacher.active ? undefined : teacherUnavailable(teacher) },
		{ id: "handsfree", label: "Hands-free" },
		{ id: "text", label: "Text" },
	];
	return (
		<div className="mx-auto flex h-full w-full max-w-3xl flex-col gap-4 overflow-y-auto px-4 py-6 md:px-8 md:py-10">
			<div className="flex flex-wrap items-center gap-2">
				<h1 className="mr-auto min-w-0 truncate text-lg font-semibold" title={title}>{title}</h1>
				<div className="flex gap-1 rounded-md border p-0.5" role="tablist" aria-label="Quiz mode">
					{modes.map((m) => (
						<button
							key={m.id}
							role="tab"
							aria-selected={m.id === mode}
							disabled={m.disabled !== undefined}
							title={m.disabled}
							onClick={() => onModeChange(m.id)}
							className={cn("rounded px-2 py-1 text-xs transition-colors disabled:opacity-40", m.id === mode ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50")}
						>{m.label}</button>
					))}
				</div>
				<Button size="icon-sm" variant="ghost" aria-label="Exit quiz" onClick={onExit}><XIcon /></Button>
			</div>
			{mode === "teacher" ? <LiveTeacher setId={props.setId} teacher={teacher} onExit={onExit} /> : <TutorLoop setId={props.setId} handsFree={mode === "handsfree"} onExit={onExit} />}
		</div>
	);
}

// ─── Text + hands-free (browser speech) loop ────────────────────────────────

type SpeechRecognitionLike = {
	lang: string; interimResults: boolean; continuous: boolean;
	onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
	onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
	start(): void; stop(): void; abort(): void;
};

function speechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
	if (typeof window === "undefined") return null;
	const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
	return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function speak(text: string): Promise<void> {
	return new Promise((resolve) => {
		if (typeof window === "undefined" || !window.speechSynthesis) return resolve();
		window.speechSynthesis.cancel();
		const u = new SpeechSynthesisUtterance(text);
		u.rate = 1.05;
		u.onend = () => resolve();
		u.onerror = () => resolve();
		window.speechSynthesis.speak(u);
	});
}

export function TutorLoop({ setId, handsFree, onGraded, onExit }: { setId?: string; handsFree: boolean; onGraded?: (result: QuizGradeResult) => void; onExit: () => void }) {
	const [queue, setQueue] = useState<QueuedItem[] | null>(null);
	const [index, setIndex] = useState(0);
	const [response, setResponse] = useState("");
	const [result, setResult] = useState<(QuizGradeResult & { self?: boolean }) | null>(null);
	const [revealed, setRevealed] = useState(false);
	const [busy, setBusy] = useState(false);
	const [listening, setListening] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [tally, setTally] = useState<QuizVerdict[]>([]);
	const recognizer = useRef<SpeechRecognitionLike | null>(null);
	const submitting = useRef(false);
	const alive = useRef(true);
	const onGradedRef = useRef(onGraded);
	onGradedRef.current = onGraded;
	useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
	const canListen = useMemo(() => speechRecognitionCtor() !== null, []);
	const item = queue?.[index];
	const finished = queue !== null && !item;

	// Hands-free: speak the recap once when the queue runs out.
	useEffect(() => {
		if (!finished || !handsFree || tally.length === 0) return;
		const n = (v: QuizVerdict) => tally.filter((t) => t === v).length;
		void speak(`Done. ${n("correct")} right, ${n("partial")} almost, ${n("wrong")} to review.`);
		// tally is complete once finished flips; re-running on later renders would repeat the recap
	}, [finished]);

	useEffect(() => {
		const qs = new URLSearchParams({ limit: "10", ...(setId ? { set: setId } : {}) });
		api<QuizSessionPayload>(`/api/quiz/session?${qs}`).then((p) => setQueue(p.queue), (err) => setError((err as Error).message));
		return () => {
			const rec = recognizer.current;
			recognizer.current = null; // detach first: an aborted recognizer must not submit
			rec?.abort();
			if (typeof window !== "undefined") window.speechSynthesis?.cancel();
		};
	}, [setId]);

	const stopListening = useCallback(() => {
		const rec = recognizer.current;
		recognizer.current = null;
		rec?.abort();
		setListening(false);
	}, []);

	const submit = useCallback(async (text: string) => {
		if (!item || submitting.current) return;
		submitting.current = true;
		stopListening();
		setBusy(true);
		setError(null);
		try {
			const graded = await api<QuizGradeResult>("/api/quiz/grade", { method: "POST", body: JSON.stringify({ itemId: item.id, response: text }) });
			setResult(graded);
			setTally((t) => [...t, graded.verdict]);
			onGradedRef.current?.(graded);
			if (handsFree) await speak(`${graded.verdict === "correct" ? "Yes." : graded.verdict === "partial" ? "Almost." : "Not quite."} ${graded.feedback}`);
		} catch (err) {
			setError((err as Error).message);
		} finally {
			submitting.current = false;
			setBusy(false);
		}
	}, [item, handsFree, stopListening]);

	const listen = useCallback(() => {
		const Ctor = speechRecognitionCtor();
		if (!Ctor) return;
		stopListening();
		const rec = new Ctor();
		rec.lang = "en-US";
		rec.interimResults = true;
		rec.continuous = false;
		let finalText = "";
		rec.onresult = (e) => {
			let interim = "";
			finalText = "";
			for (let i = 0; i < e.results.length; i++) {
				const r = e.results[i]!;
				if (r.isFinal) finalText += r[0]!.transcript; else interim += r[0]!.transcript;
			}
			setResponse((finalText + interim).trim());
		};
		rec.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") setError(`mic: ${e.error}`); };
		rec.onend = () => {
			if (recognizer.current !== rec) return; // superseded, aborted or unmounted: never grade
			recognizer.current = null;
			setListening(false);
			if (handsFree && alive.current && finalText.trim()) void submit(finalText.trim());
		};
		recognizer.current = rec;
		setListening(true);
		rec.start();
	}, [handsFree, submit, stopListening]);

	// Hands-free: read each new question aloud, then open the mic.
	useEffect(() => {
		if (!handsFree || !item || result) return;
		let cancelled = false;
		void speak(item.question).then(() => { if (!cancelled && canListen && !submitting.current && alive.current) listen(); });
		return () => { cancelled = true; };
	}, [handsFree, item?.id, result]);

	async function selfGrade(verdict: QuizVerdict) {
		if (!item || submitting.current) return;
		submitting.current = true;
		stopListening();
		setBusy(true);
		try {
			const r = await api<{ due: number; scheduledDays: number; reps: number }>("/api/quiz/answer", { method: "POST", body: JSON.stringify({ itemId: item.id, verdict, response }) });
			const graded: QuizGradeResult & { self?: boolean } = { itemId: item.id, verdict, feedback: "", answer: item.answer, explanation: item.explanation, ...r, self: true };
			setResult(graded);
			setTally((t) => [...t, verdict]);
			onGradedRef.current?.(graded);
		} catch (err) {
			setError((err as Error).message);
		} finally {
			submitting.current = false;
			setBusy(false);
		}
	}

	function next() {
		setResult(null);
		setRevealed(false);
		setResponse("");
		setIndex((i) => i + 1);
	}

	if (error && !queue) return <p className="text-sm text-rose-600" role="alert">{error}</p>;
	if (!queue) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2Icon className="size-4 animate-spin" />Loading questions…</div>;
	if (!item) {
		const count = (v: QuizVerdict) => tally.filter((t) => t === v).length;
		return (
			<div className="flex flex-col items-start gap-3 rounded-xl border p-6" data-testid="quiz-done">
				<h2 className="text-lg font-semibold">{queue.length ? "Session complete" : "Nothing to quiz right now"}</h2>
				{tally.length > 0 && <p className="text-sm">{count("correct")} correct · {count("partial")} partial · {count("wrong")} to review. Misses come back in minutes; hits in days.</p>}
				<Button onClick={onExit}>Back to sets</Button>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-4">
			<div className="text-xs text-muted-foreground">Question {index + 1} of {queue.length}{item.kind === "review" ? " · review" : ""}{item.docTitle ? ` · ${item.docTitle}` : ""}</div>
			<div className="flex items-start gap-2">
				<p className="flex-1 text-lg leading-snug" data-testid="quiz-question">{item.question}</p>
				<Button size="icon-sm" variant="ghost" aria-label="Read question aloud" onClick={() => void speak(item.question)}><Volume2Icon /></Button>
			</div>

			{!result ? (
				<>
					<div className="flex items-end gap-2">
						<Textarea
							value={response}
							onChange={(e) => setResponse(e.target.value)}
							placeholder={handsFree ? (listening ? "Listening…" : "Speak or type your answer") : "Your answer, in your own words"}
							aria-label="Your answer"
							rows={3}
							data-testid="quiz-answer"
							onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && response.trim()) void submit(response); }}
						/>
						{canListen && (
							<Button size="icon" variant={listening ? "destructive" : "outline"} aria-label={listening ? "Stop listening" : "Answer by voice"} onClick={() => (listening ? recognizer.current?.stop() : listen())}>
								{listening ? <MicOffIcon /> : <MicIcon />}
							</Button>
						)}
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Button onClick={() => void submit(response)} disabled={busy || !response.trim()} data-testid="quiz-submit">
							{busy ? <Loader2Icon className="animate-spin" /> : <CheckIcon />}Check my answer
						</Button>
						<Button variant="outline" onClick={() => void submit("I don't know")} disabled={busy}>I don't know</Button>
						{!revealed ? (
							<Button variant="ghost" onClick={() => setRevealed(true)} disabled={busy}>Reveal & self-grade</Button>
						) : (
							<span className="flex items-center gap-1">
								{(["correct", "partial", "wrong"] as const).map((v) => (
									<Button key={v} size="sm" variant="outline" onClick={() => void selfGrade(v)} disabled={busy}>{v === "correct" ? "Got it" : v === "partial" ? "Partly" : "Missed"}</Button>
								))}
							</span>
						)}
					</div>
					{revealed && <AnswerCard answer={item.answer} explanation={item.explanation} />}
				</>
			) : (
				<div className="flex flex-col gap-3" data-testid="quiz-result">
					<div className="flex items-center gap-2"><VerdictChip verdict={result.verdict} /><span className="text-xs text-muted-foreground">{dueLabel(result.due)}</span></div>
					{result.feedback && <p className="text-sm">{result.feedback}</p>}
					<AnswerCard answer={result.answer} explanation={result.explanation} />
					<div><Button onClick={next} autoFocus data-testid="quiz-next">{index + 1 < queue.length ? "Next question" : "Finish"}</Button></div>
				</div>
			)}
			{error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
		</div>
	);
}

function AnswerCard({ answer, explanation }: { answer: string; explanation: string }) {
	return (
		<div className="rounded-lg border bg-accent/30 p-3 text-sm">
			<div><span className="font-medium">Answer: </span>{answer}</div>
			{explanation && <div className="mt-1 text-muted-foreground">{explanation}</div>}
		</div>
	);
}
