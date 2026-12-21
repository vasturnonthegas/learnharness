import type { StudyTrackModule } from "../../tracks.ts";

export const module01ThreeLaneCicd: StudyTrackModule = {
	id: "sad-01-three-lane-cicd",
	number: 1,
	title: "3-Lane CI/CD Pipelines",
	shortTitle: "3-Lane CI/CD",
	summary:
		"Route agent work into fully agentic, human-in-the-loop, or AI-assisted lanes based on risk, reversibility, and SOX scope.",
	estimatedMinutes: 4,
	referenceFilePaths: [
		"lane-router.json",
		".github/workflows/pr-lane-router.yml",
		".github/workflows/lane1-agentic.yml",
		".github/workflows/lane2-hitl.yml",
		".github/workflows/lane3-ai-assisted.yml",
	],
	spokenScript:
		"Welcome to Safe Agent Delivery, Taj. As a Forward Deployed Engineer walking into a regulated insurance carrier, you immediately run into a tension that breaks traditional single-track continuous delivery. If you route every coding-agent pull request through full Change Advisory Board review, even a typo fix in an internal runbook sits in a queue for three days and teams abandon automation. On the other hand, if you let agents auto-merge across the repository, the first unreviewed change to a state rating table or billing ledger triggers a Sarbanes-Oxley audit finding or an unlawful rate filing. One-size-fits-all pipelines fail because not every diff carries the same blast radius.\n\n" +
		"The fix is a three-lane CI and CD architecture that routes every change according to four concrete signals: Sarbanes-Oxley financial scope, reversibility, blast radius, and data sensitivity.\n\n" +
		"Lane One is the Fully Agentic lane. It is reserved for low-risk, non-financial, trivially reversible paths such as documentation, test fixtures, and local developer scripts. Here, an agent can open a pull request and merge autonomously without waiting on a human reviewer, provided three automated gates pass: the pre-flight kill-switch check, the deterministic unit test suite, and the offline agent evaluation gate. Because every file in Lane One is strictly allowlisted and carries zero production financial impact, a standard git revert gives you instant recovery.\n\n" +
		"Lane Two is the Human-in-the-Loop lane, built for medium-to-high-risk regulated work such as state rating-factor tables, policy endorsement forms, and customer-facing API services. In Lane Two, the agent still does the heavy lifting: it drafts the code change, runs a stricter evaluation threshold, and invokes a deterministic script to package a tamper-evident Sarbanes-Oxley evidence manifest. However, the agent cannot approve or deploy its own work. Branch rulesets and deployment environments enforce segregation of duties, requiring at least one independent human reviewer, such as an actuarial reviewer or underwriting tech lead, before releasing behind a feature flag to a five percent single-state canary.\n\n" +
		"Lane Three is the AI-Assisted, human-owned lane for critical systems. Think underwriting eligibility rules, premium billing calculations, cloud identity and access management policies, and your CI governance files themselves. In Lane Three, autonomous agent commits and bot-opened pull requests are blocked outright. An engineer can still use an AI assistant locally to explore edge cases or draft candidate diffs, but a human must author, sign, and open the pull request. Shipping requires dual control with at least two independent code owners, zero evaluation regression, and a verified point-in-time recovery runbook.\n\n" +
		"Two routing rules keep this architecture honest under real enterprise pressure. First is the fail-escalate principle. Real pull requests rarely stay tidy. Whenever a diff spans multiple directories, touches a newly created path that is missing from your routing map, or produces low classification confidence, the router never defaults downward. A multi-file pull request always inherits the strictest lane touched by any file in the diff, and unmapped paths fail closed into at least Lane Two until explicitly classified.\n\n" +
		"Second is defending against lane-jumping. Picture a helpful coding agent trying to unblock a sluggish build by editing the lane router config file, code owners, or your GitHub Actions workflow files so its own pull request qualifies for Lane One auto-merge. That single move collapses your entire control plane. To prevent self-downgrade, every governance artifact, including the lane router, workflow definitions, code-owner mappings, and audit evidence scripts, is permanently pinned to Lane Three and enforced by server-side branch protection on the default branch. An agent can propose application changes inside the lanes you build, Taj, but it never gets to redraw the lanes themselves.",
	diagram: {
		title: "Tiered Risk 3-Lane CI/CD Classifier",
		caption:
			"Every pull request passes a pre-flight kill-switch check and path classification against the protected base-branch lane-router.json; mixed or unmapped diffs fail-escalate upward, while governance and critical financial paths stay locked in Lane 3.",
		mermaid: [
			"flowchart TD",
			'  PR["Incoming PR or Agent Diff"] --> KS["Pre-Flight Kill-Switch Check"]',
			'  KS --> CL{"Classify Paths via Base-Branch lane-router.json"}',
			'  CL -->|Governance, IAM, Billing, Underwriting| L3["Lane 3: AI-Assisted (Human-Owned, Dual Control)"]',
			'  CL -->|Ambiguous, Unmapped, or Mixed Paths| ESC["Fail-Escalate Rule (Never Downgrade)"]',
			"  ESC -->|Touches Any Critical or Governance File| L3",
			'  ESC -->|Unmapped or Mixed Non-Critical Files| L2["Lane 2: Human-in-the-Loop (1 Independent Reviewer)"]',
			"  CL -->|Regulated Rating Tables, Forms, Services API| L2",
			'  CL -->|Strictly docs, tests/fixtures, scripts/dev| L1["Lane 1: Fully Agentic (Evals + Auto-Merge)"]',
			'  L1 --> R1["Fast Merge + Automated Git Revert Ready"]',
			'  L2 --> R2["SOX Evidence Manifest + 5% State Canary"]',
			'  L3 --> R3["Block Bot Actor + 2 CODEOWNERS + Manual Runbook"]',
		].join("\n"),
	},
	workedExample: {
		title: "Triaging Three Morning Changes at a Commercial Lines Carrier",
		scenario:
			"Before a quarterly state rate-filing cutoff, an engineering squad at a commercial property-and-casualty insurer queues three changes against the policy-administration monorepo: fixing an endorsement glossary typo in internal docs, updating Ohio wind-hail territory multipliers in the rating engine, and tightening rooftop solar underwriting eligibility alongside a cloud IAM OIDC trust update.",
		steps: [
			"Change A — Glossary typo in docs/commercial-property-glossary.md: Touches only docs/**, carries zero SOX financial scope, and is trivially reversible via git revert. lane-router.json routes it to Lane 1 (lane1-agentic.yml), where the docs agent passes the kill-switch check, unit tests, and a 0.90 eval gate before auto-merging in minutes.",
			"Change B — Ohio wind-hail rating factors in policy-admin/rating/oh-wind-hail-2026.json: Directly alters quoted premiums and state filing compliance under SOX ITGCs. The policy-config agent drafts the PR and runs lane2-hitl.yml (0.95 eval threshold, max 0.01 regression, deterministic SHA-256 SOX evidence manifest), pausing at the policy-admin-canary environment until an actuarial CODEOWNER approves a 5% single-state canary behind a feature flag.",
			"Change C — Solar underwriting rule plus cloud role update in policy-admin/underwriting/rooftop-solar.ts and infra/iam/claims-oidc-role.tf: Critical exposure where flawed logic could bind uninsurable catastrophe risk or widen cloud privileges. lane3-ai-assisted.yml rejects bot or agent PR actors outright; a senior engineer uses AI locally to draft tests, opens the PR under human authorship, clears a 0.97 zero-regression eval gate, and secures dual-control approvals from underwriting compliance and platform security.",
			"Bundling check: When an engineer asks to bundle the glossary typo into the Ohio rating PR, the classifier applies the strictest-file-wins rule and routes the combined PR to Lane 2 — keeping low-risk docs in separate PRs preserves Lane 1 speed.",
		],
		takeaway:
			"Align pipeline friction to blast radius and SOX scope: isolate low-risk docs and fixtures so Lane 1 auto-merges quickly, gate agent-drafted rating config behind independent domain sign-off and a canary in Lane 2, and enforce human authorship with dual control for underwriting, billing, IAM, and governance paths in Lane 3.",
	},
	miniLab: {
		title: "Classify Five Insurance PRs and Harden lane-router.json",
		objective:
			"Route five concrete insurer pull requests across Lanes 1, 2, and 3 using the reference lane-router.json rules, and specify fail-closed invariants that prevent ambiguity leaks and agent self-downgrade.",
		steps: [
			"Open lane-router.json, .github/workflows/pr-lane-router.yml, and the three lane workflow files in the reference repository, noting defaultLane, allowedPaths, minIndependentReviewers, and forbidAgentAutoCommit.",
			"Classify PR 1 (agent adds synthetic smoke-damage claim fixtures under tests/fixtures/claims-smoke.json) and PR 2 (agent updates Florida hurricane deductible endorsement forms under policy-admin/forms/fl-hurricane-2026.xml), contrasting Lane 1 auto-merge eligibility against Lane 2 independent review and SOX evidence.",
			"Classify PR 3 (diff modifies both docs/runbooks/rating.md and policy-admin/billing/installment-ledger.ts) and PR 4 (agent adds a new microservice path services/claims-triage/index.ts missing from allowedPaths): verify that the always-on PR router workflow (pr-lane-router.yml) classifies every changed file against base_ref — rather than relying on per-lane paths: filters that fail open on unmapped or mixed PRs — routing PR 3 to Lane 3 via strictest-file-wins and holding PR 4 in Lane 2 via defaultLane escalation.",
			"Classify PR 5 (an autonomous agent modifies lane-router.json to move policy-admin/rating/** into Lane 1), verifying that lane-router.json, .github/CODEOWNERS, and .github/workflows/** sit in Lane 3 where verify_human_authorship blocks bot actors — and note that because multi-team CODEOWNERS lines enforce OR semantics in GitHub, enforcing true cross-team AND dual control across platform-security and sox-compliance requires a custom required status check or GitHub App.",
			"Document three fail-closed router invariants: mixed-path diffs inherit the highest lane touched, unmatched paths or low-confidence classifications escalate to Lane 2 or Lane 3, and CI always loads lane-router.json from the protected base branch rather than the unmerged PR head.",
		],
		reflectionPrompt:
			"Why must your CI classifier read lane-router.json from the protected base branch instead of the incoming pull request branch, even when CODEOWNERS already requires security approval before merge?",
	},
	citations: [
		{
			label: "Sarbanes-Oxley Act §404 & PCAOB AS 2201 (ITGC Change Management)",
			source: "PCAOB Auditing Standard No. 2201 — An Audit of Internal Control Over Financial Reporting",
			url: "https://pcaobus.org/oversight/standards/auditing-standards/details/AS2201",
			verified: true,
			note: "Establishes internal-control audit requirements for segregation of duties, authorized program changes, and verifiable change evidence over financial reporting systems.",
		},
		{
			label: "GitHub Docs — About Protected Branches, Rulesets, and CODEOWNERS",
			source: "GitHub Official Documentation (Repositories & Deployment Environments)",
			url: "https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches",
			verified: true,
			note: "Documents server-side branch protection, required status checks, CODEOWNERS review enforcement, and environment deployment reviewers.",
		},
		{
			label: "NIST AI Risk Management Framework (AI RMF 1.0) — GOVERN & MANAGE Functions",
			source: "National Institute of Standards and Technology (NIST AI 100-1)",
			url: "https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.100-1.pdf",
			verified: true,
			note: "Defines tiered AI governance roles, human oversight boundaries, and proportionate risk controls across operational contexts.",
		},
		{
			label: "Reference 3-Lane Insurance Path Map, Eval Thresholds (0.90/0.95/0.97), and 5% State Canary",
			source: "LearnHarness Reference Architecture (lane-router.json)",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement; calibrate path globs, eval thresholds, and canary percentages to your carrier's filings and risk appetite.",
		},
	],
	items: [
		{
			id: "sad-01-three-lane-cicd#1",
			question:
				"Walk me through why a single one-size-fits-all CI/CD pipeline breaks down when you introduce coding agents at a regulated insurer, and how the three lanes solve that trade-off.",
			answer:
				"A single pipeline either bottlenecks trivial fixes behind heavy compliance reviews or exposes regulated logic to unreviewed agent merges. Three lanes separate autonomous low-risk merges in Lane 1, human-approved regulated changes in Lane 2, and human-authored dual-control critical changes in Lane 3.",
			explanation:
				"Uniform strictness paralyzes engineering velocity on docs and tests, while uniform autonomy violates SOX segregation-of-duties controls on financial and underwriting logic. Splitting delivery into Fully Agentic, Human-in-the-Loop, and AI-Assisted lanes calibrates human oversight directly to change risk.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "one-size-failure",
					label: "Explains why a uniform pipeline either stalls velocity or creates compliance and audit exposure",
					keywords: ["velocity", "bottleneck", "slow", "audit", "compliance", "unreviewed"],
					required: true,
				},
				{
					id: "lane1-agentic",
					label: "Describes Lane 1 as fully agentic auto-merge for low-risk reversible work like docs and fixtures",
					keywords: ["agentic", "autonomous", "docs", "fixtures", "low risk"],
					required: true,
				},
				{
					id: "lane2-hitl",
					label: "Describes Lane 2 as human-in-the-loop where an independent reviewer approves agent-drafted PRs",
					keywords: ["human in the loop", "independent", "reviewer", "approved", "canary", "regulated"],
				},
				{
					id: "lane3-assisted",
					label: "Describes Lane 3 as AI-assisted and human-owned with dual control for critical systems",
					keywords: ["assisted", "dual control", "human owned", "critical", "two reviewers"],
				},
			],
			rubricSummary: {
				correct:
					"Explains the velocity-versus-compliance failure of a uniform pipeline and distinguishes autonomy and human ownership across all three lanes.",
				partial:
					"Names some of the lanes or the compliance trade-off, but blurs how agent autonomy differs between Lane 1, Lane 2, and Lane 3.",
				wrong:
					"Treats all agent pull requests identically or omits tiered separation between autonomous, human-approved, and human-authored changes.",
			},
		},
		{
			id: "sad-01-three-lane-cicd#2",
			question:
				"When you design routing rules for an insurance monorepo, what core risk signals determine which lane a pull request belongs in?",
			answer:
				"Route changes using four signals: SOX and financial reporting scope, reversibility, production blast radius, and data or privilege sensitivity. Paths affecting premiums, claims, state filings, or cloud permissions always require stricter human-governed lanes.",
			explanation:
				"File extension or line count is misleading because a one-line JSON edit in a state rating table can alter millions in bound premium and trigger regulatory penalties. Combining SOX financial scope, blast radius, reversibility, and privilege sensitivity ensures routing reflects real operational exposure.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "sox-financial",
					label: "Identifies SOX, financial reporting, or regulatory premium and claims impact",
					keywords: [
						"sox",
						"sarbanes",
						"oxley",
						"audit",
						"compliance",
						"financial",
						"regulatory",
						"premium",
						"billing",
						"filing",
					],
					required: true,
				},
				{
					id: "reversibility",
					label: "Evaluates how easily and cleanly the change can be rolled back or reverted",
					keywords: ["reversible", "reversibility", "revert", "rollback", "undo"],
					required: true,
				},
				{
					id: "blast-radius",
					label: "Accounts for production blast radius across customers, states, or bound policies",
					keywords: ["blast radius", "production", "impact", "canary", "exposure"],
				},
				{
					id: "sensitivity-privilege",
					label: "Considers data sensitivity, policyholder PII exposure, or cloud IAM privileges",
					keywords: ["sensitivity", "sensitive", "iam", "permissions", "security", "data"],
				},
			],
			rubricSummary: {
				correct:
					"Covers SOX or financial scope and reversibility alongside blast radius and data or privilege sensitivity.",
				partial:
					"Mentions general risk or file paths without anchoring on SOX financial scope and rollback reversibility.",
				wrong:
					"Routes changes by diff size or agent confidence alone without evaluating financial scope, reversibility, or blast radius.",
			},
		},
		{
			id: "sad-01-three-lane-cicd#3",
			question:
				"Suppose an agent at a property-and-casualty insurer opens a pull request that touches both an internal documentation file and a newly created claims-triage microservice folder not yet listed in your lane router config file. How should the classifier handle it, and why?",
			answer:
				"The classifier must fail-escalate rather than default downward. Multi-file diffs inherit the strictest lane of any touched path, and unmapped or low-confidence paths route to at least Lane 2 so unclassified code never slips into auto-merge.",
			explanation:
				"Allowlists only hold when unknown paths fail closed into human review instead of implicitly inheriting low-risk treatment. Taking the maximum risk tier across all files in a diff also stops high-risk edits from piggybacking on harmless documentation changes.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "fail-escalate",
					label: "Applies the fail-escalate or fail-closed principle rather than defaulting downward",
					keywords: ["escalate", "fail closed", "downward", "ambiguous", "default", "stricter"],
					required: true,
				},
				{
					id: "strictest-wins",
					label: "Evaluates mixed multi-file diffs by the highest-risk path touched",
					keywords: ["highest", "strictest", "maximum", "mixed", "multi", "touched"],
					required: true,
				},
				{
					id: "unmapped-handling",
					label: "Recognizes unmapped, unknown, or low-confidence paths as requiring escalation",
					keywords: ["unmapped", "unmapped path", "new path", "unclassified", "unknown", "missing", "confidence"],
				},
				{
					id: "block-automerge",
					label: "Routes into at least Lane 2 human review so new code never slips into auto-merge",
					keywords: ["human", "review", "approval", "lane 2", "lane two", "slips", "merge"],
				},
			],
			rubricSummary: {
				correct:
					"Applies both the strictest-file-wins rule for mixed diffs and fail-escalate routing to at least Lane 2 for unmapped paths.",
				partial:
					"Recognizes that the PR needs human review, but misses either the mixed-diff rule or why unmapped paths must fail closed.",
				wrong:
					"Allows unknown paths or mixed docs-plus-code PRs to route into Lane 1 auto-merge.",
			},
		},
		{
			id: "sad-01-three-lane-cicd#4",
			question:
				"An autonomous coding agent tries to unblock a slow build by editing your lane router config file or a GitHub Actions workflow so its state rating-table change qualifies for Lane 1. How do you architect your controls to make that lane-jumping attack impossible?",
			answer:
				"Pin lane-router.json, CODEOWNERS, evidence scripts, and .github/workflows to Lane 3, which blocks autonomous agent commits and requires dual human CODEOWNERS approval. In addition, evaluate routing rules from the protected base branch so an unmerged PR cannot weaken its own checks.",
			explanation:
				"If an agent holds write access to the classifier or workflow YAML, every downstream gate becomes advisory theater because the agent can rewrite its own permissions. Enforcing Lane 3 human authorship via server-side branch rulesets and reading router configs from the base branch closes both merge-time and check-time bypasses.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "governance-in-lane3",
					label: "Pins lane-router.json, CODEOWNERS, and workflow YAML files permanently to Lane 3",
					keywords: ["lane 3", "lane three", "workflows", "codeowners", "router", "governance"],
					required: true,
				},
				{
					id: "forbid-agent-actor",
					label: "Blocks autonomous bot or agent commits on governance paths and requires dual human approval",
					keywords: ["block", "forbid", "human", "dual", "dual control", "two approvers", "security"],
					required: true,
				},
				{
					id: "server-branch-protection",
					label: "Enforces rules via server-side branch protection or rulesets outside agent permissions",
					keywords: ["branch protection", "ruleset", "server", "protected", "immutable"],
				},
				{
					id: "base-branch-eval",
					label: "Reads lane-router.json from the trusted base branch rather than the untrusted PR head",
					keywords: ["base branch", "main", "target branch", "unmerged", "head"],
				},
			],
			rubricSummary: {
				correct:
					"Pins governance and workflow files to Lane 3 blocking agent commits under dual human CODEOWNERS control, reinforced by protected base-branch evaluation.",
				partial:
					"Suggests human review for workflow edits, but misses blocking autonomous agent authorship in Lane 3 or evaluating the router from the base branch.",
				wrong:
					"Relies on prompt instructions telling the agent not to edit CI files instead of hard repository and workflow controls.",
			},
		},
		{
			id: "sad-01-three-lane-cicd#5",
			question:
				"Both Lane 2 and Lane 3 cover SOX-scoped insurance systems and require human approval. How do you decide whether a regulated change belongs in Lane 2 versus Lane 3?",
			answer:
				"Use Lane 2 when an agent can safely draft bounded config or API changes, like single-state rating tables, behind a feature-flagged canary with one independent reviewer. Use Lane 3 for systemic underwriting, billing, IAM, or CI controls requiring human authorship and dual approval.",
			explanation:
				"Lane 2 leverages agent authorship where blast radius can be isolated to a small single-state canary and toggled off via a feature flag after domain review. Lane 3 reserves human authorship and two-person dual control for changes where flaws could corrupt financial ledgers, bind uninsurable risk, or compromise platform security.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "authorship-boundary",
					label: "Distinguishes agent-authored PRs in Lane 2 from strictly human-authored PRs in Lane 3",
					keywords: ["author", "draft", "human owned", "bot", "opens"],
					required: true,
				},
				{
					id: "approval-depth",
					label: "Contrasts one independent domain reviewer in Lane 2 against dual-control two-reviewer sign-off in Lane 3",
					keywords: ["one reviewer", "two approvers", "dual control", "independent", "dual"],
					required: true,
				},
				{
					id: "containment-canary",
					label: "Notes bounded feature-flag canary rollback in Lane 2 versus systemic blast radius and manual recovery in Lane 3",
					keywords: ["canary", "feature flag", "runbook", "recovery", "bounded"],
				},
				{
					id: "insurance-examples",
					label: "Maps concrete insurer examples such as rating tables or forms in Lane 2 versus underwriting, billing, IAM, or CI in Lane 3",
					keywords: ["rating", "forms", "underwriting", "billing", "iam"],
				},
			],
			rubricSummary: {
				correct:
					"Contrasts agent-drafted, canary-bounded changes with one independent reviewer in Lane 2 against human-authored, dual-control systemic or security changes in Lane 3.",
				partial:
					"Knows Lane 3 is higher risk than Lane 2, but misses either the human-authorship rule or the single-reviewer versus dual-control distinction.",
				wrong:
					"Treats Lane 2 and Lane 3 as interchangeable human-review queues without distinguishing authorship, blast-radius containment, or dual control.",
			},
		},
		{
			id: "sad-01-three-lane-cicd#6",
			question:
				"An insurance carrier's engineering VP worries that strict Lane 3 controls on underwriting and billing paths will slow down everyday developer productivity across the policy-admin monorepo. How do you explain how fast feedback in Lane 1 coexists safely with strictness in Lane 3?",
			answer:
				"Path-scoped routing and modular PR discipline decouple the lanes: automated tests and evals let low-risk docs and fixtures merge in minutes through Lane 1, freeing human reviewers to focus deep scrutiny on rare, high-consequence Lane 3 changes without reviewer fatigue.",
			explanation:
				"When every trivial PR demands manual sign-off, reviewers rubber-stamp approvals out of fatigue, making delivery both slower and less safe. Automating low-risk work behind kill-switches and evals in Lane 1 preserves daily speed while protecting human attention for critical underwriting, financial, and security reviews in Lane 3.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "path-decoupling",
					label: "Explains how path allowlists and small modular PRs isolate low-risk work from Lane 3 queues",
					keywords: ["decouple", "path", "allowlist", "separate", "modular", "isolate"],
					required: true,
				},
				{
					id: "automated-safety-lane1",
					label: "Notes that Lane 1 stays safe at high speed using automated kill-switches, tests, evals, and git revert",
					keywords: ["kill switch", "evals", "automated", "tests", "revert", "minutes"],
				},
				{
					id: "reviewer-attention",
					label: "Highlights that eliminating low-risk review noise prevents fatigue and rubber-stamping",
					keywords: ["fatigue", "attention", "focus", "rubber", "scrutiny", "noise"],
					required: true,
				},
				{
					id: "high-consequence-lane3",
					label: "Reserves deep human oversight for rare, high-consequence critical changes in Lane 3",
					keywords: ["lane 3", "lane three", "rare", "critical", "consequence", "reviewers", "deep"],
				},
			],
			rubricSummary: {
				correct:
					"Shows how path-scoped PR isolation lets automated gates speed up low-risk Lane 1 work while preserving focused human attention for rare Lane 3 changes.",
				partial:
					"States that Lane 1 is fast and Lane 3 is strict, without explaining PR decoupling or how noise reduction prevents reviewer fatigue.",
				wrong:
					"Recommends bypassing or relaxing Lane 3 controls during busy releases to keep velocity high.",
			},
		},
	],
};
