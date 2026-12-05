/**
 * Vercel persistence: mirrors PATHS.data to private Vercel Blob objects.
 *
 * A Vercel function only has a writable, per-instance tmpdir (config.ts
 * puts PATHS.data there). Each data file is mirrored as one private blob
 * under `lh-data/<path relative to PATHS.data>`:
 *
 *  - ensureBlobHydrated() runs at request entry (SSR pages, API routes). It
 *    downloads blobs that are missing locally or newer than the local copy.
 *    A 2 s freshness window skips repeat listings; a cold start always lists.
 *    Afterwards it seeds default model slots (default-slots.ts).
 *  - The stores call syncFileToBlob / deleteFileFromBlob after every write
 *    or delete. Both are synchronous and only record the path.
 *  - flushPendingBlobSyncs() uploads and deletes what was recorded. API
 *    routes flush before they return (withBlobPersistence); the chat route
 *    flushes when its turn settles.
 *
 * Active only when BLOB_READ_WRITE_TOKEN is set. Otherwise every function
 * here is a no-op and @vercel/blob is never loaded.
 *
 * Known limits, accepted for a single owner:
 *  - Last writer wins per file. Two instances appending to the same JSONL
 *    ledger at the same moment can lose the earlier instance's lines.
 *  - The event bus and turn registry are in-process. An SSE stream on one
 *    instance does not see events raised on another; clients resync on reconnect.
 *  - Local files deleted on another instance stay on this instance until it is recycled.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";

export const BLOB_PREFIX = "lh-data/";
const HYDRATE_TTL_MS = 2_000;
const DOWNLOAD_CONCURRENCY = 8;

export interface BlobListEntry {
	pathname: string;
	uploadedAt: Date;
	etag: string;
}

/** The subset of @vercel/blob this module uses; injectable for tests. */
export interface BlobClient {
	list(options: { prefix: string; cursor?: string }): Promise<{ blobs: BlobListEntry[]; cursor?: string; hasMore: boolean }>;
	get(pathname: string): Promise<{ body: Uint8Array; etag: string; uploadedAt: Date } | null>;
	put(pathname: string, body: Buffer): Promise<{ etag: string }>;
	del(pathnames: string[]): Promise<void>;
}

interface BlobSyncState {
	uploads: Map<string, string>; // key → absolute path
	deletes: Set<string>;
	knownEtags: Map<string, string>;
	lastHydrated: number;
	hydrating?: Promise<void>;
	flushing: Promise<void>;
	seeded: boolean;
	client?: BlobClient;
	clientOverride?: BlobClient | null;
}

/** globalThis, not module scope: Next can instantiate this module once per
 * route bundle, and every instance must share one pending set. */
function state(): BlobSyncState {
	const g = globalThis as typeof globalThis & { __lhBlobSync?: BlobSyncState };
	return (g.__lhBlobSync ??= {
		uploads: new Map(),
		deletes: new Set(),
		knownEtags: new Map(),
		lastHydrated: 0,
		flushing: Promise.resolve(),
		seeded: false,
	});
}

export function blobSyncActive(env: Record<string, string | undefined> = process.env): boolean {
	return Boolean(env.BLOB_READ_WRITE_TOKEN) || Boolean(state().clientOverride);
}

/** Tests: inject a fake client (also activates sync), or null to reset all state. */
export function setBlobClientForTests(client: BlobClient | null): void {
	const g = globalThis as typeof globalThis & { __lhBlobSync?: BlobSyncState };
	delete g.__lhBlobSync;
	if (client) state().clientOverride = client;
}

/** `lh-data/<posix relative path>`, or null outside PATHS.data and for atomic-write temp files. */
export function blobKeyFor(absPath: string, dataRoot: string = PATHS.data): string | null {
	const relative = path.relative(path.resolve(dataRoot), path.resolve(absPath));
	if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
	if (path.basename(relative).includes(".tmp-")) return null;
	return BLOB_PREFIX + relative.split(path.sep).join("/");
}

/** The local path for a blob key, or null when the key could escape PATHS.data. */
export function localPathForBlobKey(key: string, dataRoot: string = PATHS.data): string | null {
	if (!key.startsWith(BLOB_PREFIX)) return null;
	const relative = key.slice(BLOB_PREFIX.length);
	if (!relative || relative.includes("\\") || relative.startsWith("/")) return null;
	const segments = relative.split("/");
	if (segments.some((segment) => !segment || segment === "." || segment === "..")) return null;
	const file = path.join(/* turbopackIgnore: true */ dataRoot, ...segments);
	return blobKeyFor(file, dataRoot) === key ? file : null;
}

/** Record a write under PATHS.data for the next flush. */
export function syncFileToBlob(absPath: string): void {
	if (!blobSyncActive()) return;
	const key = blobKeyFor(absPath);
	if (!key) return;
	const s = state();
	s.deletes.delete(key);
	s.uploads.set(key, absPath);
}

/** Record a delete under PATHS.data for the next flush. */
export function deleteFileFromBlob(absPath: string): void {
	if (!blobSyncActive()) return;
	const key = blobKeyFor(absPath);
	if (!key) return;
	const s = state();
	s.uploads.delete(key);
	s.deletes.add(key);
}

/** Keys waiting for the next flush (tests and diagnostics). */
export function pendingBlobSyncs(): { uploads: string[]; deletes: string[] } {
	const s = state();
	return { uploads: [...s.uploads.keys()].sort(), deletes: [...s.deletes].sort() };
}

async function blobClient(): Promise<BlobClient> {
	const s = state();
	if (s.clientOverride) return s.clientOverride;
	if (s.client) return s.client;
	const blob = await import("@vercel/blob");
	s.client = {
		list: ({ prefix, cursor }) => blob.list({ prefix, cursor, limit: 1000 }),
		async get(pathname) {
			const result = await blob.get(pathname, { access: "private", useCache: false });
			if (!result || result.statusCode !== 200) return null;
			const body = new Uint8Array(await new Response(result.stream).arrayBuffer());
			return { body, etag: result.blob.etag, uploadedAt: result.blob.uploadedAt };
		},
		async put(pathname, body) {
			const result = await blob.put(pathname, body, {
				access: "private",
				allowOverwrite: true,
				addRandomSuffix: false,
				contentType: "application/octet-stream",
			});
			return { etag: result.etag };
		},
		async del(pathnames) {
			if (pathnames.length) await blob.del(pathnames);
		},
	};
	return s.client;
}

/** Write a downloaded file without re-marking it for upload. */
function writeHydratedFile(file: string, body: Uint8Array, uploadedAt: Date): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const temp = `${file}.tmp-hydrate-${process.pid}-${Math.random().toString(36).slice(2)}`;
	fs.writeFileSync(temp, body);
	fs.renameSync(temp, file);
	fs.utimesSync(file, uploadedAt, uploadedAt); // the next listing sees the local copy as current
}

async function hydrate(): Promise<void> {
	const client = await blobClient();
	const s = state();
	const stale: BlobListEntry[] = [];
	let cursor: string | undefined;
	do {
		const page = await client.list({ prefix: BLOB_PREFIX, cursor });
		for (const entry of page.blobs) {
			const file = localPathForBlobKey(entry.pathname);
			if (!file || s.uploads.has(entry.pathname) || s.deletes.has(entry.pathname)) continue; // local changes win until flushed
			if (s.knownEtags.get(entry.pathname) === entry.etag) continue;
			const local = fs.statSync(/* turbopackIgnore: true */ file, { throwIfNoEntry: false });
			if (local && local.mtimeMs >= entry.uploadedAt.getTime()) {
				s.knownEtags.set(entry.pathname, entry.etag);
				continue;
			}
			stale.push(entry);
		}
		cursor = page.hasMore ? page.cursor : undefined;
	} while (cursor);
	for (let i = 0; i < stale.length; i += DOWNLOAD_CONCURRENCY) {
		await Promise.all(stale.slice(i, i + DOWNLOAD_CONCURRENCY).map(async (entry) => {
			const file = localPathForBlobKey(entry.pathname);
			const downloaded = file ? await client.get(entry.pathname) : null;
			if (!file || !downloaded || s.uploads.has(entry.pathname) || s.deletes.has(entry.pathname)) return;
			writeHydratedFile(file, downloaded.body, downloaded.uploadedAt);
			s.knownEtags.set(entry.pathname, downloaded.etag);
		}));
	}
}

/** Bring PATHS.data up to date with Vercel Blob, then seed default model
 * slots in web-auth mode. Throws when the listing fails: serving (and later
 * uploading) an empty data directory could overwrite the owner's records. */
export async function ensureBlobHydrated(opts: { force?: boolean } = {}): Promise<void> {
	if (blobSyncActive()) {
		const s = state();
		const fresh = s.lastHydrated !== 0 && Date.now() - s.lastHydrated < HYDRATE_TTL_MS;
		if (opts.force || !fresh) {
			s.hydrating ??= hydrate()
				.then(() => { s.lastHydrated = Date.now(); })
				.finally(() => { s.hydrating = undefined; });
			await s.hydrating;
		}
	}
	await seedOnce();
}

async function seedOnce(): Promise<void> {
	const s = state();
	if (s.seeded) return;
	const { webAuthEnabled } = await import("./web-auth.ts");
	if (!webAuthEnabled()) return;
	const { seedDefaultModelSlots, modelSlotsConfigured } = await import("./default-slots.ts");
	const wrote = seedDefaultModelSlots();
	s.seeded = modelSlotsConfigured();
	if (wrote) await flushPendingBlobSyncs();
}

async function flushOnce(): Promise<void> {
	const s = state();
	if (s.uploads.size === 0 && s.deletes.size === 0) return;
	const uploads = [...s.uploads];
	const deletes = [...s.deletes];
	s.uploads.clear();
	s.deletes.clear();
	const client = await blobClient();
	const failed: string[] = [];
	for (const [key, file] of uploads) {
		let body: Buffer;
		try {
			body = fs.readFileSync(file);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			if (!s.uploads.has(key)) s.deletes.add(key); // removed since it was recorded
			continue;
		}
		try {
			const { etag } = await client.put(key, body);
			s.knownEtags.set(key, etag);
		} catch (error) {
			console.error(`[blob-sync] upload failed for ${key}:`, error);
			if (!s.uploads.has(key) && !s.deletes.has(key)) s.uploads.set(key, file);
			failed.push(key);
		}
	}
	const toDelete = deletes.filter((key) => !s.uploads.has(key));
	if (toDelete.length) {
		try {
			await client.del(toDelete);
			for (const key of toDelete) s.knownEtags.delete(key);
		} catch (error) {
			console.error("[blob-sync] delete failed:", error);
			for (const key of toDelete) if (!s.uploads.has(key)) s.deletes.add(key);
			failed.push(...toDelete);
		}
	}
	if (failed.length) throw new Error(`Vercel Blob sync failed for ${failed.length} file(s); they will be retried.`);
}

/** Upload and delete everything recorded so far. Flushes run one at a time,
 * so two writes of one file reach Blob in order. Failed files stay pending. */
export function flushPendingBlobSyncs(): Promise<void> {
	if (!blobSyncActive()) return Promise.resolve();
	const s = state();
	const run = s.flushing.catch(() => {}).then(flushOnce);
	s.flushing = run.catch(() => {});
	return run;
}

/** After a chat turn: flush now, wait (bounded) until no turn is running, then flush again. */
export async function flushWhenTurnsSettle(timeoutMs = 290_000): Promise<void> {
	if (!blobSyncActive()) return;
	const { anyTurnRunning } = await import("./turn-liveness.ts");
	const deadline = Date.now() + timeoutMs;
	await flushPendingBlobSyncs().catch((error) => console.error("[blob-sync]", error));
	while (anyTurnRunning() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 500));
	await flushPendingBlobSyncs().catch((error) => console.error("[blob-sync]", error));
}

/** For the chat route: once the streamed response ends, flush when the turn settles. */
export async function flushAfterTurnSettles(): Promise<void> {
	if (!blobSyncActive()) return;
	await afterResponse(() => flushWhenTurnsSettle());
}

/** Keep a Vercel function alive until background work finishes, then flush to Blob. */
export async function keepAliveAndFlush(work: Promise<unknown>): Promise<void> {
	if (!blobSyncActive()) return;
	await afterResponse(async () => {
		try {
			await work;
		} finally {
			await flushPendingBlobSyncs().catch((error) => console.error("[blob-sync]", error));
		}
	});
}

/** Schedule work after the response when running inside a Next request. */
async function afterResponse(task: () => Promise<void>): Promise<void> {
	try {
		const { after } = await import("next/server");
		after(task);
	} catch {
		// Outside a request scope (scripts, tests): nothing to defer.
	}
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function isMutatingRequest(args: unknown[]): boolean {
	const first = args[0];
	if (!first || typeof first !== "object" || !("method" in first)) return false;
	const method = (first as { method?: unknown }).method;
	return typeof method === "string" && !READ_METHODS.has(method.toUpperCase());
}

/** Wrap a route handler: hydrate, run, flush. Mutating requests force a fresh
 * hydration so a second instance never overwrites a recent save, and fail with
 * 503 if the Blob flush fails. Without Blob sync the handler runs unchanged. */
export function withBlobPersistence<H extends (...args: any[]) => Response | Promise<Response>>(handler: H): H {
	const wrapped = (...args: Parameters<H>) => {
		if (!blobSyncActive()) return handler(...args);
		return (async () => {
			const mutating = isMutatingRequest(args);
			await ensureBlobHydrated({ force: mutating });
			const response = await handler(...args);
			await afterResponse(() => flushPendingBlobSyncs().catch((error) => console.error("[blob-sync]", error)));
			try {
				await flushPendingBlobSyncs();
			} catch (error) {
				console.error("[blob-sync]", error);
				if (mutating) {
					return Response.json(
						{ error: "Failed to persist changes to storage. Please retry." },
						{ status: 503, headers: { "Cache-Control": "no-store" } },
					);
				}
			}
			return response;
		})();
	};
	return wrapped as H;
}
