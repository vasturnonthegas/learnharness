/**
 * Vercel Blob mirror of PATHS.data, driven through an injected fake client:
 * key mapping, pending tracking through the real store hooks, hydration of
 * missing/newer blobs, the freshness TTL, and the route wrapper.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-blob-sync-"));
const dataDir = path.join(tmp, "data");
const originalDataDir = process.env.LH_DATA_DIR;
process.env.LH_DATA_DIR = dataDir;
const savedToken = process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.BLOB_READ_WRITE_TOKEN;

const sync = await import("../src/server/blob-sync.ts");
const { writeFileAtomicSync } = await import("../src/store/atomic-write.ts");

interface Stored { body: Buffer; uploadedAt: Date; etag: string }

function fakeClient() {
	const blobs = new Map<string, Stored>();
	let etag = 0;
	const calls = { list: 0, get: [] as string[], put: [] as string[], del: [] as string[][] };
	const client: import("../src/server/blob-sync.ts").BlobClient = {
		async list({ prefix }) {
			calls.list++;
			return { blobs: [...blobs].filter(([key]) => key.startsWith(prefix)).map(([pathname, b]) => ({ pathname, uploadedAt: b.uploadedAt, etag: b.etag })), hasMore: false };
		},
		async get(pathname) {
			calls.get.push(pathname);
			const b = blobs.get(pathname);
			return b ? { body: new Uint8Array(b.body), etag: b.etag, uploadedAt: b.uploadedAt } : null;
		},
		async put(pathname, body) {
			calls.put.push(pathname);
			const stored = { body: Buffer.from(body), uploadedAt: new Date(), etag: `e${++etag}` };
			blobs.set(pathname, stored);
			return { etag: stored.etag };
		},
		async del(pathnames) {
			calls.del.push([...pathnames]);
			for (const p of pathnames) blobs.delete(p);
		},
	};
	const seed = (key: string, text: string, uploadedAt: Date) => blobs.set(key, { body: Buffer.from(text), uploadedAt, etag: `seed${++etag}` });
	return { client, blobs, calls, seed };
}

beforeEach(() => {
	fs.rmSync(dataDir, { recursive: true, force: true });
	fs.mkdirSync(dataDir, { recursive: true });
});
afterEach(() => sync.setBlobClientForTests(null));
after(() => {
	sync.setBlobClientForTests(null);
	if (originalDataDir === undefined) delete process.env.LH_DATA_DIR; else process.env.LH_DATA_DIR = originalDataDir;
	if (savedToken !== undefined) process.env.BLOB_READ_WRITE_TOKEN = savedToken;
	fs.rmSync(tmp, { recursive: true, force: true });
});

describe("blobKeyFor", () => {
	it("maps data files to lh-data/<posix path> and refuses everything else", () => {
		assert.equal(sync.blobKeyFor(path.join(dataDir, "settings.json")), "lh-data/settings.json");
		assert.equal(sync.blobKeyFor(path.join(dataDir, "graph", "nodes.jsonl")), "lh-data/graph/nodes.jsonl");
		assert.equal(sync.blobKeyFor(path.join(dataDir, "chats", "c1.json")), "lh-data/chats/c1.json");
		assert.equal(sync.blobKeyFor(path.join(dataDir, "chats", "c1.json.tmp-1234")), null, "atomic-write temp files");
		assert.equal(sync.blobKeyFor(path.join(tmp, "auth.json")), null, "outside the data dir");
		assert.equal(sync.blobKeyFor(path.join(dataDir, "..", "data-other", "x.json")), null);
		assert.equal(sync.blobKeyFor(dataDir), null);
	});

	it("maps keys back only inside the data dir", () => {
		assert.equal(sync.localPathForBlobKey("lh-data/chats/c1.json"), path.join(dataDir, "chats", "c1.json"));
		for (const bad of ["lh-data/../x", "lh-data/a/../../x", "lh-data//x", "lh-data/", "other/x", "lh-data/a\\b"]) assert.equal(sync.localPathForBlobKey(bad), null, bad);
	});
});

describe("pending tracking", () => {
	it("is a no-op without Blob sync", () => {
		writeFileAtomicSync(path.join(dataDir, "settings.json"), "{}");
		assert.deepEqual(sync.pendingBlobSyncs(), { uploads: [], deletes: [] });
	});

	it("records store writes and deletes, and the last change wins", async () => {
		const fake = fakeClient();
		sync.setBlobClientForTests(fake.client);
		writeFileAtomicSync(path.join(dataDir, "settings.json"), "{\"version\":1}");
		fs.mkdirSync(path.join(dataDir, "chats"));
		writeFileAtomicSync(path.join(dataDir, "chats", "c1.json"), "{}");
		sync.deleteFileFromBlob(path.join(dataDir, "chats", "c1.json"));
		sync.syncFileToBlob(path.join(tmp, "outside.json"));
		assert.deepEqual(sync.pendingBlobSyncs(), { uploads: ["lh-data/settings.json"], deletes: ["lh-data/chats/c1.json"] });

		await sync.flushPendingBlobSyncs();
		assert.deepEqual(fake.calls.put, ["lh-data/settings.json"]);
		assert.deepEqual(fake.calls.del, [["lh-data/chats/c1.json"]]);
		assert.equal(fake.blobs.get("lh-data/settings.json")?.body.toString(), "{\"version\":1}");
		assert.deepEqual(sync.pendingBlobSyncs(), { uploads: [], deletes: [] });
		await sync.flushPendingBlobSyncs();
		assert.equal(fake.calls.put.length, 1, "nothing pending, nothing uploaded");
	});

	it("keeps failed uploads pending for the next flush", async () => {
		const fake = fakeClient();
		let fail = true;
		const put = fake.client.put;
		fake.client.put = async (p, b) => { if (fail) throw new Error("network"); return put(p, b); };
		sync.setBlobClientForTests(fake.client);
		const error = console.error;
		console.error = () => {};
		try {
			writeFileAtomicSync(path.join(dataDir, "settings.json"), "{}");
			await assert.rejects(sync.flushPendingBlobSyncs());
			assert.deepEqual(sync.pendingBlobSyncs().uploads, ["lh-data/settings.json"]);
			fail = false;
			await sync.flushPendingBlobSyncs();
			assert.ok(fake.blobs.has("lh-data/settings.json"));
		} finally {
			console.error = error;
		}
	});
});

describe("hydration", () => {
	it("downloads missing and newer blobs, keeps newer local files, and skips pending ones", async () => {
		const fake = fakeClient();
		sync.setBlobClientForTests(fake.client);
		const old = new Date(Date.now() - 60_000);
		const fresh = new Date(Date.now() + 60_000);
		fake.seed("lh-data/settings.json", "remote-settings", fresh);
		fake.seed("lh-data/graph/nodes.jsonl", "remote-nodes\n", old);
		fake.seed("lh-data/chats/c2.json", "remote-chat", old);
		fake.seed("lh-data/chats/pending.json", "remote-pending", fresh);
		fake.seed("lh-data/../escape.json", "nope", fresh);
		fs.writeFileSync(path.join(dataDir, "settings.json"), "local-settings");
		fs.mkdirSync(path.join(dataDir, "graph"));
		fs.writeFileSync(path.join(dataDir, "graph", "nodes.jsonl"), "local-nodes\n");
		fs.mkdirSync(path.join(dataDir, "chats"));
		fs.writeFileSync(path.join(dataDir, "chats", "pending.json"), "local-pending");
		sync.syncFileToBlob(path.join(dataDir, "chats", "pending.json"));

		await sync.ensureBlobHydrated();
		assert.equal(fs.readFileSync(path.join(dataDir, "settings.json"), "utf8"), "remote-settings", "remote is newer");
		assert.equal(fs.readFileSync(path.join(dataDir, "graph", "nodes.jsonl"), "utf8"), "local-nodes\n", "local is newer");
		assert.equal(fs.readFileSync(path.join(dataDir, "chats", "c2.json"), "utf8"), "remote-chat", "missing locally");
		assert.equal(fs.readFileSync(path.join(dataDir, "chats", "pending.json"), "utf8"), "local-pending", "unflushed local change wins");
		assert.equal(fs.existsSync(path.join(tmp, "escape.json")), false);
		assert.deepEqual(sync.pendingBlobSyncs().uploads, ["lh-data/chats/pending.json"], "hydrated files are not re-uploaded");
		assert.equal(fs.statSync(path.join(dataDir, "settings.json")).mtimeMs, fresh.getTime(), "mtime follows uploadedAt");
	});

	it("lists at most once per 2 s unless forced, and always on a cold start", async () => {
		const fake = fakeClient();
		sync.setBlobClientForTests(fake.client);
		await sync.ensureBlobHydrated();
		await sync.ensureBlobHydrated();
		assert.equal(fake.calls.list, 1);
		await sync.ensureBlobHydrated({ force: true });
		assert.equal(fake.calls.list, 2);
		await Promise.all([sync.ensureBlobHydrated({ force: true }), sync.ensureBlobHydrated({ force: true })]);
		assert.equal(fake.calls.list, 3, "concurrent callers share one listing");
	});

	it("propagates a failed listing instead of serving an empty data dir", async () => {
		const fake = fakeClient();
		fake.client.list = async () => { throw new Error("blob down"); };
		sync.setBlobClientForTests(fake.client);
		await assert.rejects(sync.ensureBlobHydrated(), /blob down/);
	});
});

describe("withBlobPersistence", () => {
	it("is transparent without Blob sync (synchronous handlers stay synchronous)", () => {
		const handler = sync.withBlobPersistence(() => new Response("ok"));
		const res = handler();
		assert.ok(res instanceof Response);
	});

	it("hydrates before and flushes after the handler", async () => {
		const fake = fakeClient();
		sync.setBlobClientForTests(fake.client);
		fake.seed("lh-data/settings.json", "remote", new Date(Date.now() + 60_000));
		const handler = sync.withBlobPersistence(async () => {
			const seen = fs.readFileSync(path.join(dataDir, "settings.json"), "utf8");
			writeFileAtomicSync(path.join(dataDir, "themes.json"), "written");
			return new Response(seen);
		});
		const res = await handler();
		assert.equal(await res.text(), "remote");
		assert.equal(fake.blobs.get("lh-data/themes.json")?.body.toString(), "written");
	});
});
