import { getChat, withBlobPersistence } from "@/src/server";

export const GET = withBlobPersistence(handleGet);

/** Session-owned snapshots only: never opens a source path or accepts uploaded bytes. */
async function handleGet(_req: Request, { params }: { params: Promise<{ id: string; snapshotId: string }> }) {
	const { id, snapshotId } = await params;
	if (!/^[a-f0-9]{64}$/.test(snapshotId)) return Response.json({ error: "Not found" }, { status: 404 });
	const image = getChat(id)?.imageSnapshots?.[snapshotId];
	if (!image) return Response.json({ error: "Not found" }, { status: 404 });
	return Response.json(image, { headers: { "Cache-Control": "private, no-store" } });
}
