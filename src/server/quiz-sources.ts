/**
 * Quiz teacher — content sources.
 *
 * A source turns a request (a date, a URL, pasted text) into a SourceBundle
 * of plain-text documents. Adding a source = one object in QUIZ_SOURCES:
 * an id, a label, how to derive a stable set id, and a fetch function.
 * No model calls happen here; generation is src/server/quiz.ts.
 */
import { createHash } from "node:crypto";
import {
	hfDailyDayPages,
	hfDailyDays,
	htmlTitle,
	htmlToText,
	isIsoDate,
	trimHfDailyChrome,
	type SourceBundle,
} from "../core/quiz.ts";
import { safeFetch } from "../agent/tools/safe-fetch.ts";

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface QuizSourceRequest {
	/** hf-daily: YYYY-MM-DD (default: newest published day). */
	date?: string;
	/** url source: the page to quiz on. */
	url?: string;
	/** text source: pasted notes. */
	text?: string;
	title?: string;
}

export interface QuizSourceContext {
	fetch: Fetcher;
}

export interface QuizSource {
	id: string;
	label: string;
	description: string;
	/** Which request fields the UI should offer. */
	fields: ("date" | "url" | "text" | "title")[];
	/** The set id this request maps to, when knowable without fetching (cache peek). */
	peekSetId?(req: QuizSourceRequest): string | undefined;
	/** Resolve the request to a stable set id + bundle. Same input → same set id (cached). */
	load(req: QuizSourceRequest, ctx: QuizSourceContext): Promise<{ setId: string; bundle: SourceBundle }>;
}

export const HF_DAILY_ORIGIN = process.env.LH_HF_DAILY_ORIGIN?.replace(/\/+$/, "") || "https://hf-daily.vercel.app";
const MAX_PAGE_BYTES = 2_000_000;
const UA = "learnharness-quiz/1.0";

async function getText(fetcher: Fetcher, url: string): Promise<string> {
	const res = await fetcher(url, { headers: { "User-Agent": UA, Accept: "text/html,text/plain;q=0.9,*/*;q=0.5" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
	if (!res.ok) throw new QuizSourceError(`${url} answered ${res.status}`, res.status === 404 ? 404 : 502);
	const body = await res.text();
	return body.length > MAX_PAGE_BYTES ? body.slice(0, MAX_PAGE_BYTES) : body;
}

export class QuizSourceError extends Error {
	constructor(message: string, readonly status = 400) {
		super(message);
	}
}

const shortHash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

export const hfDailySource: QuizSource = {
	id: "hf-daily",
	label: "HF Daily",
	description: "The five Hugging Face ideas + daily primer from hf-daily.vercel.app.",
	fields: ["date"],
	peekSetId: (req) => {
		const date = req.date?.trim();
		return isIsoDate(date) ? `hf-daily-${date}` : undefined;
	},
	async load(req, { fetch }) {
		let date = req.date?.trim();
		if (date && !isIsoDate(date)) throw new QuizSourceError("date must be YYYY-MM-DD");
		if (!date) {
			const days = hfDailyDays(await getText(fetch, `${HF_DAILY_ORIGIN}/`));
			date = days[0];
			if (!date) throw new QuizSourceError("HF Daily home page lists no days", 502);
		}
		const dayUrl = `${HF_DAILY_ORIGIN}/days/${date}/`;
		const dayHtml = await getText(fetch, dayUrl);
		const pages = hfDailyDayPages(dayHtml, date);
		if (!pages.length) throw new QuizSourceError(`HF Daily ${date} has no idea pages`, 502);
		const docs = await Promise.all(pages.map(async (p) => {
			const url = `${HF_DAILY_ORIGIN}${p}`;
			const html = await getText(fetch, url);
			const title = (htmlTitle(html) ?? p).replace(/\s*·\s*HF Daily\s*$/, "");
			return { title, url, text: trimHfDailyChrome(htmlToText(html)) };
		}));
		const theme = htmlToText(dayHtml).split("\n").find((l) => l.length > 20 && !/HF Daily|Skip to content|^\w+day, \w+ \d+/.test(l));
		return {
			setId: `hf-daily-${date}`,
			bundle: { title: `HF Daily · ${date}${theme ? ` — ${theme}` : ""}`.slice(0, 160), date, docs },
		};
	},
};

export const urlSource: QuizSource = {
	id: "url",
	label: "Web page",
	description: "Any public article or blog post.",
	fields: ["url", "title"],
	async load(req) {
		const raw = req.url?.trim() ?? "";
		let url: URL;
		try {
			url = new URL(raw);
		} catch {
			throw new QuizSourceError("url must be an absolute http(s) URL");
		}
		if (url.protocol !== "https:" && url.protocol !== "http:") throw new QuizSourceError("url must be http(s)");
		// safeFetch refuses private/loopback addresses (SSRF guard).
		const html = await getText(safeFetch, url.toString());
		const text = /<html|<body|<p[\s>]/i.test(html) ? htmlToText(html) : html;
		if (text.length < 200) throw new QuizSourceError("that page had too little readable text to quiz on", 422);
		const title = req.title?.trim() || htmlTitle(html) || url.hostname;
		return { setId: `url-${shortHash(url.toString())}`, bundle: { title, docs: [{ title, url: url.toString(), text }] } };
	},
};

export const textSource: QuizSource = {
	id: "text",
	label: "Pasted notes",
	description: "Paste notes, a transcript, or anything you want to remember.",
	fields: ["title", "text"],
	peekSetId: (req) => {
		const text = req.text?.trim() ?? "";
		return text.length >= 200 ? `text-${shortHash(text)}` : undefined;
	},
	async load(req) {
		const text = req.text?.trim() ?? "";
		if (text.length < 200) throw new QuizSourceError("paste at least a paragraph (200+ characters)", 422);
		const title = req.title?.trim().slice(0, 120) || (text.split("\n")[0] ?? "").slice(0, 80);
		return { setId: `text-${shortHash(text)}`, bundle: { title, docs: [{ title, text }] } };
	},
};

/** The registry. Order = UI order. */
export const QUIZ_SOURCES: readonly QuizSource[] = [hfDailySource, urlSource, textSource];

export function quizSource(id: string): QuizSource | undefined {
	return QUIZ_SOURCES.find((s) => s.id === id);
}
