"use client";

/**
 * The owner's sign-in form (cloud web mode). A plain <form> so password
 * managers and passkey-style biometric autofill recognize it: a hidden
 * fixed username plus a current-password field. Submits to
 * POST /api/auth/login and, on success, goes to the safe `next` path.
 * A 429 shows a countdown from Retry-After and disables the form until then.
 */
import { useEffect, useRef, useState } from "react";
import { EyeIcon, EyeOffIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LhMark } from "@/components/lh-mark";
import { safeNextPath } from "@/src/core";

export function formatRetryCountdown(seconds: number): string {
	const s = Math.max(0, Math.ceil(seconds));
	const minutes = Math.floor(s / 60);
	const rest = s % 60;
	return minutes > 0 ? `${minutes}:${String(rest).padStart(2, "0")}` : `${rest}s`;
}

export function LoginForm({ next }: { next?: string | null }) {
	const [password, setPassword] = useState("");
	const [visible, setVisible] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [retryUntil, setRetryUntil] = useState<number | null>(null);
	const [now, setNow] = useState(() => Date.now());
	const inputRef = useRef<HTMLInputElement>(null);

	const remaining = retryUntil === null ? 0 : Math.max(0, Math.ceil((retryUntil - now) / 1000));
	const locked = remaining > 0;
	// A failed attempt returns focus to the field — but a disabled input
	// cannot take focus, so the request waits until busy/locked has cleared
	// and the re-enabled input is committed. Never set on success or typing.
	const refocusRef = useRef(false);
	useEffect(() => {
		if (busy || locked || !refocusRef.current) return;
		refocusRef.current = false;
		inputRef.current?.focus();
	}, [busy, locked]);

	useEffect(() => {
		if (retryUntil === null) return;
		const timer = window.setInterval(() => {
			const current = Date.now();
			setNow(current);
			if (current >= retryUntil) {
				setRetryUntil(null);
				setError(null);
				window.clearInterval(timer);
				refocusRef.current = true;
			}
		}, 250);
		return () => window.clearInterval(timer);
	}, [retryUntil]);

	async function submit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy || locked || !password) return;
		setBusy(true);
		setError(null);
		try {
			const res = await fetch("/api/auth/login", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ password }),
				credentials: "same-origin",
			});
			if (res.ok) {
				window.location.assign(safeNextPath(next ?? null));
				return;
			}
			if (res.status === 429) {
				const seconds = Number(res.headers.get("Retry-After")) || 60;
				setNow(Date.now());
				setRetryUntil(Date.now() + seconds * 1000);
				setError("Too many attempts.");
			} else if (res.status === 401) {
				setError("That passphrase didn't work.");
			} else {
				const body = (await res.json().catch(() => null)) as { error?: string } | null;
				setError(body?.error ?? "Sign-in is unavailable right now.");
			}
			setPassword("");
			refocusRef.current = true;
		} catch {
			setError("Couldn't reach the server. Check your connection.");
			refocusRef.current = true;
		} finally {
			setBusy(false);
		}
	}

	return (
		<form method="post" action="/api/auth/login" onSubmit={submit} className="flex w-full flex-col gap-4" noValidate>
			<div className="flex flex-col items-center gap-3 pb-2 text-center">
				<LhMark className="size-12" />
				<h1 className="font-title text-3xl tracking-tight text-foreground">Learning Harness</h1>
				<p className="text-sm text-muted-foreground">Enter your passphrase to continue.</p>
			</div>

			{/* A fixed, hidden account name: lets password managers and
			    biometric autofill file and offer the right credential. */}
			<input type="text" name="username" autoComplete="username" value="taj" readOnly className="sr-only" tabIndex={-1} aria-hidden="true" />

			<label htmlFor="lh-password" className="text-sm font-medium text-foreground">
				Passphrase
			</label>
			<div className="relative">
				<Input
					ref={inputRef}
					id="lh-password"
					type={visible ? "text" : "password"}
					name="password"
					autoComplete="current-password"
					enterKeyHint="go"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					autoFocus
					required
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					disabled={busy || locked}
					aria-invalid={error !== null && !locked ? true : undefined}
					aria-describedby={error ? "lh-login-error" : undefined}
					className="h-12 pr-12 text-base md:text-base"
				/>
				<button
					type="button"
					onClick={() => setVisible((v) => !v)}
					aria-label={visible ? "Hide passphrase" : "Show passphrase"}
					aria-pressed={visible}
					className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					{visible ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
				</button>
			</div>

			<div id="lh-login-error" role="alert" aria-live="polite" className="min-h-5 text-sm text-destructive">
				{locked ? `${error ?? "Too many attempts."} Try again in ${formatRetryCountdown(remaining)}.` : error}
			</div>

			<Button type="submit" size="lg" className="h-12 w-full text-base" disabled={busy || locked || !password}>
				{busy ? <LoaderCircleIcon className="size-5 animate-spin" aria-hidden="true" /> : null}
				{locked ? `Try again in ${formatRetryCountdown(remaining)}` : busy ? "Signing in…" : "Sign in"}
			</Button>
		</form>
	);
}
