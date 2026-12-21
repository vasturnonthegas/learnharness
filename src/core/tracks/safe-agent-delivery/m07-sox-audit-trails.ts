import type { StudyTrackModule } from "../../tracks.ts";

export const module07SoxAuditTrails: StudyTrackModule = {
	id: "sad-07-sox-audit-trails",
	number: 7,
	title: "SOX-Scoped Audit Trails",
	shortTitle: "SOX Audit Trails",
	summary:
		"Design segregation of duties, tamper-evident change evidence, and immutable logs that satisfy SOX ITGCs and real auditor walkthroughs.",
	estimatedMinutes: 5,
	referenceFilePaths: [
		"scripts/generate-sox-evidence.mjs",
		".github/workflows/lane2-hitl.yml",
		"lane-router.json",
		".github/CODEOWNERS",
	],
	spokenScript:
		"Welcome to Module Seven, Taj. When you deploy coding agents inside a regulated insurance carrier, velocity means nothing if you cannot survive a Sarbanes-Oxley audit. Whenever an agent touches a policy administration system, a state rating table, a claims adjudication rule, or a billing ledger, that change sits squarely inside financial reporting scope.\n\n" +
		"Let us get the regulatory foundation completely accurate first. Sarbanes-Oxley Section 302 requires executives to certify disclosure controls and procedures, while Section 404a requires management to assess Internal Control over Financial Reporting. External auditor attestation under Section 404b applies to accelerated and large accelerated public filers, whereas private and mutual insurers often follow the state NAIC Model Audit Rule instead. To test these controls in practice, auditors rely on the COSO internal control framework and Public Company Accounting Oversight Board Auditing Standards 2201 and 1105, evaluating IT general controls across program change management, access to programs and data, and computer operations. Here is a nuance that earns immediate credibility with compliance teams: SOX never mandates specific AI tools, SHA-256 JSON manifests, or three-lane pipeline naming. Those are engineering implementations we design to satisfy IT general control objectives cleanly and repeatably.\n\n" +
		"The first control objective that breaks with naive agent setups is Segregation of Duties. No single identity may both author a financial code change and authorize or push it into production. For agentic delivery, that means enforcing three distinct boundaries: an explicit per-agent identity that opens the pull request, an independent human approver such as an actuarial reviewer or underwriting lead who is never the author, and a separate production deployment control using short-lived federated credentials. Watch out for shared bot accounts. If five engineers and two automation jobs share one service credential, attribution collapses, and an auditor cannot prove that the person who approved a pull request did not also trigger the bot that wrote or deployed it.\n\n" +
		"Next, design an unbroken change evidence chain for every SOX-scoped release. Start with the change ticket and business rationale, link it to the exact git diff and commit hash, and record the agent identity along with prompt and model metadata. Then attach deterministic evaluation scores, kill-switch run logs, the independent human approval identity with its UTC timestamp, and the production deployment receipt, sealing the bundle with a cryptographic SHA-256 integrity digest. Always generate that evidence manifest with a plain deterministic script, never a language model, so there is zero chance of hallucinated hashes, drifting schemas, or prompt injection corrupting your audit record.\n\n" +
		"That manifest is only trustworthy if nobody who ships code can rewrite history. Ship your evidence manifests and workflow logs to write-once, read-many storage with append-only retention, clock-synced UTC timestamps, and strict access separation so neither coding agents nor application developers hold permissions to edit or delete audit records. Retention windows vary by carrier policy and regulator, often spanning multiple years, so treat a concrete figure like seven years as an illustrative enterprise heuristic rather than a single universal statute.\n\n" +
		"Finally, design for what auditors actually ask for during walkthroughs and testing. They do not just inspect one tidy pull request you hand them. They request the complete population of production changes for the audit period and test Information Produced by the Entity for completeness and accuracy by reconciling your change tickets against raw production deployment logs to catch shadow or unapproved deploys. They pull random samples for end-to-end walkthroughs, verify that emergency break-glass hotfixes received retrospective independent approval, and inspect periodic user access reviews covering both human approvers and bot accounts. Wire this chain directly into continuous integration from day one, Taj, and audit season turns from a fire drill into a calm, repeatable query.",
	diagram: {
		title: "SOX-Scoped Agent Change Evidence & Auditor Reconciliation Chain",
		caption:
			"Each regulated change flows through distinct identities, deterministic CI gates, a zero-AI SHA-256 manifest, and access-separated WORM storage, enabling auditors to reconcile the full change population against raw deployment logs.",
		mermaid: [
			"flowchart TD",
			'  T["Change Ticket (Business Rationale)"] --> PR["Agent PR (Distinct Agent ID + Commit SHA)"]',
			'  PR --> EV["Eval & Kill-Switch Logs (Deterministic CI)"]',
			'  EV --> AP["Independent Human Approval (SoD Enforced)"]',
			'  AP --> MF["Plain Script SHA-256 Manifest (Zero AI)"]',
			'  MF --> WM["WORM Audit Archive (Append-Only UTC Logs)"]',
			'  DR["Production Deployment Receipts"] --> AU["Auditor Walkthrough & Population Reconciliation (IPE)"]',
			'  WM --> AU',
		].join("\n"),
	},
	workedExample: {
		title: "Q4 Auditor Walkthrough of Lane 2 Rating-Table Change CHG-2026-0412",
		scenario:
			"During a Q4 SOX 404 ITGC audit at a property-and-casualty insurer, external auditors sample rating-table update CHG-2026-0412 under policy-admin/rating/ drafted by policy-config-agent in lane2-hitl, and ask engineering to demonstrate authorization, Segregation of Duties, evidence integrity, and population completeness.",
		steps: [
			"Trace business rationale to exact code: Link ticket CHG-2026-0412 (actuarial filing note for Q4 deductible adjustments) to the Git pull request diff, commit SHA abc1234def5678, and CI run metadata capturing policy-config-agent, model identifier, and prompt template digest.",
			"Verify automated controls and deterministic manifest generation: Confirm lane2-hitl.yml passed kill-switch-check and agent-evals-gate (evalScore 0.96 meeting the 0.95 minimum), then ran scripts/generate-sox-evidence.mjs — a plain Node script with zero AI calls — to emit canonical JSON sealed with a SHA-256 digest.",
			"Prove Segregation of Duties across distinct identities: Show that generate-sox-evidence.mjs exits non-zero (code 2) if actor and approver match, .github/CODEOWNERS enforced actuarial/underwriting review (underwriter-lead-example), and the policy-admin-canary environment gated OIDC deployment behind an independent reviewer — proving policy-config-agent != underwriter-lead-example != federated deployment role.",
			"Reconcile population completeness (IPE check): Pull the complete Q4 production deployment log from the access-separated WORM archive (https://audit-archive.example.com/sox-itgc) and join every deployment receipt against approved change tickets and SHA-256 manifests. Any production deploy lacking a matched ticket and approval immediately flags as a shadow or unapproved change.",
		],
		takeaway:
			"Auditors trust deterministic, machine-verifiable chains over ad-hoc screenshots: distinct identities enforce SoD, a zero-AI script seals tamper-evident manifests, and reconciling raw deployment logs against change tickets proves IPE completeness across the entire quarter.",
	},
	miniLab: {
		title: "Prepare a Mock SOX PBC Evidence Packet for Normal and Break-Glass Changes",
		objective:
			"Assemble a Prepared-by-Client (PBC) audit evidence checklist covering one routine Lane 2 rating change and one emergency break-glass hotfix, including population completeness reconciliation and user access review proof.",
		steps: [
			"Inspect scripts/generate-sox-evidence.mjs, .github/workflows/lane2-hitl.yml, lane-router.json, and .github/CODEOWNERS to map which evidence fields CI generates automatically versus which controls come from GitHub branch rulesets and deployment environments.",
			"Draft the PBC checklist for one routine Lane 2 change: change ticket and business rationale, Git diff and commit SHA, distinct agent identity with model and prompt metadata, kill-switch and eval CI logs, independent CODEOWNERS human approval with UTC timestamp, deployment receipt, and the SHA-256 manifest archived in WORM storage.",
			"Draft the PBC checklist for one emergency break-glass hotfix (for example, halting a mispriced quote factor during a state catastrophe freeze): incident ticket documenting urgency, time-bounded break-glass elevation log with UTC start and end timestamps, commit SHA and deployment receipt, and retrospective independent human review and approval completed within policy SLA.",
			"Specify the IPE population completeness query: define how you export every production deployment for the quarter from the deployment platform, join it to change tickets and SHA-256 manifests, and document zero unreconciled shadow deploys.",
			"Add a quarterly user access review (UAR) checklist item listing all human approvers, repository administrators, and bot or agent identities — confirming zero shared bot accounts and verifying that no coding agent or developer holds write/delete permissions on the WORM audit archive.",
		],
		reflectionPrompt:
			"Suppose an auditor pulls an emergency break-glass deployment from your production log and confirms the code fix itself was technically sound — why can it still produce a SOX ITGC deficiency if retrospective independent approval or WORM log separation is missing?",
	},
	citations: [
		{
			label: "Sarbanes-Oxley Act of 2002 — Sections 302, 404(a), and 404(b) (and State NAIC Model Audit Rule)",
			source: "Public Law 107-204 (U.S. Congress) / NAIC Model Audit Rule",
			url: "https://www.congress.gov/bill/107th-congress/house-bill/3763",
			verified: true,
			note: "Establishes executive certification of disclosure controls (§302), management assessment of Internal Control over Financial Reporting (§404(a)), and external auditor attestation (§404(b), required for accelerated and large accelerated public filers; non-accelerated filers and emerging growth companies are exempt from §404(b)). Large private and mutual insurers commonly follow comparable ICFR controls under the state NAIC Model Audit Rule (MAR). Neither prescribes specific AI tools or JSON manifest formats.",
		},
		{
			label: "PCAOB Auditing Standards No. 2201 (AS 2201) & No. 1105 (AS 1105.10)",
			source: "Public Company Accounting Oversight Board — Audit of ICFR & Audit Evidence (IPE)",
			url: "https://pcaobus.org/oversight/standards/auditing-standards/details/AS2201",
			verified: true,
			note: "AS 2201 governs ICFR audits and IT General Controls (Program Change Management, Access to Programs and Data, Computer Operations); together with AS 1105.10, it governs testing completeness and accuracy of Information Produced by the Entity (IPE).",
		},
		{
			label: "COSO Internal Control — Integrated Framework (2013)",
			source: "Committee of Sponsoring Organizations of the Treadway Commission",
			url: "https://www.coso.org/internal-control",
			verified: true,
			note: "Widely adopted control framework for designing and evaluating ICFR, including control activities such as Segregation of Duties and continuous monitoring.",
		},
		{
			label: "NIST SP 800-53 Rev. 5 — AU-9, AU-9(1), AU-9(4) & AU-9(5) Protection of Audit Information",
			source: "National Institute of Standards and Technology",
			url: "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final",
			verified: true,
			note: "Specifies protecting audit information and logging tools from unauthorized access, modification, and deletion, including hardware write-once media (AU-9(1)), restricting management to a subset of privileged users (AU-9(4)), and dual authorization for audit changes (AU-9(5)).",
		},
		{
			label: "Illustrative Multi-Year Retention (e.g., 7 Years), SHA-256 Manifest Schema, and CHG-2026-0412",
			source: "LearnHarness Reference Architecture (scripts/generate-sox-evidence.mjs)",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement; actual retention periods, manifest schemas, and change-ticket formats vary by company policy, external auditor expectations, and state insurance regulators.",
		},
	],
	items: [
		{
			id: "sad-07-sox-audit-trails#1",
			question:
				"How do Sarbanes-Oxley Sections 302 and 404 and IT general controls apply when coding agents change insurance software, and what does SOX not prescribe?",
			answer:
				"Section 302 requires executive certification of disclosure controls and Section 404 requires assessed internal controls over financial reporting, tested via PCAOB AS 2201 and COSO ITGCs for change management, access, and operations. SOX does not mandate specific AI tools, SHA-256 JSON manifests, or three-lane naming.",
			explanation:
				"Whenever coding agents modify policy-admin, rating, claims, or billing systems, they fall inside ICFR scope and must satisfy ITGC objectives for authorized changes and access control. Statutes set control objectives rather than specific engineering tools, so manifests and three-lane pipelines are illustrative controls chosen to prove compliance.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "sox-302-404",
					label: "Explains SOX Section 302 certification and Section 404 internal control over financial reporting (ICFR)",
					keywords: ["302", "404", "icfr", "financial reporting", "certification"],
					required: true,
				},
				{
					id: "itgc-pillars",
					label: "Connects agents to ITGC pillars under PCAOB AS 2201 or COSO (change management, access, operations)",
					keywords: ["itgc", "change management", "access", "pcaob", "coso", "operations"],
					required: true,
				},
				{
					id: "not-prescribed",
					label: "Clarifies SOX does not mandate specific AI tools, SHA-256 JSON manifests, or 3-lane naming",
					keywords: ["not mandate", "not prescribe", "illustrative", "specific ai", "manifest", "naming"],
					required: true,
				},
				{
					id: "control-objectives",
					label: "Distinguishes statutory control objectives from chosen engineering implementations",
					keywords: ["objective", "implementation", "satisfy", "control"],
				},
			],
			rubricSummary: {
				correct:
					"Accurately distinguishes SOX §§302/404 and ITGC objectives under PCAOB AS 2201 and COSO from non-prescribed implementations like JSON manifests or lane naming.",
				partial:
					"Explains SOX financial-reporting scope or ITGCs, but blurs statutory requirements with specific engineering artifacts like SHA-256 manifests.",
				wrong:
					"Claims SOX directly mandates specific AI tools or JSON manifest formats, or omits how ITGCs govern financial software changes.",
			},
		},
		{
			id: "sad-07-sox-audit-trails#2",
			question:
				"How do you enforce Segregation of Duties for agentic delivery at a regulated insurer, and why do shared bot accounts break that control?",
			answer:
				"Use distinct identities so the agent or author opening a pull request cannot approve its own change or deploy directly to production; an independent human approves and a separate controlled pipeline deploys. Shared bot accounts destroy attribution and let one person bypass Segregation of Duties.",
			explanation:
				"SOX change management requires that no single actor both creates and authorizes or promotes a production financial change. Sharing one bot credential across multiple engineers or automations destroys individual attribution, making it impossible to prove to an auditor that author, approver, and deployer were genuinely independent.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "no-self-approval",
					label: "Prevents the agent or author identity from approving its own PR or pushing directly to production",
					keywords: ["cannot approve", "own change", "own pr", "self approval", "directly"],
					required: true,
				},
				{
					id: "three-distinct-roles",
					label: "Separates author or agent identity, independent human approver, and production deployment control",
					keywords: ["distinct", "independent", "separate", "deploy", "pipeline", "approver"],
					required: true,
				},
				{
					id: "shared-bot-breaks-attribution",
					label: "Explains that shared bot accounts break attribution and allow SoD bypass",
					keywords: ["shared", "bot", "attribution", "bypass", "credential"],
					required: true,
				},
				{
					id: "explicit-identities",
					label: "Assigns explicit non-shared identities to every agent and human participant",
					keywords: ["agent", "human", "identity", "identities", "traceable"],
				},
			],
			rubricSummary: {
				correct:
					"Separates author/agent, independent human approver, and production deployment control while clearly explaining how shared bot accounts destroy attribution and SoD.",
				partial:
					"States that agents need human approval, but misses either deployment separation or why shared bot credentials invalidate attribution.",
				wrong:
					"Allows an agent or shared bot credential to approve or push production changes without independent human separation.",
			},
		},
		{
			id: "sad-07-sox-audit-trails#3",
			question:
				"Walk me through the end-to-end change evidence chain you need for a single SOX-scoped agent change from initial request to production release.",
			answer:
				"Link the change ticket and business rationale to the exact git diff and commit SHA, agent identity with prompt and model metadata, deterministic eval and CI logs, independent human approval identity and timestamp, deployment receipt, and a cryptographic integrity hash.",
			explanation:
				"Auditors verify every link from authorization to release so code cannot be altered after review. Binding the ticket rationale, commit SHA, agent and model metadata, CI eval results, human approval timestamp, and deployment receipt under one integrity hash proves the exact approved artifact reached production.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "ticket-and-commit",
					label: "Connects the change ticket and business rationale to the exact git diff and commit SHA",
					keywords: ["ticket", "rationale", "commit", "diff", "sha"],
					required: true,
				},
				{
					id: "agent-and-eval-evidence",
					label: "Captures agent identity, prompt or model metadata, and deterministic eval or CI run logs",
					keywords: ["agent", "model", "prompt", "eval", "ci", "logs"],
					required: true,
				},
				{
					id: "human-approval-and-deploy",
					label: "Records independent human approval identity and timestamp plus the production deployment receipt",
					keywords: ["approval", "timestamp", "deployment", "receipt", "human"],
					required: true,
				},
				{
					id: "integrity-hash",
					label: "Seals the evidence bundle with a cryptographic integrity hash such as SHA-256",
					keywords: ["hash", "integrity", "digest", "cryptographic", "tamper"],
				},
			],
			rubricSummary: {
				correct:
					"Traces the complete chain from ticket rationale and commit SHA through agent metadata, eval logs, human approval, deployment receipt, and integrity hash.",
				partial:
					"Includes pull request reviews and tickets, but drops key links such as agent metadata, deployment receipts, or cryptographic integrity hashing.",
				wrong:
					"Treats a ticket number or merged PR alone as sufficient SOX change evidence without linking CI, approval, and deployment proof.",
			},
		},
		{
			id: "sad-07-sox-audit-trails#4",
			question:
				"Why do SOX audit trails require write-once, read-many immutability and access separation from coding agents and developers, and how should you handle timestamps and retention?",
			answer:
				"WORM append-only storage with access separation ensures neither coding agents nor developers who push code can edit or delete audit history. Pair it with clock-synced UTC timestamps for accurate event ordering and multi-year retention set by company policy and regulators rather than fixed guesses.",
			explanation:
				"Under NIST AU-9 and SOX ITGCs, audit logs lose evidentiary value if the same developers or agent service accounts who modify production code can alter or erase log history. Synchronizing UTC clocks prevents timeline disputes, and aligning multi-year retention to carrier policy and regulators ensures evidence survives multi-year examinations.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "worm-append-only",
					label: "Uses WORM or append-only storage so historical audit logs cannot be edited or deleted",
					keywords: ["worm", "write once", "append", "immutable", "delete", "edit"],
					required: true,
				},
				{
					id: "access-separation",
					label: "Separates audit archive write and delete permissions from agents and developers who push code",
					keywords: ["separation", "separate", "access", "developers", "agents", "permissions"],
					required: true,
				},
				{
					id: "utc-timestamps",
					label: "Enforces clock-synced UTC timestamps for reliable chronological ordering",
					keywords: ["utc", "timestamp", "clock", "synced", "ordering"],
				},
				{
					id: "policy-retention",
					label: "Notes that multi-year retention varies by company policy and regulatory requirements",
					keywords: ["retention", "policy", "regulator", "years", "archive"],
				},
			],
			rubricSummary: {
				correct:
					"Explains WORM append-only immutability, strict access separation from agents and developers, clock-synced UTC timestamps, and policy-driven multi-year retention.",
				partial:
					"Mentions immutable logs or retention, but overlooks separating archive permissions from developers and agents or synchronized UTC timestamps.",
				wrong:
					"Stores audit logs in mutable repositories or buckets accessible to coding agents or deploying developers.",
			},
		},
		{
			id: "sad-07-sox-audit-trails#5",
			question:
				"During a real SOX walkthrough and audit test, what do external auditors actually ask for beyond one clean pull request, and how do they catch shadow deployments?",
			answer:
				"Auditors ask for the full population of production changes for the period and test IPE completeness and accuracy by reconciling tickets against raw deployment logs to catch shadow deploys. They also run random sample walkthroughs, inspect retrospective break-glass approvals, and check user access reviews.",
			explanation:
				"Reviewing one cherry-picked PR cannot prove unauthorized code never bypassed CI. Reconciling the full deployment log against change tickets validates Information Produced by the Entity, while random sampling, retrospective break-glass reconciliation, and periodic user access reviews confirm controls operated consistently across the entire audit window.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "population-and-ipe",
					label: "Requests the full change population and tests IPE completeness and accuracy against deployment logs",
					keywords: ["population", "completeness", "ipe", "reconcil", "deployment log", "shadow"],
					required: true,
				},
				{
					id: "sample-walkthroughs",
					label: "Performs random sample selection and end-to-end walkthroughs across the audit period",
					keywords: ["sample", "random", "walkthrough", "end to end", "trace"],
					required: true,
				},
				{
					id: "break-glass-reconciliation",
					label: "Checks that emergency break-glass changes were reconciled retrospectively with independent approval",
					keywords: ["emergency", "retrospective", "after the fact", "hotfix", "break"],
				},
				{
					id: "user-access-reviews",
					label: "Reviews periodic user access reviews covering human approvers and bot or agent accounts",
					keywords: ["access review", "user access", "uar", "recertif", "privileges"],
				},
			],
			rubricSummary: {
				correct:
					"Covers full-population IPE reconciliation against deployment logs to catch shadow deploys, plus random sampling, retrospective break-glass review, and user access reviews.",
				partial:
					"Mentions sampling or change lists, but misses IPE completeness reconciliation against raw deployment logs or break-glass and access reviews.",
				wrong:
					"Assumes auditors only inspect a few developer-selected pull requests without verifying population completeness or access governance.",
			},
		},
		{
			id: "sad-07-sox-audit-trails#6",
			question:
				"Why should your deterministic evidence generator script produce your change-evidence manifest instead of asking an LLM to summarize the pull request for auditors?",
			answer:
				"A plain deterministic script emits reproducible canonical JSON, enforces fail closed validation like rejecting identical author and approver identities, and computes a verifiable SHA-256 digest with zero AI calls. An LLM summary can hallucinate fields, vary formatting, or suffer prompt injection, breaking IPE reliability.",
			explanation:
				"Auditors rely on Information Produced by the Entity being complete, accurate, and repeatable directly from systems of record. A deterministic zero-AI script in CI eliminates model hallucination, formatting drift, and adversarial prompt injection from untrusted PR text while sealing the manifest with a reproducible cryptographic digest.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "deterministic-reproducible",
					label: "Produces deterministic, reproducible canonical output using a plain script with zero AI calls",
					keywords: ["deterministic", "reproducible", "plain", "script", "zero ai", "canonical"],
					required: true,
				},
				{
					id: "llm-failure-modes",
					label: "Explains that LLMs can hallucinate, omit fields, vary formatting, or suffer prompt injection",
					keywords: ["hallucinat", "prompt injection", "vary", "drift", "omit", "unreliable"],
					required: true,
				},
				{
					id: "fail-closed-validation",
					label: "Enforces fail closed checks such as rejecting missing flags or identical author and approver",
					keywords: ["fail closed", "reject", "identical", "missing", "validate", "sod"],
				},
				{
					id: "cryptographic-digest",
					label: "Computes a verifiable SHA-256 digest that supports tamper detection and IPE reliability",
					keywords: ["digest", "hash", "tamper", "ipe", "verifiable"],
				},
			],
			rubricSummary: {
				correct:
					"Contrasts deterministic zero-AI scripts with fail-closed SoD checks and SHA-256 digests against LLM hallucination, drift, and prompt-injection risks to IPE.",
				partial:
					"Notes that LLMs can hallucinate or be inconsistent, but omits deterministic fail-closed validation or cryptographic digest integrity.",
				wrong:
					"Treats LLM-generated PR summaries as equivalent to deterministic, tamper-evident audit manifests.",
			},
		},
	],
};
