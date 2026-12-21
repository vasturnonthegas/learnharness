import type { StudyTrackModule } from "../../tracks.ts";

export const module04KillSwitches: StudyTrackModule = {
	id: "sad-04-kill-switches",
	number: 4,
	title: "Kill-Switches & Emergency Stops",
	shortTitle: "Kill-Switches",
	summary:
		"Build fail-closed global, per-lane, and per-agent kill-switches that live out-of-band, separate trip from re-arm, and get drilled regularly.",
	estimatedMinutes: 4,
	spokenScript: [
		"Taj, before an insurance carrier lets an autonomous agent open pull requests against policy administration repositories or rating utilities, their chief risk officer will ask one blunt question. How fast can we make it stop when something goes sideways, and how do we prove that it actually stopped?",
		"Plenty of teams point to a line in a system prompt telling the model to pause if tests fail or outputs look uncertain. That is never a kill-switch. A prompt instruction lives inside the exact probabilistic model loop that might be hallucinating, misreading a state filing rule, or retrying in a runaway storm. A real kill-switch is deterministic infrastructure completely outside the agent's reach.",
		"In a regulated delivery pipeline, you want three levels of granularity so your response matches the blast radius. At the top sits the global kill-switch, which freezes every autonomous agent across the organization during a systemic incident, such as an upstream model regression or suspected credential exposure. One level down is the per-lane kill-switch. That lets you halt unattended Lane One auto-merges during an evaluation anomaly while human engineers in Lane Two and Lane Three continue shipping urgent regulatory hotfixes. At the finest grain is the per-agent kill-switch, which isolates one misbehaving worker, like your policy configuration agent, without freezing unrelated documentation or test-fixture bots.",
		"Across all three levels, two architectural rules are non-negotiable. The switch must live out of band, and every check must fail closed. If tripping the switch requires merging a change through the same continuous integration queue that a runaway agent just flooded with hundreds of jobs, your brake pedal is trapped behind the traffic jam it needs to clear. Keep kill-switch state in an independent control plane outside the agent's credentials. And when a workflow pre-flight gate queries that control plane, any timeout, network error, or non-success response must fail closed, treating uncertainty as an immediate stop rather than defaulting open.",
		"Blocking future triggers is still only half the job. What about the ten workflow runs already mid-flight that passed pre-flight thirty seconds ago? True in-flight revocation combines three mechanisms. First, actively cancel running continuous integration jobs through the orchestrator interface, and pause protected deployment environments like your policy canary gate so queued promotions cannot advance. Second, rely on short-lived OpenID Connect tokens with five to fifteen minute time-to-live bounds instead of static keys so active credentials expire quickly.",
		"Access control around the switch must be deliberately asymmetric. Tripping a switch should be fast and low-friction: any on-call engineer, security lead, or automated anomaly monitor watching pull request volume should be empowered to pull the cord in seconds. Re-arming should be high-friction dual control: autonomous runs stay off until engineers document the root cause, land the fix or model pin, and record independent sign-offs from platform security and compliance leadership in the Sarbanes-Oxley audit trail.",
		"Finally, remember that an untested kill-switch is just a comforting hypothesis. Run scheduled game-day drills where responders trip each switch against live synthetic jobs and measure actual trip-to-halt latency until active runners hit zero. Verify paging alerts, confirm immutable audit logs, and rehearse dual-control re-arming before a real filing incident tests you first.",
	].join("\n\n"),
	diagram: {
		title: "Out-of-Band Kill-Switch Architecture & Asymmetric Recovery",
		caption:
			"Low-friction trips halt both new and in-flight runs out-of-band (failing closed on errors), while re-arming requires postmortem fixes and dual-control sign-off.",
		mermaid: [
			"flowchart TD",
			'  Trip["Low-Friction Trip: On-Call Engineer or Anomaly Monitor"] --> ControlPlane["Out-of-Band Kill-Switch Control Plane (Global / Lane / Agent)"]',
			'  ControlPlane --> Preflight["CI Pre-Flight Gate: Fails Closed on Active Trip or Timeout"]',
			'  ControlPlane --> CancelJobs["In-Flight Halt: Cancel Active CI Runs and Pause Canary Environment"]',
			'  ControlPlane --> RevokeAuth["Credential Cutoff: Revoke Sessions and Expire Short-Lived OIDC Tokens"]',
			'  Preflight --> VerifiedHalt["Verified Halt State (Zero Active Agent Mutations)"]',
			"  CancelJobs --> VerifiedHalt",
			"  RevokeAuth --> VerifiedHalt",
			'  VerifiedHalt --> Postmortem["Incident Review: Root Cause, Model Pin, and Eval Regression Fix"]',
			'  Postmortem --> DualRearm["High-Friction Re-Arm: Dual Control (Platform Security + Compliance Sign-Off)"]',
		].join("\n"),
	},
	workedExample: {
		title: "Containing a Runaway Policy-Config Agent After an Upstream Model Drift",
		scenario:
			"At 09:14 UTC on a Tuesday morning, an upstream model provider silently updates a floating model alias. Within twelve minutes, policy-config-agent opens pull requests against policy-admin/forms/ at 3x its baseline hourly volume, emitting malformed commercial auto state endorsements with missing statutory notice clauses.",
		steps: [
			"Anomaly monitoring flags the 3x PR velocity spike paired with falling golden-suite form-validation scores, pages the on-call FDE, and automatically trips the per-agent switch for policy-config-agent in the out-of-band control plane (controls.example.com).",
			"The on-call FDE verifies the per-agent trip rather than pulling the global switch, preserving Lane 1 documentation jobs and keeping human-authored Lane 2 and Lane 3 actuarial fixes unblocked.",
			"Every newly triggered Lane 2 workflow executes kill-switch-check.yml first; the pre-flight gate reads the active per-agent trip (and is wired to exit non-zero on any timeout or 5xx error), failing closed in seconds before code checkout.",
			"An automated revocation hook cancels six in-flight policy-config-agent CI runs via the orchestrator API, pauses the policy-admin-canary deployment environment gate, and allows each issued OIDC credential — a short-lived, claim-scoped token with a 15-minute TTL — to expire without renewal.",
			"Incident triage traces the malformed endorsements to the floating model alias, pins the agent config to an immutable dated snapshot, closes the bad draft PRs, and adds three malformed endorsement fixtures to evals/golden-policy-cases.json.",
			"To re-arm policy-config-agent, the FDE attaches the postmortem and passing golden-eval receipt to a change record; autonomous runs resume only after dual-control approvals from Platform Security and Underwriting Compliance are archived to the SOX ITGC evidence log.",
		],
		takeaway:
			"Granular out-of-band switches paired with active job cancellation and short-lived OIDC tokens freeze a misbehaving regulated-forms agent in under a minute without blocking human hotfixes, while dual-control re-arming guarantees fixes land before restart.",
	},
	miniLab: {
		title: "Author a Three-Tier Kill-Switch Runbook Table for Policy-Admin Delivery",
		objective:
			"Design an operational kill-switch runbook matrix across global, per-lane, and per-agent scopes for a regulated insurer, defining thresholds, trip authority, fail-closed and in-flight halt mechanisms, halt-time targets, dual-control re-arming, and drill cadences.",
		steps: [
			"Draft a seven-column runbook table with headers: Scope, Trigger Threshold, Who Can Trip, Enforcement Mechanism, Halt-Time Target, Who Can Re-Arm, and Drill Cadence.",
			"Complete Row 1 for Global (GLOBAL_AGENT_KILL_SWITCH): trigger on cross-agent model regressions, credential exposure, or control-plane failure; allow any on-call engineer, security responder, or automated circuit breaker to trip; enforce via fail-closed kill-switch-check.yml, org-wide agent job cancellation, and OIDC trust pause; target under 60 seconds to full halt; require Platform Security Lead plus SOX Compliance Officer dual sign-off to re-arm; drill quarterly.",
			"Complete Row 2 for Per-Lane (such as KILL_LANE_lane1 or KILL_LANE_lane2): trigger on lane-wide eval score drops or regulatory audit freeze windows while keeping Lane 3 human hotfixes open; enforce via fail-closed lane check, concurrency cancellation, and canary environment lock; target under 60 seconds; require Platform Engineering Lead plus Change Advisory Board reviewer to re-arm; drill every two months.",
			"Complete Row 3 for Per-Agent (such as policy-config-agent): trigger on 3x normal PR volume, repeated endorsement schema errors, or diffs outside policy-admin/forms/**; allow any FDE, on-call engineer, or anomaly monitor to trip; enforce via out-of-band agent block, active run cancellation for that agent identity, and 15-minute OIDC token expiry; target under 30 seconds; require Agent Owner Lead plus Underwriting Reviewer to re-arm; drill monthly.",
			"Stress-test every row against two questions: what exit code does kill-switch-check.yml return if controls.example.com times out after five seconds (must exit 1 fail-closed), and could any already-running job keep pushing commits for an hour after the switch flips?",
		],
		reflectionPrompt:
			"If controls.example.com becomes unreachable during a regional network outage at the exact moment a state regulator requires an emergency rating patch, how does your runbook ensure autonomous agents fail closed while human engineers can still ship the fix safely through Lane 3?",
	},
	referenceFilePaths: [".github/workflows/kill-switch-check.yml", "lane-router.json"],
	citations: [
		{
			label: "NIST AI Risk Management Framework (AI RMF 1.0) — MANAGE Function (MANAGE 2.4 & 4.1)",
			source: "National Institute of Standards and Technology, NIST AI 100-1 (2023)",
			url: "https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.100-1.pdf",
			verified: true,
			note: "Defines governance mechanisms to supersede, disengage, or deactivate AI systems when risk or performance boundaries are exceeded.",
		},
		{
			label: "NIST SP 800-53 Rev. 5 — IR-4 (Incident Handling) & SC-24 (Fail in Known State)",
			source: "National Institute of Standards and Technology Special Publication 800-53 Revision 5",
			url: "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final",
			verified: true,
			note: "Specifies incident containment and recovery controls (IR-4) alongside fail-safe known-state preservation during control failures (SC-24).",
		},
		{
			label: "GitHub Actions Documentation — Control the Concurrency of Workflows and Jobs",
			source: "GitHub Docs",
			url: "https://docs.github.com/en/actions/writing-workflows/choosing-what-your-workflow-does/control-the-concurrency-of-workflows-and-jobs",
			verified: true,
			note: "Documents concurrency groups and cancel-in-progress job termination for queued or superseded runs (active mid-flight run cancellation via REST API or UI is covered separately under GitHub's canceling-a-workflow documentation).",
		},
		{
			label: "Kill-Switch Halt-Time Targets, PR-Volume Thresholds, OIDC TTLs, and Drill Cadences",
			source: "LearnHarness Safe Agent Delivery Reference Playbook",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement. Calibrate halt-time SLAs (30–60s), anomaly multipliers (3x PR volume), token TTLs (5–15m), and monthly/quarterly drill schedules to your carrier's risk appetite.",
		},
	],
	items: [
		{
			id: "sad-04-kill-switches#1",
			question:
				"On an insurance carrier's policy-administration and rating-table pipeline, why do we build global, per-lane, and per-agent kill-switches instead of relying on one master off switch for every autonomous workflow?",
			answer:
				"Three granularities match your stop to the blast radius: global freezes all agents during systemic incidents, per-lane halts one tier like unattended auto-merges while human lanes keep shipping, and per-agent isolates one misbehaving bot without disrupting healthy workflows.",
			explanation:
				"A single master switch forces an unnecessary trade-off during localized failures: either tolerate bad agent diffs or freeze urgent human-reviewed regulatory patches across the whole carrier. Separating global, per-lane, and per-agent switches lets responders isolate a noisy policy-forms bot immediately while unrelated workflows and human hotfixes keep moving.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "p1-global",
					label: "Global switch freezes all autonomous agents during systemic or org-wide incidents",
					keywords: ["global", "all agents", "systemic", "every agent", "org wide"],
					required: true,
				},
				{
					id: "p2-per-lane",
					label: "Per-lane switch halts one delivery tier (like Lane 1 auto-merge) while human lanes keep shipping",
					keywords: ["per lane", "lane", "auto merge", "tier", "human lanes", "hotfix"],
					required: true,
				},
				{
					id: "p3-per-agent",
					label: "Per-agent switch isolates a single misbehaving agent without stopping healthy bots",
					keywords: ["per agent", "single agent", "one agent", "isolate", "misbehaving"],
					required: true,
				},
				{
					id: "p4-blast-radius",
					label: "Aligns emergency stop scope proportionally to the incident blast radius",
					keywords: ["blast radius", "granular", "proportional", "incident scope"],
				},
			],
			rubricSummary: {
				correct:
					"Distinguishes global, per-lane, and per-agent switches and explains how granular stops contain blast radius without blocking urgent human delivery.",
				partial:
					"Mentions isolating a single bot or having multiple switches, but blurs how per-lane and global levels serve different incident scopes.",
				wrong:
					"Claims one master switch is enough or confuses emergency stop granularity with routine code-review permissions.",
			},
		},
		{
			id: "sad-04-kill-switches#2",
			question:
				"What goes wrong if a kill-switch shares the same policy-admin repository CI queue as an endorsement agent, or defaults to passing when its status endpoint times out?",
			answer:
				"If the switch shares the agent's repository or CI queue instead of an independent out-of-band control plane, a runaway PR storm can jam the very job meant to flip it. And if status checks fail open instead of failing closed on timeouts or errors, outages silently let agents keep shipping unguarded.",
			explanation:
				"Under NIST SP 800-53 SC-24, safety controls must fail into a known safe state rather than proceeding blindly when dependencies degrade. Hosting kill-switch state in an independent out-of-band control plane keeps it reachable during CI queue floods, and fail-closed exit codes ensure timeouts or 5xx responses halt execution immediately.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "p1-out-of-band",
					label: "Out-of-band control plane avoids getting queued behind a runaway CI backlog or repo permissions",
					keywords: ["out of band", "independent", "control plane", "ci queue", "external"],
					required: true,
				},
				{
					id: "p2-fail-closed",
					label: "Fail-closed semantics exit non-zero to block runs on timeout, DNS error, or 5xx response",
					keywords: ["fail closed", "failing closed", "fails closed", "timeout", "non zero", "halt"],
					required: true,
				},
				{
					id: "p3-fail-open-hazard",
					label: "Failing open during an outage allows unguarded autonomous changes to slip past the brake",
					keywords: ["fail open", "outage", "bypass", "unguarded", "unreachable"],
				},
			],
			rubricSummary: {
				correct:
					"Explains both why an in-band switch gets trapped behind congested CI queues and why status checks must fail closed on timeouts or errors.",
				partial:
					"Addresses either out-of-band independence or fail-closed error handling, but misses the other failure mode.",
				wrong:
					"Recommends failing open to avoid pipeline friction or toggling kill-switches through normal in-repo pull requests.",
			},
		},
		{
			id: "sad-04-kill-switches#3",
			question:
				"For a regulated carrier shipping agent-drafted state rating and endorsement updates, why should role-based access control around a kill-switch be deliberately asymmetric between tripping the switch and re-arming it?",
			answer:
				"Tripping must be fast and low-friction so any on-call engineer or anomaly monitor can stop damage in seconds. Re-arming must require high-friction dual control—root-cause postmortem evidence plus independent security and compliance sign-off—so broken agents are never restarted prematurely.",
			explanation:
				"During an active incident like malformed state endorsements flooding a policy repo, waiting for committee approval widens the regulatory blast radius every minute. Once execution is halted, urgency shifts from speed to assurance, making root-cause verification and dual-control SOX sign-off essential before resuming autonomous traffic.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1-low-friction-trip",
					label: "Low-friction trip empowers any on-call responder or automated monitor to stop runs in seconds",
					keywords: ["low friction", "on call", "monitor", "fast", "immediately", "seconds"],
					required: true,
				},
				{
					id: "p2-dual-control-rearm",
					label: "High-friction re-arm requires dual-control sign-off from independent roles like security and compliance",
					keywords: ["dual control", "dual", "approval", "compliance", "sign off", "independent", "security"],
					required: true,
				},
				{
					id: "p3-root-cause-evidence",
					label: "Requires documented root-cause remediation and audit trail before re-enabling the agent",
					keywords: ["root cause", "remediat", "postmortem", "audit log", "audit trail", "evidence"],
				},
			],
			rubricSummary: {
				correct:
					"Contrasts low-friction emergency tripping to cap blast radius against dual-control, postmortem-backed re-arming to prevent premature restarts.",
				partial:
					"Explains why tripping must be quick or why re-arming needs approval, without connecting both sides and the root-cause requirement.",
				wrong:
					"Gives identical permissions for tripping and re-arming or gates emergency stops behind multi-approver committees.",
			},
		},
		{
			id: "sad-04-kill-switches#4",
			question:
				"Suppose your pre-flight kill-switch check fails closed as designed on a policy-admin canary pipeline—why is flipping that flag alone still not enough to stop damage from endorsement jobs already mid-run, and how do you close the gap?",
			answer:
				"A pre-flight gate only blocks new triggers; jobs that already passed pre-flight keep running with active credentials. You close the gap by canceling in-progress CI runs, pausing protected deployment environments, and issuing short-lived OIDC tokens that expire within minutes.",
			explanation:
				"Long-running build, test, or canary jobs can continue mutating branches or cloud resources long after a pre-flight flag flips. Pairing active orchestrator job cancellation and environment gate locks with short-lived federated OIDC credentials guarantees even a wedged runner loses write authority rapidly.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1-midflight-exposure",
					label: "Pre-flight gates only block newly started runs, leaving already-running jobs active",
					keywords: ["mid flight", "in flight", "already passed", "keep running", "new triggers", "new runs"],
					required: true,
				},
				{
					id: "p2-cancel-and-lock",
					label: "Actively cancel in-progress CI jobs and pause or lock deployment environment gates",
					keywords: ["cancel", "environment", "pause", "pausing", "canary"],
					required: true,
				},
				{
					id: "p3-short-lived-oidc",
					label: "Use short-lived OIDC tokens or session revocation so active credentials expire quickly",
					keywords: ["oidc", "openid connect", "short lived", "token", "expire", "ttl"],
				},
			],
			rubricSummary: {
				correct:
					"Recognizes that pre-flight checks miss mid-flight runners and pairs active CI cancellation and environment locks with short-lived OIDC token expiry.",
				partial:
					"Notes that active jobs keep running, but mentions only job cancellation or only token expiration instead of coordinated cutoff.",
				wrong:
					"Assumes flipping a pre-flight variable automatically kills running containers and invalidates long-lived static secrets.",
			},
		},
		{
			id: "sad-04-kill-switches#5",
			question:
				"We say an untested kill-switch is just a hypothesis. How would you run a game-day drill to prove your kill-switch actually works under regulated insurance delivery conditions?",
			answer:
				"Launch synthetic agent workflows including mid-flight jobs, have the on-call responder trip the out-of-band switch, and measure trip-to-halt latency until active runners hit zero. Also verify fail-closed timeout behavior, paging alerts, immutable audit logs, and dual-control re-arming.",
			explanation:
				"Desk reviews of workflow YAML routinely miss broken cancellation permissions, stale variable caches, or error handlers that accidentally exit zero on network failures. Timed game-day drills against live synthetic jobs create verifiable SOX evidence that emergency containment and governed recovery work end to end.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "p1-synthetic-inflight",
					label: "Run the drill against live synthetic or canary jobs, including runs already mid-flight",
					keywords: ["synthetic", "game day", "mid flight", "in flight", "canary"],
					required: true,
				},
				{
					id: "p2-halt-latency",
					label: "Measure actual trip-to-halt latency from trigger until active agent runners reach zero",
					keywords: ["latency", "halt time", "stop time", "trip to halt", "runners hit zero", "reach zero", "measure"],
					required: true,
				},
				{
					id: "p3-alerts-logs-failclosed",
					label: "Verify fail-closed outage handling, responder alerts, and immutable audit logs",
					keywords: ["alert", "paging", "audit log", "fail closed", "fails closed", "timeout"],
				},
				{
					id: "p4-rehearse-rearm",
					label: "Practice the full dual-control re-arm approval workflow before closing the drill",
					keywords: ["rearm", "re arming", "to re arm", "dual control", "approval", "recover"],
				},
			],
			rubricSummary: {
				correct:
					"Outlines a live synthetic drill that measures trip-to-halt latency to zero active runners, checks alerts, audit logs, and fail-closed timeouts, and rehearses dual-control re-arming.",
				partial:
					"Describes flipping the switch in a test repo, but omits timing in-flight halt latency or verifying audit logs and dual-control recovery.",
				wrong:
					"Relies purely on static YAML inspection or unit tests without exercising a live trip, cancellation, and re-arm loop.",
			},
		},
		{
			id: "sad-04-kill-switches#6",
			question:
				"If an insurer's architect proposes adding 'immediately stop and exit if your rating-table or endorsement changes look unsafe' to an agent's system prompt as their emergency stop control, how do you push back?",
			answer:
				"A prompt instruction is probabilistic guidance interpreted by the very model that may be hallucinating, looping, or hijacked by prompt injection. A real kill-switch must be deterministic external infrastructure that revokes execution and credentials regardless of model output.",
			explanation:
				"When an upstream model drifts or encounters adversarial input, its ability to judge whether its own state-filing diff looks broken fails at the exact moment you need protection. Regulated delivery requires deterministic preventative controls enforced outside the agent process in CI gates, orchestrators, and identity providers.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "p1-probabilistic-prompt",
					label: "Prompts are probabilistic and fail when the model itself is hallucinating, drifting, or injected",
					keywords: ["probabilistic", "hallucinat", "injection", "unreliable", "looping", "drifting"],
					required: true,
				},
				{
					id: "p2-deterministic-external",
					label: "A real kill-switch must be deterministic infrastructure enforced outside the agent process",
					keywords: ["deterministic", "external", "outside", "infrastructure", "independent"],
					required: true,
				},
				{
					id: "p3-revoke-execution-auth",
					label: "Enforcement must cut off CI execution and credentials regardless of what the agent outputs",
					keywords: ["credential", "token", "ci gate", "revoke", "cancel"],
				},
			],
			rubricSummary: {
				correct:
					"Explains that prompts are probabilistic instructions inside the failing or injected model, whereas a real kill-switch deterministically cuts off execution and credentials externally.",
				partial:
					"Points out that models can ignore system prompts, without specifying external deterministic enforcement over CI runs and credentials.",
				wrong:
					"Accepts prompt wording or LLM self-reflection checks as a valid emergency stop control.",
			},
		},
	],
};
