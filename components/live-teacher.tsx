"use client";

/**
 * THE LIVE TEACHER (/quiz, "Live teacher" tab). One UI shell over every
 * teacher provider (components/teacher-driver.ts): the server picks the
 * provider and returns a grant, the driver runs the conversation, and this
 * shows the orb, live caption, transcript and queue with verdict chips.
 *
 * Leaving the page or switching mode unmounts this, which hangs up: no live
 * microphone is ever left behind, even mid-connect.
 */
import { useEffect, useId, useRef, useState } from "react";
import { CheckIcon, HandIcon, Loader2Icon, MicIcon, PhoneOffIcon, RefreshCwIcon, SendIcon, SparklesIcon, Volume2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, dueLabel, VerdictChip } from "@/components/quiz-teacher";
import { startTeacherDriver, type TeacherDriver, type TeacherDriverEvents, type TeacherLine, type TeacherPhase } from "@/components/teacher-driver";
import { primeTeacherAudio } from "@/components/teacher-speech";
import { cn } from "@/lib/utils";
import { failureText, type RubricKeyPoint, type TeacherGrant, type TeacherOverview, type TeacherRecorded } from "@/src/core";

const PATIENCE_KEY = "lh.quiz.teacher.patience";
const PATIENCE_CHOICES = [
	{ ms: 1200, label: "Short", hint: "1.2 s" },
	{ ms: 2000, label: "Normal", hint: "2 s" },
	{ ms: 3500, label: "Long", hint: "3.5 s" },
] as const;
const DEFAULT_PATIENCE_MS = 2000;

const PHASE_TEXT: Record<Exclude<TeacherPhase, "connecting" | "ended">, string> = {
	speaking: "Teacher speaking",
	listening: "Listening",
	thinking: "Thinking…",
};

type View = "idle" | TeacherPhase;

/** One start of the teacher; events from an older run are dropped. */
interface Run {
	cancelled: boolean;
	driver: TeacherDriver | null;
}

type RecordedWithRubric = TeacherRecorded & {
	rubricMatch?: {
		matchedPointIds: string[];
		missingPointIds: string[];
		coverageRatio?: number;
	};
};

export interface LiveTeacherProps {
	setId?: string;
	teacher: TeacherOverview;
	onExit: () => void;
	onRecorded?: (result: TeacherRecorded) => void;
	rubricPointsByItem?: Record<string, RubricKeyPoint[]>;
}

export function LiveTeacher({ setId, teacher, onExit, onRecorded, rubricPointsByItem }: LiveTeacherProps) {
	const [view, setView] = useState<View>("idle");
	const [grant, setGrant] = useState<TeacherGrant | null>(null);
	const [capabilities, setCapabilities] = useState<TeacherDriver["capabilities"] | null>(null);
	const [lines, setLines] = useState<TeacherLine[]>([]);
	const [caption, setCaption] = useState<TeacherLine | null>(null);
	const [results, setResults] = useState<Record<string, TeacherRecorded>>({});
	const [notices, setNotices] = useState<string[]>([]);
	const [typed, setTyped] = useState("");
	const [patience, setPatience] = useState<number>(DEFAULT_PATIENCE_MS);
	const [connectedAt, setConnectedAt] = useState<number | null>(null);
	const [now, setNow] = useState(Date.now());
	const run = useRef<Run | null>(null);
	const mounted = useRef(true);
	const onRecordedRef = useRef(onRecorded);
	onRecordedRef.current = onRecorded;
	const patienceRef = useRef<number>(DEFAULT_PATIENCE_MS);
	const scroller = useRef<HTMLDivElement>(null);
	const patienceLabel = useId();

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			const r = run.current;
			run.current = null;
			if (r) {
				r.cancelled = true;
				void r.driver?.stop();
			}
		};
	}, []);
	useEffect(() => {
		try {
			const stored = Number(window.localStorage.getItem(PATIENCE_KEY));
			if (PATIENCE_CHOICES.some((c) => c.ms === stored)) {
				patienceRef.current = stored;
				setPatience(stored);
			}
		} catch { /* storage denied: keep the default */ }
	}, []);
	useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [lines]);
	const live = view === "connecting" || view === "speaking" || view === "listening" || view === "thinking";
	useEffect(() => {
		if (!live || connectedAt === null) return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [live, connectedAt]);

	function choosePatience(ms: number) {
		patienceRef.current = ms;
		setPatience(ms);
		try { window.localStorage.setItem(PATIENCE_KEY, String(ms)); } catch { /* storage denied */ }
	}

	function addNotice(message: string) {
		setNotices((prev) => (prev.includes(message) ? prev : [...prev, message].slice(-3)));
	}

	function eventsFor(r: Run): TeacherDriverEvents {
		const current = () => mounted.current && run.current === r;
		return {
			onPhase(phase) {
				// After a hang-up, only the driver's own "ended" may still land.
				if (!current() || (r.cancelled && phase !== "ended")) return;
				setView(phase);
				if (phase !== "listening") setCaption(null);
				if (phase === "speaking" || phase === "listening" || phase === "thinking") setConnectedAt((at) => at ?? Date.now());
			},
			onLine(line) {
				if (!current()) return;
				if (!line.final) {
					setCaption(line);
					return;
				}
				setCaption((c) => (c?.id === line.id ? null : c));
				setLines((prev) => (prev.some((l) => l.id === line.id) ? prev.map((l) => (l.id === line.id ? line : l)) : [...prev, line]));
			},
			onRecorded(result) {
				if (current()) {
					setResults((prev) => ({ ...prev, [result.itemId]: result }));
					onRecordedRef.current?.(result);
				}
			},
			onError(message) {
				if (current()) addNotice(message);
			},
		};
	}

	async function start() {
		// Safari and iOS only speak if synthesis is unlocked inside the click, before any await.
		primeTeacherAudio();
		const previous = run.current;
		if (previous) {
			previous.cancelled = true;
			void previous.driver?.stop();
		}
		const r: Run = { cancelled: false, driver: null };
		run.current = r;
		setView("connecting");
		setGrant(null);
		setCapabilities(null);
		setLines([]);
		setCaption(null);
		setResults({});
		setNotices([]);
		setTyped("");
		setConnectedAt(null);
		try {
			const next = await api<TeacherGrant>("/api/quiz/teacher", { method: "POST", body: JSON.stringify({ set: setId, limit: 8 }) });
			if (run.current !== r || r.cancelled) return;
			setGrant(next);
			const driver = await startTeacherDriver(next, eventsFor(r), { get patienceMs() { return patienceRef.current; } });
			// Left the page or hung up while connecting: hang up instead of leaving a live mic behind.
			if (run.current !== r || r.cancelled) {
				void driver.stop();
				return;
			}
			r.driver = driver;
			setCapabilities(driver.capabilities);
		} catch (err) {
			if (run.current !== r || r.cancelled) return;
			run.current = null;
			addNotice(failureText(err));
			setView("idle");
		}
	}

	function hangUp() {
		const r = run.current;
		if (!r) return;
		r.cancelled = true;
		setView("ended");
		setCaption(null);
		void r.driver?.stop();
	}

	function send() {
		if (run.current?.driver?.sendText(typed)) setTyped("");
	}

	const queue = grant?.queue ?? [];
	const answered = Object.keys(results).length;
	const elapsed = connectedAt ? Math.max(0, Math.floor((now - connectedAt) / 1000)) : 0;
	const provider = grant?.provider ?? teacher.active;
	const canSend = view === "speaking" || view === "listening";

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-4">
			<div className="flex flex-col items-center gap-3 rounded-xl border p-6">
				<div className={cn("flex size-24 items-center justify-center rounded-full border-2 transition-all",
					view === "speaking" ? "scale-110 border-primary bg-primary/10"
						: view === "listening" ? "border-emerald-500 bg-emerald-500/10"
							: view === "thinking" ? "border-amber-500 bg-amber-500/10"
								: "border-muted")}
				>
					{view === "connecting" ? <Loader2Icon className="size-8 animate-spin" />
						: view === "speaking" ? <Volume2Icon className="size-8" />
							: view === "thinking" ? <SparklesIcon className="size-8 animate-pulse" />
								: <MicIcon className="size-8" />}
				</div>
				<div className="text-sm text-muted-foreground" aria-live="polite" data-testid="quiz-teacher-status">
					{view === "idle" && "Tap to start. The teacher asks open questions; talk your answers through out loud."}
					{view === "connecting" && "Connecting…"}
					{(view === "speaking" || view === "listening" || view === "thinking") && `${PHASE_TEXT[view]} · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")} · ${answered}/${queue.length} answered`}
					{view === "ended" && `Session ended · ${answered}/${queue.length} answered`}
				</div>
				{live ? (
					<div className="flex flex-wrap justify-center gap-2">
						{view === "speaking" && capabilities?.interrupt && (
							<Button variant="outline" onClick={() => run.current?.driver?.interrupt()} data-testid="quiz-teacher-interrupt"><HandIcon />Interrupt</Button>
						)}
						{view === "listening" && capabilities?.finishUtterance && caption?.text && (
							<Button variant="outline" onClick={() => run.current?.driver?.finishUtterance()} data-testid="quiz-teacher-done"><CheckIcon />I'm done</Button>
						)}
						<Button variant="destructive" onClick={hangUp} data-testid="quiz-teacher-end"><PhoneOffIcon />End</Button>
					</div>
				) : view === "ended" ? (
					<div className="flex gap-2"><Button onClick={start}><RefreshCwIcon />Start again</Button><Button variant="outline" onClick={onExit}>Done</Button></div>
				) : (
					<Button onClick={start} disabled={!teacher.active} data-testid="quiz-teacher-start"><MicIcon />Start talking</Button>
				)}
				{live && capabilities?.text && (
					<form className="flex w-full max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
						<Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type your answer" aria-label="Type your answer" maxLength={4000} data-testid="quiz-teacher-text" />
						<Button type="submit" variant="outline" disabled={!canSend || !typed.trim()}><SendIcon />Send</Button>
					</form>
				)}
				{provider === "builtin" && (
					<div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
						<span id={patienceLabel}>Pause before I answer</span>
						<div className="flex gap-1 rounded-md border p-0.5" role="radiogroup" aria-labelledby={patienceLabel}>
							{PATIENCE_CHOICES.map((c) => (
								<button
									key={c.ms}
									type="button"
									role="radio"
									aria-checked={patience === c.ms}
									onClick={() => choosePatience(c.ms)}
									className={cn("rounded px-2 py-1 text-xs transition-colors", patience === c.ms ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50")}
								>{c.label} {c.hint}</button>
							))}
						</div>
					</div>
				)}
				{notices.map((n) => <p key={n} className="text-center text-sm text-rose-600" role="alert">{n}</p>)}
			</div>
			{view === "listening" && caption?.text && (
				<p className="rounded-lg border border-dashed px-3 py-2 text-sm italic text-muted-foreground" data-testid="quiz-teacher-caption">{caption.text}</p>
			)}
			{lines.length > 0 && (
				<div ref={scroller} className="flex max-h-72 flex-col gap-2 overflow-y-auto rounded-lg border p-3 text-sm">
					{lines.map((l) => (
						<div key={l.id} className={cn("max-w-[85%] rounded-lg px-3 py-1.5", l.role === "teacher" ? "self-start bg-accent" : "self-end bg-primary/10")}>{l.text}</div>
					))}
				</div>
			)}
			{queue.length > 0 && (
				<ol className="flex flex-col gap-2 text-sm">
					{queue.map((q, i) => {
						const result = results[q.id] as RecordedWithRubric | undefined;
						const rubricPoints = rubricPointsByItem && Object.hasOwn(rubricPointsByItem, q.id) ? rubricPointsByItem[q.id] : undefined;
						const matchedIds = result?.rubricMatch?.matchedPointIds;
						return (
							<li key={q.id} className="flex flex-col gap-1">
								<div className="flex items-start gap-2">
									<span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{i + 1}.</span>
									<span className={cn("min-w-0 flex-1 break-words", !result && "text-muted-foreground")}>{q.question}</span>
									{result && (
										<span className="flex shrink-0 items-center gap-1.5">
											<VerdictChip verdict={result.verdict} />
											<span className="text-xs text-muted-foreground">{dueLabel(result.due)}</span>
										</span>
									)}
								</div>
								{matchedIds && rubricPoints && rubricPoints.length > 0 && (
									<div className="flex flex-wrap gap-1.5 pl-7" data-testid={`live-teacher-rubric-${q.id}`}>
										{rubricPoints.map((point) => {
											const matched = matchedIds.includes(point.id);
											return (
												<span key={point.id} className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 text-xs text-muted-foreground">
													<span className={cn("size-1.5 shrink-0 rounded-full", matched ? "bg-success" : "bg-muted-foreground/40")} aria-hidden="true" />
													<span>{point.label}</span>
												</span>
											);
										})}
									</div>
								)}
							</li>
						);
					})}
				</ol>
			)}
		</div>
	);
}
