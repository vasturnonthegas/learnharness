"use client";

/**
 * Spoken lesson player for Study Tracks.
 * Speaks sentence-by-sentence via browserSpeechOut() with live sentence highlighting,
 * clean pause/restart/unmount cancellation, and a readable fallback when speech
 * synthesis is unavailable.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { PauseIcon, RotateCcwIcon, Volume2Icon } from "lucide-react";
import { browserSpeechOut, primeTeacherAudio, type SpeechOut } from "@/components/teacher-speech";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { splitSentences } from "@/src/core";

export interface LessonPlayerProps {
	script: string;
	completed: boolean;
	onComplete: () => void;
	onToggleComplete: () => void;
}

interface IndexedSentence {
	index: number;
	text: string;
}

export function LessonPlayer({ script, completed, onComplete, onToggleComplete }: LessonPlayerProps) {
	const { paragraphs, sentences } = useMemo(() => {
		const rawParagraphs = script.split(/\n\n+/).map((p) => p.trim()).filter(Boolean);
		const grouped: IndexedSentence[][] = [];
		const flat: string[] = [];
		for (const para of rawParagraphs) {
			const parts = splitSentences(para);
			if (parts.length === 0) continue;
			const row: IndexedSentence[] = [];
			for (const text of parts) {
				row.push({ index: flat.length, text });
				flat.push(text);
			}
			grouped.push(row);
		}
		if (flat.length === 0 && script.trim()) {
			const fallback = splitSentences(script);
			grouped.push(fallback.map((text, index) => ({ index, text })));
			flat.push(...fallback);
		}
		return { paragraphs: grouped, sentences: flat };
	}, [script]);

	const [speechSupported, setSpeechSupported] = useState(true);
	const [playing, setPlaying] = useState(false);
	const [activeIndex, setActiveIndex] = useState(0);
	const [finished, setFinished] = useState(false);

	const speechOutRef = useRef<SpeechOut | null>(null);
	const runIdRef = useRef(0);
	const onCompleteRef = useRef(onComplete);
	onCompleteRef.current = onComplete;

	// Hydrate speech support after mount so SSR and initial client HTML match.
	useEffect(() => {
		const out = browserSpeechOut();
		speechOutRef.current = out;
		setSpeechSupported(out.supported);
		return () => {
			runIdRef.current++;
			out.cancel();
			speechOutRef.current = null;
		};
	}, []);

	// Stop playback cleanly if the user navigates to another module's script.
	useEffect(() => {
		runIdRef.current++;
		speechOutRef.current?.cancel();
		setPlaying(false);
		setActiveIndex(0);
		setFinished(false);
	}, [script]);

	async function playFrom(startIndex: number) {
		const out = speechOutRef.current ?? browserSpeechOut();
		speechOutRef.current = out;
		if (!out.supported || sentences.length === 0) {
			setSpeechSupported(out.supported);
			return;
		}
		primeTeacherAudio();
		const mine = ++runIdRef.current;
		setFinished(false);
		setPlaying(true);

		for (let i = startIndex; i < sentences.length; i++) {
			if (runIdRef.current !== mine) return;
			setActiveIndex(i);
			await out.speak(sentences[i]!);
			if (runIdRef.current !== mine) return;
		}

		if (runIdRef.current === mine) {
			setPlaying(false);
			setFinished(true);
			onCompleteRef.current();
		}
	}

	function pause() {
		runIdRef.current++;
		speechOutRef.current?.cancel();
		setPlaying(false);
	}

	function togglePlay() {
		if (playing) {
			pause();
			return;
		}
		const start = finished || activeIndex >= sentences.length ? 0 : activeIndex;
		void playFrom(start);
	}

	function restart() {
		runIdRef.current++;
		speechOutRef.current?.cancel();
		setFinished(false);
		setActiveIndex(0);
		if (speechSupported && sentences.length > 0) {
			void playFrom(0);
		} else {
			setPlaying(false);
		}
	}

	function selectSentence(index: number) {
		setActiveIndex(index);
		setFinished(false);
		if (playing) void playFrom(index);
	}

	const total = sentences.length;
	const currentNumber = total > 0 ? Math.min(activeIndex + 1, total) : 0;

	return (
		<section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
			<div className="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					size="sm"
					onClick={togglePlay}
					disabled={!speechSupported || total === 0}
					data-testid="lesson-play"
				>
					{playing ? <PauseIcon /> : <Volume2Icon />}
					{playing ? "Pause" : "Listen to lesson"}
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={restart}
					disabled={!speechSupported || total === 0}
				>
					<RotateCcwIcon />
					Restart
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={onToggleComplete}
					data-testid="lesson-mark-heard"
				>
					<span
						className={cn(
							"size-2 shrink-0 rounded-full",
							completed ? "bg-success" : "bg-muted-foreground/40",
						)}
						aria-hidden="true"
					/>
					<span>{completed ? "Lesson heard" : "Mark lesson heard"}</span>
				</Button>
				<span className="ml-auto text-xs tabular-nums text-muted-foreground" aria-live="polite">
					Sentence {currentNumber} / {total}
				</span>
			</div>

			{!speechSupported && (
				<p className="rounded-lg border bg-background px-3 py-2 text-xs text-muted-foreground" role="status">
					Speech synthesis is unavailable in this browser. Read through the lesson script below and mark it heard when ready.
				</p>
			)}

			<div className="flex flex-col gap-3 rounded-lg border bg-background p-4 font-sans text-base leading-relaxed text-foreground">
				{paragraphs.map((para, pIdx) => (
					<p key={pIdx} className="break-words">
						{para.map((s) => {
							const isActive = playing ? s.index === activeIndex : activeIndex === s.index && (finished || s.index > 0);
							return (
								<span
									key={s.index}
									onClick={() => selectSentence(s.index)}
									className={cn(
										"cursor-pointer rounded-sm transition-colors",
										isActive ? "bg-accent text-foreground" : "hover:bg-accent/50",
									)}
								>
									{s.text}{" "}
								</span>
							);
						})}
					</p>
				))}
			</div>
		</section>
	);
}
