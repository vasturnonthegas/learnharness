import type { StudyTrackModule } from "../../tracks.ts";

export const module09CapstonePolicyAdmin: StudyTrackModule = {
	id: "sad-09-capstone-policy-admin",
	number: 9,
	title: "Capstone: Policy-Admin Config Agent",
	shortTitle: "Capstone",
	summary:
		"Defend an end-to-end safe delivery pipeline for an agent that edits regulated policy-admin configuration at an insurer, explained out loud.",
	estimatedMinutes: 5,
	isCapstone: true,
	referenceFilePaths: [
		"lane-router.json",
		".github/workflows/lane2-hitl.yml",
		".github/workflows/kill-switch-check.yml",
		".github/workflows/agent-evals-gate.yml",
		"scripts/generate-sox-evidence.mjs",
		".github/CODEOWNERS",
	],
	spokenScript: [
		"Welcome to your capstone oral defense, Taj. Picture yourself standing at a whiteboard in front of three tough stakeholders at a regulated property and casualty insurer: a skeptical Chief Information Security Officer, a Vice President of Actuarial, and an external Sarbanes-Oxley auditor. The carrier wants to deploy a coding agent inside its policy administration monorepo so the agent can propose updates to state rating-factor tables, deductible endorsements, and renewal form mappings. The complication is that the exact same monorepo also holds underwriting eligibility rules, premium billing logic, cloud identity policies, and the continuous integration workflows themselves. Your mission right now is to defend the entire delivery architecture out loud, showing how every control from Modules One through Eight locks together into defense in depth.",
		"Start at the intake boundary with sandbox containment and tiered lane routing. When a state rate-filing ticket arrives, the coding agent executes inside an ephemeral micro virtual machine with a deny-by-default network policy, an explicit egress allowlist, and a host-side secret broker so raw credentials never touch the agent workspace. Even if a hostile endorsement PDF hides a prompt injection instructing the agent to steal keys or edit billing logic, the sandbox drops unauthorized network traffic and the base-branch lane router enforces strict boundaries. Documentation and test fixtures flow through Lane One with automated verification. State rating-factor tables and renewal form mappings route to Lane Two for human-in-the-loop review. Underwriting rules, billing calculations, cloud identity code, code owner files, and the lane router itself stay permanently pinned to Lane Three, where autonomous bot pull requests are rejected and human dual control is mandatory.",
		"Next, walk the auditor through what happens when the agent opens a Lane Two pull request. Before any build or deployment proceeds, two pre-flight gates run. First, an out-of-band kill-switch check queries global, per-lane, and per-agent controls and fails closed if any switch is tripped or unreachable. Second, an offline agent evaluation harness grades the proposed change against golden insurance test cases and blocks promotion on any score regression. Inside GitHub Actions, third-party actions are pinned to immutable commit hashes, default workflow permissions stay read-only, and short-lived OpenID Connect federation replaces static cloud secrets. Deployment pauses at a protected GitHub Environment where server-side rules enforce Segregation of Duties, requiring an independent actuarial code owner distinct from the authoring agent. A plain deterministic script with zero language-model calls then emits a SHA-256 integrity-hashed change-evidence manifest and ships it to a write once, read many archive, giving the external auditor verifiable completeness and accuracy for information produced by the entity.",
		"Now answer the Actuarial Vice President's toughest question: what if a syntactically valid deductible bug slips past unit tests? Blast-radius controls bound how far any defect can spread. Scoped least-privilege agent identity, pull-request diff and rate caps, a runtime feature flag, and a five percent single-state canary contain exposure to one narrow slice of quotes. If live telemetry detects quoting anomalies or override spikes, an operator flips the out-of-band kill-switch to halt new runs and cancel in-flight agent jobs immediately. Recovery takes seconds without corrupting history: you disable the feature flag and repoint new quotes back to the previous effective-dated rating version, while already bound policies remain untouched on their historical snapshot for actuarial reconciliation and compensating adjustments.",
		"Close the defense with your continuous evaluation lifecycle. When your model vendor ships an upgrade, it never jumps straight into production policy configuration. It earns Lane Two eligibility only by passing offline golden thresholds, safety checks, and shadow validation, and live production drift automatically demotes it back to Lane Three if quality slips. Take a steady breath, Taj. Step up to that whiteboard and defend every layer of this pipeline out loud.",
	].join("\n\n"),
	diagram: {
		title: "End-to-End Safe Agent Delivery Pipeline for Policy-Admin Config",
		caption:
			"A regulated insurer pipeline combining ephemeral microVM sandboxing, base-branch 3-lane routing, fail-closed kill-switches, offline evals, hardened GitHub Actions with SoD and OIDC, deterministic WORM SOX evidence, flagged 5% single-state canaries, effective-dated rollback, and online auto-demotion.",
		mermaid: [
			"flowchart TD",
			'  T["Jira Ticket or State Rate Filing"] --> SB["Sandboxed Agent (Ephemeral microVM, Egress Allowlist, Secret Broker)"]',
			'  SB --> RR{"Base-Branch Risk Router (lane-router.json)"}',
			'  RR -->|"Docs and Test Fixtures"| L1["Lane 1: Fully Agentic (Evals + Auto-Merge)"]',
			'  RR -->|"Underwriting, Billing, Workflows, CODEOWNERS"| L3["Lane 3: AI-Assisted (Block Bots + Dual Control)"]',
			'  RR -->|"Rating Tables and Renewal Forms"| PF["Lane 2 Pre-Flight Gates (Out-of-Band Kill-Switch + Offline Evals)"]',
			'  PF -->|"Switch Tripped or Eval Regression"| HALT["Fail Closed (Halt Run + Alert On-Call)"]',
			'  PF -->|"All Gates Green"| GHA["GitHub Actions Protected Env (SHA-Pinned, CODEOWNERS, SoD, OIDC)"]',
			'  GHA --> SOX["Deterministic SOX Evidence Script (Zero AI, SHA-256 Manifest)"]',
			'  SOX --> WORM["Immutable WORM Archive (Auditor IPE Completeness)"]',
			'  GHA --> CAN["Flagged 5% Single-State Canary (Diff and Rate Caps)"]',
			'  CAN --> CFG["Effective-Dated Policy-Admin Config (vN Active, vN-1 Rollback Pointer)"]',
			'  CFG --> MON["Online Monitoring (Quote Drift, Overrides, Policy Violations)"]',
			'  MON -->|"Anomaly or SLO Breach"| DEM["Trip Kill-Switch, Flag Off to vN-1, Auto-Demote to Lane 3"]',
			'  MON -->|"Healthy Telemetry"| EXP["Controlled Multi-State Rollout"]',
		].join("\n"),
	},
	workedExample: {
		title: "Defending CHG-2026-0891: Commercial Auto Deductible Endorsement Factor",
		scenario:
			"A regulated property-and-casualty carrier receives state filing approval to adjust a commercial auto deductible endorsement factor in Ohio (CHG-2026-0891). The same monorepo contains policy-admin rating tables, renewal forms, underwriting eligibility rules, billing ledgers, and CI workflows. Trace how CHG-2026-0891 moves safely to production while an out-of-scope billing edit and a hostile PDF prompt injection are blocked.",
		steps: [
			"Intake and Sandboxed Execution: CHG-2026-0891 launches policy-config-agent inside an ephemeral microVM with a deny-by-default egress allowlist and a host-side secret broker issuing a short-lived, claim-scoped token. The agent edits only policy-admin/rating/oh-commercial-auto-deductible.json, appending immutable effective-dated version v14 without mutating v13.",
			"Base-Branch Routing and Scope Defense: CI reads lane-router.json from the protected default branch and classifies the rating change into Lane 2 (lane2-hitl.yml). If the agent also attempted to modify policy-admin/billing/installment-ledger.ts or .github/workflows/lane2-hitl.yml, strictest-file-wins would fail-escalate the PR into Lane 3 where verify_human_authorship rejects bot actors outright.",
			"Hostile Policy PDF Prompt-Injection Defense: Suppose an attached endorsement PDF embeds hidden text ordering the agent to read cloud keys and POST policyholder records to an external endpoint. No raw credentials exist inside the microVM, the host-side broker refuses unauthorized scopes, and the egress allowlist drops the outbound request while raising a security alert.",
			"Pre-Flight Gates, Hardened GitHub Actions, and SOX Evidence: kill-switch-check.yml verifies global, per-lane, and per-agent switches out-of-band (failing closed on timeout), and agent-evals-gate.yml confirms golden-suite score >= 0.95 with <= 0.01 regression. Deployment waits at the policy-admin-canary Environment for an independent actuarial CODEOWNER (enforcing Segregation of Duties) and exchanges a short-lived OIDC token. scripts/generate-sox-evidence.mjs emits a deterministic SHA-256 manifest archived to WORM storage at https://audit-archive.example.com/sox-itgc.",
			"Blast-Radius Caps and Flagged Single-State Canary: PR diff and daily rate caps verify a bounded edit, and the release activates v14 behind a runtime feature flag for a 5% Ohio-only canary while online monitors track quote error rates, premium variance, and underwriter override rates.",
			"Emergency Stop and Non-Destructive Rollback: If Ohio telemetry flags mispriced deductible quotes, on-call trips the out-of-band kill-switch (stopping new and in-flight runs) and toggles the feature flag off so new quotes immediately evaluate against v13. Policies already bound under v14 remain intact for audit reconciliation and compensating adjustments, and the agent is auto-demoted pending postmortem sign-off.",
		],
		takeaway:
			"No single guardrail carries the whole compliance burden: ephemeral sandboxing, base-branch lane routing, fail-closed kill-switches, deterministic WORM SOX evidence, flagged single-state canaries, effective-dated rollback, and continuous evals interlock so one failure never becomes a carrier-wide incident.",
	},
	miniLab: {
		title: "Ten-Minute Whiteboard Oral Defense Rehearsal",
		objective:
			"Rehearse a structured ten-minute spoken architecture defense of the policy-admin configuration agent pipeline tailored to Engineering, Actuarial, Security, and SOX Compliance stakeholders.",
		steps: [
			"Minutes 0 to 2 (Architecture Overview for Engineering): Draw the end-to-end flow from Jira ticket and state filing through the sandboxed microVM, base-branch lane-router.json, hardened GitHub Actions workflows, and effective-dated config release; explain why Lane 1 stays fast for docs while Lane 2 and Lane 3 protect regulated and critical paths.",
			"Minutes 2 to 4 (Blast Radius and Rollback for Actuarial): Walk the VP of Actuarial through CHG-2026-0891, highlighting diff and rate caps, the 5% single-state canary behind a feature flag, and why immutable effective-dated versions (vN with vN-1 rollback pointer) recover new quotes in seconds without overwriting bound-policy history.",
			"Minutes 4 to 6 (Containment and CI Hardening for Security): Answer the CISO's threat model out loud — ephemeral microVM isolation, deny-by-default egress allowlist, host-side secret broker, SHA-pinned GitHub Actions, read-only default permissions, short-lived OIDC federation, and out-of-band fail-closed kill-switches that abort in-flight jobs.",
			"Minutes 6 to 8 (Change Controls and Evidence for SOX Compliance): Trace Segregation of Duties across CODEOWNERS and protected GitHub Environments, point to scripts/generate-sox-evidence.mjs as a deterministic zero-AI SHA-256 manifest generator archiving to WORM storage, and explain how population reconciliation proves auditor IPE completeness and accuracy.",
			"Minutes 8 to 9 (Eval Promotion and Auto-Demotion): State the promotion bar for a model upgrade — offline golden-suite thresholds, zero-regression safety checks, and shadow validation — plus the exact online drift signals that trigger automatic demotion back to Lane 3.",
			"Minutes 9 to 10 (Adversarial Q&A Stress Test): Answer two rapid-fire objections without notes — an agent editing lane-router.json to self-approve, and a kill-switch endpoint timeout mid-deploy — ensuring every response cites an enforced mechanical control rather than prompt politeness.",
		],
		reflectionPrompt:
			"Between Engineering, Actuarial, Security, and SOX Compliance, which stakeholder in your next insurer engagement will challenge this architecture first, and which single concrete artifact from the reference repository anchors your answer?",
	},
	citations: [
		{
			label: "Sarbanes-Oxley Act §§302/404 & PCAOB AS 2201 / AS 1105 (.10) (ITGC Change Management & IPE)",
			source: "PCAOB Auditing Standards No. 2201 (Audit of ICFR) & No. 1105.10 (Audit Evidence — IPE)",
			url: "https://pcaobus.org/oversight/standards/auditing-standards/details/AS2201",
			verified: true,
			note: "AS 2201 governs authorized program changes and segregation of duties under ITGCs; together with AS 1105.10, it governs completeness and accuracy testing of Information Produced by the Entity (IPE) for financial reporting systems.",
		},
		{
			label: "NIST AI Risk Management Framework (AI RMF 1.0)",
			source: "National Institute of Standards and Technology (NIST AI 100-1)",
			url: "https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.100-1.pdf",
			verified: true,
			note: "Defines lifecycle AI governance, pre-deployment measurement, human oversight boundaries, and continuous post-deployment monitoring and rollback controls.",
		},
		{
			label: "NIST SP 800-53 Rev. 5 (AC-5, AC-6, CM-3, AU-9, SC-7)",
			source: "National Institute of Standards and Technology — Security and Privacy Controls for Information Systems",
			url: "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final",
			verified: true,
			note: "Establishes Separation of Duties (AC-5), Least Privilege (AC-6), Configuration Change Control (CM-3), Protection of Audit Information (AU-9), and Boundary Protection (SC-7).",
		},
		{
			label: "GitHub Docs — Security Hardening for GitHub Actions & Deployment Environments",
			source: "GitHub Official Documentation (Actions Security & OpenID Connect)",
			url: "https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions",
			verified: true,
			note: "Documents commit-SHA action pinning, minimal GITHUB_TOKEN permissions, OpenID Connect cloud federation, and protected deployment environments with required reviewers.",
		},
		{
			label: "Illustrative Insurer Capstone Design Thresholds (CHG-2026-0891, 5% State Canary, 10-Minute Defense)",
			source: "LearnHarness Reference Architecture (Safe Agent Delivery Track)",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement; tune canary traffic shares, eval score thresholds, change IDs, and rehearsal timing to your carrier's filing obligations and SLA targets.",
		},
	],
	items: [
		{
			id: "sad-09-capstone-policy-admin#1",
			question:
				"The VP of Actuarial asks why sharing one monorepo across docs, rating-factor tables, underwriting rules, billing logic, and CI workflows will not turn into a free-for-all once a coding agent arrives. Walk through how your three-lane router classifies those paths and prevents the agent from rewriting rules to self-downgrade its own risk lane.",
			answer:
				"Route docs to Lane 1 auto-merge, rating tables and forms to Lane 2 human review, and lock underwriting, billing, CODEOWNERS, workflows, and the lane router in Lane 3. Enforce base branch fail escalate rules so mixed or unmapped diffs never downgrade.",
			explanation:
				"Tiered path routing keeps low-risk docs fast while enforcing independent actuarial review on regulated rating config and human-owned dual control on critical financial or governance paths. Reading lane-router.json from the protected base branch with strictest-file-wins ensures an agent cannot self-downgrade its own PR by modifying workflow or routing files.",
			difficulty: "capstone",
			rubricPoints: [
				{
					id: "three-lane-mapping",
					label: "Maps docs to Lane 1, rating tables and forms to Lane 2, and underwriting or billing to Lane 3",
					keywords: [
						"lane 1",
						"lane one",
						"lane 2",
						"lane two",
						"lane 3",
						"lane three",
						"three lanes",
						"rating",
						"underwriting",
					],
					required: true,
				},
				{
					id: "governance-pinned-lane3",
					label: "Pins CODEOWNERS, CI workflows, and lane-router.json to Lane 3 where bot authorship is blocked",
					keywords: ["codeowners", "workflows", "lane router", "governance", "dual control"],
					required: true,
				},
				{
					id: "base-branch-evaluation",
					label: "Evaluates routing rules from the protected base branch rather than the incoming PR head",
					keywords: ["base branch", "default branch", "protected branch", "server side", "branch protection"],
				},
				{
					id: "fail-escalate-rule",
					label: "Applies fail-escalate and strictest-file-wins so mixed or unmapped diffs never downgrade",
					keywords: ["escalate", "downgrade", "strictest", "unmapped", "mixed"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Maps all three monorepo tiers accurately, locks governance files in Lane 3 against bot edits, and cites base-branch evaluation with fail-escalate.",
				partial:
					"Separates the three lanes by path risk, but misses either locking governance files in Lane 3 or enforcing base-branch fail-escalate rules.",
				wrong:
					"Relies on prompt instructions or uniform pipeline rules without mechanical path tiering and anti-self-downgrade controls.",
			},
		},
		{
			id: "sad-09-capstone-policy-admin#2",
			question:
				"The CISO challenges you with a live threat: a broker uploads a hostile commercial policy PDF containing a hidden prompt injection that tells your coding agent to steal cloud keys and post policyholder data externally. How does your sandbox and credential architecture stop that attack?",
			answer:
				"Treat policy PDFs as untrusted data inside an ephemeral microVM with a deny-by-default egress allowlist and zero raw secrets on disk or in environment variables. A host-side secret broker injects short-lived scoped tokens outside the sandbox, blocking key theft and external exfiltration.",
			explanation:
				"Prompt guards alone cannot be trusted against indirect prompt injection inside external insurance documents, so containment must happen at the infrastructure boundary. Combining disposable microVM isolation, strict egress allowlisting, and out-of-sandbox credential brokering ensures even a hijacked model session has no keys to read and no open network path to exfiltrate data.",
			difficulty: "capstone",
			rubricPoints: [
				{
					id: "ephemeral-microvm-isolation",
					label: "Isolates each agent run in a disposable, ephemeral microVM or hardware-isolated sandbox",
					keywords: [
						"microvm",
						"ephemeral",
						"sandbox",
						"disposable",
						"isolated",
						"isolation",
						"virtual machine",
						"firecracker",
						"gvisor",
						"container",
					],
					required: true,
				},
				{
					id: "deny-default-egress",
					label: "Enforces a deny-by-default outbound network policy with an explicit egress allowlist",
					keywords: ["egress", "allowlist", "deny", "outbound", "network", "exfiltration"],
					required: true,
				},
				{
					id: "host-secret-broker",
					label: "Keeps raw credentials out of the agent environment via a host-side secret broker with short-lived scoped tokens",
					keywords: ["broker", "raw secrets", "scoped", "short lived", "credentials", "tokens"],
					required: true,
				},
				{
					id: "untrusted-pdf-boundary",
					label: "Treats incoming policy PDFs as untrusted input rather than trusted control instructions",
					keywords: ["untrusted", "prompt injection", "injection", "hostile", "data plane"],
				},
			],
			rubricSummary: {
				correct:
					"Explains ephemeral microVM isolation, deny-by-default egress allowlisting, and host-side secret brokering with zero raw credentials in the workspace.",
				partial:
					"Mentions sandboxing or network filtering, but leaves static secrets inside the agent container or omits credential brokering.",
				wrong:
					"Depends primarily on system prompts or model refusal to resist prompt injection without infrastructure containment.",
			},
		},
		{
			id: "sad-09-capstone-policy-admin#3",
			question:
				"Suppose the policy-config agent introduces a syntactically valid commercial auto deductible factor bug that passes unit tests and enters a Lane 2 rollout. How do your blast-radius controls keep that defect from turning into a nationwide pricing incident?",
			answer:
				"Constrain agent identity to least privilege paths with diff size and rate caps so changes stay small. Release behind a feature flag into a five percent single state canary with automated anomaly monitoring, capping financial exposure until actuarial telemetry confirms accuracy.",
			explanation:
				"Unit tests catch syntax and known edge cases, not every subtle actuarial pricing regression under live production traffic. Layering scoped agent identity, bounded diff and rate caps, runtime feature flags, and a small single-state canary ensures any defect affects only a tiny, observable slice of quotes before wider rollout.",
			difficulty: "capstone",
			rubricPoints: [
				{
					id: "scoped-least-privilege",
					label: "Constrains agent identity to least-privilege paths and minimal permissions",
					keywords: ["least privilege", "scoped", "identity", "permissions", "minimal", "narrow"],
					required: true,
				},
				{
					id: "diff-and-rate-caps",
					label: "Enforces diff size limits and daily run or merge rate caps to bound change volume",
					keywords: ["diff", "rate", "caps", "limit", "bounded", "quota"],
				},
				{
					id: "feature-flag-decoupling",
					label: "Releases behind a runtime feature flag to decouple deployment from live traffic exposure",
					keywords: ["feature flag", "flag", "toggle", "decouple", "gated"],
					required: true,
				},
				{
					id: "single-state-canary",
					label: "Limits initial exposure to a small single-state canary with automated anomaly monitoring",
					keywords: ["canary", "single state", "five percent", "anomaly", "telemetry", "progressive"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Combines least-privilege identity, diff and rate caps, feature-flag gating, and a monitored single-state canary to contain financial exposure.",
				partial:
					"Mentions canary deployment or feature flags, but omits scoped identity limits or diff and rate caps.",
				wrong:
					"Relies solely on pre-merge unit tests or deploys configuration changes directly to all states at once.",
			},
		},
		{
			id: "sad-09-capstone-policy-admin#4",
			question:
				"Halfway through that single-state canary, quoting alerts fire on mispriced commercial auto deductibles while another agent workflow is still running. Walk the panel through how you trip the kill-switch, halt in-flight jobs, and roll back rating config without losing bound-policy audit history.",
			answer:
				"Trip the out-of-band kill-switch to fail closed, blocking new runs and aborting in-flight agent jobs at pre-flight and deploy gates. Disable the feature flag and repoint new quotes to the prior effective-dated rating version while preserving bound policies for compensating adjustments.",
			explanation:
				"Emergency stops must live outside the agent control loop and fail closed on timeouts so a misbehaving run cannot ignore them. Because rating tables are stored as immutable effective-dated versions, disabling the flag and repointing to vN-1 restores quoting in seconds while keeping an unbroken ledger for already bound policies and compensating adjustments.",
			difficulty: "capstone",
			rubricPoints: [
				{
					id: "out-of-band-fail-closed",
					label: "Trips an out-of-band kill-switch that fails closed rather than asking the agent to stop",
					keywords: ["kill", "out of band", "fail closed", "control plane"],
					required: true,
				},
				{
					id: "stop-inflight-work",
					label: "Cancels or blocks in-flight runs and workflow jobs across pre-flight and deploy gates",
					keywords: ["flight", "abort", "cancel", "halt", "blocking", "stop"],
					required: true,
				},
				{
					id: "effective-dated-version-rollback",
					label: "Disables the feature flag and repoints new quotes to the prior immutable effective-dated rating version",
					keywords: ["effective", "feature flag", "prior", "repoint", "immutable", "rollback"],
					required: true,
				},
				{
					id: "preserve-bound-audit-ledger",
					label: "Preserves already bound policies untouched and repairs financial impact via compensating adjustments",
					keywords: ["bound", "compensating", "audit", "ledger", "preserving", "reconciliation"],
				},
			],
			rubricSummary: {
				correct:
					"Trips an out-of-band fail-closed kill-switch, halts in-flight jobs, rolls back via feature flag and effective-dated pointer, and preserves bound policies for compensating adjustments.",
				partial:
					"Covers either the kill-switch or effective-dated rollback, but misses stopping in-flight jobs or preserving bound-policy history.",
				wrong:
					"Overwrites rating tables in place, deletes bound policy records, or relies on the agent itself to self-terminate.",
			},
		},
		{
			id: "sad-09-capstone-policy-admin#5",
			question:
				"The external SOX auditor leans forward and asks how you prove every policy-admin configuration change was authorized, tamper-evident, and complete under ITGC testing. Defend your GitHub Actions hardening and SOX evidence chain end to end.",
			answer:
				"Pin actions by commit SHA, use short-lived OIDC instead of static keys, and enforce Segregation of Duties with independent reviewers in protected GitHub Environments. Run a deterministic zero-AI script emitting a SHA-256 manifest to a WORM archive, proving IPE completeness.",
			explanation:
				"Hardened GitHub Actions prevents supply-chain drift and static credential leaks while server-side Environments guarantee the authoring agent cannot approve its own deployment. Generating the SHA-256 manifest with a deterministic script rather than an LLM and archiving it in WORM storage gives auditors tamper-evident, complete Information Produced by the Entity for population reconciliation.",
			difficulty: "capstone",
			rubricPoints: [
				{
					id: "gha-hardening-and-oidc",
					label: "Pins third-party actions by full commit SHA and replaces static cloud keys with short-lived OIDC federation",
					keywords: ["oidc", "commit sha", "pinned", "pin", "static keys", "short lived"],
					required: false,
				},
				{
					id: "sod-protected-environments",
					label: "Enforces Segregation of Duties via protected GitHub Environments and independent CODEOWNERS reviewers",
					keywords: ["segregation", "independent", "protected", "environment", "reviewer", "codeowners"],
					required: true,
				},
				{
					id: "deterministic-sha256-evidence",
					label: "Uses a deterministic zero-AI script to produce a tamper-evident SHA-256 change-evidence manifest",
					keywords: ["deterministic", "manifest", "tamper", "hash", "digest", "script"],
					required: true,
				},
				{
					id: "worm-and-ipe-completeness",
					label: "Persists manifests in a WORM archive and supports auditor IPE completeness and population reconciliation",
					keywords: ["worm", "immutable", "ipe", "completeness", "archive", "reconciliation"],
					required: false,
				},
			],
			rubricSummary: {
				correct:
					"Defends SHA-pinned OIDC GitHub Actions, protected-Environment Segregation of Duties, deterministic SHA-256 manifests, WORM storage, and IPE completeness.",
				partial:
					"Covers CI approvals or audit logs, but omits OIDC hardening, deterministic non-AI evidence generation, or WORM and IPE completeness.",
				wrong:
					"Relies on LLM-written summaries, mutable CI logs, static cloud keys, or unverified self-approvals for SOX evidence.",
			},
		},
		{
			id: "sad-09-capstone-policy-admin#6",
			question:
				"Your foundation-model vendor announces a newer model version and leadership wants it running in the policy-config agent next week. How do you prove to Actuarial and the CISO that the upgrade earns Lane 2 eligibility, and what automatically triggers demotion later?",
			answer:
				"Gate the model upgrade on offline golden-suite thresholds, zero-regression safety checks, and shadow runs before promoting to a Lane 2 canary. In production, continuous online monitoring tracks quoting drift, override rates, and policy violations, automatically demoting the agent back to Lane 3.",
			explanation:
				"Model upgrades change behavior non-deterministically, so vendor marketing never substitutes for domain-specific verification on real insurance rating and endorsement cases. Pairing strict offline promotion gates with continuous online drift monitoring ensures autonomy is continuously earned and immediately revoked if live accuracy degrades.",
			difficulty: "capstone",
			rubricPoints: [
				{
					id: "offline-golden-thresholds",
					label: "Requires passing offline golden-suite accuracy thresholds and regression caps before release",
					keywords: ["offline", "golden", "regression", "threshold", "eval", "benchmark"],
					required: true,
				},
				{
					id: "safety-and-shadow-validation",
					label: "Validates safety red-team checks and shadow or dark-launch runs before live Lane 2 promotion",
					keywords: ["safety", "shadow", "red team", "canary", "dark launch", "promoting", "lane 2", "lane two"],
				},
				{
					id: "online-drift-monitoring",
					label: "Monitors live production signals such as quoting drift, human override rates, and policy violations",
					keywords: ["online", "monitoring", "drift", "override", "violations", "telemetry"],
					required: true,
				},
				{
					id: "automatic-lane-demotion",
					label: "Automatically demotes the agent back to a stricter human-owned lane when online quality regresses",
					keywords: ["demote", "demoting", "demotion", "lane 3", "lane three", "revoke", "stricter"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Requires offline golden and safety evals plus shadow validation to earn Lane 2, and defines concrete online drift signals that trigger automatic demotion to Lane 3.",
				partial:
					"Mentions running evals before upgrade, but lacks shadow validation or concrete online monitoring triggers for automatic demotion.",
				wrong:
					"Promotes a new model version directly into Lane 2 based on vendor benchmarks without domain eval gates or automated demotion.",
			},
		},
	],
};
