import type { StudyTrackModule } from "../../tracks.ts";

export const module08AgentEvals: StudyTrackModule = {
	id: "sad-08-agent-evals",
	number: 8,
	title: "Agent Evals & Release Gates",
	shortTitle: "Agent Evals",
	summary:
		"Pair offline golden suites with online canary monitoring, calibrate graders honestly, and gate lane promotion on measured evals.",
	estimatedMinutes: 4,
	spokenScript: [
		"Taj, when you walk into a regulated insurance carrier, their engineering team usually already has thousands of unit tests. Those unit tests prove that the code compiles, JSON schemas validate, and endpoints return healthy status codes. With deterministic software, green unit tests carry real weight. With a probabilistic agent, green unit tests alone can give you dangerous false confidence. An endorsement agent can emit syntactically valid policy configuration that passes every compiler and schema check while silently mispricing a multi-state wind deductible, dropping a required statutory cancellation notice, or leaking a restricted underwriting note.",
		"To ship agents safely, you pair offline evaluations before merge with online evaluations after deploy. Offline evals run a replayable golden suite inside continuous integration on every pull request. A strong golden suite combines clean baseline cases, ugly edge cases harvested from past production incidents and state filing rejections, and adversarial prompt-injection inputs designed to trick the agent into bypassing underwriting rules. Online evals test what offline fixtures cannot predict: shifting real-world broker submissions. You start online evaluation in shadow mode, replaying live incoming quotes through the candidate agent alongside legacy rating logic or human underwriters with zero customer impact, then graduate to tightly bounded canary traffic with continuous trace sampling and drift detection.",
		"How you grade those runs matters just as much as the test cases themselves. Always reach for deterministic code-based verifiers first: exact numeric premium bounds, deductible invariants, state form eligibility tables, and strict schema assertions. Where rules cannot be reduced to pure math or code, human subject-matter experts like actuaries and senior underwriters establish ground-truth labels on golden examples. You only bring in a language model as a judge for qualitative traits like renewal-letter clarity after calibrating that judge against human labels and measuring its false positive and false negative rates. Never let an uncalibrated model grade its own release.",
		"Inside your continuous integration regression gate, check two thresholds together: an absolute minimum score floor and a maximum allowed regression delta relative to the current baseline. In our Lane Two human-in-the-loop workflow, for instance, a change must clear at least ninety-five percent overall while regressing no more than one percentage point from baseline, and that measured score gets recorded straight into the tamper-evident SOX evidence manifest. Two traps still catch teams here. The first is Goodhart's law: once engineers or automated prompt optimizers tune directly against a visible golden set, they overfit to those exact examples. Protect yourself with a private held-out evaluation split that nobody sees during prompt tuning. The second trap is non-determinism: a single green run can be a statistical fluke, so regulated insurance checks run repeated trials and require consistent passes across runs rather than one lucky sample.",
		"Finally, wire your evaluation scores directly into lane promotion and automatic demotion. A new agent or upstream model upgrade begins in shadow mode or human-owned Lane Three. It earns promotion into Lane Two canary traffic only after clearing the public golden suite, the private held-out split, and zero-impact shadow parity. And if live canary accuracy dips or actuarial invariant alerts fire in production, the pipeline automatically disables the feature flag and demotes that workflow back to stricter human review before bad quotes ever reach policyholders.",
	].join("\n\n"),
	diagram: {
		title: "Eval-Driven Release Pipeline & Lane Promotion Loop",
		caption:
			"Candidate agent changes must clear deterministic invariants, a private held-out split, dual CI thresholds, and zero-impact shadow mode before canary promotion—with automatic demotion on live drift.",
		mermaid: [
			"flowchart LR",
			'  Candidate["Candidate Change (Agent / Prompt / Model Pin)"] --> Offline["Offline Golden Suite (Deterministic Invariants + Held-Out Split)"]',
			'  Offline --> Gate{"CI Regression Gate (Min Score + Max Delta)"}',
			'  Gate -->|"Fails Floor or Delta"| Block["Block Merge & Fix Regression"]',
			'  Gate -->|"Clears Multi-Trial Gate"| Shadow["Shadow Mode (Live Quotes, Zero Customer Impact)"]',
			'  Shadow --> Canary["Canary Evals (5% Single-State Traffic + Trace Sampling)"]',
			'  Canary -->|"Meets Parity & Invariant Targets"| Promote["Promote Lane (Lane 3 to Lane 2 / Lane 1)"]',
			'  Canary -->|"Accuracy Drop or Drift Alert"| Demote["Auto-Demote Lane & Rollback Feature Flag"]',
		].join("\n"),
	},
	workedExample: {
		title: "Gating a Model Upgrade on a Commercial Property Endorsement Agent",
		scenario:
			"Acme Insurer's platform team evaluates a newer foundation-model snapshot for policy-config-agent, which drafts commercial property endorsement updates under policy-admin/rating/ and policy-admin/forms/. Because these paths sit in SOX ITGC scope under lane-router.json, the upgraded agent remains restricted to Lane 3 and shadow evaluation until empirical evidence justifies Lane 2 canary promotion.",
		steps: [
			"On pull request creation, lane2-hitl.yml calls agent-evals-gate.yml with min_score set to 0.95 and max_regression set to 0.01 against evals/golden-policy-cases.json, running three repeated trials per case alongside deterministic actuarial invariant checks (deductible units, statutory notice clauses, and state rate-cap bounds).",
			"The candidate snapshot scores 0.93 against the 0.95 baseline—a 0.02 drop that trips both min_score (0.95) and max_regression (0.01) and blocks the pull request automatically. Failure diffs reveal that on multi-state coastal wind endorsements, the upgraded model silently overwrote percentage deductibles with flat dollar defaults.",
			"The FDE tightens the endorsement tool schema to require explicit per-state deductible unit enums, adds four multi-state deductible override edge cases to the golden suite, and re-runs CI. The patched candidate scores 0.97 consistently across all repeated golden trials and clears 0.96 on a locked held-out split maintained independently by actuarial reviewers.",
			"Before allowing live Lane 2 writes, the team runs the upgraded agent in shadow mode across 1,200 live incoming broker endorsement requests over five business days, comparing candidate diffs asynchronously against bound underwriter decisions and legacy rating logic with zero customer or billing impact.",
			"Once shadow parity reaches 0.96 with zero statutory invariant violations, the build_evidence job embeds the verified eval_score into a SHA-256 tamper-evident SOX evidence manifest, and actuarial plus Change Advisory Board reviewers approve deployment to the 5% single-state canary at canary.policy.example.com using federated OIDC with a short-lived, claim-scoped token.",
			"Online monitors sample canary traces every fifteen minutes; an automated circuit breaker stays armed to flip the canary feature flag off and demote policy-config-agent back to Lane 3 human-owned review if any deterministic deductible invariant fails or rolling accuracy drops more than 1%.",
		],
		takeaway:
			"Pairing a dual-threshold CI gate (min_score plus max_regression) with an unseen actuarial held-out split and zero-impact shadow replay catches silent pricing regressions pre-merge while making lane promotion and demotion objective, auditable events.",
	},
	miniLab: {
		title: "Design a Four-Layer Eval Scorecard for a Regulated Renewal-Letter Agent",
		objective:
			"Construct an operational four-layer evaluation and lane-promotion scorecard for an insurance renewal-letter drafting agent spanning deterministic statutory invariants, golden and held-out suites, calibrated judge rubrics, and online canary demotion triggers.",
		steps: [
			"Layer 1 — Deterministic Code Invariants (100% Required Pass): Define four plain-code verifiers requiring zero LLM judgment: exact numeric match between letter premium figures and the locked rating payload, mandatory state advance-notice day windows for premium increases, verified Department of Insurance form footer identifiers, and zero leakage of internal underwriting score fields or unmasked policyholder identifiers.",
			"Layer 2 — Offline Golden & Held-Out Suites (CI Gate): Outline a 200-case golden suite covering standard renewals, multi-state deductible adjustments, historical regulatory complaint fixtures, and adversarial broker-comment prompt injections, paired with a separate 100-case private held-out split owned by Underwriting Compliance. Specify min_score (0.95), max_regression (0.01), and a 3-trial all-pass consistency requirement.",
			"Layer 3 — Calibrated Judge Rubric (Qualitative Clarity & Tone): Draft a binary rubric grading policyholder readability and accurate coverage-change explanations. Specify a calibration protocol against 150 letters independently scored by senior underwriters, documenting maximum acceptable false positive and false negative rates before enabling the judge in CI.",
			"Layer 4 — Online Shadow & Canary Signals (Promotion & Demotion): Set the zero-impact shadow parity requirement (for example, 500 live renewal drafts benchmarked against human-issued letters) needed to promote from Lane 3 into a 5% single-state Lane 2 canary, alongside the exact underwriter edit-rate spike or invariant alert that automatically disables the canary flag and demotes the agent back to Lane 3.",
		],
		reflectionPrompt:
			"If three days of rapid prompt tuning push your renewal-letter agent from 0.94 to 0.99 on the public golden suite while its score on Compliance's held-out split drops from 0.94 to 0.89, what failure mode just occurred and how should your release gate respond?",
	},
	referenceFilePaths: [
		".github/workflows/agent-evals-gate.yml",
		"lane-router.json",
		".github/workflows/lane2-hitl.yml",
	],
	citations: [
		{
			label: "NIST AI Risk Management Framework (AI RMF 1.0) — MEASURE Function (MEASURE 1.1, 2.5 & 2.6)",
			source: "National Institute of Standards and Technology, NIST AI 100-1 (2023)",
			url: "https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.100-1.pdf",
			verified: true,
			note: "Defines Test, Evaluation, Verification, and Validation (TEVV) practices across pre-deployment benchmarks and ongoing operational monitoring, including independent expert calibration and reliability validation.",
		},
		{
			label: "OWASP Top 10 for Large Language Model Applications — LLM01 (Prompt Injection) & LLM09 (Misinformation)",
			source: "OWASP GenAI Security Project (2025)",
			url: "https://genai.owasp.org/llm-top-10/",
			verified: true,
			note: "Catalogs adversarial prompt-injection attacks and domain hallucinations that bypass traditional syntax tests and require adversarial golden fixtures plus deterministic output validation.",
		},
		{
			label: "Goodhart's Law & Held-Out Statistical Evaluation Practice",
			source: "Charles Goodhart (1975); Marilyn Strathern (1997); standard ML held-out test split methodology",
			verified: true,
			note: "Establishes that once an evaluation metric becomes a direct optimization target it loses diagnostic validity through overfitting unless verified against an unseen held-out evaluation split.",
		},
		{
			label: "CI Score Floors, Regression Deltas, Shadow Quote Volumes, and Canary Demotion Thresholds",
			source: "LearnHarness Safe Agent Delivery Reference Playbook",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement. Calibrate min_score (0.90–0.97), max_regression (0.00–0.03), shadow quote sample sizes (500–1,200), 5% single-state canary bounds, and 3-trial consistency rules to your carrier's actuarial risk appetite.",
		},
	],
	items: [
		{
			id: "sad-08-agent-evals#1",
			question:
				"Why aren't traditional unit tests and JSON schema checks enough on their own to gate a policy-administration agent release?",
			answer:
				"Unit tests only prove deterministic code compiles and outputs valid structure, whereas a probabilistic agent can return schema-valid JSON that silently misprices an endorsement deductible, drops a mandatory statutory notice clause, or leaks restricted underwriting data.",
			explanation:
				"Traditional unit tests verify code mechanics—types, routes, and parser contracts—assuming fixed deterministic logic. Because language-model agents generate outputs probabilistically, domain-level semantic bugs like wrong multi-state deductibles or missing regulatory disclosures pass syntax checks unless evaluations verify business meaning and actuarial invariants.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "p1-syntax-only",
					label: "Unit tests and schema checks only prove code compiles and structural format is valid",
					keywords: [
						"compile",
						"syntax",
						"schema",
						"structure",
						"format",
						"mechanic",
						"deterministic",
						"valid payload",
						"type",
						"parse",
						"unit test",
					],
					required: true,
				},
				{
					id: "p2-probabilistic-agent",
					label: "Agent outputs are probabilistic and can drift semantically even when code mechanics pass",
					keywords: ["probabilistic", "semantic", "hallucinat", "nondeterministic", "model", "behavior"],
					required: false,
				},
				{
					id: "p3-silent-domain-error",
					label: "Valid payloads can still silently misprice endorsements, omit statutory clauses, or leak restricted fields",
					keywords: ["mispric", "deductible", "statutory", "clause", "leak", "underwriting"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Explains that unit and schema tests only check structural mechanics while probabilistic agents can emit schema-valid payloads containing silent pricing, statutory, or data-leakage errors.",
				partial:
					"Notes that AI outputs vary unpredictably, without contrasting structural syntax checks against silent domain-level insurance failures.",
				wrong:
					"Assumes passing unit tests and JSON schema validation guarantee accurate policy pricing and regulatory compliance.",
			},
		},
		{
			id: "sad-08-agent-evals#2",
			question:
				"How do offline golden evaluations and online shadow or canary evaluations complement each other when shipping an insurance agent?",
			answer:
				"Offline golden suites replay curated edge cases, past incidents, and prompt-injection tests deterministically in CI before merge. Online shadow mode and bounded canaries then test real broker quote distributions and detect production drift with zero or minimal customer impact.",
			explanation:
				"Offline golden suites catch known regressions rapidly on every pull request, yet static fixtures never anticipate every messy broker submission in production. Running shadow mode against live quotes at zero customer impact followed by a monitored canary exposes real-world distribution shift before full rollout.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "p1-offline-golden",
					label: "Offline golden suites replay curated cases, past incidents, and adversarial inputs in CI before merge",
					keywords: ["golden", "offline", "curated", "edge case", "incident", "before merge"],
					required: true,
				},
				{
					id: "p2-shadow-zero-impact",
					label: "Shadow mode evaluates real incoming quotes alongside legacy or human decisions with zero customer impact",
					keywords: ["shadow", "zero impact", "zero customer", "parallel", "legacy", "real broker"],
					required: false,
				},
				{
					id: "p3-online-canary-drift",
					label: "Online canary metrics and trace sampling detect live distribution shifts and production drift",
					keywords: ["canary", "drift", "distribution", "online", "production", "trace"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Pairs pre-merge offline golden regression suites with zero-impact shadow replay and bounded canary drift monitoring on live quote distributions.",
				partial:
					"Describes either offline CI test suites or live canary monitoring, but misses how zero-impact shadow mode bridges static fixtures and live traffic.",
				wrong:
					"Treats offline benchmarks alone as sufficient for launch or rolls unverified agents straight onto 100% live policyholder traffic.",
			},
		},
		{
			id: "sad-08-agent-evals#3",
			question:
				"When designing graders for an insurance policy or renewal-letter agent eval suite, when should you use deterministic code checks versus an LLM-as-a-judge, and what must happen before trusting that judge?",
			answer:
				"Always enforce deterministic code verifiers first for exact math, schemas, and statutory policy invariants. Use an LLM judge only for qualitative traits after calibrating it against actuary or underwriter labels, tracking false positive and false negative rates, and never letting an uncalibrated model self-grade.",
			explanation:
				"Code-based invariant verifiers are fast, reproducible, and immune to hallucination on numeric premium bounds or mandatory regulatory clauses. When qualitative traits like renewal-letter clarity require a model judge, calibrating against human SME ground truth measures judge error rates and prevents uncalibrated self-grading.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1-deterministic-first",
					label: "Use deterministic code verifiers first for numeric bounds, schemas, and statutory policy invariants",
					keywords: ["deterministic", "invariant", "code", "numeric", "math", "schema"],
					required: true,
				},
				{
					id: "p2-human-calibration",
					label: "Calibrate any LLM judge against human SME ground-truth labels from actuaries or underwriters",
					keywords: ["calibrat", "human", "actuar", "underwriter", "ground truth", "expert"],
					required: true,
				},
				{
					id: "p3-error-rates",
					label: "Track false positive and false negative judge error rates over time",
					keywords: ["false positive", "false negative", "error rate", "tracking", "agreement"],
				},
				{
					id: "p4-no-self-grade",
					label: "Never allow an uncalibrated model to grade its own release",
					keywords: ["uncalibrated", "own release", "self", "rubber stamp", "bias"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Prioritizes deterministic code invariants, restricts LLM judges to qualitative traits calibrated against actuary or underwriter labels with tracked error rates, and forbids uncalibrated self-grading.",
				partial:
					"Separates math checks from qualitative LLM judging, but omits human SME calibration or tracking false positive and false negative rates.",
				wrong:
					"Uses an uncalibrated LLM judge for numeric rating invariants or lets the candidate agent grade its own release.",
			},
		},
		{
			id: "sad-08-agent-evals#4",
			question:
				"Why does our CI eval gate for a regulated insurance rating or endorsement agent enforce both a minimum score floor and a maximum regression delta, and why must you also keep a private held-out evaluation split?",
			answer:
				"The minimum floor blocks any release below policy standards, while the maximum regression delta stops high-performing suites from quietly slipping two points on a pull request. A private held-out split prevents Goodhart's law overfitting when engineers tune prompts against visible golden cases.",
			explanation:
				"A minimum floor alone lets a 99% accurate agent drop down to 95% unnoticed, while a relative delta alone risks gradual downward creep across baseline updates. Even with both CI thresholds, engineers tuning prompts directly against visible golden cases will overfit unless an unseen held-out split validates true generalization.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1-min-floor",
					label: "Absolute minimum score floor enforces a hard baseline quality bar",
					keywords: ["minimum", "floor", "absolute", "threshold", "standard"],
					required: false,
				},
				{
					id: "p2-regression-delta",
					label: "Maximum regression delta blocks sudden drops relative to the current baseline",
					keywords: ["regression", "delta", "drop", "baseline", "slipping", "relative"],
					required: true,
				},
				{
					id: "p3-held-out-split",
					label: "Private held-out split prevents Goodhart's law and prompt overfitting to public golden fixtures",
					keywords: ["private", "holdout", "held out", "overfit", "goodhart", "unseen"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Explains how pairing an absolute minimum floor with a relative regression delta blocks both low absolute quality and silent drops, while a private held-out split prevents Goodhart's law overfitting.",
				partial:
					"Addresses either the dual CI score thresholds or prompt overfitting, without connecting all three safeguards.",
				wrong:
					"Relies on a single pass percentage computed only over a public test set that prompt authors optimize against directly.",
			},
		},
		{
			id: "sad-08-agent-evals#5",
			question:
				"How should evaluation metrics govern when a new or upgraded insurance agent promotes across delivery lanes—and what happens when its live production accuracy drops?",
			answer:
				"Upgraded agents start in shadow mode or Lane 3, promoting to a Lane 2 canary only after clearing golden, held-out, and shadow parity gates. If live accuracy drops or invariants breach, automation disables the flag and demotes back to human review.",
			explanation:
				"Autonomy in regulated insurance delivery is earned incrementally through measured parity rather than permanently granted at launch. Coupling promotion gates with automated circuit-breaker demotion guarantees upstream model drift or seasonal quote shifts fall back to human underwriters before policyholders are affected.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1-start-shadow-lane3",
					label: "Begin new or upgraded agents in zero-impact shadow mode or human-owned Lane 3",
					keywords: ["shadow", "lane 3", "lane three", "strict", "start", "initial"],
					required: false,
				},
				{
					id: "p2-earned-promotion",
					label: "Promote to Lane 2 canary only after clearing golden, held-out, and shadow parity thresholds",
					keywords: ["promot", "parity", "golden", "canary", "threshold", "lane 2", "lane two"],
					required: true,
				},
				{
					id: "p3-automatic-demotion",
					label: "Automatically disable feature flags and demote back to stricter human review if live metrics degrade",
					keywords: ["demot", "human review", "rollback", "flag", "revert", "downgrade"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Describes starting in shadow mode or Lane 3, gating promotion on offline plus shadow parity thresholds, and automatically disabling flags and demoting to human review when live metrics degrade.",
				partial:
					"Explains how passing evals earns lane promotion, but omits automated feature-flag cutoff and demotion back to stricter human review on live drift.",
				wrong:
					"Promotes model upgrades directly into autonomous production lanes without shadow parity or automated demotion triggers.",
			},
		},
		{
			id: "sad-08-agent-evals#6",
			question:
				"Because LLM agents are non-deterministic, why can a single green CI evaluation run be misleading for an underwriting or rating workflow, and how should your harness account for variance?",
			answer:
				"A single-shot pass can be a statistical fluke where an unstable agent happened to sample one lucky trajectory. For regulated insurance workflows, run repeated trials per test case, measure variance, and require consistent passes across every trial rather than at-least-once success.",
			explanation:
				"In general coding benchmarks, pass-at-k often celebrates solving a task once in five tries, which still fails 80% of transactions in production. Regulated policy-admin workflows need dependable execution on every quote, so evaluation harnesses run multiple trials per golden case and gate on all-trials consistency.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1-single-shot-fluke",
					label: "A single green evaluation run can be a lucky statistical fluke hiding flaky agent trajectories",
					keywords: ["fluke", "lucky", "single", "one run", "chance", "flaky"],
					required: false,
				},
				{
					id: "p2-repeated-trials",
					label: "Execute repeated trials per test case and measure variance across runs",
					keywords: ["repeat", "multiple", "trial", "variance", "runs", "sample"],
					required: true,
				},
				{
					id: "p3-all-trial-consistency",
					label: "Require consistent every-trial passes rather than succeeding once across k attempts",
					keywords: ["consisten", "every trial", "all trials", "reliab", "worst case"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Explains why a single-shot pass can be a statistical fluke and requires repeated trials gated on consistent every-trial reliability rather than succeeding once out of several attempts.",
				partial:
					"Recognizes model randomness and suggests re-running tests, without distinguishing every-trial consistency from succeeding once across multiple retries.",
				wrong:
					"Accepts a single green CI run—or retrying failed evaluations until one attempt passes—as sufficient release evidence for regulated insurance systems.",
			},
		},
	],
};
