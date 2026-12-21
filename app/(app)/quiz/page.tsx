import { QuizTeacher } from "@/components/quiz-teacher";
import { ensureBlobHydrated, quizOverview, requireWebPageSession } from "@/src/server";

export const dynamic = "force-dynamic";

/**
 * The quiz teacher: generate free-recall questions from HF Daily (or a pasted
 * article/notes), then talk them through with the live AI teacher (whichever
 * provider is ready; see src/server/teacher.ts), or use the hands-free or
 * text modes. FSRS schedules reviews.
 */
export default async function QuizPage() {
	await requireWebPageSession("/quiz");
	await ensureBlobHydrated();
	return <QuizTeacher initial={quizOverview()} />;
}
