import type { Metadata } from "next";
import { LoginForm } from "@/components/login-form";
import { safeNextPath } from "@/src/core";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
	title: "Sign in · Learning Harness",
};

/** Cloud web mode sign-in. Outside the (app) group: no AppShell, no
 * EventSource, nothing that needs a session. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
	const { next } = await searchParams;
	return (
		<main className="flex min-h-dvh items-center justify-center bg-background px-5 pt-10 pb-safe-5 text-foreground">
			<div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-lg sm:p-8">
				<LoginForm next={safeNextPath(typeof next === "string" ? next : null)} />
			</div>
		</main>
	);
}
