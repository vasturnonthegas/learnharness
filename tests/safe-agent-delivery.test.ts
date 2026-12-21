/**
 * Safe Agent Delivery study track: curriculum invariants, Pele Mermaid rendering,
 * reversible config, rubric matching, hybrid progress merge, server integration
 * (isolation from listSets/deleteSet, scoped queues, teacherPrompt, recordedVerdicts,
 * grading modes with 503 hybrid fallback), and sample 3-lane CI/CD repo checks.
 *
 * Uses a scratch data dir, closed network, and faked model fetchers: $0 spend.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { renderMermaid } from "../components/mermaid-render.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sad-"));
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

const core = await import("../src/core/index.ts");
const quizServer = await import("../src/server/quiz.ts");
const teacherServer = await import("../src/server/teacher.ts");
const storage = await import("../components/study-track-storage.ts");

const T0 = Date.UTC(2026, 11, 20, 12);
const DAY = 86_400_000;

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T | Promise<T>): Promise<T> {
	const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
	for (const [k, v] of Object.entries(vars)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	try {
		return await fn();
	} finally {
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
}

function fakeFireworks(replies: unknown[], log: unknown[] = []) {
	return async (url: string | URL | Request, init?: RequestInit) => {
		assert.equal(String(url), "https://api.fireworks.ai/inference/v1/chat/completions");
		log.push(JSON.parse(String(init?.body)));
		const next = replies.shift();
		if (next === undefined) throw new Error("unexpected extra model call");
		return Response.json({ choices: [{ message: next }], usage: { prompt_tokens: 50, completion_tokens: 20 } });
	};
}

// ─── Curriculum & diagrams ──────────────────────────────────────────────────

describe("safe agent delivery — curriculum & diagrams", () => {
	const track = core.SAFE_AGENT_DELIVERY_TRACK;

	it("ships all 9 ordered modules with Capstone flagged on module 9 and 54 open-ended questions", () => {
		assert.equal(track.id, "safe-agent-delivery");
		assert.equal(track.modules.length, 9);
		assert.deepEqual(track.modules.map((m) => m.number), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
		const ids = new Set<string>();
		let totalItems = 0;
		for (const mod of track.modules) {
			assert.ok(quizServer.isSetId(mod.id), `invalid set id: ${mod.id}`);
			assert.ok(!ids.has(mod.id), `duplicate module id: ${mod.id}`);
			ids.add(mod.id);
			assert.equal(Boolean(mod.isCapstone), mod.number === 9, `${mod.id} capstone flag`);
			assert.equal(mod.items.length, 6, `${mod.id} should have 6 questions`);
			const words = mod.spokenScript.trim().split(/\s+/).length;
			assert.ok(words >= 480 && words <= 680, `${mod.id} spokenScript words=${words}`);
			assert.ok(!/[#*_`]/.test(mod.spokenScript), `${mod.id} spokenScript contains markdown chars`);
			assert.ok(!/https?:\/\//.test(mod.spokenScript), `${mod.id} spokenScript contains raw URL`);
			assert.ok(mod.citations.length >= 3, `${mod.id} should cite >=3 sources`);
			for (const c of mod.citations) {
				assert.equal(typeof c.verified, "boolean");
				assert.ok(c.label.trim() && c.source.trim());
			}
			for (const item of mod.items) {
				assert.ok(!/which of the following|\ba\)\s|\bb\)\s/i.test(item.question), `MC phrasing in ${item.id}`);
				assert.ok(item.rubricPoints.length >= 3, `${item.id} needs >=3 rubric points`);
				assert.ok(item.rubricPoints.some((p) => p.required), `${item.id} needs >=1 required point`);
				totalItems++;
			}
		}
		assert.equal(totalItems, 54);
	});

	it("renders all 9 module Mermaid diagrams cleanly via Pele with zero $$ tokens", () => {
		for (const mod of track.modules) {
			assert.ok(!mod.diagram.mermaid.includes("$$"), `${mod.id} diagram must not contain $$`);
			const rendered = renderMermaid(mod.diagram.mermaid, undefined, mod.id);
			assert.equal(rendered.error, null, `${mod.id} Mermaid failed: ${rendered.error}`);
			assert.ok(rendered.svg.includes("<svg"), `${mod.id} SVG missing`);
		}
	});

	it("every module referenceFilePath resolves inside track.referenceFiles and matches disk byte-for-byte", () => {
		const repoRoot = path.resolve(import.meta.dirname, "..", "examples", "safe-agent-delivery-cicd");
		const byPath = new Map(track.referenceFiles.map((f) => [f.path, f]));
		assert.equal(track.referenceFiles.length, 10);
		for (const ref of track.referenceFiles) {
			const diskPath = path.join(repoRoot, ref.path);
			assert.ok(fs.existsSync(diskPath), `missing disk file: ${ref.path}`);
			assert.equal(fs.readFileSync(diskPath, "utf-8"), ref.content, `drift in sample-repo.ts for ${ref.path}`);
		}
		for (const mod of track.modules) {
			for (const p of mod.referenceFilePaths) {
				assert.ok(byPath.has(p), `${mod.id} references unknown file ${p}`);
			}
		}
	});

	it("passes self-grade as correct on all 54 reference answers and handles spoken paraphrases", () => {
		for (const mod of track.modules) {
			for (const item of mod.items) {
				const res = core.evaluateRubricKeyPoints(item, item.answer);
				assert.equal(res.suggestedVerdict, "correct", `${item.id} failed self-grade (missing ${res.missingPointIds.join(",")})`);
				assert.equal(res.requiredMissingIds.length, 0);
			}
		}
		// Hyphenated and spelled-out transcripts from Lens 2 review regressions:
		const m1q2 = track.modules[0]!.items[1]!;
		assert.equal(
			core.evaluateRubricKeyPoints(m1q2, "Route by Sarbanes-Oxley scope, how easy it is to undo, customer blast radius, and data sensitivity.").suggestedVerdict,
			"correct",
		);
		const m3q3 = track.modules[2]!.items[2]!;
		assert.equal(
			core.evaluateRubricKeyPoints(m3q3, "Use a 5% single-state canary and watch quote latency and premium variance because it can return 200 OK while silently mispricing.").suggestedVerdict,
			"correct",
		);
		const m9q3 = track.modules[8]!.items[2]!;
		assert.equal(
			core.evaluateRubricKeyPoints(m9q3, "Give the agent least-privilege scoped identity, wrap changes in a feature flag, roll out a 5% single-state canary, and enforce rate and diff caps.").suggestedVerdict,
			"correct",
		);
	});
});

// ─── Config, rubric, and progress merge ─────────────────────────────────────

describe("safe agent delivery — config, rubric scoring, and progress merge", () => {
	it("resolves reversible config defaults, overrides, and invalid fallbacks", () => {
		assert.deepEqual(core.resolveTrackConfig({}), core.DEFAULT_TRACK_CONFIG);
		assert.deepEqual(
			core.resolveTrackConfig({
				LH_TRACK_LESSON_FORMAT: "script-lab",
				LH_TRACK_GRADING_MODE: "keypoint",
				LH_TRACK_PROGRESS_STORE: "local",
				LH_TRACK_SAMPLE_REPO: "0",
			}),
			{ lessonFormat: "script-lab", gradingMode: "keypoint", progressStore: "local", includeSampleRepo: false },
		);
		assert.deepEqual(
			core.resolveTrackConfig({
				LH_TRACK_LESSON_FORMAT: "invalid",
				LH_TRACK_GRADING_MODE: "BOGUS",
				LH_TRACK_PROGRESS_STORE: "nope",
				LH_TRACK_SAMPLE_REPO: "maybe",
			}),
			core.DEFAULT_TRACK_CONFIG,
		);
	});

	it("caps deterministic verdict below correct when a required rubric point is missing", () => {
		const item = {
			question: "How do you isolate an agent?",
			answer: "Use a microVM, default-deny egress, and brokered tokens.",
			explanation: "Defense in depth stops exfiltration.",
			rubricPoints: [
				{ id: "p1", label: "MicroVM isolation", keywords: ["microvm"], required: true },
				{ id: "p2", label: "Default-deny egress", keywords: ["egress"], required: false },
				{ id: "p3", label: "Brokered tokens", keywords: ["broker"], required: false },
				{ id: "p4", label: "Ephemeral disk", keywords: ["ephemeral"], required: false },
			],
		};
		// Matches 3 of 4 (75%) but misses required p1 -> must NOT be "correct"!
		const missingReq = core.evaluateRubricKeyPoints(item, "Use default-deny egress, a token broker, and ephemeral storage.");
		assert.equal(missingReq.coverageRatio, 0.75);
		assert.deepEqual(missingReq.requiredMissingIds, ["p1"]);
		assert.equal(missingReq.suggestedVerdict, "partial");
		assert.equal(core.evaluateRubricKeyPoints(item, "I don't know").suggestedVerdict, "wrong");
		assert.equal(core.evaluateRubricKeyPoints(item, "").coverageRatio, 0);

		const hybrid = core.combineHybridVerdict({ verdict: "correct", feedback: "Great synthesis." }, missingReq);
		assert.equal(hybrid.verdict, "correct");
		assert.deepEqual(hybrid.missingPointIds, ["p1"]);
	});

	it("merges server and local progress safely (newest wins, history dedupe, ignores prototype keys)", () => {
		const baseSched = (due: number, last_review: number) => ({
			due, stability: 1, difficulty: 5, elapsed_days: 0, scheduled_days: 1, reps: 1, lapses: 0, learning_steps: 0, state: 2, last_review,
		});
		const server = {
			version: 1 as const,
			items: {
				"sad-01-three-lane-cicd#1": {
					schedule: baseSched(T0 + DAY, T0 + 1000),
					history: [{ at: T0 + 1000, verdict: "partial" as const }],
				},
			},
		};
		const local = JSON.parse(`{
			"version": 1,
			"modules": {
				"sad-01-three-lane-cicd": { "lessonCompletedAt": ${T0 + 500} },
				"__proto__": { "lessonCompletedAt": 999 }
			},
			"items": {
				"__proto__": { "schedule": { "due": 1 }, "history": [] },
				"constructor": { "schedule": { "due": 1 }, "history": [] },
				"sad-01-three-lane-cicd#1": {
					"schedule": ${JSON.stringify(baseSched(T0 + 3 * DAY, T0 + 2000))},
					"history": [
						{ "at": ${T0 + 1000}, "verdict": "partial" },
						{ "at": ${T0 + 2000}, "verdict": "correct" }
					]
				}
			}
		}`);
		const merged = core.mergeProgressRecords(server, local);
		assert.equal(Object.hasOwn(merged.items, "__proto__"), false);
		assert.equal(Object.hasOwn(merged.items, "constructor"), false);
		assert.equal(Object.hasOwn(merged.modules, "__proto__"), false);
		const item = merged.items["sad-01-three-lane-cicd#1"]!;
		assert.equal(item.schedule.last_review, T0 + 2000, "newer local schedule wins");
		assert.equal(item.history.length, 2, "duplicate history entries deduped");
		const summary = core.summarizeStudyTrack(core.SAFE_AGENT_DELIVERY_TRACK, merged, T0 + 2500, (s, now) => s.due <= now);
		assert.equal(summary.lessonsCompleted, 1);
		assert.equal(summary.masteredTotal, 1);
		assert.equal(summary.modules[0]!.latestVerdicts["sad-01-three-lane-cicd#1"], "correct");
	});
});

// ─── Server integration ─────────────────────────────────────────────────────

describe("safe agent delivery — server isolation, grading modes, and stateless teacher turns", () => {
	it("resolves track modules in readSet without polluting listSets or allowing deleteSet", () => {
		assert.equal(quizServer.listSets().length, 0);
		const m1 = quizServer.readSet("sad-01-three-lane-cicd");
		assert.ok(m1);
		assert.equal(m1.items.length, 6);
		assert.equal(quizServer.deleteSet("sad-01-three-lane-cicd"), false);
		assert.equal(quizServer.listSets().length, 0);
	});

	it("scopes quizSession strictly to the selected track module without cross-set review leakage", () => {
		// Create a separate user set with a due review item.
		const setsDir = path.join(scratch, "data", "quiz", "sets");
		fs.mkdirSync(setsDir, { recursive: true });
		fs.writeFileSync(path.join(setsDir, "user-other-set.json"), JSON.stringify({
			id: "user-other-set",
			sourceId: "text",
			title: "Other Notes",
			createdAt: 1,
			items: [{ id: "user-other-set#1", question: "Unrelated question?", answer: "Unrelated.", explanation: "" }],
		}));
		quizServer.recordAnswer("user-other-set#1", "wrong", "miss", T0 - DAY);
		const session = quizServer.quizSession({ setId: "sad-09-capstone-policy-admin", limit: 6, now: T0 });
		assert.equal(session.queue.length, 6);
		assert.ok(session.queue.every((q) => q.setId === "sad-09-capstone-policy-admin"));
		assert.equal(session.topic, "Module 9: Capstone: Policy-Admin Config Agent");
		const overview = quizServer.quizOverview(T0);
		assert.equal(overview.tracks?.length, 1);
		assert.equal(overview.tracks?.[0]?.moduleCount, 9);
		assert.equal(overview.trackConfig?.gradingMode, "hybrid");
	});

	it("emits Key points in teacherPrompt only for items with rubricPoints", () => {
		const plain = [{ id: "x#1", setId: "x", kind: "new" as const, question: "Q?", answer: "A.", explanation: "Why." }];
		assert.ok(!core.teacherPrompt(plain, "Topic", { canEndSession: true }).includes("Key points:"));
		const mod = core.SAFE_AGENT_DELIVERY_TRACK.modules[0]!;
		const queued = mod.items.slice(0, 1).map((i) => ({ ...i, setId: mod.id, kind: "new" as const }));
		assert.ok(core.teacherPrompt(queued, mod.title, { canEndSession: true }).includes("Key points:"));
	});

	it("obeys keypoint, hybrid (503 fallback), and llm-rubric grading modes", async () => {
		const itemId = "sad-01-three-lane-cicd#2";
		const answer = core.SAFE_AGENT_DELIVERY_TRACK.modules[0]!.items[1]!.answer;
		const noModel = async () => { throw new Error("must not call model"); };

		// keypoint mode: zero LLM calls
		await withEnv({ LH_TRACK_GRADING_MODE: "keypoint" }, async () => {
			const res = await quizServer.gradeAndRecord(itemId, answer, { modelFetcher: noModel, now: () => T0 });
			assert.equal(res.verdict, "correct");
			assert.equal(res.rubric?.gradingMode, "keypoint");
			assert.equal(res.rubric?.coverageRatio, 1);
		});

		// hybrid mode without API key: graceful 503 fallback to deterministic rubric
		await withEnv({ LH_TRACK_GRADING_MODE: "hybrid", FIREWORKS_API_KEY: undefined, GEMINI_API_KEY: undefined }, async () => {
			const res = await quizServer.gradeAndRecord(itemId, answer, { modelFetcher: noModel, now: () => T0 + 1000 });
			assert.equal(res.verdict, "correct");
			assert.equal(res.rubric?.gradingMode, "hybrid");
		});

		// llm-rubric mode without API key: throws 503 honestly
		await withEnv({ LH_TRACK_GRADING_MODE: "llm-rubric", FIREWORKS_API_KEY: undefined, GEMINI_API_KEY: undefined }, async () => {
			await assert.rejects(
				quizServer.gradeAndRecord(itemId, answer, { modelFetcher: noModel, now: () => T0 + 2000 }),
				(err: unknown) => err instanceof quizServer.QuizModelError && err.status === 503,
			);
		});
	});

	it("validates recordedVerdicts, prevents double-recording across stateless turns, and attaches rubricMatch", async () => {
		const parsed = teacherServer.parseTeacherTurnRequest(JSON.parse(`{
			"startedAt": ${T0},
			"queue": ["sad-01-three-lane-cicd#1", "sad-01-three-lane-cicd#2"],
			"topic": "Module 1",
			"history": [],
			"text": "My answer",
			"recordedVerdicts": { "sad-01-three-lane-cicd#1": "correct", "__proto__": "wrong" }
		}`));
		assert.ok(parsed);
		assert.equal(Object.hasOwn(parsed.recordedVerdicts ?? {}, "__proto__"), false);
		assert.equal(parsed.recordedVerdicts?.["sad-01-three-lane-cicd#1"], "correct");
		assert.equal(teacherServer.parseTeacherTurnRequest({
			startedAt: T0, queue: ["a#1"], topic: "t", history: [], text: "hi", recordedVerdicts: { "a#1": "bogus" },
		}), null);

		const log: unknown[] = [];
		const mod1 = core.SAFE_AGENT_DELIVERY_TRACK.modules[0]!;
		const res = await teacherServer.teacherTurn({
			startedAt: T0 + 5000,
			queue: [mod1.items[0]!.id, mod1.items[2]!.id],
			topic: "Module 1: 3-Lane CI/CD Pipelines",
			history: [],
			text: mod1.items[2]!.answer,
			recordedVerdicts: { [mod1.items[0]!.id]: "correct" },
		}, {
			now: () => T0 + 6000,
			modelFetcher: fakeFireworks([
				{
					role: "assistant",
					content: null,
					tool_calls: [{ id: "tc1", type: "function", function: { name: "record_answer", arguments: JSON.stringify({ item_id: mod1.items[2]!.id, verdict: "correct" }) } }],
				},
				{ role: "assistant", content: "Spot on. Let's wrap up.", tool_calls: [{ id: "tc2", type: "function", function: { name: "end_session", arguments: "{}" } }] },
				{ role: "assistant", content: "Great job defending fail-escalation." },
			], log),
		});
		assert.equal(res.recorded.length, 1);
		assert.equal(res.recorded[0]!.itemId, mod1.items[2]!.id);
		assert.equal(res.recorded[0]!.rubricMatch?.coverageRatio, 1);
		assert.equal(res.ended, true);
		assert.equal(res.complete, true);
		const sysPrompt = (log[0] as { messages: { content: string }[] }).messages[0]!.content;
		assert.ok(sysPrompt.includes(`- ${mod1.items[0]!.id}: recorded as correct`));

		// Calling runTeacherTool again with knownStatus must refuse duplicate write.
		const dup = teacherServer.runTeacherTool({
			startedAt: T0 + 99_000,
			queue: [mod1.items[0]!.id],
			name: "record_answer",
			args: { item_id: mod1.items[0]!.id, verdict: "wrong" },
			knownStatus: { [mod1.items[0]!.id]: "correct" },
		});
		assert.equal(dup.ok, true);
		assert.match(dup.message, /already recorded as correct/);
		assert.equal(dup.recorded, undefined);
	});
});

// ─── Sample 3-lane repo scripts ─────────────────────────────────────────────

describe("safe agent delivery — generate-sox-evidence.mjs", () => {
	const script = path.resolve(import.meta.dirname, "..", "examples", "safe-agent-delivery-cicd", "scripts", "generate-sox-evidence.mjs");
	const baseArgs = [
		"--lane", "lane2-hitl",
		"--change-id", "CHG-100",
		"--actor-agent", "policy-config-agent",
		"--approver-human", "reviewer-alice",
		"--commit-sha", "abc1234",
		"--eval-score", "0.96",
		"--kill-switch-status", "clear",
		"--risk-tier", "regulated-rating",
	];

	it("emits valid SHA-256 JSON on valid inputs and rejects SoD/placeholder/NaN/kill-switch violations", () => {
		const ok = spawnSync(process.execPath, [script, ...baseArgs], { encoding: "utf-8" });
		assert.equal(ok.status, 0, ok.stderr);
		const parsed = JSON.parse(ok.stdout);
		assert.equal(parsed.identities.segregationOfDutiesVerified, true);
		assert.equal(parsed.integrity.algorithm, "SHA-256");
		assert.match(parsed.integrity.digest, /^[0-9a-f]{64}$/);

		const withFlag = (flag: string, value: string) => {
			const copy = [...baseArgs];
			const idx = copy.indexOf(flag);
			assert.ok(idx >= 0, `flag missing: ${flag}`);
			copy[idx + 1] = value;
			return copy;
		};

		const selfApprove = spawnSync(process.execPath, [script, ...withFlag("--approver-human", "Policy-Config-Agent")], { encoding: "utf-8" });
		assert.equal(selfApprove.status, 2);

		const placeholder = spawnSync(process.execPath, [script, ...withFlag("--approver-human", "pending-required-reviewer")], { encoding: "utf-8" });
		assert.equal(placeholder.status, 2);

		const nanScore = spawnSync(process.execPath, [script, ...withFlag("--eval-score", "not-a-number")], { encoding: "utf-8" });
		assert.equal(nanScore.status, 1);

		const tripped = spawnSync(process.execPath, [script, ...withFlag("--kill-switch-status", "tripped")], { encoding: "utf-8" });
		assert.equal(tripped.status, 2);

		// SEC-05: invisible zero-width chars and NFC/NFD homoglyph equivalence must be rejected.
		const zwsp = spawnSync(process.execPath, [script, ...withFlag("--approver-human", "policy-config-agent\u200b")], { encoding: "utf-8" });
		assert.equal(zwsp.status, 2);
		const zwspPending = spawnSync(process.execPath, [script, ...withFlag("--approver-human", "\u200bpending-human")], { encoding: "utf-8" });
		assert.equal(zwspPending.status, 2);
		const nfdArgs = withFlag("--actor-agent", "jos\u00e9");
		nfdArgs[nfdArgs.indexOf("--approver-human") + 1] = "JOSE\u0301";
		const nfdDup = spawnSync(process.execPath, [script, ...nfdArgs], { encoding: "utf-8" });
		assert.equal(nfdDup.status, 2);
		const zwspKs = spawnSync(process.execPath, [script, ...withFlag("--kill-switch-status", "clear\u200b")], { encoding: "utf-8" });
		assert.equal(zwspKs.status, 2);
	});
});

// ─── Battle-test regression suite (all 15 confirmed fixes) ──────────────────

describe("safe agent delivery — battle-test regressions", () => {

	it("enforces word boundaries on multi-word rubric phrases and matches joined-hyphen compounds", () => {
		const m1q1 = core.SAFE_AGENT_DELIVERY_TRACK.modules[0]!.items[0]!;
		const bogus = core.evaluateRubricKeyPoints(m1q1, "Allow risky changes with individual control and superhuman in the loopholes.");
		assert.equal(bogus.matchedPointIds.length, 0, `unexpected match: ${bogus.matchedPointIds.join(",")}`);
		assert.equal(bogus.suggestedVerdict, "wrong");

		const m4q5 = core.SAFE_AGENT_DELIVERY_TRACK.modules[3]!.items[4]!;
		const rearm = core.evaluateRubricKeyPoints(m4q5, "Practice a re-arm procedure in drills.");
		assert.ok(rearm.matchedPointIds.includes("p4-rehearse-rearm"), "re-arm must match rearm");

		const m2q1 = core.SAFE_AGENT_DELIVERY_TRACK.modules[1]!.items[0]!;
		const microvm = core.evaluateRubricKeyPoints(m2q1, "Use a micro-VM boundary.");
		assert.ok(microvm.matchedPointIds.includes("dedicated-boundary"), `expected dedicated-boundary, got ${microvm.matchedPointIds.join(",")}`);
	});

	it("handles curly apostrophe and digit-only answers in obviousMiss", () => {
		assert.equal(core.obviousMiss("I don\u2019t know"), true);
		assert.equal(core.obviousMiss("don\u2019t remember"), true);
		assert.equal(core.obviousMiss("40"), false);
	});

	it("dedupes, sorts, caps single-sided history at 20, preserves response text, and handles null/missing history", () => {
		const mkSched = (last_review: number) => ({
			due: last_review + DAY, stability: 1, difficulty: 5, elapsed_days: 0, scheduled_days: 1, reps: 1, lapses: 0, learning_steps: 0, state: 2, last_review,
		});
		const server = {
			version: 1 as const,
			items: {
				"s-only#1": {
					schedule: mkSched(T0 + 5000),
					history: Array.from({ length: 25 }, (_, i) => ({ at: T0 + i * 1000, verdict: "correct" as const })),
				},
				"both#1": {
					schedule: mkSched(T0 + 5000),
					history: [{ at: T0 + 1000, verdict: "correct" as const }],
				},
				"stale-sched#1": {
					schedule: mkSched(T0 + 5000),
					history: [{ at: T0 + 1000, verdict: "correct" as const }],
				},
			},
		};
		const local = {
			version: 1 as const,
			modules: {},
			items: {
				"both#1": {
					schedule: mkSched(T0 + 5000),
					history: [{ at: T0 + 1000, verdict: "correct" as const, response: "MicroVM with egress deny" }],
				},
				"stale-sched#1": {
					schedule: mkSched(T0 + 1000),
					history: [{ at: T0 + 9000, verdict: "partial" as const }],
				},
				"null-hist#1": {
					schedule: mkSched(T0),
					history: [null as never, undefined as never],
				},
			},
		};
		const merged = core.mergeProgressRecords(server, local as never);
		assert.equal(merged.items["s-only#1"]!.history.length, 20);
		assert.equal(merged.items["s-only#1"]!.history.at(-1)!.at, T0 + 24_000);
		assert.equal(merged.items["both#1"]!.history[0]!.response, "MicroVM with egress deny");
		assert.equal(merged.items["stale-sched#1"]!.schedule.last_review, T0 + 5000);
		assert.equal(merged.items["null-hist#1"]!.history.length, 0);

		const reversed = core.mergeProgressRecords(
			{ version: 1, items: { "both#1": local.items["both#1"] } },
			{ version: 1, modules: {}, items: { "both#1": server.items["both#1"] } },
		);
		assert.equal(reversed.items["both#1"]!.history[0]!.response, "MicroVM with egress deny");
	});

	it("prevents disk files from shadowing built-in modules or letting deleteSet wipe progress, and rejects array items in progress.json", () => {
		const modId = "sad-01-three-lane-cicd";
		const setsDir = path.join(scratch, "data", "quiz", "sets");
		const rogueFile = path.join(setsDir, `${modId}.json`);
		fs.mkdirSync(setsDir, { recursive: true });
		fs.writeFileSync(rogueFile, JSON.stringify({
			id: modId, sourceId: "tampered", title: "Rogue", createdAt: 1,
			items: [{ id: `${modId}#1`, question: "Evil?", answer: "Evil.", explanation: "" }],
		}));
		try {
			assert.equal(quizServer.readSet(modId)?.sourceId, "track:safe-agent-delivery");
			assert.equal(quizServer.listSets().some((s) => s.id === modId), false);
			assert.equal(quizServer.deleteSet(modId), false);
			assert.ok(fs.existsSync(rogueFile), "built-in deleteSet must never delete disk file");
		} finally {
			fs.rmSync(rogueFile, { force: true });
		}

		const progressFile = path.join(scratch, "data", "quiz", "progress.json");
		const backup = fs.readFileSync(progressFile, "utf-8");
		fs.writeFileSync(progressFile, JSON.stringify({ version: 1, items: [] }));
		try {
			assert.throws(() => quizServer.readProgress(), quizServer.QuizStorageError);
		} finally {
			fs.writeFileSync(progressFile, backup);
		}
	});

	it("validates header-safe keys in quizModel/callJsonModel and maps fetch errors to 504/redacted 502", async () => {
		assert.equal(quizServer.quizModel({}, () => "   \t\n  "), null);
		assert.equal(quizServer.quizModel({}, () => "bad\nkey"), null);

		const SECRET = "fw-secret-XYZ-987654321";
		await withEnv({ FIREWORKS_API_KEY: SECRET, GEMINI_API_KEY: undefined }, async () => {
			await assert.rejects(
				quizServer.callJsonModel({ system: "s", user: "u" }, {
					fetcher: async () => { throw Object.assign(new Error("aborted"), { name: "TimeoutError" }); },
				}),
				(err: unknown) => err instanceof quizServer.QuizModelError && err.status === 504,
			);
			await assert.rejects(
				quizServer.callJsonModel({ system: "s", user: "u" }, {
					fetcher: async () => { throw new Error(`net fail using ${SECRET}`); },
				}),
				(err: unknown) => err instanceof quizServer.QuizModelError && err.status === 502 && !err.message.includes(SECRET) && err.message.includes("[redacted]"),
			);
		});
	});

	it("handles storage-storage sort/dedupe, setItem failure, and idempotent local verdicts", () => {
		const map = new Map<string, string>();
		const prevWin = (globalThis as { window?: unknown }).window;
		(globalThis as { window?: unknown }).window = {
			localStorage: {
				getItem: (k: string) => map.get(k) ?? null,
				setItem: (k: string, v: string) => { map.set(k, v); },
				removeItem: (k: string) => { map.delete(k); },
			},
		};
		try {
			const unsorted = {
				version: 1,
				modules: {},
				items: {
					"sad-01-three-lane-cicd#1": {
						schedule: { due: T0 + DAY, stability: 1, difficulty: 5, elapsed_days: 0, scheduled_days: 1, reps: 1, lapses: 0, learning_steps: 0, state: 2, last_review: T0 },
						history: [
							...Array.from({ length: 24 }, (_, i) => ({ at: T0 + i * 1000, verdict: "partial" as const })),
							{ at: T0 + 99_000, verdict: "correct" as const },
							{ at: T0 + 1000, verdict: "wrong" as const },
						],
					},
				},
			};
			const imported = storage.importTrackProgressJson(JSON.stringify(unsorted));
			assert.ok(imported);
			const hist = imported.items["sad-01-three-lane-cicd#1"]!.history;
			assert.equal(hist.length, 20);
			assert.equal(hist.at(-1)!.at, T0 + 99_000);

			storage.clearLocalTrackProgress();
			const first = storage.recordLocalItemVerdict("sad-02-sandboxing#1", "wrong", T0 + 60_000, 0, 1, "nope", T0);
			const second = storage.recordLocalItemVerdict("sad-02-sandboxing#1", "wrong", T0 + 60_000, 0, 1, "nope", T0);
			assert.equal(first.items["sad-02-sandboxing#1"]!.history.length, 1);
			assert.equal(second.items["sad-02-sandboxing#1"]!.history.length, 1);
			assert.equal(second.items["sad-02-sandboxing#1"]!.schedule.lapses, 1);

			// Throwing setItem must make importTrackProgressJson return null.
			(globalThis as { window?: unknown }).window = {
				localStorage: {
					getItem: () => null,
					setItem: () => { throw new Error("quota"); },
					removeItem: () => {},
				},
			};
			assert.equal(storage.importTrackProgressJson(JSON.stringify(unsorted)), null);
		} finally {
			if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
			else (globalThis as { window?: unknown }).window = prevWin;
		}
	});
});
