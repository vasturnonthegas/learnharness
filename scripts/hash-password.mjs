#!/usr/bin/env node
/**
 * Prints an LH_AUTH_PASSWORD_HASH value (scrypt$N$r$p$<salt_b64>$<hash_b64>)
 * for cloud web mode. The passphrase is read from stdin or a hidden TTY
 * prompt, never from argv, so it stays out of shell history and `ps`.
 *
 *   node scripts/hash-password.mjs                 # prompts (hidden input)
 *   printf %s "$PASSPHRASE" | node scripts/hash-password.mjs
 *
 * Must match src/server/web-auth.ts hashPassword (NFC-normalized input).
 */
import { randomBytes, scryptSync } from "node:crypto";

const N = 2 ** 15, r = 8, p = 1;

async function readStdin() {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(chunk);
	return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

function promptHidden(question) {
	return new Promise((resolve, reject) => {
		const input = process.stdin;
		process.stderr.write(question);
		input.setRawMode(true);
		input.resume();
		input.setEncoding("utf8");
		let value = "";
		const onData = (char) => {
			if (char === "\u0003") { // Ctrl+C
				input.setRawMode(false);
				process.stderr.write("\n");
				reject(new Error("Cancelled"));
			} else if (char === "\r" || char === "\n" || char === "\u0004") {
				input.setRawMode(false);
				input.pause();
				input.off("data", onData);
				process.stderr.write("\n");
				resolve(value);
			} else if (char === "\u007f" || char === "\b") {
				value = value.slice(0, -1);
			} else {
				value += char;
			}
		};
		input.on("data", onData);
	});
}

async function main() {
	let password;
	if (process.stdin.isTTY) {
		password = await promptHidden("Passphrase: ");
		const again = await promptHidden("Repeat passphrase: ");
		if (password !== again) throw new Error("The passphrases do not match.");
	} else {
		password = await readStdin();
	}
	if (!password) throw new Error("Empty passphrase.");
	if (password.length < 12) process.stderr.write("Warning: a passphrase of at least 12 characters is recommended.\n");
	const salt = randomBytes(16);
	const hash = scryptSync(password.normalize("NFC"), salt, 32, { N, r, p, maxmem: 256 * N * r * p + 1024 * 1024 });
	process.stdout.write(`scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${hash.toString("base64")}\n`);
}

main().catch((error) => {
	process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
	process.exit(1);
});
