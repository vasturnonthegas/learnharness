"use client";

/**
 * THE QUIZ TEACHER (/quiz). Three ways through the same FSRS-backed queue:
 *  - Voice call: an ElevenLabs agent runs the quiz conversationally and
 *    reports each verdict through the record_answer client tool.
 *  - Hands-free: the browser's own speech synthesis + recognition, graded by
 *    one cheap model call per answer (free voice, works without ElevenLabs).
 *  - Text: type answers (or reveal and self-grade — zero model calls).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpenCheckIcon, CheckIcon, Loader2Icon, MicIcon, MicOffIcon, PhoneIcon, PhoneOffIcon, RefreshCwIcon, SparklesIcon, Trash2Icon, Volume2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { QueuedItem, QuizGradeResult, QuizOverview, QuizSessionPayload, QuizSetSummary, QuizVerdict, QuizVoiceSession } from "@/src/core";

type Mode = "voice" | "handsfree" | "text";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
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

function VerdictChip({ verdict }: { verdict: QuizVerdict }) {
	return <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide", VERDICT_STYLE[verdict])}>{verdict}</span>;
}

function dueLabel(due: number): string {
	const mins = Math.round((due - Date.now()) / 60_000);
	if (mins < 60) return `back in ${Math.max(1, mins)} min`;
	const days = Math.round(mins / 1440);
	return days <= 1 ? "back tomorrow" : `back in ${days} days`;
}

// ─── Page ───────────────────────────────────────────────────────────────────

export function QuizTeacher({ initial }: { initial: QuizOverview }) {
	const [overview, setOverview] = useState(initial);
	const [active, setActive] = useState<{ mode: Mode; setId?: string; title: string } | null>(null);
	const refresh = useCallback(async () => setOverview(await api<QuizOverview>("/api/quiz")), []);
	const defaultMode: Mode = overview.voice.elevenlabs ? "voice" : "handsfree";

	if (active) {
		return (
			<QuizSession
				key={`${active.mode}:${active.setId ?? "due"}`}
				{...active}
				voiceAvailable={overview.voice.elevenlabs}
				onModeChange={(mode) => setActive({ ...active, mode })}
				onExit={() => { setActive(null); void refresh(); }}
			/>
		);
	}

	return (
		<div className="mx-auto flex w-full max-w-3xl flex-col gap-6 overflow-y-auto px-4 py-6 md:px-8 md:py-10">
			<header className="flex flex-col gap-1">
				<h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><BookOpenCheckIcon className="size-6" />Quiz teacher</h1>
				<p className="text-sm text-muted-foreground">
					Free-recall questions from what you read, spaced so they stick.
					{" "}{overview.dueTotal > 0 ? <strong className="text-foreground">{overview.dueTotal} due for review.</strong> : "Nothing due."}
					{" "}{overview.reviewedToday > 0 && `${overview.reviewedToday} answered today.`}
				</p>
			</header>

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

			<footer className="text-xs text-muted-foreground/70">
				Questions: {overview.model ?? "no model key configured"} · Voice: {overview.voice.elevenlabs ? "ElevenLabs agent" : "browser speech (add ELEVENLABS_API_KEY for the full voice teacher)"}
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
	voiceAvailable: boolean;
	onModeChange: (mode: Mode) => void;
	onExit: () => void;
}

function QuizSession(props: SessionProps) {
	const { mode, title, voiceAvailable, onModeChange, onExit } = props;
	const modes: { id: Mode; label: string; disabled?: boolean }[] = [
		{ id: "voice", label: "Voice call", disabled: !voiceAvailable },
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
							disabled={m.disabled}
							title={m.disabled ? "Add ELEVENLABS_API_KEY to enable the voice teacher" : undefined}
							onClick={() => onModeChange(m.id)}
							className={cn("rounded px-2 py-1 text-xs transition-colors disabled:opacity-40", m.id === mode ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50")}
						>{m.label}</button>
					))}
				</div>
				<Button size="icon-sm" variant="ghost" aria-label="Exit quiz" onClick={onExit}><XIcon /></Button>
			</div>
			{mode === "voice" ? <VoiceCall setId={props.setId} onExit={onExit} /> : <TutorLoop setId={props.setId} handsFree={mode === "handsfree"} onExit={onExit} />}
		</div>
	);
}

// ─── ElevenLabs voice call ──────────────────────────────────────────────────

interface Line { role: "agent" | "you"; text: string }

function VoiceCall({ setId, onExit }: { setId?: string; onExit: () => void }) {
	const [status, setStatus] = useState<"idle" | "connecting" | "connected" | "ended">("idle");
	const [speaking, setSpeaking] = useState(false);
	const [lines, setLines] = useState<Line[]>([]);
	const [queue, setQueue] = useState<QuizVoiceSession["queue"]>([]);
	const [results, setResults] = useState<Record<string, QuizVerdict>>({});
	const [error, setError] = useState<string | null>(null);
	const [startedAt, setStartedAt] = useState<number | null>(null);
	const [now, setNow] = useState(Date.now());
	const convo = useRef<{ endSession(): Promise<void> } | null>(null);
	const scroller = useRef<HTMLDivElement>(null);

	const mounted = useRef(true);
	const cancelConnect = useRef(false);
	useEffect(() => {
		mounted.current = true;
		return () => { mounted.current = false; void convo.current?.endSession().catch(() => {}); };
	}, []);
	useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [lines]);
	useEffect(() => {
		if (status !== "connected") return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [status]);

	async function start() {
		setError(null);
		setStatus("connecting");
		cancelConnect.current = false;
		try {
			await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()));
			const session = await api<QuizVoiceSession>("/api/quiz/voice", { method: "POST", body: JSON.stringify({ set: setId, limit: 8 }) });
			setQueue(session.queue);
			const { Conversation } = await import("@elevenlabs/client");
			const started = await Conversation.startSession({
				conversationToken: session.conversationToken,
				connectionType: "webrtc",
				overrides: { agent: { prompt: { prompt: session.prompt }, firstMessage: session.firstMessage } },
				clientTools: {
					record_answer: async (params: { item_id?: string; verdict?: string }) => {
						const verdict = String(params.verdict ?? "").toLowerCase() as QuizVerdict;
						try {
							const r = await api<{ due: number }>("/api/quiz/answer", { method: "POST", body: JSON.stringify({ itemId: params.item_id, verdict }) });
							if (params.item_id) setResults((prev) => ({ ...prev, [params.item_id!]: verdict }));
							return `recorded; ${dueLabel(r.due)}`;
						} catch (err) {
							return `not recorded: ${(err as Error).message}`;
						}
					},
				},
				onConnect: () => { setStatus("connected"); setStartedAt(Date.now()); },
				onDisconnect: () => { setStatus("ended"); setSpeaking(false); convo.current = null; },
				onError: (message: unknown) => setError(typeof message === "string" ? message : "voice connection error"),
				onModeChange: ({ mode }: { mode: string }) => setSpeaking(mode === "speaking"),
				onMessage: ({ message, source }: { message: string; source: "user" | "ai" }) => setLines((l) => [...l, { role: source === "ai" ? "agent" : "you", text: message }]),
			});
			// Left the page while connecting: hang up instead of leaving a live mic behind.
			if (!mounted.current || cancelConnect.current) {
				void started.endSession().catch(() => {});
				if (mounted.current) setStatus("ended");
				return;
			}
			convo.current = started;
		} catch (err) {
			setError((err as Error).message);
			setStatus("idle");
		}
	}

	const answered = Object.keys(results).length;
	const elapsed = startedAt ? Math.floor((now - startedAt) / 1000) : 0;

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-4">
			<div className="flex flex-col items-center gap-3 rounded-xl border p-6">
				<div className={cn("flex size-24 items-center justify-center rounded-full border-2 transition-all", status === "connected" ? (speaking ? "scale-110 border-primary bg-primary/10" : "border-emerald-500 bg-emerald-500/10") : "border-muted")}>
					{status === "connecting" ? <Loader2Icon className="size-8 animate-spin" /> : speaking ? <Volume2Icon className="size-8" /> : <MicIcon className="size-8" />}
				</div>
				<div className="text-sm text-muted-foreground" aria-live="polite">
					{status === "idle" && "Tap to start the call. Answer out loud; interrupt any time."}
					{status === "connecting" && "Connecting…"}
					{status === "connected" && `${speaking ? "Teacher speaking" : "Listening"} · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")} · ${answered}/${queue.length} answered`}
					{status === "ended" && `Call ended · ${answered}/${queue.length} answered`}
				</div>
				{status === "connected" || status === "connecting" ? (
					<Button variant="destructive" onClick={() => { cancelConnect.current = true; void convo.current?.endSession().catch(() => {}); }} data-testid="quiz-voice-end"><PhoneOffIcon />End call</Button>
				) : status === "ended" ? (
					<div className="flex gap-2"><Button onClick={start}><RefreshCwIcon />Call again</Button><Button variant="outline" onClick={onExit}>Done</Button></div>
				) : (
					<Button onClick={start} data-testid="quiz-voice-start"><PhoneIcon />Start voice quiz</Button>
				)}
				{error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
			</div>
			{queue.length > 0 && (
				<ol className="flex flex-col gap-1 text-sm">
					{queue.map((q, i) => (
						<li key={q.id} className="flex items-start gap-2">
							<span className="w-5 shrink-0 text-right text-muted-foreground">{i + 1}.</span>
							<span className={cn("flex-1", !results[q.id] && "text-muted-foreground")}>{q.question}</span>
							{results[q.id] && <VerdictChip verdict={results[q.id]!} />}
						</li>
					))}
				</ol>
			)}
			{lines.length > 0 && (
				<div ref={scroller} className="flex max-h-72 flex-col gap-2 overflow-y-auto rounded-lg border p-3 text-sm">
					{lines.map((l, i) => (
						<div key={i} className={cn("max-w-[85%] rounded-lg px-3 py-1.5", l.role === "agent" ? "self-start bg-accent" : "self-end bg-primary/10")}>{l.text}</div>
					))}
				</div>
			)}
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

function TutorLoop({ setId, handsFree, onExit }: { setId?: string; handsFree: boolean; onExit: () => void }) {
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
			setResult({ itemId: item.id, verdict, feedback: "", answer: item.answer, explanation: item.explanation, ...r, self: true });
			setTally((t) => [...t, verdict]);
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
