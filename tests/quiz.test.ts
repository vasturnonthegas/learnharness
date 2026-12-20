/**
 * Voice quiz teacher: pure core (HF Daily parsing, question/grade parsing,
 * session queue, voice prompt) and the server flow (source → generation →
 * cache → FSRS progress → text grading → ElevenLabs provisioning) with faked
 * HTTP. No network, no real keys, a scratch data dir.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-quiz-"));
const originalEnv = process.env;
const originalFetch = globalThis.fetch;
fs.mkdirSync(path.join(scratch, "home"));
fs.writeFileSync(path.join(scratch, "auth.json"), "{}");
process.env = {
	...(originalEnv.NODE_TEST_CONTEXT ? { NODE_TEST_CONTEXT: originalEnv.NODE_TEST_CONTEXT } : {}),
	...(originalEnv.NODE_OPTIONS ? { NODE_OPTIONS: originalEnv.NODE_OPTIONS } : {}),
	NODE_ENV: "test",
	HOME: path.join(scratch, "home"),
	LH_DATA_DIR: path.join(scratch, "data"),
	LH_AUTH_FILE: path.join(scratch, "auth.json"),
	FIREWORKS_API_KEY: "fw-test-key",
};
globalThis.fetch = async () => { throw new Error("CLOSED: unexpected network request"); };
after(() => {
	process.env = originalEnv;
	globalThis.fetch = originalFetch;
	fs.rmSync(scratch, { recursive: true, force: true });
});

const core = await import("../src/core/quiz.ts");
const server = await import("../src/server/quiz.ts");

// ─── Fixtures ───────────────────────────────────────────────────────────────

const ORIGIN = "https://hf-daily.vercel.app";
const home = `<html><head><title>HF Daily</title></head><body><nav><a href="/">HF Daily</a></nav>
<a href="/days/2026-12-17/">17</a><a href="/days/2026-12-19/">19</a><a href="/days/2026-12-18/">18</a><a href="/days/2026-12-19/">again</a></body></html>`;
const day = (d: string) => `<html><head><title>HF Daily · ${d}</title></head><body>
<header>HF Daily</header><main><h1>Agents, trust, and efficient multimodal systems</h1>
<a href="/days/${d}/demo-1.html">one</a><a href="/days/${d}/demo-2.html">two</a><a href="/days/${d}/learn.html">primer</a><a href="/days/${d}/demo-1.html">dup</a><a href="/days/${d}/#news">news</a></main></body></html>`;
const idea = (title: string, body: string) => `<html><head><title>${title} · HF Daily</title><style>.x{}</style></head>
<body><a>Skip to content</a><nav>HF Daily Today Learn</nav><main><h1>${title}</h1><script>evil()</script><p>${body}</p><p>Speed &amp; memory &mdash; 4&times; faster.</p></main><footer>Request changes</footer></body></html>`;

function htmlFetcher(pages: Record<string, string>, log: string[] = []) {
	return async (url: string | URL | Request) => {
		const u = String(url);
		log.push(u);
		const body = pages[u];
		return body === undefined ? new Response("nope", { status: 404 }) : new Response(body, { status: 200, headers: { "content-type": "text/html" } });
	};
}

const PAGES = {
	[`${ORIGIN}/`]: home,
	[`${ORIGIN}/days/2026-12-19/`]: day("2026-12-19"),
	[`${ORIGIN}/days/2026-12-19/demo-1.html`]: idea("Testing AI Agents on Abstract 3D Goals", "Top agents solve under half of everyday 3D tasks even with visual memory."),
	[`${ORIGIN}/days/2026-12-19/demo-2.html`]: idea("Fast 30B coding agent", "A hybrid Mamba-MoE model activates 3B parameters per token."),
	[`${ORIGIN}/days/2026-12-19/learn.html`]: idea("Persistent State Across Long Horizons", "Memory bandwidth, not FLOPs, bounds decoding speed."),
};

function generationReply(n = 6) {
	return {
		questions: Array.from({ length: n }, (_, i) => ({
			question: `Why does mechanism number ${i + 1} matter for agents?`,
			answer: `Because of reason ${i + 1}.`,
			explanation: `Reason ${i + 1} follows from the memory wall.`,
			doc: (i % 3) + 1,
		})),
	};
}

function fireworksFetcher(replies: unknown[], log: { body: any }[] = []) {
	return async (url: string | URL | Request, init?: RequestInit) => {
		assert.equal(String(url), "https://api.fireworks.ai/inference/v1/chat/completions");
		assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer fw-test-key");
		const body = JSON.parse(String(init?.body));
		log.push({ body });
		const reply = replies.shift();
		if (reply === undefined) throw new Error("unexpected extra model call");
		return Response.json({ choices: [{ message: { content: typeof reply === "string" ? reply : "```json\n" + JSON.stringify(reply) + "\n```" } }], usage: { prompt_tokens: 100, completion_tokens: 50 } });
	};
}

// ─── Pure core ──────────────────────────────────────────────────────────────

describe("quiz core — HF Daily parsing", () => {
	it("lists days newest first, deduped", () => {
		assert.deepEqual(core.hfDailyDays(home), ["2026-12-19", "2026-12-18", "2026-12-17"]);
	});
	it("lists a day's idea + primer pages in order, deduped, ignoring anchors", () => {
		assert.deepEqual(core.hfDailyDayPages(day("2026-12-19"), "2026-12-19"), [
			"/days/2026-12-19/demo-1.html", "/days/2026-12-19/demo-2.html", "/days/2026-12-19/learn.html",
		]);
	});
	it("htmlToText drops scripts/styles/nav/footer and decodes entities", () => {
		const text = core.htmlToText(idea("T", "Body text here."));
		assert.ok(!text.includes("evil()"));
		assert.ok(!text.includes(".x{}"));
		assert.ok(!text.includes("Request changes"));
		assert.ok(text.includes("Speed & memory — 4× faster."));
		assert.ok(text.split("\n").includes("Body text here."));
	});
	it("trimHfDailyChrome strips leading site chrome lines", () => {
		assert.equal(core.trimHfDailyChrome("HF Daily\nSkip to content\nToday\nReal heading\nBody"), "Real heading\nBody");
	});
	it("isIsoDate rejects junk", () => {
		assert.ok(core.isIsoDate("2026-12-19"));
		assert.ok(!core.isIsoDate("2026-13-45"));
		assert.ok(!core.isIsoDate("../etc"));
		assert.ok(!core.isIsoDate(undefined));
	});
});

describe("quiz core — model output parsing", () => {
	it("extracts JSON from fenced or chatty replies", () => {
		assert.deepEqual(core.extractJsonObject("Sure!\n```json\n{\"a\":1}\n```"), { a: 1 });
		assert.deepEqual(core.extractJsonObject("noise {\"a\":{\"b\":2}} trailing"), { a: { b: 2 } });
		assert.throws(() => core.extractJsonObject("no json here"));
	});
	it("parseGeneratedItems validates, dedupes, numbers ids and attaches docs", () => {
		const docs = [{ title: "A", url: "https://a", text: "x" }, { title: "B", text: "y" }];
		const items = core.parseGeneratedItems({
			questions: [
				{ question: "What limits decoding speed?", answer: "Memory bandwidth.", explanation: "Weights move.", doc: 1 },
				{ question: "what limits decoding speed?", answer: "dup", doc: 1 },
				{ question: "short", answer: "too short question" },
				{ question: "No answer here at all?", answer: "" },
				{ question: "How many params are active?", answer: "3B", doc: 2 },
				{ question: "Out of range doc ref works?", answer: "yes", doc: 9 },
				"garbage",
			],
		}, "hf-daily-2026-12-19", docs);
		assert.deepEqual(items.map((i) => i.id), ["hf-daily-2026-12-19#1", "hf-daily-2026-12-19#2", "hf-daily-2026-12-19#3"]);
		assert.equal(items[0]!.docUrl, "https://a");
		assert.equal(items[1]!.docTitle, "B");
		assert.equal(items[1]!.docUrl, undefined);
		assert.equal(items[2]!.docTitle, undefined);
	});
	it("parseGrade accepts known verdicts only", () => {
		assert.deepEqual(core.parseGrade({ verdict: "Partial", feedback: "close" }), { verdict: "partial", feedback: "close" });
		assert.throws(() => core.parseGrade({ verdict: "maybe" }));
	});
	it("obviousMiss catches empty / don't-know answers without a model call", () => {
		for (const s of ["", "  ", "I don't know", "dont know", "no idea", "skip", "I do not remember"]) assert.ok(core.obviousMiss(s), s);
		assert.ok(!core.obviousMiss("memory bandwidth"));
		assert.ok(!core.obviousMiss("I don't know exactly but memory bandwidth"));
	});
	it("verdictRating maps to FSRS Again/Hard/Good", () => {
		assert.deepEqual(["wrong", "partial", "correct"].map((v) => core.verdictRating(v as never)), [1, 2, 3]);
	});
	it("clipBundle keeps every doc's head within budget", () => {
		const docs = core.clipBundle({ title: "t", docs: [{ title: "a", text: "a".repeat(50_000) }, { title: "b", text: "short" }] }, 10_000);
		assert.ok(docs[0]!.text.length < 6_000);
		assert.ok(docs[0]!.text.endsWith("[…clipped]"));
		assert.equal(docs[1]!.text, "short");
	});
});

describe("quiz core — session queue", () => {
	const mk = (id: string, n: number, date: string): import("../src/core/quiz.ts").QuizSet => ({
		id, sourceId: "hf-daily", title: id, date, createdAt: 0,
		items: Array.from({ length: n }, (_, i) => ({ id: `${id}#${i + 1}`, question: `q${i}`, answer: "a", explanation: "" })),
	});
	const sched = (due: number) => ({ due, stability: 1, difficulty: 5, elapsed_days: 0, scheduled_days: 1, reps: 1, lapses: 0, learning_steps: 0, state: 2, last_review: 0 });
	const isDue = (s: { due: number }, now: number) => s.due <= now;

	it("puts due reviews (most overdue first) before new items, respects limits and set filter", () => {
		const sets = [mk("set-a", 3, "2026-12-19"), mk("set-b", 3, "2026-12-18")];
		const progress = {
			version: 1 as const,
			items: {
				"set-b#1": { schedule: sched(500), history: [] },
				"set-b#2": { schedule: sched(100), history: [] },
				"set-b#3": { schedule: sched(5_000), history: [] }, // not due
			},
		};
		const q = core.buildSessionQueue(sets, progress, { now: 1_000, setId: "set-a", limit: 4, isDue });
		assert.deepEqual(q.map((i) => `${i.id}:${i.kind}`), ["set-b#2:review", "set-b#1:review", "set-a#1:new", "set-a#2:new"]);
		const reviewOnly = core.buildSessionQueue(sets, progress, { now: 1_000, setId: "set-a", limit: 4, newLimit: 0, isDue });
		assert.equal(reviewOnly.length, 2);
	});

	it("voiceTutorPrompt lists every item id with its reference answer and the tool rule", () => {
		const q = core.buildSessionQueue([mk("set-a", 2, "2026-12-19")], { version: 1, items: {} }, { now: 0, limit: 5, isDue });
		const prompt = core.voiceTutorPrompt(q, "HF Daily · 2026-12-19");
		assert.ok(prompt.includes("item_id: set-a#1"));
		assert.ok(prompt.includes("item_id: set-a#2"));
		assert.ok(prompt.includes("record_answer"));
		assert.ok(prompt.includes("HF Daily · 2026-12-19"));
	});
});

// ─── Server flow ────────────────────────────────────────────────────────────

describe("quiz server — HF Daily set generation, caching, progress, grading", () => {
	it("model selection: Fireworks when only its key exists; LH_QUIZ_MODEL override wins", () => {
		const key = (id: string) => (id === "FIREWORKS_API_KEY" ? "k" : undefined);
		assert.deepEqual(server.quizModel({}, key), { provider: "fireworks", id: "accounts/fireworks/models/deepseek-v4p1-flash" });
		assert.deepEqual(server.quizModel({}, (id) => (id === "GEMINI_API_KEY" ? "g" : undefined))?.provider, "google");
		assert.deepEqual(server.quizModel({ LH_QUIZ_MODEL: "google/gemini-x" }, key), { provider: "google", id: "gemini-x" });
		assert.equal(server.quizModel({}, () => undefined), null);
	});

	let setId = "";
	it("fetches the newest day, generates once, caches the set on disk", async () => {
		const htmlLog: string[] = [];
		const modelLog: { body: any }[] = [];
		const { set, cached } = await server.ensureQuizSet("hf-daily", {}, {
			fetcher: htmlFetcher(PAGES, htmlLog),
			modelFetcher: fireworksFetcher([generationReply(12)], modelLog),
			now: () => 42,
		});
		setId = set.id;
		assert.equal(cached, false);
		assert.equal(set.id, "hf-daily-2026-12-19");
		assert.equal(set.date, "2026-12-19");
		assert.equal(set.items.length, 12);
		assert.equal(set.model, "fireworks/accounts/fireworks/models/deepseek-v4p1-flash");
		assert.equal(set.items[0]!.docUrl, `${ORIGIN}/days/2026-12-19/demo-1.html`);
		assert.match(set.title, /HF Daily · 2026-12-19/);
		assert.ok(htmlLog.includes(`${ORIGIN}/days/2026-12-19/learn.html`));
		assert.equal(modelLog.length, 1);
		const userMsg = modelLog[0]!.body.messages[1].content as string;
		assert.ok(userMsg.includes("Top agents solve under half"), "source text reaches the model");
		assert.ok(!userMsg.includes("evil()"), "scripts never reach the model");
		assert.deepEqual(modelLog[0]!.body.response_format, { type: "json_object" });
		assert.ok(fs.existsSync(path.join(scratch, "data", "quiz", "sets", "hf-daily-2026-12-19.json")));
	});

	it("a dated request for a cached day makes zero HTTP and zero model calls", async () => {
		const fail = async () => { throw new Error("should not fetch"); };
		const { set, cached } = await server.ensureQuizSet("hf-daily", { date: "2026-12-19" }, { fetcher: fail, modelFetcher: fail });
		assert.equal(cached, true);
		assert.equal(set.id, setId);
	});

	it("rejects bad dates and unknown sources before any fetch", async () => {
		const fail = async () => { throw new Error("should not fetch"); };
		await assert.rejects(server.ensureQuizSet("hf-daily", { date: "../../etc" }, { fetcher: fail, modelFetcher: fail }), /YYYY-MM-DD/);
		await assert.rejects(server.ensureQuizSet("nope", {}, { fetcher: fail }), /unknown source/);
	});

	it("a model that returns too few usable questions fails without writing a set", async () => {
		await assert.rejects(
			server.ensureQuizSet("text", { text: "Memory bandwidth bounds LLM decoding. ".repeat(10) }, {
				modelFetcher: fireworksFetcher([{ questions: [{ question: "Only one question here?", answer: "yes" }] }]),
			}),
			/only 1 usable/,
		);
		assert.equal(server.listSets().length, 1);
	});

	it("session queue starts with new items; recordAnswer schedules with FSRS; overview counts", () => {
		const now = Date.UTC(2026, 11, 19, 15);
		const { queue, topic } = server.quizSession({ setId, limit: 5, now });
		assert.equal(queue.length, 5);
		assert.ok(queue.every((q) => q.kind === "new"));
		assert.match(topic, /HF Daily/);

		const r1 = server.recordAnswer(queue[0]!.id, "correct", "memory bandwidth", now);
		const r2 = server.recordAnswer(queue[1]!.id, "wrong", "", now);
		assert.equal(r1.reps, 1);
		assert.ok(r1.due > now, "a correct first answer is scheduled into the future");
		assert.ok(r2.due - now <= 10 * 60_000, "a miss comes back within the learning step");

		const later = now + 11 * 60_000;
		const next = server.quizSession({ setId, limit: 3, now: later });
		assert.equal(next.queue[0]!.id, queue[1]!.id, "the missed item is due again first");
		assert.equal(next.queue[0]!.kind, "review");

		const overview = server.quizOverview(later);
		assert.equal(overview.seenTotal, 2);
		assert.equal(overview.sets[0]!.seen, 2);
		assert.ok(overview.sources.some((s) => s.id === "hf-daily"));
		assert.equal(overview.voice.elevenlabs, false);
		assert.throws(() => server.recordAnswer("hf-daily-2026-12-19#999", "correct"), /no quiz item/);
		assert.throws(() => server.recordAnswer(queue[0]!.id, "great" as never), /verdict/);
	});

	it("text-mode grading: don't-know skips the model; real answers are graded by the model and recorded", async () => {
		const { queue } = server.quizSession({ setId, limit: 8 });
		const fresh = queue.filter((q) => q.kind === "new");
		const noCall = async () => { throw new Error("should not call model"); };
		const miss = await server.gradeAndRecord(fresh[0]!.id, "I don't know", { modelFetcher: noCall });
		assert.equal(miss.verdict, "wrong");
		assert.ok(miss.feedback.length > 0);

		const log: { body: any }[] = [];
		const hit = await server.gradeAndRecord(fresh[1]!.id, "because of the memory wall", {
			modelFetcher: fireworksFetcher([{ verdict: "partial", feedback: "Close — name the bandwidth limit." }], log),
		});
		assert.equal(hit.verdict, "partial");
		assert.equal(hit.feedback, "Close — name the bandwidth limit.");
		assert.equal(log[0]!.body.temperature, 0);
		assert.ok(String(log[0]!.body.messages[1].content).includes("because of the memory wall"));
		const stored = server.readProgress().items[fresh[1]!.id]!;
		assert.equal(stored.history.at(-1)!.response, "because of the memory wall");
	});
});

describe("quiz server — storage safety", () => {
	it("corrupt progress throws instead of being silently replaced by an empty map", () => {
		const file = path.join(scratch, "data", "quiz", "progress.json");
		const good = fs.readFileSync(file, "utf-8");
		fs.writeFileSync(file, "{ truncated");
		try {
			assert.throws(() => server.readProgress(), /corrupt/);
			const anyItem = server.listSets()[0]!.items[5]!.id;
			assert.throws(() => server.recordAnswer(anyItem, "correct"), /corrupt/);
			assert.equal(fs.readFileSync(file, "utf-8"), "{ truncated", "the unreadable file is left untouched");
		} finally {
			fs.writeFileSync(file, good);
		}
	});

	it("deleting a set drops its items' progress so a regenerated set starts clean", async () => {
		const { set } = await server.ensureQuizSet("text", { text: "Speculative decoding drafts tokens with a small model and verifies them in parallel. ".repeat(5) }, {
			modelFetcher: fireworksFetcher([generationReply(4)]),
		});
		server.recordAnswer(set.items[0]!.id, "correct");
		const otherBefore = Object.keys(server.readProgress().items).filter((id) => !id.startsWith(`${set.id}#`)).length;
		assert.ok(server.readProgress().items[set.items[0]!.id]);
		assert.equal(server.deleteSet(set.id), true);
		const after = server.readProgress().items;
		assert.equal(Object.keys(after).filter((id) => id.startsWith(`${set.id}#`)).length, 0);
		assert.equal(Object.keys(after).length, otherBefore, "other sets' progress is kept");
		assert.equal(server.readSet(set.id), null);
		assert.equal(server.deleteSet(set.id), false);
		assert.equal(server.deleteSet("../../etc"), false);
	});
});

describe("quiz server — ElevenLabs voice provisioning", () => {
	it("refuses clearly without a key", async () => {
		await assert.rejects(server.startVoiceSession({}), /ELEVENLABS_API_KEY/);
	});

	it("creates the tool + agent once, stores the id, then mints a WebRTC token with a per-session prompt", async () => {
		process.env.ELEVENLABS_API_KEY = "xi-test";
		try {
			const calls: { method: string; url: string; body?: any; key?: string }[] = [];
			const xiFetch = async (url: string | URL | Request, init?: RequestInit) => {
				const u = String(url);
				calls.push({ method: init?.method ?? "GET", url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined, key: (init?.headers as Record<string, string>)["xi-api-key"] });
				if (u.endsWith("/v1/convai/tools")) return Response.json({ id: "tool_1" });
				if (u.endsWith("/v1/convai/agents/create")) return Response.json({ agent_id: "agent_1" });
				if (u.includes("/v1/convai/conversation/token")) return Response.json({ token: "tok_1" });
				return new Response("?", { status: 404 });
			};
			const first = await server.startVoiceSession({ limit: 3 }, { fetcher: xiFetch });
			assert.equal(first.conversationToken, "tok_1");
			assert.ok(first.prompt.includes("record_answer"));
			assert.ok(first.queue.length > 0 && first.queue.length <= 3);
			assert.ok(first.prompt.includes(`item_id: ${first.queue[0]!.id}`));
			assert.deepEqual(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [
				"POST /v1/convai/tools", "POST /v1/convai/agents/create", "GET /v1/convai/conversation/token",
			]);
			assert.ok(calls.every((c) => c.key === "xi-test"));
			const agentBody = calls[1]!.body;
			assert.deepEqual(agentBody.conversation_config.agent.prompt.tool_ids, ["tool_1"]);
			assert.equal(agentBody.conversation_config.conversation.max_duration_seconds, 600);
			assert.equal(agentBody.platform_settings.overrides.conversation_config_override.agent.prompt.prompt, true);
			assert.equal(new URL(calls[2]!.url).searchParams.get("agent_id"), "agent_1");

			calls.length = 0;
			await server.startVoiceSession({ limit: 3 }, { fetcher: xiFetch });
			assert.deepEqual(calls.map((c) => new URL(c.url).pathname), ["/v1/convai/conversation/token"], "agent is reused, not re-created");
		} finally {
			delete process.env.ELEVENLABS_API_KEY;
		}
	});
});
