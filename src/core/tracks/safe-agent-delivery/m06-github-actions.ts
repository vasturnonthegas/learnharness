import type { StudyTrackModule } from "../../tracks.ts";

export const module06GithubActions: StudyTrackModule = {
	id: "sad-06-github-actions",
	number: 6,
	title: "GitHub Actions for Agent Pipelines",
	shortTitle: "GitHub Actions",
	summary:
		"Harden agent CI/CD with Environments, required reviewers, OIDC federation, rulesets, SHA-pinned actions, and safe trigger design.",
	estimatedMinutes: 5,
	referenceFilePaths: [
		".github/CODEOWNERS",
		".github/workflows/pr-lane-router.yml",
		".github/workflows/lane2-hitl.yml",
		".github/workflows/lane3-ai-assisted.yml",
		".github/workflows/agent-evals-gate.yml",
	],
	spokenScript: [
		"Taj, up to this point we have designed lanes, sandboxes, blast-radius caps, kill-switches, and rollback paths. Now let us wire those controls into the enforcement engine most insurance carriers run every day: GitHub Actions. In a regulated insurer, system prompts and team conventions are strictly advisory. GitHub workflows, repository rulesets, and deployment environments turn advisory policy into server-side enforcement an agent cannot talk its way around.",
		"Start at the front door of every workflow: trigger choice and least-privilege permissions. Set top-level workflow permissions to contents read so every job starts with a read-only GitHub token. When checking out code, disable credential persistence on checkout so the runner never leaves an authenticated git token on disk for a dependency script or prompt-injected test to harvest. Just as important, avoid the pull request target trigger trap. Unlike a standard pull request event, the pull request target trigger runs in the trusted base branch context with write tokens and secrets unlocked. If it checks out and executes untrusted pull request head code, a compromised branch can steal secrets and push unauthorized commits. Keep pre-merge checks on standard pull request triggers routed through an always-on lane router workflow with read-only tokens.",
		"Next, lock down your continuous integration supply chain. Pinning third-party actions to a version tag like version four feels convenient, but Git tags are mutable pointers. If an upstream maintainer account is compromised and repoints that tag, your next policy-administration build runs hostile code. Pin every third-party action to an immutable forty-character commit hash backed by an organization allowlist of verified actions.",
		"Once checks run safely, server-side repository rulesets and code owners block an agent from bypassing merge controls. Rulesets require status checks, including your reusable kill-switch check and agent evals gate workflows, before any pull request merges. Putting your code owners file in the dot-github directory gives it top precedence, routing rating tables to actuarial reviewers and locking workflows in Lane Three. Watch one GitHub nuance: multiple teams on one code owners line use OR semantics, where any single team satisfies review. For true cross-team AND dual control across security and Sarbanes-Oxley compliance, add a custom required check, a GitHub App, or sequential environment gates. Because rulesets live server-side outside git, agents without admin rights cannot weaken them.",
		"Finally, split pre-merge pull request validation from post-merge deployment and compliance evidence. Run deployment and Sarbanes-Oxley evidence generation only post-merge on push to protected main, never on an unmerged pull request. Bind that post-merge job to a protected GitHub Environment like the policy admin canary environment instead of storing static cloud keys. Configure main branch policies, required independent reviewers with self-approval blocked, and a short wait timer as an abort window. GitHub pauses the job before running steps or exposing credentials until human approval lands, so your integrity-hashed evidence manifest records a verified approver on main.",
		"Only after approval does the job wake up with identity-token write permission scoped strictly to that deployment job. The runner exchanges a signed OpenID Connect token from GitHub with your cloud provider for a short-lived role expiring in minutes. Note that on an Environment job, GitHub sets the default subject claim to the repository and the policy admin canary environment, omitting branch and workflow refs. To also bind the branch or workflow ref, customize the OpenID Connect subject template or check separate token claims. Any run outside that approved environment fails the cloud handshake, proving independent human sign-off on every release.",
	].join("\n\n"),
	diagram: {
		title: "Hardened GitHub Actions Pipeline: Pre-Merge Router vs. Post-Merge Canary & SOX Evidence",
		caption:
			"An always-on pull_request router runs SHA-pinned kill-switch and eval checks with read-only, non-persistent checkouts before ruleset and .github/CODEOWNERS merge gates; post-merge push to main pauses at a protected GitHub Environment before minting a job-scoped OIDC token and emitting post-approval SOX evidence.",
		mermaid: [
			"flowchart TD",
			'  PR["pull_request -> pr-lane-router.yml (contents: read, persist-credentials: false)"] --> KS["Reusable PR Gates: kill-switch-check + agent-evals-gate (40-char SHA-Pinned)"]',
			'  KS --> RULE["Ruleset + .github/CODEOWNERS Merge Gate (No Self-Approval; Custom Check for AND Dual Control)"]',
			'  RULE --> PUSH["Post-Merge push to main -> Environment: policy-admin-canary (main Branch Policy + 5m Timer + Reviewer)"]',
			'  PUSH --> OIDC["Job-Scoped OIDC Exchange (id-token: write, sub: repo:ORG/REPO:environment:policy-admin-canary)"]',
			'  OIDC --> EVID["5% Canary Deploy + Post-Approval SHA-256 Integrity-Hashed SOX Manifest -> WORM Archive"]',
		].join("\n"),
	},
	workedExample: {
		title: "Tracing a Commercial Auto Rating Update Across pr-lane-router.yml and lane2-hitl.yml",
		scenario:
			"A policy-configuration coding agent opens pull request PR-418 modifying policy-admin/rating/pa-commercial-auto-2026.json to update Pennsylvania commercial auto deductible multipliers ahead of a scheduled state Department of Insurance filing date.",
		steps: [
			"Always-on read-only pull_request routing and pre-flight gates: Opening PR-418 triggers .github/workflows/pr-lane-router.yml on pull_request (never pull_request_target), reading lane-router.json from the protected base branch and invoking .github/workflows/lane2-hitl.yml via workflow_call with top-level permissions locked to contents: read. Job kill_switch verifies global, Lane 2, and agent switches fail-closed, while job evals checks out trusted fixtures via a 40-character commit-SHA-pinned actions/checkout with persist-credentials: false and enforces a 0.95 minimum golden-suite score with at most 0.01 regression.",
			"Ruleset merge gate, .github/CODEOWNERS semantics, and post-merge Environment hold: Server-side rulesets require passing status checks and .github/CODEOWNERS review while forbidding self-approval (because listing @acme-insurer/actuarial-reviewers and @acme-insurer/change-advisory on one GitHub CODEOWNERS line enforces OR semantics, carriers needing cross-team AND dual control pair CODEOWNERS with a custom required check/GitHub App or sequential Environment gates). After PR-418 merges, the push to protected main triggers deploy_canary_and_evidence targeting environment: policy-admin-canary — satisfying the Environment's main deployment branch policy and halting before any step runs until an independent actuarial reviewer approves and the 5-minute wait timer elapses.",
			"Post-approval SOX evidence manifest and WORM archive handoff: Running post-merge on protected main after Environment approval guarantees evidence never records an ephemeral PR merge SHA or a pre-approval placeholder approver. Inside the resumed job, scripts/generate-sox-evidence.mjs — a deterministic Node script with zero AI calls — binds the final main commit SHA, agent author, verified human approver login, and 0.96 eval score into a SHA-256 integrity-hashed JSON manifest, uploading sox-evidence-${{ github.sha }} via a SHA-pinned actions/upload-artifact for 90-day CI artifact retention before copying it into the immutable WORM archive covered in Module 7.",
			"Job-scoped OIDC federation with Environment subject-claim verification: Only inside the approved deploy_canary_and_evidence job does GitHub grant permissions { contents: read, id-token: write }. The runner exchanges a short-lived GitHub OIDC token — whose default Environment sub claim is repo:ORG/REPO:environment:policy-admin-canary (omitting ref and job_workflow_ref unless the repository OIDC subject template is customized or separate JWT claims are checked) — for a temporary, environment-scoped cloud role.",
			"Protected 5% single-state canary rollout: Using that temporary role, the job deploys the updated factors behind a 5% Pennsylvania canary feature flag under concurrency cancel-in-progress: false so neither the active canary release nor the post-approval SOX evidence upload is torn down mid-run by a subsequent push.",
		],
		takeaway:
			"Splitting read-only pull_request validation (via pr-lane-router.yml) from post-merge push deployment on protected main lets Environment branch policies match main, isolates id-token: write behind policy-admin-canary approval, and ensures every SHA-256 integrity-hashed SOX manifest binds a final main SHA and verified human approver.",
	},
	miniLab: {
		title: "Audit and Remediate Four Critical Flaws in a Starter Claims Workflow",
		objective:
			"Inspect an insecure starter GitHub Actions workflow for claims-adjudication rules — containing write-all permissions, mutable action tags, a static cloud secret, and a pull_request_target PR checkout — and remediate all four vulnerabilities using the hardened pr-lane-router.yml and lane2-hitl.yml pattern.",
		steps: [
			"Audit the starter claims-canary workflow: notice that it triggers on pull_request_target, declares top-level permissions: write-all, runs actions/checkout@v4 with ref: ${{ github.event.pull_request.head.sha }} (leaving persist-credentials at its default true), and deploys directly from the unmerged PR using a long-lived secret named PROD_CLOUD_STATIC_KEY.",
			"Fix Gap 1 (Unsafe pull_request_target head checkout): Route pre-merge PR validation through pull_request (via an always-on router like .github/workflows/pr-lane-router.yml calling reusable checks) and remove the explicit head-SHA checkout under base-branch secret context so untrusted PR diffs or prompt-injected test scripts cannot run with base-branch privileges.",
			"Fix Gap 2 (Over-privileged token and persisted git credentials): Replace permissions: write-all with top-level permissions: { contents: read } and add persist-credentials: false on every actions/checkout step so workspace subprocesses cannot harvest the runner token from .git/config or push unauthorized commits.",
			"Fix Gap 3 (Mutable third-party action tags): Compare the starter steps against .github/workflows/agent-evals-gate.yml and .github/workflows/lane2-hitl.yml, replacing mutable tags like @v4 on checkout and upload-artifact with verified 40-character release commit SHAs.",
			"Fix Gap 4 (Static cloud key and pre-merge deploy): Delete PROD_CLOUD_STATIC_KEY and run canary release plus post-approval SOX evidence generation post-merge on push to protected main in a separate deploy_canary_and_evidence job bound to environment: policy-admin-canary (with main deployment branch policy, required independent reviewers, prevent self-review, and a 5-minute wait timer) and job-scoped permissions: { contents: read, id-token: write } exchanging a short-lived OIDC token (default sub repo:ORG/REPO:environment:policy-admin-canary) for a temporary, environment-scoped cloud role.",
		],
		reflectionPrompt:
			"Suppose you migrated to OIDC federation and SHA-pinned every action, but accidentally placed id-token: write in the top-level workflow permissions block rather than strictly inside the Environment-gated deploy_canary_and_evidence job — how does GitHub's default Environment OIDC sub claim (repo:ORG/REPO:environment:policy-admin-canary) versus a wildcarded repo:ORG/REPO:* cloud trust policy decide whether an earlier unapproved test step could assume your deployment role?",
	},
	citations: [
		{
			label: "GitHub Docs — Security Hardening for GitHub Actions",
			source: "GitHub Official Documentation (Actions Security Guides)",
			url: "https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions",
			verified: true,
			note: "Covers least-privilege GITHUB_TOKEN permissions, pinning third-party actions to full-length commit SHAs, persist-credentials hardening, and mitigating pull_request_target untrusted-checkout risks.",
		},
		{
			label: "GitHub Docs — About Security Hardening with OpenID Connect",
			source: "GitHub Official Documentation (OpenID Connect in GitHub Actions)",
			url: "https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/about-security-hardening-with-openid-connect",
			verified: true,
			note: "Specifies short-lived OIDC token exchange via id-token: write; documents that jobs bound to an Environment receive default sub claim repo:ORG/REPO:environment:ENV (requiring custom OIDC subject templates or separate JWT claim checks to also bind ref or job_workflow_ref).",
		},
		{
			label: "GitHub Docs — Managing Environments for Deployment",
			source: "GitHub Official Documentation (Actions Deployments & Environments)",
			url: "https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment",
			verified: true,
			note: "Documents Environment protection rules including required reviewers, preventing self-review, wait timers, deployment branch policies (matched by post-merge push runs on main), and pre-approval job holds.",
		},
		{
			label: "GitHub Docs — About Rulesets & About Code Owners",
			source: "GitHub Official Documentation (Repository Governance, Rulesets & CODEOWNERS)",
			url: "https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets",
			verified: true,
			note: "Details server-side rulesets enforcing required status checks and .github/CODEOWNERS reviews (note: multiple teams on a single CODEOWNERS line enforce OR semantics in GitHub, so cross-team AND dual control requires a custom check/App or sequential Environment gates).",
		},
		{
			label: "Reference Environment Name (policy-admin-canary), 5-Minute Wait Timer, and 90-Day CI Artifact Handoff",
			source: "LearnHarness Reference Architecture (.github/workflows/pr-lane-router.yml, lane2-hitl.yml & lane3-ai-assisted.yml)",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement; copy 90-day CI artifacts into long-term WORM retention (Module 7) and calibrate Environment names and wait-timer durations to your carrier's ITGC control matrix.",
		},
	],
	items: [
		{
			id: "sad-06-github-actions#1",
			question:
				"Walk me through how a protected GitHub Environment like the policy admin canary environment enforces human oversight on a post-merge, agent-drafted rating change, and what happens to the deployment job before approval lands.",
			answer:
				"On a post-merge push to protected main, GitHub pauses the deployment job before running any steps or exposing environment credentials until deployment branch policies match main, an independent required reviewer approves with self-approval blocked, and any configured wait timer expires as an abort window.",
			explanation:
				"Running deployment post-merge on push to main ensures the protected Environment's branch policy matches main rather than an unmerged PR ref. GitHub's control plane holds the job prior to pre-execution secret or OIDC exposure, enforces SOX segregation of duties by blocking self-approval, and records a verified approver before any release or post-approval evidence step runs.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "pre-execution-pause",
					label: "Explains that GitHub pauses the deployment job pre-execution before steps run or credentials are exposed",
					keywords: ["pauses", "halts", "holds", "before deploy", "before running", "before steps", "pre execution", "waiting"],
					required: true,
				},
				{
					id: "independent-reviewer-no-self",
					label: "Requires independent human reviewer sign-off with self-approval prevented",
					keywords: ["independent", "reviewer", "approves", "self approval", "self review", "segregation"],
					required: true,
				},
				{
					id: "wait-timer",
					label: "Includes a wait timer providing a cooling-off or abort window",
					keywords: ["timer", "wait", "cooling off", "abort", "minutes", "delay"],
				},
				{
					id: "branch-policy",
					label: "Enforces deployment branch policies restricting releases to protected main post-merge",
					keywords: ["branch policy", "branch policies", "protected main", "protected branch", "post merge", "allowed"],
				},
			],
			rubricSummary: {
				correct:
					"Explains that on post-merge push to main, the Environment holds the job prior to credential exposure until main branch policy checks, independent non-self reviewer approval, and the wait timer clear.",
				partial:
					"Mentions human approval on the Environment, but misses pre-execution credential isolation, self-review blocking, protected main branch policies, or wait timers.",
				wrong:
					"Assumes the job starts with deployment credentials immediately on an unmerged PR or relies on in-script checks instead of platform-enforced Environment rules.",
			},
		},
		{
			id: "sad-06-github-actions#2",
			question:
				"Why should an insurer replace static cloud access keys in GitHub Secrets with OpenID Connect federation for agent deployment pipelines, and how does the cloud role restrict which runs can assume it?",
			answer:
				"Static secrets live indefinitely and risk exfiltration across runs, whereas OIDC mints a short-lived token per approved job using identity-token write permission. The cloud trust policy validates audience and subject claims—defaulting on Environment jobs to binding the repository and environment name, with custom OIDC subject templates or separate JWT claims used to also bind ref or workflow path.",
			explanation:
				"Long-lived cloud keys stored in CI secrets create standing credential-theft exposure whenever any build step is compromised. With OpenID Connect, no static key exists in GitHub; when a job targets a protected Environment, GitHub's default sub claim is repo:ORG/REPO:environment:ENV (omitting ref and job_workflow_ref unless customized via GitHub's OIDC subject template or validated through separate JWT claims alongside Environment branch policies).",
			difficulty: "core",
			rubricPoints: [
				{
					id: "eliminate-static-keys",
					label: "Contrasts standing theft risk of long-lived static secrets against ephemeral short-lived tokens",
					keywords: ["static", "short lived", "ephemeral", "temporary", "expires", "rotation"],
					required: true,
				},
				{
					id: "oidc-id-token",
					label: "Describes job-scoped OIDC token exchange enabled by identity-token write permission",
					keywords: ["oidc", "openid", "id token", "identity token", "exchange", "federation"],
					required: true,
				},
				{
					id: "subject-audience-claims",
					label: "Validates audience and subject claims inside the cloud IAM trust policy",
					keywords: ["claims", "subject", "audience", "trust policy", "validates"],
				},
				{
					id: "repo-ref-env-binding",
					label: "Binds cloud role assumption to repository and approved environment (plus custom subject templates or JWT claims for ref/workflow)",
					keywords: ["repository", "environment", "subject template", "jwt claims", "scoped", "binding"],
				},
			],
			rubricSummary: {
				correct:
					"Contrasts static secret exposure against short-lived OIDC token exchange and explains cloud trust validation on audience and default repo-plus-environment subject claims (noting custom subject templates or separate JWT claims to also bind ref/workflow).",
				partial:
					"Knows OIDC replaces long-lived secrets with temporary tokens, but omits how cloud trust policies validate audience and environment-scoped subject claims.",
				wrong:
					"Recommends storing static cloud keys in repository secrets or granting broad unscoped OIDC trust across all repositories and environments.",
			},
		},
		{
			id: "sad-06-github-actions#3",
			question:
				"How do repository rulesets, required status checks, and code owners work together to stop an autonomous coding agent from merging unverified insurance logic or weakening its own CI gates?",
			answer:
				"Server-side rulesets block merges until required status checks like the lane router, kill-switch check, and agent evals gate pass and designated code owners approve—adding a custom check or sequential Environment gate when cross-team AND dual control is needed beyond GitHub's single-line OR code owners rule. Locking workflows, code owners, and lane configs under security and compliance ownership outside agent admin rights stops the agent from weakening or bypassing those gates.",
			explanation:
				"Repository rulesets reside in GitHub's server-side control plane outside the git tree, so an agent with code-push access cannot disable merge gates. Placing code owners at .github/CODEOWNERS enforces domain review, while recognizing that multi-team lines in GitHub CODEOWNERS use OR semantics ensures architects add a custom required check, GitHub App, or sequential Environment gates whenever SOX requires cross-team AND dual control.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "server-rulesets-checks",
					label: "Enforces server-side rulesets requiring status checks like lane routing, kill-switch check, and agent evals gate",
					keywords: ["ruleset", "status check", "required status", "evals", "branch protection", "server side"],
					required: true,
				},
				{
					id: "codeowners-domain-signoff",
					label: "Mandates path-scoped code owners approval (noting OR semantics on multi-team lines vs custom checks for AND dual control)",
					keywords: ["codeowners", "code owners", "owners", "actuarial", "compliance", "domain"],
					required: true,
				},
				{
					id: "protect-governance-files",
					label: "Locks workflow files, code owners, and lane configs under security and compliance ownership",
					keywords: ["workflows", "governance", "security", "configs", "lane 3", "lane three"],
				},
				{
					id: "no-agent-bypass",
					label: "Keeps ruleset administration and bypass permissions outside agent identities",
					keywords: ["bypass", "admin", "outside", "weaken", "disable"],
				},
			],
			rubricSummary: {
				correct:
					"Connects server-side rulesets, mandatory status checks, and code owners reviews (including OR-vs-AND dual-control nuances) with locking CI governance paths against agent tampering.",
				partial:
					"Mentions branch protection or code owners, but misses required agent status checks or how governance files and rulesets themselves stay outside agent control.",
				wrong:
					"Assumes an agent will respect workflow checks voluntarily without server-side rulesets and protected code owners enforcement.",
			},
		},
		{
			id: "sad-06-github-actions#4",
			question:
				"A client team pins third-party GitHub Actions to version tags like version four across their policy-administration workflows. Explain the supply-chain failure mode that exposes them to and how you harden action dependencies.",
			answer:
				"Git version tags like version four are mutable pointers that a compromised upstream publisher can repoint to malicious code, hijacking every subsequent build. Hardening requires pinning every third-party action to an immutable forty-character commit SHA and enforcing an organization allowlist of verified actions.",
			explanation:
				"CI supply-chain attacks routinely exploit hijacked maintainer accounts by moving existing major-version tags to inject credential harvesters into downstream runners. Full 40-character Git commit SHAs are cryptographically bound to exact source content, ensuring audited action code cannot silently change without an explicit reviewed update.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "mutable-tag-hijack",
					label: "Explains that Git version tags like version four are mutable and can be repointed after upstream compromise",
					keywords: ["mutable", "tags", "repoint", "moved", "upstream", "compromised"],
					required: true,
				},
				{
					id: "full-commit-sha",
					label: "Pins every third-party action to an immutable full 40-character commit SHA",
					keywords: ["sha", "commit", "immutable", "forty", "hash", "pinning"],
					required: true,
				},
				{
					id: "action-allowlist-review",
					label: "Pairs SHA pinning with an organization action allowlist and reviewed updates",
					keywords: ["allowlist", "verified", "organization", "trusted", "audit"],
				},
			],
			rubricSummary: {
				correct:
					"Identifies mutable Git tag hijacking as the supply-chain vector and prescribes full 40-character commit-SHA pinning backed by an action allowlist.",
				partial:
					"Recommends SHA pinning for security, without clearly explaining why version tags are mutable pointers vulnerable to upstream repointing.",
				wrong:
					"Treats major or minor Git version tags as immutable or sufficient for regulated CI supply-chain integrity.",
			},
		},
		{
			id: "sad-06-github-actions#5",
			question:
				"On an insurance carrier's claims or rating repository, why is combining the pull request target trigger with checking out and executing code from an incoming pull request head one of the most dangerous antipatterns in GitHub Actions?",
			answer:
				"Unlike a standard pull request trigger, the pull request target trigger runs in the trusted base branch context with repository secrets unlocked and potential write permissions. Checking out and running untrusted PR head code inside that privileged runner lets malicious diffs or prompt-injected branches steal secrets and push unauthorized changes.",
			explanation:
				"GitHub designed the pull request target trigger for metadata operations like labeling using trusted base-branch workflow code without executing incoming changes. As soon as a job checks out the untrusted PR head SHA and runs build scripts, linters, or tests, attacker-controlled code inherits every secret and token privilege of the base branch.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "base-branch-context",
					label: "Recognizes that the pull request target trigger runs in the trusted base branch context with secrets and elevated permissions",
					keywords: ["base branch", "base", "secrets", "privileged", "write", "trusted"],
					required: true,
				},
				{
					id: "untrusted-head-execution",
					label: "Identifies checking out and running untrusted PR head code, tests, or build scripts as the exploit path",
					keywords: ["checkout", "checking out", "untrusted", "head", "fork", "execute"],
					required: true,
				},
				{
					id: "exfiltration-tampering-impact",
					label: "Describes the resulting blast radius: secret theft and unauthorized repository writes",
					keywords: ["steal", "exfiltrate", "push", "unauthorized", "compromise", "theft"],
				},
				{
					id: "safe-pull-request-alternative",
					label: "Contrasts against standard pull request triggers running with read-only permissions",
					keywords: ["standard pull request", "read only", "standard", "unprivileged", "separate"],
				},
			],
			rubricSummary: {
				correct:
					"Explains how the pull request target trigger grants base-branch secrets and token privileges that untrusted PR head code can hijack upon checkout and execution.",
				partial:
					"Knows the pull request target trigger is risky around PRs, but misses the interaction between base-branch secret context and checking out untrusted head code.",
				wrong:
					"Confuses the pull request target trigger with standard pull request triggers or assumes checking out the PR head inside it is sandboxed.",
			},
		},
		{
			id: "sad-06-github-actions#6",
			question:
				"In an insurer's policy-administration CI pipeline, explain why hardened agent workflows combine top-level contents read permissions on the GitHub token with credential persistence disabled on checkout, and what failure mode stays open if you omit either one.",
			answer:
				"Top-level contents read permissions on the GitHub token enforce default least privilege across workflow jobs, while disabling credential persistence stops checkout from storing the runner token in workspace git config on disk. Omitting either leaves excess write scope or local token exposure that compromised dependencies and prompt-injected scripts can abuse.",
			explanation:
				"If workflow-level permissions remain permissive, every job inherits write scopes to repository contents or pull requests that a rogue tool call or dependency script can abuse. Even with narrow token scopes, leaving credential persistence enabled writes the active runner token into the workspace git configuration where any subprocess can read it off disk.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "default-least-privilege",
					label: "Locks top-level workflow GitHub token permissions to contents read and elevates only per job",
					keywords: ["least privilege", "contents read", "read only", "top level", "workflow level", "default", "minimal"],
					required: true,
				},
				{
					id: "non-persistent-git-cred",
					label: "Explains that disabling credential persistence prevents writing the token into workspace git config on disk",
					keywords: ["persist", "persistence", "disk", "git config", "workspace", "stored"],
					required: true,
				},
				{
					id: "rogue-script-exfil",
					label: "Blocks compromised dependencies, build steps, or prompt-injected scripts from harvesting or pushing with the token",
					keywords: ["dependencies", "injected", "scripts", "harvesting", "pushing", "exfiltrate"],
				},
				{
					id: "residual-scope-exposure",
					label: "Notes that omitting either control leaves excess write scope or local credential exposure open to subprocesses",
					keywords: ["write scope", "subprocess", "token exposure", "credential exposure", "abuse"],
				},
			],
			rubricSummary: {
				correct:
					"Explains both top-level read-only GitHub token scoping and preventing on-disk git credential persistence against compromised dependencies or injected scripts.",
				partial:
					"Covers either least-privilege token permissions or disabling credential persistence, without explaining how the other closes on-disk or scope-level abuse.",
				wrong:
					"Leaves default write permissions on the GitHub token or assumes workspace subprocesses cannot access credentials persisted by checkout.",
			},
		},
	],
};
