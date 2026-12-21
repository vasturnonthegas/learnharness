# Safe Agent Delivery Study Track — Decisions Log

Recorded autonomously on branch `feat/safe-agent-delivery-track` (2026-12-20) so Taj can review, confirm, or overrule any choice in the morning. Every choice below sits behind a small reversible config switch in [`src/core/track-config.ts`](src/core/track-config.ts).

## Section 7 Decisions

### 1. Lesson Format — **Picked: `script + diagram`**
- **Setting:** `lessonFormat: "script-diagram"`
- **Reversible switch:** `LH_TRACK_LESSON_FORMAT=script-only|script-diagram|script-lab` (also switchable directly inside the Track Overview UI without rebuilding).
- **Why:** Taj learns best by hearing/talking ideas through, and enterprise CI/CD pipelines (3-lane routing, egress sandboxing, OIDC gates, SOX evidence chains) are far easier to hold in mind when paired with a concise architecture diagram and an insurance-grounded worked example. Each module also authors a small hands-on mini-lab so flipping to `script-lab` turns labs on immediately with zero extra content work.

### 2. Grading Method — **Picked: `both` (`hybrid`: LLM rubric + deterministic key-point matching)**
- **Setting:** `gradingMode: "hybrid"`
- **Reversible switch:** `LH_TRACK_GRADING_MODE=llm-rubric|keypoint|hybrid`
- **Why:** Open-ended spoken answers need LLM judgment to fairly handle paraphrases, half-finished sentences, and speech-recognition slips. Adding deterministic rubric key-point matching alongside it gives two immediate wins: (a) the learner sees concrete matched/missing key points under each graded question, and (b) grading degrades cleanly to a $0 deterministic rubric scorer whenever `gradingMode=keypoint` or no API key is configured.

### 3. Progress Storage — **Picked: `hybrid` (`localStorage` + existing server FSRS store)**
- **Setting:** `progressStore: "hybrid"`
- **Reversible switch:** `LH_TRACK_PROGRESS_STORE=local|server|hybrid`
- **Why:** Vercel Preview currently has no `BLOB_READ_WRITE_TOKEN` (the Blob store is suspended per `PLAN.md` D4), and serverless Lambdas do not share ephemeral `/tmp` directories across invocations. Mirroring progress into `localStorage` (`lh.study-track.progress.v1`) guarantees progress survives page reloads on Preview today, while writing through to the existing server FSRS store (`data/quiz/progress.json`) preserves full compatibility locally and once D4 cloud storage is resolved. `teacher-driver-builtin.ts` also passes optional `recordedVerdicts` on subsequent turns so stateless serverless Lambdas never lose already-recorded verdicts mid-session.

### 4. Sample 3-Lane GitHub Actions Repo — **Picked: `yes` (bundled in-repo)**
- **Setting:** `includeSampleRepo: true`
- **Location:** [`examples/safe-agent-delivery-cicd/`](examples/safe-agent-delivery-cicd/) (mirrored as browser-safe data in [`src/core/tracks/safe-agent-delivery/sample-repo.ts`](src/core/tracks/safe-agent-delivery/sample-repo.ts) for in-app browsing on Modules 1, 6, 7, 8, and 9).
- **Reversible switch:** `LH_TRACK_SAMPLE_REPO=0|1`
- **Why:** Having a real, readable set of 3-lane workflows (`lane1-agentic.yml`, `lane2-hitl.yml`, `lane3-ai-assisted.yml`), a kill-switch gate, an evals gate, `CODEOWNERS`, `lane-router.json`, and a plain-Node SHA-256 SOX evidence generator makes abstract governance concepts concrete. Bundling it in-repo keeps everything self-contained with zero extra GitHub repos or outward actions; Taj can lift the folder into a standalone repo later if desired.

## Other Reversible Defaults

| Choice | Default | Switch / Location | Rationale |
|---|---|---|---|
| Route placement | Inside `/quiz` (`?track=safe-agent-delivery&module=01`) | `components/quiz-teacher.tsx` | Reuses existing `proxy.ts` auth matcher (`"/quiz"`), navigation, and session components without inventing a parallel route tree. |
| Voice teacher stack | Reused Inkling 2 Mini built-in teacher (`browser speech + Fireworks`) | `LH_TEACHER_MODEL`, `LH_TEACHER_PROVIDER` | Follows `feat/inkling-teacher-claude` directly; zero second voice stack, ~$0.01/session. |
| Built-in set isolation | `readSet()` resolves track modules; `listSets()` stays user-sets-only | `src/server/quiz.ts` | Keeps existing `tests/quiz.test.ts` expectations intact and stops built-in modules from polluting user set deletion or cross-set HF Daily queues. |
| Queue scoping | Selecting a track module scopes its queue strictly to that module | `src/server/quiz.ts` | Avoids the rough edge noted in `PLAN.md` §11 where due reviews from unrelated sets leak into the opening question. |
| Questions per module | 6 open-ended spoken questions (54 total across 9 modules) | `src/core/tracks/safe-agent-delivery/` | Matches the 5–8 prompt range and fits comfortably inside a single 8–12 min voice session. |
| Regulatory accuracy | `citations[].verified` flag separates published standards from illustrative insurer heuristics | Each module file | Prevents presenting illustrative operational targets (e.g., SLA minutes, canary %) as statutory SOX mandates. |
| Subagent orchestration | Gemini-only (`Gemini Neon`, `Gemini Carbon`, `Gemini Helium`) | Per Taj's explicit ask | Overrides `frontier-orchestrator` / `review-panel` cross-family Claude pairing for this build; strictly zero Claude models used. |
| Bundle hygiene | `example.com` / `example.org` and `<PLACEHOLDER>` tokens in all sample/curriculum strings | Checked by `check_bundle_leaks.py` | Prevents false positives or leaked internal patterns in `.next/static/`. |
