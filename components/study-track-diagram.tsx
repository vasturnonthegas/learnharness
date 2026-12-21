"use client";

/**
 * Synchronous Pele-based Mermaid diagram viewer for study track lessons.
 * Uses undefined fontFamily on SSR/initial hydration so server and client SVG
 * match byte-for-byte, then upgrades to the computed prose font stack on mount.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { renderMermaid, resolvedChartFont } from "@/components/mermaid-render";
import type { TrackLessonDiagram } from "@/src/core";

export interface StudyTrackDiagramProps {
	diagram: TrackLessonDiagram;
	idPrefix: string;
}

export function StudyTrackDiagram({ diagram, idPrefix }: StudyTrackDiagramProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const [fontFamily, setFontFamily] = useState<string | undefined>(undefined);

	useEffect(() => {
		const resolved = resolvedChartFont(containerRef.current);
		if (resolved) setFontFamily(resolved);
	}, []);

	const rendered = useMemo(
		() => renderMermaid(diagram.mermaid, fontFamily, idPrefix),
		[diagram.mermaid, fontFamily, idPrefix],
	);

	return (
		<figure className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-4">
			<div className="flex flex-col gap-1">
				<h3 className="text-sm font-semibold text-foreground">{diagram.title}</h3>
				<figcaption className="text-xs text-muted-foreground">{diagram.caption}</figcaption>
			</div>

			{rendered.svg !== null ? (
				<div
					ref={containerRef}
					data-streamdown="mermaid"
					className="w-full overflow-x-auto rounded-lg border bg-card p-4 font-sans"
					dangerouslySetInnerHTML={{ __html: rendered.svg }}
				/>
			) : (
				<div
					ref={containerRef}
					className="rounded-lg border bg-background p-4 font-sans text-xs text-error"
					role="alert"
				>
					Diagram could not be rendered: {rendered.error}
				</div>
			)}

			<details className="text-xs text-muted-foreground">
				<summary className="cursor-pointer select-none transition-colors hover:text-foreground">
					Inspect Mermaid source
				</summary>
				<pre className="mt-2 overflow-x-auto rounded-lg border bg-background p-3 font-mono text-xs text-foreground">
					<code>{diagram.mermaid}</code>
				</pre>
			</details>
		</figure>
	);
}
