/**
 * Inkling Interaction behind the teacher driver — a placeholder.
 *
 * The Interaction API is a waitlist preview with no public endpoint, protocol
 * or SDK, so there is nothing to connect to yet. When access lands, follow
 * PLAN.md section 7 ("When Inkling API access lands"): open their connection
 * (WebRTC or WebSocket) with the session fields the server adds to
 * InklingTeacherGrant, send the mic, play their audio, map transcripts to
 * onLine, tool-call events to POST /api/quiz/teacher/tool, and turn signals
 * to onPhase; set capabilities.interrupt.
 */
import type { TeacherDriverFactory } from "./teacher-driver";

export const startInklingTeacher: TeacherDriverFactory = async () => {
	throw new Error("Inkling Interaction has no public API yet.");
};
