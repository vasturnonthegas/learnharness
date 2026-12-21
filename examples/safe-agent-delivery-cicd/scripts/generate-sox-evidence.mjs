#!/usr/bin/env node
/**
 * Plain deterministic script (zero AI calls) that generates a tamper-evident
 * SOX-scoped change-evidence manifest as canonical JSON with a SHA-256 integrity
 * digest (unkeyed hash — pair with KMS/Sigstore signing and WORM storage in production).
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const VALUED_FLAGS = new Set([
	"lane",
	"change-id",
	"actor-agent",
	"approver-human",
	"commit-sha",
	"eval-score",
	"kill-switch-status",
	"risk-tier",
	"timestamp",
	"out",
]);

function parseArgs(argv) {
	const out = {};
	for (let i = 0; i < argv.length; i++) {
		const token = argv[i];
		if (!token.startsWith("--")) continue;
		const key = token.slice(2);
		const value = argv[i + 1];
		if (VALUED_FLAGS.has(key)) {
			if (value === undefined || value.startsWith("--")) {
				console.error(`Flag --${key} requires a value.`);
				process.exit(1);
			}
			out[key] = value;
			i++;
		} else {
			out[key] = "true";
		}
	}
	return out;
}

const args = parseArgs(process.argv.slice(2));
const required = ["lane", "change-id", "actor-agent", "approver-human", "commit-sha", "eval-score", "kill-switch-status", "risk-tier"];
for (const key of required) {
	if (!args[key] || !String(args[key]).trim()) {
		console.error(`Missing required flag: --${key}`);
		process.exit(1);
	}
}

const actor = String(args["actor-agent"]).trim();
const approver = String(args["approver-human"]).trim();
if (/^pending[-_]/i.test(approver) || approver.toLowerCase() === "true") {
	console.error("Invalid approver-human: placeholder or unverified approver cannot receive SoD attestation.");
	process.exit(2);
}
if (actor.toLowerCase() === approver.toLowerCase()) {
	console.error("Segregation of duties violation: actor-agent and approver-human must be distinct identities (case-insensitive).");
	process.exit(2);
}

const evalScore = Number(args["eval-score"]);
if (!Number.isFinite(evalScore) || evalScore < 0 || evalScore > 1) {
	console.error(`Invalid eval-score "${args["eval-score"]}": must be a finite number between 0 and 1.`);
	process.exit(1);
}

const killSwitchStatus = String(args["kill-switch-status"]).trim().toLowerCase();
if (killSwitchStatus !== "clear") {
	console.error(`Kill-switch not verified clear (got "${args["kill-switch-status"]}").`);
	process.exit(2);
}

const payload = {
	schemaVersion: 1,
	generatedAt: args.timestamp || new Date().toISOString(),
	changeId: String(args["change-id"]).trim(),
	lane: String(args.lane).trim(),
	riskTier: String(args["risk-tier"]).trim(),
	commitSha: String(args["commit-sha"]).trim(),
	identities: {
		authorOrAgent: actor,
		independentApprover: approver,
		segregationOfDutiesVerified: true,
	},
	controls: {
		evalScore,
		killSwitchChecked: true,
		killSwitchStatus: "clear",
		retentionClass: "worm-immutable-archive-placeholder",
		exampleAuditSink: "https://audit-archive.example.com/sox-itgc",
	},
};

const canonical = JSON.stringify(payload, null, 2);
const sha256 = createHash("sha256").update(canonical).digest("hex");
const manifest = { ...payload, integrity: { algorithm: "SHA-256", kind: "unkeyed-digest", digest: sha256 } };
const output = `${JSON.stringify(manifest, null, 2)}\n`;

if (args.out) {
	writeFileSync(args.out, output, "utf-8");
	console.log(`Wrote SOX evidence manifest to ${args.out} (sha256=${sha256})`);
} else {
	process.stdout.write(output);
}
