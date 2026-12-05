import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Source_Sans_3 } from "next/font/google";
import { connection } from "next/server";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AppearanceProvider } from "@/components/settings/appearance";
import { defaultThemeBoot, ensureBlobHydrated, hasWebPageSession, readThemeBoot } from "@/src/server";

// Chrome = JetBrains Mono, teaching prose = Source Sans 3, titles = CMU
// Serif (the bundled lh-cmu @font-face in globals.css — no CDN).
const ui = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });
const prose = Source_Sans_3({ subsets: ["latin"], variable: "--font-sans3" });

export const metadata: Metadata = {
	title: "Learning Harness",
	description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
};

// Phones: device width, and edge-to-edge under notches (safe-area insets
// are padded where it matters — the composer and the sidebar footer).
export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
	viewportFit: "cover",
};

/** The minimal root: html/body, fonts and the theme. The app shell lives in
 * app/(app)/layout.tsx so /login (app/(auth)) renders without it. */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
	// The theme is server-rendered — its class AND its color variables —
	// so no first frame ever shows the wrong theme. connection(): the
	// record and the theme files are per-machine disk state — without it a
	// prerendered route (settings) would bake the BUILD machine's record.
	await connection();
	// Vercel: the settings record and custom themes live in Blob. Skip on
	// unauthenticated requests (/login) so anonymous visits never hit Blob
	// or leak a warm instance's saved theme.
	const authed = await hasWebPageSession();
	if (authed) await ensureBlobHydrated();
	const { appearance, theme, vars } = authed ? readThemeBoot() : defaultThemeBoot();
	return (
		<html
			lang="en"
			className={`${theme.mode} ${ui.variable} ${prose.variable}`}
			style={vars as React.CSSProperties}
			suppressHydrationWarning
		>
			<body className="min-h-dvh antialiased">
				<AppearanceProvider initialAppearance={appearance} initialTheme={theme} loadCustomThemes={authed}>
					{children}
				</AppearanceProvider>
			</body>
		</html>
	);
}
