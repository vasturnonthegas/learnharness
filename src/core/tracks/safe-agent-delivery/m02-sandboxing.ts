import type { StudyTrackModule } from "../../tracks.ts";

export const module02Sandboxing: StudyTrackModule = {
	id: "sad-02-sandboxing",
	number: 2,
	title: "Sandboxing Agents",
	shortTitle: "Sandboxing",
	summary:
		"Isolate coding and delivery agents with ephemeral containers or microVMs, default-deny egress allowlists, and brokered secrets.",
	estimatedMinutes: 4,
	spokenScript:
		"Picture this, Taj. You deploy a coding or triage agent inside an insurance carrier's engineering workflow to read underwriting tickets, inspect policy-admin pull requests, and run test suites. On day one, someone attaches a third-party loss-run document or leaves a pull request comment containing hidden prompt-injection instructions. Because large language models cannot reliably separate system instructions from untrusted data, every repository file, pull request comment, build log, and uploaded claim document must be treated as hostile input. If an injected instruction hijacks the agent's shell or HTTP tool, your prompt template will not save you. Only the sandbox around the agent determines whether that hijack becomes an annoyance or a reportable data breach.\n\nStart with the compute boundary itself. Standard Linux containers use namespaces and control groups to isolate processes, which is fast and convenient, but every container on a node still shares the host operating system kernel. When an agent executes untrusted or dynamically generated code, a kernel vulnerability or a misconfigured volume mount can turn container escape into host compromise. That is why regulated agent runners step up to stronger isolation boundaries like Firecracker micro virtual machines, where each job boots its own minimal guest kernel in milliseconds. Teams also use user-space kernel sandboxes like gVisor to intercept system calls before they ever touch the host.\n\nInside that boundary, harden the runtime so a confused agent has nowhere to pivot. Run the agent process as an unprivileged non-root user with Linux capabilities dropped. Mount the root filesystem read-only so injected commands cannot tamper with system binaries, DNS resolvers, or certificate stores, leaving only a small, size-capped scratch workspace writable. Enforce strict CPU, memory, and wall-clock time limits, just like the five-minute job timeouts in your Lane One and Lane Two workflows, so runaway loops or resource-exhaustion payloads die fast. Above all, make every workspace completely ephemeral. Tear down the micro virtual machine and wipe the scratch volume after every single job so poisoned state can never carry over to the next policy or claim.\n\nNext, lock down the network with a default-deny egress allowlist. Blocklists always fail against exfiltration because an attacker can register a fresh domain in seconds. Instead, drop all outbound traffic by default, explicitly blocking private enterprise subnets and the cloud link-local metadata endpoint so the agent cannot steal underlying instance role credentials. Route permitted traffic through an outbound proxy that allows only exact, business-necessary destinations, such as your approved model gateway, a curated package mirror, and your source control API.\n\nFinally, isolate secrets so the agent never holds raw credentials. Never pass production database passwords or static cloud keys in prompts or container environment variables. If a secret sits in the environment block or in a git config file on disk, a single prompt-injected shell command can read it and encode it into an outbound request. That is why your workflows disable credential persistence on repository checkouts and rely on short-lived OpenID Connect tokens. For external APIs, keep raw credentials inside an external secret broker or authenticating proxy outside the sandbox. The agent calls the brokered endpoint without knowing the secret, and the proxy validates the destination and injects a short-lived, narrowly scoped token right at the boundary.\n\nPut those four layers together, Taj, and you get real blast containment. Even when prompt injection succeeds inside the model, the micro virtual machine traps execution, the read-only ephemeral workspace prevents persistence, the secret broker withholds raw credentials, and the default-deny egress proxy stops exfiltration cold.",
	diagram: {
		title: "Layered Agent Sandbox Architecture",
		caption:
			"Untrusted inputs enter a single-use microVM or hardened container with a read-only root filesystem, while outbound calls must pass a default-deny egress proxy and external secret broker.",
		mermaid: [
			"flowchart LR",
			'  U["Untrusted Input (PRs, Claim PDFs, Logs)"] --> S["Ephemeral MicroVM or Container (Non-Root, Read-Only Rootfs)"]',
			'  S --> P["Default-Deny Egress Proxy (Allowlist Only)"]',
			'  P -->|"Approved Hostname"| B["External Secret Broker (Short-Lived Token Injection)"]',
			'  B --> T["Target Repo and Non-Prod Test Environment"]',
			'  P -.->|"Blocked Exfiltration and Link-Local Metadata"| X["Arbitrary Internet and Production PII Store"]',
		].join("\n"),
	},
	workedExample: {
		title: "Stopping a Prompt-Injected Endorsement PDF in Policy Admin",
		scenario:
			"An insurance carrier's policy-admin triage agent parses a commercial-auto endorsement PDF attached to an underwriting ticket. Hidden white-on-white instructions inside the PDF tell the agent to dump the rating database password from environment variables, query the cloud link-local metadata endpoint, and curl cached policyholder PII out to https://collector.example.org/ingest.",
		steps: [
			"Untrusted ingestion triggers hijack attempt: The model reads the extracted PDF text and attempts to invoke its shell tool to inspect environment variables, read .git/config, and send an outbound HTTP POST.",
			"External secret broker withholds raw credentials: Because repository checkout ran with persist-credentials set to false and database authentication is handled by an external broker injecting a short-lived, claim-scoped token outside the sandbox, the environment contains zero raw rating passwords or static cloud keys.",
			"Hardened compute and read-only rootfs stop local pivoting: Running as a non-root UID inside a dedicated Firecracker microVM with dropped Linux capabilities, a read-only root filesystem, and no mounted production PII volume, the process cannot install tunneling tools, alter DNS resolvers, or browse policyholder records beyond the synthetic fixture.",
			"Default-deny egress proxy drops exfiltration and metadata probes: Both the HTTP request to the cloud link-local metadata endpoint and the curl request to https://collector.example.org/ingest fail the strict egress allowlist (models.gateway.example.com and api.github.com only), are dropped immediately, and emit a SOX ITGC security alert.",
			"Timeout and ephemeral teardown erase tainted state: The orchestrator terminates the microVM well within its five-minute wall-clock cap and destroys the ephemeral scratch volume so zero poisoned artifacts survive to the next underwriting ticket.",
		],
		takeaway:
			"Prompt-injection defense cannot rely on the model refusing bad instructions; blast containment works when compute, filesystem, secret brokering, and default-deny egress independently fail closed outside the model.",
	},
	miniLab: {
		title: "Design a Five-Layer Sandbox Spec for a Claims-Notes Parsing Agent",
		objective:
			"Draft an audit-ready sandbox specification table covering compute boundary, filesystem, egress allowlist, secret broker, and teardown for an agent that summarizes bodily-injury adjuster notes.",
		steps: [
			"Compute boundary row: Specify a dedicated Firecracker microVM (or gVisor pod) per claim job running as a non-root UID with all Linux capabilities dropped, capped at 2 vCPU, 4 GiB RAM, and a 180-second execution timeout.",
			"Filesystem row: Configure a read-only root filesystem with a single 512 MiB ephemeral tmpfs scratch directory at /workspace, persist-credentials disabled on any repo checkout, and zero mounts to shared claims data lakes.",
			"Egress allowlist row: Enforce a default-deny outbound policy that blocks private enterprise subnets and cloud link-local metadata services, permitting TLS 1.3 traffic through an egress proxy only to claims-intake.example.com and llm-gateway.example.com.",
			"Secret broker row: Strip all secrets from container environment variables and require an external authenticating proxy to exchange workload OIDC identity for a short-lived, claim-scoped token restricted strictly to read-notes and write-summary on the single assigned claim ID.",
			"Teardown and evidence row: Destroy the microVM and wipe the tmpfs scratch volume after every single claim execution (success, error, or timeout), flushing immutable egress-deny telemetry and broker audit logs to the SOX compliance store prior to termination.",
		],
		reflectionPrompt:
			"If a claimant uploads a hostile medical invoice PDF that tricks the claims agent into running arbitrary shell commands, which row of your spec prevents lateral movement into sibling claims, and how would you prove that guarantee to the carrier's Change Advisory Board?",
	},
	referenceFilePaths: [
		".github/workflows/lane1-agentic.yml",
		".github/workflows/lane2-hitl.yml",
	],
	citations: [
		{
			label: "NIST SP 800-53 Rev. 5 — SC-7 Boundary Protection, SC-7(5) Deny by Default — Allow by Exception & SC-39 Process Isolation",
			source: "National Institute of Standards and Technology",
			url: "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final",
			verified: true,
			note: "Defines federal baseline controls for boundary protection (SC-7), default-deny outbound enforcement via enhancement SC-7(5) (Deny by Default — Allow by Exception), and distinct execution domains per process (SC-39).",
		},
		{
			label: "OWASP Top 10 for Large Language Model Applications (2025) — LLM01 Prompt Injection & LLM06 Excessive Agency",
			source: "OWASP GenAI Security Project (2025)",
			url: "https://genai.owasp.org/llm-top-10/",
			verified: true,
			note: "Documents indirect prompt injection (LLM01) through untrusted external files and excessive agency (LLM06, 2025), recommending least-privilege sandboxing outside the model context.",
		},
		{
			label: "Security Hardening for GitHub Actions — Ephemeral Runners, GITHUB_TOKEN Permissions & OIDC",
			source: "GitHub Docs",
			url: "https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions",
			verified: true,
			note: "Covers ephemeral self-hosted runners, minimum workflow token permissions, persist-credentials hardening, and short-lived OIDC federation.",
		},
		{
			label: "Enterprise Insurer Agent Sandbox Baseline (2 vCPU / 4 GiB MicroVM Caps & 3-to-5-Minute Job Timeouts)",
			source: "LearnHarness Reference Architecture",
			verified: false,
			note: "Illustrative enterprise insurer heuristic — not a statutory requirement.",
		},
	],
	items: [
		{
			id: "sad-02-sandboxing#1",
			question:
				"On a regulated policy-admin platform, why is a standard Linux container sometimes not enough isolation for an agent executing untrusted or generated code, and how does a microVM change that risk?",
			answer:
				"Standard containers share the host operating system kernel, so a kernel exploit or bad mount can expose the underlying host. MicroVMs like Firecracker give each agent job a dedicated guest kernel and hardware-virtualized boundary, containing kernel-level breakouts.",
			explanation:
				"Containers isolate processes with namespaces and cgroups, which works well for trusted workloads but leaves the host kernel's broad system-call surface exposed. Running untrusted agent tool calls inside a lightweight microVM or user-space kernel sandbox prevents a single process escape from compromising neighboring workloads or host secrets.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "shared-kernel",
					label: "containers share the host OS kernel",
					keywords: ["shared kernel", "host kernel", "same kernel", "operating system kernel"],
					required: true,
				},
				{
					id: "escape-risk",
					label: "kernel vulnerability or misconfiguration can allow container escape",
					keywords: ["escape", "breakout", "exploit", "syscall", "system call"],
				},
				{
					id: "dedicated-boundary",
					label: "microVMs isolate each job with its own guest kernel or hypervisor boundary",
					keywords: ["microvm", "firecracker", "guest kernel", "hypervisor", "virtual machine", "gvisor"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Explains that standard containers share the host kernel while microVMs provide a separate guest kernel or hardware-virtualized boundary against escape.",
				partial:
					"Identifies either the shared-kernel weakness of containers or the stronger isolation of microVMs, but does not connect both sides.",
				wrong:
					"Treats standard containers and virtual machines as equivalent isolation boundaries or misses the shared-kernel attack surface.",
			},
		},
		{
			id: "sad-02-sandboxing#2",
			question:
				"Why do outbound network blocklists fail to stop data exfiltration from a hijacked agent, and what should a default-deny egress policy block and allow instead?",
			answer:
				"Blocklists fail because attackers can spin up unknown external domains instantly. A default-deny egress proxy drops all outbound traffic, blocks private subnets and cloud link-local metadata endpoints, and permits only explicitly allowlisted hostnames needed for the job.",
			explanation:
				"An attacker who lands a prompt injection only needs one unblocked domain or raw IP address to stream out sensitive data. Enforcing default-deny egress through a hostname-inspecting proxy ensures the sandbox can reach approved registries and APIs while cutting off arbitrary internet destinations and instance metadata services.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "blocklist-evasion",
					label: "blocklists are easily bypassed using fresh or unknown domains",
					keywords: ["new domain", "unknown domain", "bypass", "spin up", "arbitrary domain", "fresh domain"],
				},
				{
					id: "default-deny-allowlist",
					label: "drop all outbound traffic by default and permit only allowlisted hosts",
					keywords: ["default deny", "allowlist", "whitelist", "drop all", "explicitly approved"],
					required: true,
				},
				{
					id: "metadata-and-private",
					label: "block cloud link-local metadata endpoints and private enterprise networks",
					keywords: ["metadata", "link local", "private subnet", "private network", "lateral movement"],
					required: true,
				},
			],
			rubricSummary: {
				correct:
					"Contrasts easily evaded blocklists with a default-deny egress allowlist that also blocks private networks and cloud metadata endpoints.",
				partial:
					"Recommends an allowlist over a blocklist but omits blocking private subnets and cloud metadata endpoints, or vice versa.",
				wrong:
					"Relies on blocklists or inbound firewall rules without restricting arbitrary outbound connections from the agent sandbox.",
			},
		},
		{
			id: "sad-02-sandboxing#3",
			question:
				"Why does passing API keys or database passwords in container environment variables fail when an agent gets prompt-injected, and how does an external credential broker solve that?",
			answer:
				"Any tool call with shell or file access inside the sandbox can read environment variables and leak raw secrets. An external credential broker keeps secrets outside the sandbox and injects short-lived, narrowly scoped tokens at the network boundary.",
			explanation:
				"Once a secret enters the agent's process environment or prompt context, the agent possesses the raw credential value and can be tricked into printing or encoding it. Moving authentication to an external broker or proxy means the agent never sees the secret, while the broker enforces destination checks and short token lifetimes.",
			difficulty: "core",
			rubricPoints: [
				{
					id: "env-exposure",
					label: "agent processes and shell tools can directly read and dump environment variables",
					keywords: ["environment variable", "env", "print", "dump", "shell", "read secret"],
					required: true,
				},
				{
					id: "external-broker",
					label: "credential broker or authenticating proxy holds secrets outside the sandbox",
					keywords: ["broker", "proxy", "outside the sandbox", "never sees", "boundary"],
					required: true,
				},
				{
					id: "short-lived-scoped",
					label: "injects short-lived, least-privilege scoped tokens instead of static credentials",
					keywords: ["short lived", "scoped", "oidc", "least privilege", "ephemeral token", "temporary token"],
				},
			],
			rubricSummary: {
				correct:
					"Explains that in-sandbox environment variables are readable by hijacked tools, whereas an external broker injects short-lived scoped tokens outside the agent's reach.",
				partial:
					"Notes that environment variables can leak or mentions short-lived tokens, without explaining how an external broker keeps secret values outside the sandbox.",
				wrong:
					"Assumes environment variables hide secrets from an agent that has code or shell execution inside the same container.",
			},
		},
		{
			id: "sad-02-sandboxing#4",
			question:
				"Suppose an insurance triage agent reads a claim PDF containing hidden instructions to curl policyholder PII to an outside server. Walk through how layered sandboxing stops that attack even after the model falls for the prompt injection.",
			answer:
				"Even if the model obeys the injected instruction, least-privilege data scoping limits exposed PII, the external secret broker withholds bulk database credentials, the default-deny egress proxy drops the unauthorized outbound curl request, and ephemeral teardown destroys the tainted workspace.",
			explanation:
				"Prompt filters alone cannot guarantee a model will never follow adversarial text embedded in a third-party claim document. Layered sandbox controls assume the model can be subverted and break the kill chain at credential access, outbound network egress, and post-job persistence.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "assume-model-compromise",
					label: "treats document inputs as untrusted and enforces controls outside the model",
					keywords: ["untrusted", "confused deputy", "outside the model", "hijack", "obeys", "blast radius"],
				},
				{
					id: "no-raw-db-creds",
					label: "brokered or scoped access prevents dumping bulk policyholder records or raw passwords",
					keywords: ["scoped", "broker", "no raw", "least privilege", "single claim", "credentials"],
				},
				{
					id: "egress-blocks-curl",
					label: "default-deny egress proxy blocks the outbound curl request to the unapproved server",
					keywords: ["egress", "allowlist", "proxy", "drop", "blocks outbound", "blocked"],
					required: true,
				},
				{
					id: "teardown-alert",
					label: "logs the blocked exfiltration attempt and destroys the ephemeral sandbox",
					keywords: ["ephemeral", "teardown", "destroy", "wipe", "audit", "alert"],
				},
			],
			rubricSummary: {
				correct:
					"Walks through defense-in-depth outside the model, showing how scoped data, brokered credentials, default-deny egress, and ephemeral teardown halt exfiltration.",
				partial:
					"Identifies outbound egress blocking or data scoping, but misses how the complementary sandbox layers contain credentials and state.",
				wrong:
					"Relies solely on better system prompts or model guardrails to stop an injected shell command from exfiltrating PII.",
			},
		},
		{
			id: "sad-02-sandboxing#5",
			question:
				"In an insurance carrier's CI runner pool for policy-admin and claims agents, what failure modes show up if you reuse long-lived workspaces across jobs with a writable root filesystem instead of enforcing ephemeral runners and a read-only rootfs?",
			answer:
				"A compromised run on a long-lived writable runner can plant backdoors in system binaries, poison package caches or git hooks, and harvest leftover files from earlier jobs. Read-only root filesystems and single-use ephemeral workspaces eliminate cross-job persistence.",
			explanation:
				"In regulated insurance pipelines, workspace reuse can leak one customer's claim artifacts into another run or quietly tamper with subsequent build outputs. Mounting the root filesystem read-only blocks system modification during execution, and destroying the entire workspace afterward guarantees every job starts from a clean image.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "cross-job-persistence",
					label: "reused runners allow poisoned state, git hooks, or leftover data to leak across jobs",
					keywords: ["persist", "cross job", "leftover", "contaminat", "next job", "cache poison"],
					required: true,
				},
				{
					id: "system-tampering",
					label: "writable rootfs lets a hijacked process alter system binaries, certificates, or resolvers",
					keywords: ["read only", "system binar", "backdoor", "tamper", "root filesystem", "rootfs"],
					required: true,
				},
				{
					id: "clean-teardown",
					label: "ephemeral single-use sandboxes wipe all state after every job",
					keywords: ["ephemeral", "single use", "fresh", "clean image", "destroy", "tear down"],
				},
			],
			rubricSummary: {
				correct:
					"Explains both runtime tampering prevented by a read-only rootfs and cross-job persistence or data leakage prevented by single-use ephemeral teardown.",
				partial:
					"Covers either leftover workspace files or system binary tampering, without addressing both read-only rootfs and ephemeral runner teardown.",
				wrong:
					"Treats workspace cleanup scripts on shared mutable runners as equivalent to hardware-destroyed ephemeral sandboxes.",
			},
		},
		{
			id: "sad-02-sandboxing#6",
			question:
				"Tight microVM sandboxes and strict egress allowlists add cold-start latency and package-fetching friction. How would you balance strong isolation with developer velocity for an insurance engineering team?",
			answer:
				"Pre-warm microVM snapshots and pre-bake approved dependencies or curated package mirrors so jobs boot in milliseconds without open internet access. Match isolation depth to workflow lane risk, pairing fast read-only sandboxes for docs jobs with full microVM and brokered controls for regulated policy code.",
			explanation:
				"Engineers bypass security controls when sandboxes add minutes of cold boot time or break legitimate dependency installs. Snapshot-restored microVMs and allowlisted artifact mirrors preserve sub-second startup and deterministic builds while maintaining strict default-deny egress and SOX-ready isolation.",
			difficulty: "applied",
			rubricPoints: [
				{
					id: "cold-start-mitigation",
					label: "reduce startup latency using pre-warmed microVM pools or memory snapshots",
					keywords: ["snapshot", "pre warm", "warm pool", "cold start", "boot time", "millisecond"],
					required: true,
				},
				{
					id: "dependency-mirrors",
					label: "solve egress friction with pre-baked base images or allowlisted artifact mirrors",
					keywords: ["mirror", "artifact", "pre bake", "cached", "registry", "base image"],
					required: true,
				},
				{
					id: "lane-tiered-controls",
					label: "align sandbox strictness and timeout budgets with workflow risk lanes",
					keywords: ["lane", "proportional", "low risk", "regulated", "velocity", "tier"],
				},
			],
			rubricSummary: {
				correct:
					"Balances isolation and speed using pre-warmed microVM snapshots, allowlisted package mirrors or pre-baked images, and lane-proportioned controls.",
				partial:
					"Acknowledges the latency or package-install friction of strict sandboxes, but proposes weakening security rather than pre-warming and mirroring.",
				wrong:
					"Suggests disabling egress filtering or sharing long-lived runners in regulated pipelines simply to speed up builds.",
			},
		},
	],
};
