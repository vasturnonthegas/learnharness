import type { StudyTrackModule } from "../../tracks.ts";

export const module03BlastRadius: StudyTrackModule = {
	id: "sad-03-blast-radius",
	number: 3,
	title: "Blast-Radius Control",
	shortTitle: "Blast Radius",
	summary:
		"Cap worst-case agent damage using least-privilege credentials, progressive canaries, feature flags, and strict rate limits.",
	estimatedMinutes: 4,
	spokenScript: [
		"Taj, up to this point in the track, we have focused on preventing bad changes before they merge, using risk lanes, evaluation suites, and human review gates. Those pre-merge gates are essential, yet every seasoned Forward Deployed Engineer in regulated insurance learns a humbling truth: prevention is never one hundred percent. Sooner or later, an autonomous coding agent will produce a change that is syntactically clean, passes every unit test, looks plausible to a tired reviewer, and still miscalculates a commercial auto deductible in production.",
		"Blast-radius control starts from that exact assumption. Instead of asking how we guarantee an agent never makes a mistake, we ask how we bound how far and how fast a mistake can spread when it inevitably happens. In practice, you build four concentric containment rings around every agent delivery pipeline: least-privilege identity, dark deployment behind feature flags, domain-aware progressive canaries, and hard rate and budget circuit breakers.",
		"First, let us talk about credentials and identity. Too many engineering teams wire all their automation through one shared god-bot token with broad write permissions across repositories and cloud environments. If an agent hallucinates a sweeping edit or suffers a prompt injection, that shared token turns a small bug into an enterprise-wide incident, and your Sarbanes Oxley auditors cannot tell which workflow touched what. Instead, give every agent its own distinct identity, default every workflow to read-only repository permissions, and disable credential persistence on checkout. When a job truly needs cloud access, such as deploying to a canary environment, exchange a short-lived OpenID Connect token scoped to that single environment and path boundary rather than storing static cloud keys. A policy rating agent should be technically incapable of modifying billing ledgers, identity policies, or workflow definitions.",
		"Second, decouple deployment from release using feature flags. Deployment means pushing compiled code or rating configuration onto servers. Release means exposing live policyholder quotes to that new logic. When an agent change ships with its feature flag off by default, deployment carries near-zero business exposure. More importantly, if you discover an anomaly after turning the flag on, halting the damage takes two seconds via a flag toggle rather than waiting twenty minutes for a full rebuild and redeploy while mispriced quotes continue binding.",
		"Third, pair feature flags with progressive canaries tailored to insurance telemetry. In consumer software, teams mostly watch HTTP five hundred errors and latency during a canary. In a policy-administration platform, a broken rating rule rarely throws a five hundred error. It quietly returns two hundred okay with a premium that is forty percent too low. So your canary must slice exposure along business boundaries, such as routing five percent of quotes in a single low-volume state first, and monitor domain invariants alongside system health. Watch quote latency and error rates, yes, but also watch median premium variance against the prior rating version, bind-rate spikes, and underwriting referral drift.",
		"Fourth, enforce strict rate limits and circuit breakers on agent activity itself. Cap how many pull requests an agent can open per hour, how many files or lines a single commit may touch, how many concurrent deployments can run, and the maximum token and dollar spend per execution. If an agent enters a runaway retry loop at two in the morning or tries to refactor forty rating tables at once, deterministic caps trip automatically and pause the lane. Layering all four controls together means a subtle defect becomes a five-minute single-state blip instead of a multi-state regulatory filing crisis.",
	].join("\n\n"),
	diagram: {
		title: "Concentric Blast-Radius Pipeline for Regulated Rating Changes",
		caption:
			"Each stage narrows worst-case exposure: scoped identity restricts what can be touched, PR caps bound change volume, dark flags decouple deploy from release, and a 5% single-state canary verifies business invariants before national rollout.",
		mermaid: [
			"flowchart LR",
			'  ID["Agent Identity (Least-Privilege OIDC Token)"] --> CAP["PR Scope and Rate Cap (Allowed Paths and Diff Limit)"]',
			'  CAP --> FLAG["Feature Flag (Off by Default)"]',
			'  FLAG --> CANARY["5% Single-State Canary"]',
			'  CANARY --> CHECK{"SLO and Premium-Variance Check"}',
			'  CHECK -->|"Healthy"| FULL["Full Multi-State Rollout"]',
			'  CHECK -->|"Drift or Breach"| FALLBACK["Instant Flag-Off Fallback"]',
		].join("\n"),
	},
	workedExample: {
		title: "Commercial Auto Deductible Regression Contained in Four Minutes",
		scenario:
			"A policy-config agent updates collision deductible factors for a commercial auto state filing under Lane 2 (Human-in-the-Loop). The agent introduces an inverted multiplier on $2,500 fleet deductibles that is syntactically valid, passes schema checks and unit tests, and receives human approval during a busy filing window.",
		steps: [
			"Scoped credentials block cross-domain edits: During task execution, the agent attempts to adjust an installment-fee rounding helper under policy-admin/billing/ to align with its deductible math. Because policy-config-agent runs with read-only repository defaults and path enforcement from lane-router.json that forbids autonomous writes to Lane 3 billing paths, the out-of-scope edit is rejected before review.",
			"Post-merge dark deploy to protected Canary environment: On push to protected main after human approval and merge, the lane2-hitl workflow runs inside the protected policy-admin-canary environment (https://canary.policy.example.com), exchanges a short-lived OpenID Connect token for a temporary, environment-scoped cloud role, and deploys the table with feature flag rating.comm_auto.deductible_v42 off by default. Zero live quotes are affected at deploy time.",
			"Five-percent single-state canary catches premium drift: Release automation enables the flag for 5% of new commercial auto quotes in one low-volume filed state (Vermont). HTTP error rates stay at 0.0% and p95 latency stays under 180 ms, but shadow comparison against v41 detects an 11.4% drop in average collision premium within four minutes, breaching the 3% variance threshold.",
			"Instant feature-flag shutoff halts national exposure: An automated circuit breaker flips rating.comm_auto.deductible_v42 off in under three seconds without rebuilding containers, pauses further promotions for policy-config-agent, and flags the 14 non-bound canary quotes for underwriting review before the defect ever reaches the other 49 states.",
		],
		takeaway:
			"Tests and human review missed the inverted multiplier, yet layered blast-radius controls kept billing untouched, caught quiet pricing drift via shadow premium comparison, and stopped exposure at 14 non-bound quotes in a single state.",
	},
	miniLab: {
		title: "Specify Blast-Radius Caps for a Homeowners Underwriting Agent",
		objective:
			"Define concrete identity, canary, feature-flag, abort-metric, and rate/budget limits before allowing an AI-assisted workflow to propose roof-age and wildfire-tier underwriting rule changes.",
		steps: [
			"Scope the agent identity: Inspect lane-router.json and specify a dedicated agent identity (for example, homeowners-uw-assistant), read-only default permissions, environment-scoped short-lived OIDC credentials, and explicit path denials for policy-admin/billing/**, infra/iam/**, and .github/workflows/**.",
			"Name the feature flag and default state: Define a deterministic flag key such as uw.homeowners.roof_age_eligibility_2026 set to off at deployment, with instant fallback to the currently filed state underwriting rules.",
			"Choose an insurance-safe canary cohort: Select 5% of new business quotes in a single low-volume state where the updated homeowners underwriting filing is already approved by regulators.",
			"Pair infrastructure and underwriting abort metrics: Combine system SLOs (HTTP 5xx > 0.5% or p95 latency > 400 ms over 5 minutes) with domain circuit breakers (straight-through eligibility shifting > 4% vs. shadow baseline or unexpected renewal auto-decline spikes).",
			"Set hard rate, diff, and budget ceilings: Cap the agent at 2 pull requests per hour, 5 files and 150 changed lines per commit, 1 active canary rollout at a time, and a $4.00 token spend limit per run.",
		],
		reflectionPrompt:
			"Speak your five blast-radius caps aloud: if the homeowners agent inverted a roof-age threshold so forty-year-old roofs qualified for preferred tier without throwing errors, which metric in your spec trips first and how fast does the flag halt exposure?",
	},
	referenceFilePaths: ["lane-router.json", ".github/workflows/lane2-hitl.yml"],
	citations: [
		{
			label: "NIST SP 800-53 Rev. 5 — Controls AC-5 (Separation of Duties) & AC-6 (Least Privilege)",
			source: "National Institute of Standards and Technology",
			url: "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final",
			verified: true,
			note: "Establishes separation of duties across privileged functions (AC-5) alongside least-privilege, role-scoped authorization (AC-6).",
		},
		{
			label: "The Site Reliability Workbook — Chapter 16: Canarying Releases",
			source: "Google SRE (Betsy Beyer et al.)",
			url: "https://sre.google/workbook/canarying-releases/",
			verified: true,
			note: "Details progressive canary cohorts, baseline metric comparison, and automated abort triggers.",
		},
		{
			label: "OWASP Top 10 for LLM Applications (2025) — LLM06 Excessive Agency & LLM10 Unbounded Consumption",
			source: "OWASP Foundation",
			url: "https://genai.owasp.org/llm-top-10/",
			verified: true,
			note: "Covers scoped agent permissions, action-level authorization, rate limiting, and per-run token/cost budgets.",
		},
		{
			label: "Enterprise Insurer Canary Cohort & Agent Rate-Limit Thresholds",
			source: "Reference carrier delivery architecture",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement; calibrate cohort percentages (5% single-state), premium-variance tolerances (3%), and PR/spend caps to each carrier's quote volume and state filings.",
		},
	],
	items: [
		{
			id: "sad-03-blast-radius#1",
			question:
				"At a SOX-regulated insurance carrier, why should each delivery agent have its own short-lived, scoped credential instead of sharing one org-wide automation bot token across policy, billing, and claims repositories?",
			answer:
				"Separate short-lived OIDC credentials enforce least privilege by restricting each agent to only its allowed paths and target environment, preserve per-agent SOX audit attribution, and let responders revoke one misbehaving agent without halting unrelated pipelines.",
			explanation:
				"A shared static bot token creates one huge failure domain where a prompt injection or bug in a low-risk workflow could modify billing code or production cloud resources. Distinct agent identities backed by short-lived OIDC tokens expire automatically, block unauthorized lateral edits, and give SOX auditors unambiguous actor trails.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "p1",
					label: "Scopes permissions to specific repos, paths, or environments",
					keywords: ["least privilege", "scoped", "allowed paths", "environment", "read only"],
					required: true,
				},
				{
					id: "p2",
					label: "Uses short-lived or ephemeral tokens rather than static secrets",
					keywords: ["short lived", "ephemeral", "oidc", "expire", "temporary", "static"],
				},
				{
					id: "p3",
					label: "Preserves per-agent audit attribution for SOX compliance",
					keywords: ["audit", "attribution", "sox", "traceability", "actor"],
				},
				{
					id: "p4",
					label: "Enables revoking or isolating one agent without freezing others",
					keywords: ["revoke", "isolate", "single agent", "one agent", "halting"],
				},
			],
			rubricSummary: {
				correct:
					"Explains least-privilege path/environment scoping with short-lived tokens alongside per-agent audit attribution and isolated revocation.",
				partial:
					"Mentions restricting permissions generally without connecting separate short-lived identities to audit attribution or targeted revocation.",
				wrong:
					"Claims a shared static bot token is safe if tests pass or fails to explain privilege scoping.",
			},
		},
		{
			id: "sad-03-blast-radius#2",
			question:
				"How does decoupling deployment from release with a feature flag change your rollback posture when an agent ships a faulty rating rule?",
			answer:
				"Deploying with the feature flag off ships the code dark so zero live quotes hit the new rule initially, and toggling the flag off halts a faulty release in seconds without waiting for a code revert, rebuild, or redeploy.",
			explanation:
				"Traditional rollbacks require reverting commits, rerunning CI gates, and redeploying containers, leaving a twenty-minute window where mispriced policies can bind. Feature flags turn emergency containment into an instant configuration flip while engineers prepare a clean forward fix or git revert.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "p1",
					label: "Separates dark code deployment from live quote traffic exposure",
					keywords: ["decouple", "dark", "off by default", "live quotes", "live traffic"],
					required: true,
				},
				{
					id: "p2",
					label: "Halts exposure in seconds by toggling the flag off",
					keywords: ["seconds", "instant", "toggle", "turn off", "flip off"],
					required: true,
				},
				{
					id: "p3",
					label: "Eliminates waiting for git revert, CI rebuild, or redeploy",
					keywords: ["rebuild", "redeploy", "revert", "pipeline", "container"],
				},
				{
					id: "p4",
					label: "Shrinks the window in which mispriced policies can bind",
					keywords: ["mispriced", "exposure", "bind", "policyholder", "quotes"],
				},
			],
			rubricSummary: {
				correct:
					"Contrasts shipping dark code with releasing live traffic and highlights instant flag shutoff without rebuild delay.",
				partial:
					"Notes that feature flags toggle features on and off but misses why decoupling deploy from release avoids rebuild latency.",
				wrong:
					"Treats deployment and release as identical or relies solely on full pipeline redeploys during a live pricing incident.",
			},
		},
		{
			id: "sad-03-blast-radius#3",
			question:
				"Suppose you are rolling out an agent-authored rating change on a policy-admin platform. How would you design the canary cohort, and why are HTTP error rates and latency not enough to guard it?",
			answer:
				"Route a small slice such as five percent of quotes in a single approved low-volume state first, and monitor business invariants like premium variance, bind-rate shifts, and referral drift because mispriced quotes still return clean HTTP two hundred responses.",
			explanation:
				"In insurance platforms, the most dangerous agent regressions are quiet arithmetic or eligibility mistakes that respond quickly with valid JSON and wrong dollar amounts. Constraining the cohort to one filed low-volume state limits regulatory exposure while shadow or baseline premium comparisons catch silent pricing drift.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1",
					label: "Bounds canary cohort to a small percentage in a single low-volume state",
					keywords: ["single state", "one state", "five percent", "5%", "low volume", "small slice"],
					required: true,
				},
				{
					id: "p2",
					label: "Explains that broken rating math still returns clean HTTP 200 responses",
					keywords: ["two hundred", "200", "200 ok", "ok response", "clean http", "silent", "valid json", "no error"],
				},
				{
					id: "p3",
					label: "Monitors domain invariants such as premium variance, bind rate, or referrals",
					keywords: ["premium variance", "premium drift", "bind rate", "referral", "invariants"],
					required: true,
				},
				{
					id: "p4",
					label: "Aligns canary state selection with approved regulatory filings",
					keywords: ["approved", "filing", "regulatory", "filed state", "compliance"],
				},
			],
			rubricSummary: {
				correct:
					"Pairs a small single-state filed cohort with domain metrics like premium variance because pricing errors return healthy HTTP 200 status codes.",
				partial:
					"Proposes a small traffic canary but relies only on generic CPU, latency, or HTTP 500 metrics.",
				wrong:
					"Rolls out rating changes nationwide at once or assumes zero HTTP errors means premiums are accurate.",
			},
		},
		{
			id: "sad-03-blast-radius#4",
			question:
				"In an insurance carrier's policy-admin delivery pipeline, what failure modes do hard limits on pull-request rate, diff size, concurrent deployments, and per-run token budget prevent?",
			answer:
				"Hard rate, diff, concurrency, and token caps act as deterministic circuit breakers against runaway retry loops, sweeping hallucinated refactors across unrelated files, review-queue flooding, and unbounded API or cloud spend when an agent gets stuck.",
			explanation:
				"Autonomous agents fail at machine speed: a stuck retry loop or misread prompt can open dozens of pull requests, modify forty rating tables, or burn hundreds of dollars in minutes. Mechanical quotas enforce hard ceilings outside the model prompt and pause the lane for human inspection.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "p1",
					label: "Stops runaway retry loops and unbounded token or dollar spend",
					keywords: ["runaway", "retry loop", "token", "budget", "spend", "cost"],
					required: true,
				},
				{
					id: "p2",
					label: "Blocks sweeping multi-file edits or unintended large refactors",
					keywords: ["diff", "sweeping", "refactor", "unrelated files", "max files"],
					required: true,
				},
				{
					id: "p3",
					label: "Protects reviewers and CI pipelines from pull-request flooding",
					keywords: ["flooding", "review queue", "rate", "pull requests", "spam"],
				},
				{
					id: "p4",
					label: "Limits concurrent deployments to prevent overlapping incidents",
					keywords: ["concurrent", "concurrency", "circuit breakers", "parallel", "pause"],
				},
			],
			rubricSummary: {
				correct:
					"Covers runaway retry and spend caps alongside diff-size ceilings against sweeping refactors and PR/concurrency throttles.",
				partial:
					"Focuses only on LLM token cost without explaining how diff-size, PR-rate, and concurrency caps bound operational damage.",
				wrong:
					"Relies on prompt instructions alone to keep an autonomous agent within scope and budget.",
			},
		},
		{
			id: "sad-03-blast-radius#5",
			question:
				"Walk through how layered blast-radius controls work together when an agent ships a syntactically valid rating bug that passes every unit test and human code review.",
			answer:
				"Scoped credentials prevent the agent from touching adjacent billing or IAM files, dark feature flags ensure deployment alone changes zero quotes, a small single-state canary detects abnormal premium variance quickly, and flipping the flag off halts exposure before national rollout.",
			explanation:
				"No single pre-merge gate catches every domain arithmetic mistake, so regulated delivery relies on defense in depth. Path-scoped identity limits what can be altered, dark flags separate deploy from release, a five-percent single-state canary caps exposed quote volume, and automated variance checks trigger instant shutoff.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1",
					label: "Scoped credentials block out-of-scope edits to billing or IAM",
					keywords: ["scoped credentials", "billing", "iam", "adjacent", "least privilege"],
				},
				{
					id: "p2",
					label: "Dark feature flag prevents exposure on deploy and enables fast shutoff",
					keywords: ["feature flags", "dark", "flipping", "zero quotes", "flag off"],
					required: true,
				},
				{
					id: "p3",
					label: "Small single-state canary bounds quote volume and detects premium drift",
					keywords: ["canary", "single state", "premium variance", "abnormal", "drift"],
					required: true,
				},
				{
					id: "p4",
					label: "Halts promotion before national or multi-state exposure occurs",
					keywords: ["national rollout", "halts exposure", "multi state", "before national", "defense in depth"],
				},
			],
			rubricSummary: {
				correct:
					"Traces defense in depth across scoped identity, dark flag deploy, single-state canary drift detection, and instant flag shutoff.",
				partial:
					"Names a single post-merge control like canaries without showing how identity scoping and feature flags layer together.",
				wrong:
					"Concludes that once unit tests and code review pass, there is no way to stop national impact.",
			},
		},
		{
			id: "sad-03-blast-radius#6",
			question:
				"How would you explain to an insurance engineering VP the difference between evaluation gates and blast-radius controls, and why investing heavily in evals does not let you skip blast-radius caps?",
			answer:
				"Evaluation gates reduce the probability of shipping a defect before merge, whereas blast-radius controls cap the maximum business and regulatory severity when an unanticipated defect still escapes into production across novel real-world quote combinations.",
			explanation:
				"Offline evaluation suites only measure scenarios your team already thought to test, so rare multi-vehicle endorsements or new state-filing combinations will eventually slip past even a strict eval gate. Risk combines likelihood and severity: evals drive down likelihood, while blast-radius controls bound worst-case severity.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1",
					label: "Evals reduce defect likelihood or catch bugs before merge",
					keywords: ["probability", "likelihood", "before merge", "prevent", "pre merge"],
					required: true,
				},
				{
					id: "p2",
					label: "Blast-radius controls cap worst-case severity or impact post-merge",
					keywords: ["severity", "impact", "maximum", "caps the", "bounds", "limits", "contain"],
					required: true,
				},
				{
					id: "p3",
					label: "Offline evals miss unanticipated or novel production edge cases",
					keywords: ["unanticipated", "novel", "escapes", "edge case", "real world"],
				},
				{
					id: "p4",
					label: "Bounds business, financial, and state regulatory exposure",
					keywords: ["regulatory", "business", "financial", "filing", "quotes"],
				},
			],
			rubricSummary: {
				correct:
					"Distinguishes pre-merge likelihood reduction (evals) from post-merge severity capping (blast radius) and explains why novel production cases still escape.",
				partial:
					"Describes both mechanisms accurately but blurs the risk distinction between reducing probability and bounding worst-case impact.",
				wrong:
					"Claims a sufficiently high offline eval threshold eliminates the need for runtime blast-radius containment.",
			},
		},
	],
};
