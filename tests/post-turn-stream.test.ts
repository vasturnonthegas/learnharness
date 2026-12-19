import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PiTurnHandle } from "../src/server/pi/ui-stream.ts";
import { postTurnResponse, registerTurn, streamTurnOnPost, unregisterTurn } from "../src/server/turn-runs.ts";

const encoder = new TextEncoder();

function fakeHandle(chunks: string[]): PiTurnHandle {
	return {
		subscribe: () => new ReadableStream<Uint8Array>({
			start(controller) {
				for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
				controller.close();
			},
		}),
		abort() {},
	} as unknown as PiTurnHandle;
}

describe("serverless POST turn stream", () => {
	it("is on for Vercel or the explicit flag only", () => {
		assert.equal(streamTurnOnPost({ VERCEL: "1" }), true);
		assert.equal(streamTurnOnPost({ LH_STREAM_ON_POST: "1" }), true);
		assert.equal(streamTurnOnPost({}), false);
	});

	it("holds [DONE] until the turn unregisters and the flush resolves", async () => {
		const order: string[] = [];
		const handle = fakeHandle(['data: {"type":"agent_start"}\n\n', "data: [DONE]\n\n"]);
		registerTurn("post-chat", handle);
		setTimeout(() => { order.push("unregistered"); unregisterTurn("post-chat", handle); }, 150);
		const res = postTurnResponse("post-chat", handle, async () => { order.push("flushed"); });
		assert.equal(res.headers.get("Content-Type"), "text/event-stream");
		const text = await res.text();
		order.push("done-sent");
		assert.equal(text, 'data: {"type":"agent_start"}\n\ndata: [DONE]\n\n');
		assert.deepEqual(order, ["unregistered", "flushed", "done-sent"]);
	});

	it("sends no [DONE] when the source ended without one", async () => {
		const handle = fakeHandle(['data: {"type":"agent_start"}\n\n']);
		const text = await postTurnResponse("post-chat-2", handle, async () => {}).text();
		assert.equal(text, 'data: {"type":"agent_start"}\n\n');
	});
});
