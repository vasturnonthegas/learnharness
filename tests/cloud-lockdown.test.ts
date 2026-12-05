/**
 * Cloud web mode lockdown: features that touch the server machine, install
 * code or write secrets answer 403; file access is locked; /proc is
 * sensitive; spawned CLIs never inherit the web-auth secrets.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cloud-lockdown-"));
const KEYS = ["LH_WEB_AUTH", "VERCEL", "LH_DATA_DIR", "LH_AUTH_FILE", "LH_SESSION_SECRET", "LH_AUTH_PASSWORD_HASH", "BLOB_READ_WRITE_TOKEN", "UPSTASH_REDIS_REST_TOKEN"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
process.env.LH_DATA_DIR = path.join(tmp, "data");
process.env.LH_AUTH_FILE = path.join(tmp, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const keysRoute = await import("../app/api/keys/[id]/route.ts");
const customProvider = await import("../app/api/custom-provider/route.ts");
const claudeCode = await import("../app/api/claude-code/route.ts");
const browser = await import("../app/api/subscriptions/browser/route.ts");
const { createCommunityPluginCatalog } = await import("../src/server/community-plugin-catalog.ts");
const { createPluginTransport } = await import("../src/server/plugin-transport.ts");
const { CLOUD_FILE_ACCESS_ERROR, fileAccessPolicy } = await import("../src/server/file-access.ts");
const { isSensitivePath } = await import("../src/agent/tools/fs-shared.ts");
const { externalCliEnv } = await import("../src/core/auth-env.ts");

beforeEach(() => { process.env.LH_WEB_AUTH = "1"; });
afterEach(() => { delete process.env.LH_WEB_AUTH; delete process.env.VERCEL; });
after(() => {
	for (const key of KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	fs.rmSync(tmp, { recursive: true, force: true });
});

async function assertCloud403(response: Response | Promise<Response>, label: string, message = /disabled in cloud web mode/) {
	const res = await response;
	assert.equal(res.status, 403, label);
	assert.equal(res.headers.get("cache-control"), "no-store", label);
	assert.match((await res.json()).error, message, label);
}

const json = (method: string, body: unknown = {}) => new Request("http://localhost/api/x", { method, headers: { "content-type": "application/json", origin: "http://localhost" }, body: JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("routes", () => {
	it("key writes and deletes: managed via the deployment environment", async () => {
		for (const env of [{ LH_WEB_AUTH: "1" }, { VERCEL: "1" }]) {
			delete process.env.LH_WEB_AUTH;
			Object.assign(process.env, env);
			await assertCloud403(keysRoute.PUT(json("PUT", { value: "sk-test" }), params("OPENROUTER_API_KEY")), "PUT", /^Keys are managed via deployment environment$/);
			await assertCloud403(keysRoute.DELETE(json("DELETE"), params("OPENROUTER_API_KEY")), "DELETE", /^Keys are managed via deployment environment$/);
			delete process.env.VERCEL;
		}
		assert.equal(fs.readFileSync(process.env.LH_AUTH_FILE!, "utf8"), "{}", "nothing written");
	});

	it("custom provider, Claude Code and the subscription browser", async () => {
		await assertCloud403(customProvider.GET(new Request("http://localhost/api/custom-provider")), "custom GET");
		for (const method of ["POST", "PATCH", "DELETE"] as const) await assertCloud403(customProvider[method](json(method)), `custom ${method}`);
		await assertCloud403(claudeCode.GET(new Request("http://localhost/api/claude-code")), "claude-code");
		await assertCloud403(browser.GET(new Request("http://localhost/api/subscriptions/browser")), "browser GET");
		await assertCloud403(browser.POST(json("POST")), "browser POST");
	});

	it("community plugin install/uninstall and the community toggle, before any host work", async () => {
		const getHost = async () => { throw new Error("host must not be touched"); };
		const catalog = createCommunityPluginCatalog({ getHost, appVersion: "0.0.0", coreIds: [], fetch: async () => { throw new Error("no fetch"); } });
		await assertCloud403(catalog.install("some-plugin", json("POST", { sha256: "a".repeat(64), action: "Install" })), "install");
		await assertCloud403(catalog.uninstall("some-plugin", json("DELETE", {})), "uninstall");
		const transport = createPluginTransport({ getHost, directory: "/unused" });
		await assertCloud403(transport.setCommunityEnabled(json("PUT", { enabled: true })), "community toggle");
	});

	it("leaves every route alone without web auth", async () => {
		delete process.env.LH_WEB_AUTH;
		assert.notEqual((await keysRoute.PUT(json("PUT", { value: "x" }), params("NOT_A_KEY"))).status, 403);
		assert.notEqual(customProvider.GET(new Request("http://localhost/api/custom-provider")).status, 403);
	});
});

describe("filesystem and secrets", () => {
	it("fileAccessPolicy is locked in web-auth mode", () => {
		assert.deepEqual(fileAccessPolicy(), { restricted: true, folders: [], error: CLOUD_FILE_ACCESS_ERROR });
		assert.equal(CLOUD_FILE_ACCESS_ERROR, "Local filesystem access is disabled in cloud web mode.");
		delete process.env.LH_WEB_AUTH;
		assert.equal(fileAccessPolicy().error, undefined);
	});

	it("/proc is a sensitive path", () => {
		for (const file of ["/proc", "/proc/self/environ", "/proc/1/mem"]) assert.equal(isSensitivePath(file, "/home/someone", "/tmp/auth.json"), true, file);
		assert.equal(isSensitivePath("/process-notes/a.md", "/home/someone", "/tmp/auth.json"), false);
	});

	it("externalCliEnv strips the four web-auth secrets", () => {
		const env = externalCliEnv({ PATH: "/bin", LH_SESSION_SECRET: "a", LH_AUTH_PASSWORD_HASH: "b", BLOB_READ_WRITE_TOKEN: "c", UPSTASH_REDIS_REST_TOKEN: "d", NODE_ENV: "test" });
		for (const key of ["LH_SESSION_SECRET", "LH_AUTH_PASSWORD_HASH", "BLOB_READ_WRITE_TOKEN", "UPSTASH_REDIS_REST_TOKEN"]) assert.equal(key in env, false, key);
		assert.equal(env.PATH, "/bin");
	});
});
