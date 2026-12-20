import { QuizTeacher } from "@/components/quiz-teacher";
import { ensureBlobHydrated, quizOverview, requireWebPageSession } from "@/src/server";

export const dynamic = "force-dynamic";

/**
 * The voice quiz teacher: generate free-recall questions from HF Daily (or a
 * pasted article/notes), then get quizzed by voice (ElevenLabs agent, or the
 * browser's own speech as a free fallback) or by text. FSRS schedules reviews.
 */
export default async function QuizPage() {
	await requireWebPageSession("/quiz");
	await ensureBlobHydrated();
	return <QuizTeacher initial={quizOverview()} />;
}
