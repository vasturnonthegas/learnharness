"use client";

/**
 * The ElevenLabs agent behind the teacher driver: WebRTC straight from the
 * browser to ElevenLabs with the short-lived token in the grant (the API key
 * stays on the server). The agent speaks, listens and handles interruptions
 * itself; its record_answer client tool posts to /api/quiz/teacher/tool, the
 * one executor that writes FSRS progress.
 *
 * Moved unchanged from the quiz page's former VoiceCall component. Still
 * untested against the real service (no key yet).
 */
import { failureText, type TeacherToolResult } from "@/src/core";
import { postJson, type TeacherDriver, type TeacherDriverFactory } from "./teacher-driver";

export const startElevenLabsTeacher: TeacherDriverFactory = async (grant, events) => {
	if (grant.provider !== "elevenlabs") throw new Error(`The ElevenLabs teacher cannot run a ${grant.provider} session.`);
	const queue = grant.queue.map((q) => q.id);
	let ended = false;
	let disconnected = false;
	let stopping: Promise<void> | null = null;
	let lineCount = 0;
	const end = () => {
		if (ended) return;
		ended = true;
		events.onPhase("ended");
	};

	events.onPhase("connecting");
	// Ask for the microphone first, so a refusal shows up before the call connects.
	await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()));
	const { Conversation } = await import("@elevenlabs/client");
	const conversation = await Conversation.startSession({
		conversationToken: grant.conversationToken,
		connectionType: "webrtc",
		overrides: { agent: { prompt: { prompt: grant.prompt }, firstMessage: grant.firstMessage } },
		clientTools: {
			record_answer: async (args: unknown) => {
				try {
					const result = await postJson<TeacherToolResult>("/api/quiz/teacher/tool", { startedAt: grant.startedAt, queue, name: "record_answer", args });
					if (result.recorded) events.onRecorded(result.recorded);
					return result.message;
				} catch (err) {
					return `not recorded: ${failureText(err)}`;
				}
			},
		},
		onConnect: () => { if (!ended) events.onPhase("listening"); },
		onDisconnect: () => { disconnected = true; end(); },
		onError: (message: unknown) => events.onError(typeof message === "string" ? message : "voice connection error"),
		onModeChange: ({ mode }) => { if (!ended) events.onPhase(mode === "speaking" ? "speaking" : "listening"); },
		onMessage: ({ message, role }) => events.onLine({ id: `line-${++lineCount}`, role: role === "agent" ? "teacher" : "you", text: message, final: true }),
	});

	const driver: TeacherDriver = {
		// Interruption is native to the call: the agent stops when you talk.
		capabilities: { interrupt: false, finishUtterance: false, text: false },
		async stop() {
			stopping ??= disconnected ? Promise.resolve() : conversation.endSession().catch(() => {});
			await stopping;
			end();
		},
		interrupt() {},
		finishUtterance() {},
		sendText: () => false,
	};
	return driver;
};
