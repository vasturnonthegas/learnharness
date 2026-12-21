import type { StudyTrackModule } from "../../tracks.ts";

export const module05RollbackPaths: StudyTrackModule = {
	id: "sad-05-rollback-paths",
	number: 5,
	title: "Rollback Paths & Recovery",
	shortTitle: "Rollback Paths",
	summary:
		"Pair fast deploy rollbacks with safe data and rating-table recovery using expand-and-contract, idempotency, and tested runbooks.",
	estimatedMinutes: 4,
	referenceFilePaths: [
		"lane-router.json",
		".github/workflows/lane2-hitl.yml",
		".github/workflows/lane3-ai-assisted.yml",
	],
	spokenScript: [
		"Taj, every agent delivery pipeline looks heroic on the happy path. The real test of whether an insurance platform is safe for agentic changes is what happens eighteen minutes after a bad deploy, when an anomaly alert fires and real customers have already touched the system.",
		"Here is the foundational split you need in your head whenever you review a change with a client. Rolling back stateless application code or configuration is fast and clean. You disable a feature flag, revert a git commit, or redeploy the previous container image, and within seconds new requests run the old logic. That is why Lane One in our reference router can rely on an automated git revert for documentation and test fixtures. Rolling back data and persisted state is completely different. Once a database migration drops a column, once a rating engine overwrites a factor table in place, or once forty-two commercial property quotes are bound and sent to billing, redeploying yesterday's container will not undo the state you mutated. Worse, old code crashing against a mutated schema can turn a localized pricing bug into a full outage.",
		"To keep database and rule changes reversible in Lane Two, use the expand-and-contract pattern, also called parallel change. You break one risky destructive change into safe phases across separate releases. First you expand: add the new nullable column or the new rule structure alongside the existing one so both old and new application versions can run simultaneously without breaking. Next you dual-write to both the old and new fields while backfilling historical records in small batches. Then you flip read traffic to the new field behind a feature flag. If a canary alert fires, rollback is just turning that read flag off, because the old column remained intact and up to date. Only days later, after the rollback window has closed and auditors are satisfied, do you ship a separate contract change to remove the legacy field.",
		"Now consider financial and legal side effects in insurance. You cannot run a delete statement against an emitted policy endorsement, a state regulatory filing record, or a premium invoice. Regulators and Sarbanes-Oxley auditors require an unbroken ledger. Two patterns protect you here. First, attach a deterministic idempotency key to every write and outbound side effect so that retries during an incident or replay never double-bill a policyholder or issue duplicate endorsements. Second, repair bad financial state using compensating transactions rather than destructive edits. Instead of erasing a miscalculated endorsement, you emit an explicit offsetting credit or superseding adjustment record that links back to the original event.",
		"Apply that same immutability mindset to rating tables and underwriting rules. Never update premium factors in place. Store them as immutable, effective-dated rows with an effective-from timestamp, an effective-to timestamp, and an explicit version identifier. When version four misprices wind-hail deductibles in a single-state canary, rolling back does not destroy evidence. You simply move the active pointer for new quotes back to version three, while every quote already bound under version four retains its exact historical snapshot for actuarial reconciliation.",
		"During a live incident, teams always debate whether to roll back or roll forward. Your default rule as a Forward Deployed Engineer is simple: revert or flag off first to stop active customer harm within your recovery time objective. Choose a forward fix only when rolling back would corrupt irreversible state or take longer than a tiny, already-verified patch. Finally, remember how Lane Three handles critical paths: a rollback runbook that has never been rehearsed under load is fiction. Every high-impact runbook needs a named human owner, exact copy-paste recovery commands, an explicit verification query proving business invariants hold, a recovery point check, and a hard escalation timer if recovery stalls.",
	].join("\n\n"),
	diagram: {
		title: "Incident Rollback Decision & State Recovery Flow",
		caption:
			"Stateless code or flag changes revert immediately, while schema, rating, or bound-policy mutations halt new writes first, restore prior effective pointers, emit compensating entries, and reconcile audited records.",
		mermaid: [
			"flowchart TD",
			'  A["Incident Detected (Canary or SLO Alert)"] --> B{"Is State or Data Mutated?"}',
			'  B -->|"No (Code or Flag Only)"| C["Disable Feature Flag or Revert Deploy"]',
			'  C --> D["Verify Error Rate and Quote SLO"]',
			'  B -->|"Yes (Schema or Rating Data)"| E["Halt New Writes (Flag Off or Kill-Switch)"]',
			'  E --> F["Restore vN-1 Effective Pointer and Emit Compensating Txn"]',
			'  F --> G["Reconcile Bound Policy Records and SOX Ledger"]',
			'  D --> H["Postmortem and Runbook Drill Update"]',
			'  G --> H',
		].join("\n"),
	},
	workedExample: {
		title: "Recovering a Mispriced Coastal Property Rating Table After 42 Bound Quotes",
		scenario:
			"An agent-authored Lane 2 pull request promotes coastal commercial property wind-hail deductible factors as rating table v4 behind a 5% single-state canary flag after actuarial approval. Eighteen minutes into rollout, a canary pricing monitor alerts that quoted premiums dropped 31% below the state-filed actuarial band, with 42 quotes already bound under v4.",
		steps: [
			"Stop active customer exposure first (RTO containment): The on-call engineer immediately disables the single-state canary feature flag to halt new v4 evaluations rather than attempting to prompt an agent for a live forward-fix while quotes are still binding.",
			"Repoint the effective-dated rating version cleanly: Because rating tables store immutable rows with effective_from and effective_to timestamps, the responder restores v3 as the active pointer for new quotes and stamps an effective_to cutoff on v4 without overwriting or deleting v4 rows.",
			"Preserve bound-policy audit lineage: Each of the 42 bound policies retains its immutable rating_version=v4 reference and rating-input snapshot, allowing actuarial and compliance reviewers to run an exact impact query for state-filing rules and SOX ITGC evidence.",
			"Apply idempotent and compensating financial adjustments: Where automated billing retried two invoice webhooks during cutover, deterministic idempotency keys prevent duplicate charges; for one policy requiring an endorsement fee correction, finance issues an explicit compensating credit record linked to the original transaction rather than mutating ledger rows.",
			"Promote the fix forward safely offline: After root-cause analysis identifies a decimal-scale bug in the generated factor table, the team authors a new immutable v5 rating row and promotes it through the full Lane 2 golden-eval suite and independent human review.",
		],
		takeaway:
			"Immediate flag-off and effective-pointer rollback stop new mispriced quotes in seconds, while immutable version history, idempotency keys, and compensating ledger entries keep already-bound policies auditable and reconcilable.",
	},
	miniLab: {
		title: "Classify Four Insurer Changes by Rollback Strategy and State Impact",
		objective:
			"Write a pre-merge rollback classification checklist across four common insurance change types so reviewers catch destructive state mutations before deployment.",
		steps: [
			"Change 1 — Claims triage handbook update under docs/claims/: Classify as Lane 1 stateless content; assign automated git revert as the rollback path with zero database, billing, or policy reconciliation steps.",
			"Change 2 — Stateless quote-validation logic update under services/api/ gated by a feature flag: Classify as Lane 2 stateless compute; assign feature-flag disable followed by prior container redeployment, paired with an SLO verification check on quote latency and error rates.",
			"Change 3 — Additive nullable policy_sublimit_cents column on the quotes database table: Classify as Lane 2 expand-phase schema change; confirm prior application containers ignore the nullable column safely, gate dual-writes with idempotency keys, and require the destructive column drop (contract phase) to ship in a separate release after the rollback window closes.",
			"Change 4 — In-place SQL UPDATE overwriting active homeowners territory factors: Block at review as an unsafe destructive state mutation; require redesign into an immutable effective-dated vN+1 row swap backed by a bound-quote reconciliation query, named runbook owner, and rehearsed RTO/RPO verification.",
		],
		reflectionPrompt:
			"Think about the last schema or rating-rule release you reviewed: if an alert had fired twenty minutes after deploy and you rolled the application container back to the previous image, would old binaries have crashed or orphaned any bound policy data?",
	},
	citations: [
		{
			label: "Parallel Change (Expand and Contract) & Evolutionary Database Design",
			source: "Martin Fowler & Pramod Sadalage — Architecture Bliki",
			url: "https://martinfowler.com/bliki/ParallelChange.html",
			verified: true,
		},
		{
			label: "NIST SP 800-53 Rev. 5 — CP-9 (System Backup) & CP-10 (System Recovery and Reconstitution)",
			source: "National Institute of Standards and Technology, Security and Privacy Controls for Information Systems and Organizations",
			url: "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final",
			verified: true,
		},
		{
			label: "The Site Reliability Workbook — Canarying Releases & Rollback Discipline",
			source: "Google SRE Workbook (Beyer, Murphy, Rensin, Kawahara, Thorne)",
			url: "https://sre.google/workbook/canarying-releases/",
			verified: true,
		},
		{
			label: "5% single-state canary window, 18-minute detection, 42-quote reconciliation scenario, and RTO/RPO targets",
			source: "LearnHarness Safe Agent Delivery Reference Architecture",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement.",
		},
	],
	items: [
		{
			id: "sad-05-rollback-paths#1",
			difficulty: "core",
			question:
				"Why is rolling back stateless application code straightforward compared to rolling back database schemas, rating tables, or already-bound insurance quotes?",
			answer:
				"Stateless code or configuration rolls back cleanly in seconds by flipping a feature flag or redeploying the previous container image, whereas mutated schemas, overwritten rating rows, and already-bound quotes persist externally and can break old binaries or violate regulatory audit trails.",
			explanation:
				"Stateless compute carries no memory of prior transactions, so replacing the running artifact immediately restores prior behavior for incoming requests. Persisted state outlives the deployment, meaning old code reading a modified schema can crash and externally emitted policy or billing commitments must be reconciled rather than erased.",
			rubricPoints: [
				{
					id: "p1",
					label: "Stateless code rolls back quickly via feature flag, git revert, or prior image",
					keywords: [
						"stateless",
						"without state",
						"feature flag",
						"flag",
						"container",
						"git revert",
						"revert",
						"redeploy",
						"previous image",
					],
					required: true,
				},
				{
					id: "p2",
					label: "Persisted data and bound quotes outlive the code deploy",
					keywords: ["persisted", "database", "schema", "bound", "state"],
					required: true,
				},
				{
					id: "p3",
					label: "Old code can crash against incompatible mutated schemas",
					keywords: ["incompatible", "crash", "old code", "column", "break"],
				},
				{
					id: "p4",
					label: "Emitted insurance records require reconciliation rather than deletion",
					keywords: ["audit", "reconcile", "billing", "ledger", "regulatory"],
				},
			],
			rubricSummary: {
				correct:
					"Contrasts fast, clean stateless code or flag rollbacks against persistent schema and bound-policy mutations that outlive the deploy and require compatibility and audit reconciliation.",
				partial:
					"Notes that database rollbacks are harder than code reverts, but misses either schema compatibility failures with old binaries or committed policy state reconciliation.",
				wrong:
					"Assumes git revert or container redeployment automatically restores mutated databases and already-issued insurance quotes.",
			},
		},
		{
			id: "sad-05-rollback-paths#2",
			difficulty: "core",
			question:
				"Walk me through how an expand-and-contract migration lets you roll back an agent-assisted policy-database or underwriting-rule change instantly without quoting downtime.",
			answer:
				"First expand by adding the new nullable field alongside the old one, then dual-write and backfill historical rows, switch readers behind a feature flag, and contract by dropping the legacy field only in a later release after the rollback window closes.",
			explanation:
				"Because the expand phase is purely additive, both the previous and new application versions can run concurrently against the same database. If the new read path misbehaves during canary rollout, flipping the read flag back restores the prior behavior immediately because the legacy column was continuously maintained by dual-writes.",
			rubricPoints: [
				{
					id: "p1",
					label: "Expand phase adds new column or structure non-destructively alongside old",
					keywords: ["expand", "additive", "nullable", "alongside", "parallel"],
					required: true,
				},
				{
					id: "p2",
					label: "Dual-write and backfill keep both old and new representations current",
					keywords: ["dual write", "backfill", "both", "sync"],
				},
				{
					id: "p3",
					label: "Cut over readers via feature flag for instant rollback",
					keywords: ["feature flag", "reader", "cutover", "flip", "toggle"],
				},
				{
					id: "p4",
					label: "Contract phase removes legacy field only in a separate release after rollback window",
					keywords: ["contract", "drop", "later release", "rollback window", "separate"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Explains additive expand, dual-write with backfill, flag-gated read cutover, and deferring the destructive contract phase until after the rollback window closes.",
				partial:
					"Describes adding a new column before removing the old one, but omits dual-writing or deferring the contract drop to a separate post-window release.",
				wrong:
					"Proposes renaming or dropping columns in the same deployment as the application change and relying on backups if the deploy fails.",
			},
		},
		{
			id: "sad-05-rollback-paths#3",
			difficulty: "applied",
			question:
				"Why can an insurer not simply delete bad endorsement or billing rows during a rollback, and how do idempotency keys and compensating transactions work together instead?",
			answer:
				"Regulated ledgers and SOX controls forbid erasing emitted endorsements or invoices. Idempotency keys prevent retries or replays from double-charging policyholders during recovery, while compensating transactions post explicit offsetting credits or superseding endorsements that restore correct balances without destroying the audit trail.",
			explanation:
				"Once a billing charge, endorsement notice, or state filing leaves the boundary of your service, deleting the database row breaks financial reconciliation and violates immutable ledger rules. Pairing deterministic idempotency keys with explicit offsetting adjustment records makes recovery safe to retry and completely transparent to auditors.",
			rubricPoints: [
				{
					id: "p1",
					label: "Regulatory and SOX audit trails prohibit destructive deletes of emitted financial records",
					keywords: ["audit", "ledger", "sox", "delete", "regulatory", "immutable"],
				},
				{
					id: "p2",
					label: "Idempotency keys prevent duplicate charges or endorsements on retry or replay",
					keywords: ["idempotency", "idempotent", "duplicate", "double", "retry", "replay"],
					required: true,
				},
				{
					id: "p3",
					label: "Compensating transactions record explicit offsetting credits or adjustments",
					keywords: ["compensating", "offset", "credit", "adjustment", "reversal", "superseding"],
					required: true,
				},
				{
					id: "p4",
					label: "Adjustment records link back to original policy or billing events for reconciliation",
					keywords: ["original", "reconcile", "reference", "policyholder", "balance", "invoice"],
				},
			],
			rubricSummary: {
				correct:
					"Explains why regulated insurance ledgers cannot delete emitted records and pairs idempotency keys for safe retries with compensating adjustments that preserve auditability.",
				partial:
					"Covers either idempotency keys or compensating credits, but misses how the other mechanism protects financial reconciliation during recovery.",
				wrong:
					"Suggests running destructive SQL deletes on billing or endorsement tables to clean up after a bad deployment.",
			},
		},
		{
			id: "sad-05-rollback-paths#4",
			difficulty: "applied",
			question:
				"How should you structure insurance rating tables so rolling back a mispriced factor update takes seconds without corrupting policies that were already quoted or bound?",
			answer:
				"Store rating factors as immutable, versioned rows with effective-from and effective-to timestamps instead of overwriting rows in place. Rolling back simply repoints new quote traffic to the prior version while bound quotes retain their exact version reference for actuarial audit and reconciliation.",
			explanation:
				"In-place overwrites destroy the historical factors used to calculate policies bound minutes earlier, making it impossible to reproduce a premium during a regulatory exam or dispute. Immutable effective-dated rows turn rollback into a fast pointer or cutoff-timestamp change while preserving full lineage for every bound quote.",
			rubricPoints: [
				{
					id: "p1",
					label: "Store immutable versioned rows rather than overwriting factors in place",
					keywords: ["immutable", "version", "in place", "overwrite", "append"],
					required: true,
				},
				{
					id: "p2",
					label: "Use effective-from and effective-to date or timestamp windows",
					keywords: ["effective", "timestamp", "date", "window", "cutoff"],
					required: true,
				},
				{
					id: "p3",
					label: "Rollback repoints new quotes to prior version immediately",
					keywords: ["repoint", "pointer", "previous version", "prior version", "new quotes"],
				},
				{
					id: "p4",
					label: "Already-bound policies keep exact version linkage for audit and reconciliation",
					keywords: ["bound", "audit", "actuarial", "reproduce", "reconcile", "lineage"],
				},
			],
			rubricSummary: {
				correct:
					"Describes immutable effective-dated rating versions where rollback repoints new quotes to the prior version while preserving historical linkage for already-bound policies.",
				partial:
					"Mentions versioning rating tables, but misses either effective-date windows or preserving immutable references on already-bound quotes.",
				wrong:
					"Recommends overwriting rating table cells back to yesterday's numbers with an in-place update query.",
			},
		},
		{
			id: "sad-05-rollback-paths#5",
			difficulty: "applied",
			question:
				"During a live policy-quoting or claims incident caused by an agent-assisted release, how do you decide between rolling back immediately and pushing a forward fix?",
			answer:
				"Default to rolling back or disabling the feature flag first so customer harm stops within your recovery time objective. Choose a forward fix only when rollback itself would corrupt irreversible state or take longer than a tiny, already-verified patch tested through your gates.",
			explanation:
				"Debugging and authoring new code under outage pressure carries a high rate of secondary defects, especially when agents or stressed engineers rush past normal evaluation gates. Restoring a known-good state via flag disable or revert buys calm breathing room to validate the true fix offline.",
			rubricPoints: [
				{
					id: "p1",
					label: "Default bias is immediate rollback or flag disable to halt blast radius",
					keywords: ["default", "rollback first", "revert first", "feature flag", "blast radius", "stop"],
					required: true,
				},
				{
					id: "p2",
					label: "Optimize for meeting recovery time objective rather than debugging live",
					keywords: ["rto", "recovery time", "known good", "customer harm", "bleeding"],
				},
				{
					id: "p3",
					label: "Forward-fix only when rollback is unsafe for mutated state or slower than a verified trivial patch",
					keywords: ["forward fix", "roll forward", "corrupt", "irreversible", "slower", "verified"],
					required: true,
				},
				{
					id: "p4",
					label: "Never bypass eval or review gates with rushed untested patches under outage pressure",
					keywords: ["gate", "eval", "untested", "pressure", "secondary", "bypass"],
				},
			],
			rubricSummary: {
				correct:
					"Defaults to immediate rollback or flag-off to meet RTO and halt blast radius, reserving forward fixes for rare cases where rollback threatens state integrity and the patch is small and verified.",
				partial:
					"Prefers rollback in general, but does not articulate clear criteria for when mutated state or recovery time justifies a gated forward fix.",
				wrong:
					"Defaults to asking an agent to generate and ship a quick hotfix directly to production while customers are actively impacted.",
			},
		},
		{
			id: "sad-05-rollback-paths#6",
			difficulty: "applied",
			question:
				"Why do written rollback runbooks frequently fail during real regulated-insurer incidents—such as restoring a corrupted rating or billing database—and what elements prove a runbook is actually operational?",
			answer:
				"Unrehearsed runbooks decay silently as permissions, schemas, and dependencies drift, leaving responders blocked under stress. An operational runbook proves its RTO and RPO through scheduled game-day drills and specifies a named owner, exact commands, a post-recovery verification query, and an escalation timer.",
			explanation:
				"Documentation rots whenever IAM roles tighten, tables evolve, or restore snapshots take three times longer than estimated on production data volumes. Rehearsing recovery in NIST CP-10 style drills exposes missing credentials and proves with concrete queries that both service health and financial data invariants hold after restoration.",
			rubricPoints: [
				{
					id: "p1",
					label: "Untested runbooks fail due to permission, schema, or volume drift",
					keywords: ["drift", "permission", "iam", "stale", "outdated", "volume"],
				},
				{
					id: "p2",
					label: "Scheduled drills and rehearsals validate realistic RTO and RPO timings",
					keywords: [
						"drill",
						"rehearse",
						"rehearsal",
						"practice",
						"practicing",
						"test",
						"game day",
						"rto",
						"rpo",
						"recovery time",
						"recovery point",
					],
					required: true,
				},
				{
					id: "p3",
					label: "Includes named owner, exact recovery commands, and escalation trigger",
					keywords: ["owner", "command", "escalation", "step", "timer"],
				},
				{
					id: "p4",
					label: "Includes explicit post-recovery verification query checking business invariants",
					keywords: ["verification", "verify", "query", "invariant", "smoke", "reconcile"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Identifies how permissions, schemas, and restore times drift when untested, and requires rehearsed RTO/RPO drills with a named owner, exact commands, verification queries, and escalation triggers.",
				partial:
					"Notes that runbooks should be tested, but omits concrete operational elements like post-recovery invariant verification queries, RTO/RPO validation, or escalation triggers.",
				wrong:
					"Treats a markdown checklist written at project kickoff as sufficient SOX and production recovery assurance without live drills.",
			},
		},
	],
};
