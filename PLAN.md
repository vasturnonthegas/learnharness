# Live AI teacher in /quiz — plan

Branch `feat/inkling-teacher-claude`, on top of `feat/voice-quiz` (4b9f1321). Written 2026-12-20.

## 1. Where this lands

- **Inkling Interaction cannot be called today.** Its API is a waitlist-only preview for design partners. Thinking Machines has published no endpoint, wire protocol, SDK, model id or price. No Thinking Machines / Tinker / Inkling key exists on this Mac.
- **So the teacher is built behind a provider adapter.** Inkling Interaction is a registered provider that reports "no API access yet". The session runs on a working fallback behind the same interface.
- **The fallback already uses Inkling, as the brain.** Fireworks serves Inkling 2 Mini (the open-weights sibling of the Interaction model's backend) on the `FIREWORKS_API_KEY` Taj already has. The built-in teacher is: browser speech recognition → Inkling 2 Mini with tools → browser speech synthesis. No new key, about 1¢ per session.
- **What the built-in teacher is not:** it is turn-based (half-duplex). It does not hear you while it talks, it answers about 2–3 s after you stop, and its voice is the browser's. Full-duplex, 0.5 s replies and a natural voice are what Inkling Interaction (or another realtime provider) adds when it drops in.

## 2. Research findings

### Inkling Interaction (checked 2026-12-20)

| Question | Answer | Source |
|---|---|---|
| What is it | Real-time, always-on, full-duplex model: speech (multi-speaker), camera and screen in; speech, tool calls and artifacts out. 200 ms micro-turns, 0.55 s to first audio. Announced 2026-12-17. | [launch post](https://thinkingmachines.ai/news/inkling-interaction/) |
| API status | "The Interaction API is already available as a preview to a small group of design partners." "Developers can join the waitlist today." General access "in the coming months". | launch post |
| API features | "bring your own tools, set your own system prompt, connect your own backend model"; MCP "available through the API, not the playground". | launch post |
| Endpoint, protocol, SDK, model id | Not published anywhere. | launch post, [waitlist form](https://playground.thinkingmachines.ai/api-access), [Post-Cutoff](https://postcutoff.com/m/inkling-interaction/) |
| Price | Not published. | same |
| Playground | Free, US only, 18+, needs an account with a payment method on file; 15 sessions/day, 6 min each. Browser demo only — it cannot be embedded or scripted, and the preview terms allow "internal, non-commercial, and non-production evaluation" only. | launch post, [preview addendum](https://thinkingmachines.ai/legal/inkling-interaction-preview-addendum/) |

Joining the waitlist and opening a playground account are Taj's to do (name, email, age and location statements, payment method).

### Access on this Mac

- Shell env and `~/.zshenv`: `FIREWORKS_API_KEY` only. No `.env*` or `auth.json` in the project. No Tinker / Thinking Machines config directory.
- `~/projs/inkling2-mlx`: a local MLX port of **Inkling 2 Mini** (text + image, open weights). It is not the Interaction model and has no audio.
- Vercel project env (names only): Production has `FIREWORKS_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `BLOB_READ_WRITE_TOKEN`; Preview has `FIREWORKS_API_KEY` and the login vars. No ElevenLabs, Deepgram or Thinking Machines key anywhere.

### What Fireworks offers on the existing key (probed live)

- No speech-to-text and no text-to-speech any more (67 serverless models, none audio).
- `accounts/fireworks/models/inkling-2-mini`: chat + tool calling, $0.15 / $0.50 per 1M tokens in / out, cached input $0.015.
- Measured on a teacher turn: 0.3–0.5 s for a spoken reply, 0.6–1.0 s for a graded turn (tool call + reply). Fastest of five models tried.
- `reasoning_effort: "low"` is required: with default reasoning the model sometimes spent its whole token budget thinking and said nothing; `"none"` makes the request hang.

### Storage (the "preview loses data" issue)

Root cause is bigger than preview: **the Vercel Blob store is suspended and production is failing.**

- Store `learnharness-data`: `billingState: suspended`, `usageQuotaExceeded: true`.
- Production has logged 1,985 `Vercel Blob: Failed to fetch blob: 403 Forbidden` errors on every data route since 2026-12-20 02:55 UTC.
- Hobby includes 2,000 "advanced" Blob operations a month (uploads and listings). The data mirror lists the store on almost every request, so the quota goes in about 2,000 requests. Vercel: "If you exceed a limit, you lose access to Blob and must wait 30 days to use it again on Hobby."
- Preview never had a Blob token, and each route runs in its own function with its own temp directory, so a preview deployment cannot keep quiz data between requests at all.

This is decision D4 below. Nothing in this branch changes storage.

## 3. Architecture

```
Browser (/quiz, "Live teacher" tab)
  components/live-teacher.tsx        UI shell: orb, captions, transcript, queue + verdict chips
        │ startTeacherDriver(grant, events)
        ▼
  TeacherDriver (one interface, three providers)
    builtin     browser speech in → POST /api/quiz/teacher/turn → browser speech out
    elevenlabs  WebRTC straight to ElevenLabs; record_answer → POST /api/quiz/teacher/tool
    inkling     placeholder until the Interaction API is public
        │
Server  ▼
  POST /api/quiz/teacher        pick provider, build queue + prompt, return a TeacherGrant
  POST /api/quiz/teacher/turn   built-in only: one model turn with tools (Inkling 2 Mini on Fireworks)
  POST /api/quiz/teacher/tool   tool calls from providers that run the model elsewhere
        │
        ▼
  runTeacherTool()  →  recordAnswer()  →  FSRS schedule in data/quiz/progress.json
```

Rules that hold for every provider:

1. **One prompt.** `teacherPrompt()` builds the teaching instructions and item list for all of them.
2. **One tool executor.** Every `record_answer` call, whoever makes it, ends in `runTeacherTool()`, which validates, dedupes per session and calls the existing `recordAnswer()`.
3. **Keys stay on the server.** The browser only ever gets a short-lived session token (ElevenLabs today; the same shape for Inkling).
4. **Audio never passes through our server.** Realtime providers connect browser-to-provider. The built-in provider sends only text turns to the server.

### Provider selection

`LH_TEACHER_PROVIDER` (or `provider` in the start request) forces one and fails clearly if it is not ready. Otherwise the first ready provider in this order wins:

| Order | Provider | Ready when | Status today |
|---|---|---|---|
| 1 | `inkling` | never, until the adapter is written against real API docs | "Interaction API is a waitlist preview; no access yet." |
| 2 | `elevenlabs` | `ELEVENLABS_API_KEY` is set | no key; code path still untested against the real service |
| 3 | `builtin` | `FIREWORKS_API_KEY` is set | ready |

A key counts as set when it holds more than whitespace. An empty or blank value makes no provider ready, and a turn or a voice grant asked for anyway answers 503 ("… missing" / "… is not set"). This holds at every read of a key, not only the first: the key is read again before each request that carries it.

## 4. Contracts

These are exact. `src/core/teacher.ts` is written first, verbatim, so both work packages compile against it.

### 4.1 `src/core/teacher.ts` (pure, browser-safe)

```ts
import type { QueuedItem, QuizVerdict } from "./quiz.ts";

export type TeacherProviderId = "inkling" | "elevenlabs" | "builtin";

/** Preference order when no provider is forced. */
export const TEACHER_PROVIDER_ORDER: readonly TeacherProviderId[] = ["inkling", "elevenlabs", "builtin"];

export interface TeacherProviderStatus {
	id: TeacherProviderId;
	label: string;
	ready: boolean;
	/** Why it cannot run, when !ready. Shown in the UI. */
	reason?: string;
	/** What runs, in one line. Shown in the UI. */
	detail?: string;
}

export interface TeacherOverview {
	/** The provider a new session would use, or null when none is ready. */
	active: TeacherProviderId | null;
	providers: TeacherProviderStatus[];
}

export interface TeacherQueueEntry {
	id: string;
	question: string;
	kind: "review" | "new";
}

interface TeacherGrantBase {
	provider: TeacherProviderId;
	/** Server clock at session start (ms). Echoed on every turn and tool call; one verdict per item per session. */
	startedAt: number;
	topic: string;
	queue: TeacherQueueEntry[];
}
export interface BuiltinTeacherGrant extends TeacherGrantBase { provider: "builtin"; model: string }
export interface ElevenLabsTeacherGrant extends TeacherGrantBase { provider: "elevenlabs"; conversationToken: string; prompt: string; firstMessage: string }
/** Placeholder: gains the session fields once the Interaction API documents them. */
export interface InklingTeacherGrant extends TeacherGrantBase { provider: "inkling" }
export type TeacherGrant = BuiltinTeacherGrant | ElevenLabsTeacherGrant | InklingTeacherGrant;

export type TeacherToolName = "record_answer" | "end_session";
export interface TeacherToolSpec {
	name: TeacherToolName;
	description: string;
	/** JSON Schema for the arguments. */
	parameters: Record<string, unknown>;
}
export const TEACHER_TOOLS: readonly TeacherToolSpec[];

export interface TeacherRecorded {
	itemId: string;
	verdict: QuizVerdict;
	due: number;
	scheduledDays: number;
	reps: number;
}

/** POST /api/quiz/teacher/tool */
export interface TeacherToolRequest {
	startedAt: number;
	/** The session's item ids, in order. */
	queue: string[];
	name: string;
	args: unknown;
	/** The provider also has end_session (changes the last-item hint). Default false. */
	canEndSession?: boolean;
}
export interface TeacherToolResult {
	ok: boolean;
	/** Text handed back to the model. */
	message: string;
	recorded?: TeacherRecorded;
	ended?: boolean;
}

/** POST /api/quiz/teacher/turn (built-in provider) */
export interface TeacherTurnMessage { role: "teacher" | "learner"; text: string }
export interface TeacherTurnRequest {
	startedAt: number;
	queue: string[];
	topic: string;
	/** What was spoken so far, oldest first. */
	history: TeacherTurnMessage[];
	/** What the learner just said; null opens the session. */
	text: string | null;
}
export interface TeacherTurnResult {
	say: string;
	recorded: TeacherRecorded[];
	/** The teacher called end_session: hang up after speaking `say`. */
	ended: boolean;
	/** Every queue item has a verdict from this session. */
	complete: boolean;
}

export const TEACHER_OPENING_CUE: string;
export function teacherPrompt(queue: QueuedItem[], topic: string, opts: { canEndSession: boolean; status?: Record<string, QuizVerdict> }): string;
export function parseRecordArgs(args: unknown): { itemId: string; verdict: QuizVerdict } | { error: string };
export function sanitizeSpeech(text: string, itemIds?: readonly string[]): string;
/** What a thrown or rejected value says about itself. Never throws. */
export function failureText(err: unknown): string;
export function splitSentences(text: string): string[];
```

`QuizOverview.voice` is replaced by `teacher: TeacherOverview`. `QuizVoiceSession` and `voiceTutorPrompt` are deleted (the grant and `teacherPrompt` replace them).

### 4.2 Tools

```ts
record_answer  { item_id: string, verdict: "correct" | "partial" | "wrong" }   // both required
end_session    {}                                                             // built-in only for now
```

`record_answer` description: "Record the learner's result for one item into his spaced-repetition schedule. Call it exactly once per item, right after grading and before you say anything else."
`end_session` description: "End the spoken session. Call it before your closing recap and goodbye, once every item is recorded or as soon as the learner wants to stop."

`runTeacherTool()` results (the `message` strings steer the model, so they are fixed):

| Case | ok | message |
|---|---|---|
| recorded | true | `recorded; next review <in N minutes / tomorrow / in N days>` |
| recorded, and it was the last unrecorded item | true | same + `. That was the last item. Call end_session now.` (or `Wrap up now.` without end_session) |
| item already has a verdict this session | true | `already recorded as <verdict> this session; do not record it again` — nothing is written |
| item not in this session's queue | false | `error: "<id>" is not one of this session's items; use an item_id exactly as listed` |
| bad verdict or malformed args | false | `error: verdict must be correct, partial or wrong` / `error: item_id is required` |
| end_session | true | `ok; the call ends after your next spoken reply. Give the recap and goodbye now.` (`ended: true`) |
| unknown tool | false | `error: unknown tool <name>` |

"This session" means a history entry for the item with `at >= startedAt`. The dedupe is why a model that calls the tool twice cannot rate an item twice.

Argument parsing is lenient on purpose, because the caller is a model: `args` may be an object or a JSON string, `item_id` is trimmed before matching, and `verdict` is trimmed and matched case-insensitively (`" Correct "` records `correct`). Anything else is one of the two error rows above.

Ids are data, never property names: the queue arrives from the browser, so an id spelled like an `Object.prototype` member (`constructor`, `toString`) is looked up as an own key only. It has no verdict (`sessionStatus` leaves it out) and no item, so recording it answers like any other id whose item is gone (404). The prompt's session-state block follows the same rule: an id with no entry of its own in the status reads `not yet recorded`.

### 4.3 Teacher prompt

`teacherPrompt()` returns exactly this, with the two marked variations:

```
You are Taj's teacher, talking with him out loud. Everything you write is spoken by a text-to-speech voice, so write plain spoken sentences: no markdown, no lists, no symbols, no emoji. Never say item ids, numbering, or the words "reference answer", and never mention grading, recording, tools or the app.
Taj learns best by talking ideas through, so your job is to get him explaining, not to lecture. Be warm, brisk and direct. Keep every turn to one to three short sentences and end with a question or a clear handover, then stop and listen.

Today's material: <topic>.

Work through the items below in order. For each one:
1. Ask it as an open question in your own words, and invite him to reason out loud.
2. Listen. Judge his explanation against the reference: does he have the core idea? Be generous to paraphrase, half-finished sentences and speech-recognition slips.
3. If his answer is vague, partly right or missing the key point, give exactly one nudge: a short hint or a "say more about why" question. Do not reveal the answer in the nudge. Then listen again.
4. Grade once per item: after the first answer if it was clearly right or clearly a miss, otherwise after the nudge. correct = he had the core idea without help. partial = he got there only after the nudge, or still misses part of it. wrong = he did not know, or was incorrect even after the nudge.
5. Call record_answer with that item_id and verdict. Call it exactly once per item, as soon as you have graded and before you say anything else.
6. Then teach in one or two sentences: on partial or wrong, explain the missing piece using the "Why" note; on correct, add one sharpening detail. Then ask the next item.

If he asks you something, answer briefly from the material and what you know, then return to the item. If he says skip or "I don't know", record wrong, teach it in a sentence or two, and move on.

<canEndSession: true>
Ending the session: when the session state shows every item recorded, or when he says he wants to stop, call end_session first. After it returns, say one sentence on what to revisit and a short goodbye, and nothing else.
<canEndSession: false>
Ending the session: when every item is recorded, or when he says he wants to stop, say one sentence on what to revisit and a short goodbye, and nothing else.

Items:
1. item_id: <id><" (review)" for review items>
   Question: <question>
   Reference answer: <answer>
   Why: <explanation>            ← line omitted when the explanation is empty
2. …

Session state (authoritative; maintained by the app):
- <id>: not yet recorded | recorded as <verdict>
```

The session-state block is last so the long static part stays cacheable. `TEACHER_OPENING_CUE` is `(The call just connected. Greet him briefly and ask the first item.)`.

Tested against Inkling 2 Mini over six scripted conversations: correct / vague-then-nudged / don't-know / side question / wrong / stop-early. Every item was recorded once with a sensible verdict and `end_session` fired every time. Known slips, both rare: it can say "I'll record that as partial", and once it read an item id aloud (`sanitizeSpeech` strips ids).

### 4.4 Built-in turn (`teacherTurn`)

- Model: `LH_TEACHER_MODEL` = `fireworks/<model id>`, default `fireworks/accounts/fireworks/models/inkling-2-mini`. Only Fireworks is supported for now.
- Request: OpenAI-style chat completions at `https://api.fireworks.ai/inference/v1/chat/completions`, not streamed, `temperature: 0.4`, `max_tokens: 1200`, `reasoning_effort` from `LH_TEACHER_REASONING_EFFORT` (default `low`; the value `omit` leaves the field out), tools from `TEACHER_TOOLS`, 20 s timeout.
- Messages: system = `teacherPrompt(queue items, topic, { canEndSession: true, status })`; then the history (teacher → `assistant`, learner → `user`; last 24 entries, each clipped to 1,200 characters); then `user` = the learner's text, or `TEACHER_OPENING_CUE` when `text` is null.
- Loop, at most 4 model calls: collect `content`; if the reply has tool calls, run each through `runTeacherTool`, append the assistant message and the tool results, call again; stop when a reply has no tool calls.
- Never silent: if nothing was said after the loop, make one more call with `tool_choice: "none"`; if that is empty too, `say` is "Sorry, I lost my thread. Could you say that again?".
- Never drops a written verdict: a failure — the model (HTTP error, timeout) or a tool call that throws (its item was deleted mid-turn, a failed write) — is an error only while this turn has written nothing. Once a verdict is on disk, the turn makes no further model call and returns that verdict with whatever was already said (or the lost-thread line) and `ended: false`, so the browser's chips still match the disk and the next turn can end the session properly. The same holds for the turn's closing read of the session status: if the store has turned unreadable by then, a turn that wrote a verdict still returns it, with `complete: false` because completeness is unknown.
- A 200 whose body is not a chat completion (`null`, a number, a list, no `choices`) is an empty reply, the same as `{}`: it gets the tool-free retry and then the lost-thread line.
- Failure statuses: a missing key is 503 "FIREWORKS_API_KEY missing"; the 20 s timeout is 504; every other failed request is 502, whatever the request was rejected with (an `Error`, `null`, a value that cannot be printed); a non-2xx answer is 502 with the start of the provider's body.
- No key in an error: error messages reach the browser, and a provider can quote the key back (a 401 body that echoes it, a platform error that prints the `Authorization` header). The live values of the model and voice keys are replaced with `[redacted]` in every model and voice error, and a provider's error body is redacted before it is cut to 300 characters, so a key that straddles the cut leaves nothing behind. Keys that overlap (one inside another, or sharing an end) are replaced as one span, so neither leaves its ends behind. Only the literal value is matched: a key echoed URL-encoded, JSON-escaped, base64-encoded, in another letter case or split in two is not recognized. That is a known limit, not something the code attempts.
- The key travels trimmed. Whitespace around a stored key (a pasted line break) is not part of it, and inside `Bearer <key>` a leading line break would sit in the middle of the header value, where `fetch` refuses it. A key that still cannot be a header value after trimming (a line break or NUL inside it, a character past Latin-1) is refused with 503 "FIREWORKS_API_KEY cannot be sent …" before any request, in words that do not quote it.
- `say` is the collected content joined with spaces and passed through `sanitizeSpeech`. `reasoning_content` is ignored and never sent back.
- Validation: `queue` is 1–25 ids that all exist, else 409 "this session is out of date — start a new one"; `text` at most 4,000 characters (413 beyond that) and never blank (400 — only `null` opens a session).
- The learner's text is stored as the history `response` on a recorded item (existing 500-character clip).

### 4.5 Client driver (`components/teacher-driver.ts`)

```ts
import type { TeacherGrant, TeacherRecorded } from "@/src/core";

export type TeacherPhase = "connecting" | "speaking" | "listening" | "thinking" | "ended";

export interface TeacherLine {
	id: string;
	role: "teacher" | "you";
	text: string;
	/** false while the learner is still talking (live caption); the same id is re-sent as it grows. */
	final: boolean;
}

export interface TeacherDriverEvents {
	onPhase(phase: TeacherPhase): void;
	onLine(line: TeacherLine): void;
	onRecorded(result: TeacherRecorded): void;
	/** A notice. The session goes on unless the phase becomes "ended". */
	onError(message: string): void;
}

export interface TeacherDriverOptions {
	/** How long a pause ends the learner's turn (built-in provider). */
	patienceMs: number;
}

export interface TeacherDriver {
	readonly capabilities: { interrupt: boolean; finishUtterance: boolean; text: boolean };
	/** Hang up: stop audio both ways and release the mic. Idempotent. */
	stop(): Promise<void>;
	/** Stop the teacher mid-sentence and listen. */
	interrupt(): void;
	/** Take what the learner has said so far as the whole turn, now. */
	finishUtterance(): void;
	/** Send a typed turn. False when the provider cannot take text or is busy. */
	sendText(text: string): boolean;
}

export type TeacherDriverFactory = (grant: TeacherGrant, events: TeacherDriverEvents, options: TeacherDriverOptions) => Promise<TeacherDriver>;

/** Loads the driver for grant.provider on demand and starts it. */
export function startTeacherDriver(grant: TeacherGrant, events: TeacherDriverEvents, options: TeacherDriverOptions): Promise<TeacherDriver>;
```

### 4.6 ElevenLabs grant: what the provider answers

The grant hands the browser a token and stores an agent id, so what ElevenLabs answers is checked before either happens (`src/server/quiz.ts`, the existing provisioning and token mint):

- The tool id, the agent id and the conversation token must each be a string that holds more than whitespace. A 200 whose body is not a JSON object (`null`, a number, a list, text that is not JSON), or whose field is missing, blank or of another type, is a `VoiceUnavailableError` 502 ("ElevenLabs tool creation returned no id", "… agent creation returned no agent_id", "ElevenLabs returned no conversation token"). Nothing is stored, and no later call is made on top of a missing id. A stored agent id that is not text is not reused.
- A failed request is a `VoiceUnavailableError` too, never a bare rejection that would reach the browser as a generic 500 and the server log in full: 504 for the 20 s timeout, 502 otherwise, with the reason redacted like every other error.
- `ELEVENLABS_API_KEY` travels trimmed, and one that cannot be a header value is refused with 503 before any request, like the Fireworks key.
- The key is read again, and checked again, for the token request. Creating the agent on first use takes two calls to ElevenLabs; a key removed or blanked in that time is 503 "ELEVENLABS_API_KEY is not set …" with no token request, not a crash and not a request with an empty key.
- The token is the one provider value the browser receives. A token that is, or contains, the live value of a model or voice key is refused with 502 "ElevenLabs returned a conversation token that holds an API key; it was not passed on". The same matching rules as redaction apply (literal value, trimmed, at least 8 characters).

All of this is covered by faked-HTTP tests only: there is still no ElevenLabs key to run it against the real service.

## 5. The built-in provider in the browser

### Speech in (`components/teacher-speech.ts`)

Wraps the Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`): Chrome, Edge, Safari. Not Firefox, not Electron.

```ts
export interface SpeechIn {
	readonly supported: boolean;
	/** Capture one learner turn. onUtterance fires once, with non-empty text. */
	listen(handlers: { onPartial(text: string): void; onUtterance(text: string): void; onError(message: string, fatal: boolean): void }): void;
	/** Emit what has been heard so far, now. */
	finish(): void;
	/** Stop without emitting. */
	cancel(): void;
}
```

- `continuous = true`, `interimResults = true`, `lang = "en-US"`.
- **Patience, not the recognizer, ends the turn.** Every result restarts a timer of `patienceMs`; when it fires with non-empty text, the turn is emitted. Someone thinking out loud pauses mid-thought, so the default is 2 s (choices: 1.2 s, 2 s, 3.5 s).
- If the recognizer ends on its own while listening (Chrome does this after silence or a network blip), start a new one and keep the text already heard.
- `no-speech` and `aborted` errors are ignored. `not-allowed`, `service-not-allowed` and `audio-capture` are fatal (the session continues typed-only). `network` is retried up to three times, then reported.
- The recognizer class and timers are injected, so all of this is unit-tested without a browser.

### Speech out

```ts
export interface SpeechOut {
	readonly supported: boolean;
	/** Call inside the click that starts the session (unlocks audio on iOS / Safari). */
	prime(): void;
	/** Resolves when finished or cancelled. Never rejects, never hangs. */
	speak(text: string): Promise<void>;
	cancel(): void;
}
```

- `speechSynthesis`, one utterance per sentence (`splitSentences`), rate 1.05. Sentence-sized utterances avoid Chrome cutting off long speech.
- Voice: the first match of — an English voice whose name contains "Premium" or "Enhanced"; "Google US English"; "Samantha"; the default `en-US` voice; any English voice.
- Watchdog: if an utterance has not ended after `4 s + 90 ms per character`, cancel it and move on, so a lost `onend` cannot freeze the conversation.
- A sentence the browser refuses to build or queue (a throwing `voice` setter, a throwing `speak()`) is skipped and the next one is spoken, so `speak()` still resolves. Found in the real-Chrome run: before this, one throw left the teacher stuck in "speaking".

### Conversation loop (`components/teacher-driver-builtin.ts`)

```
start        → "connecting" → turn(text: null) → say
say          → "speaking" → speechOut.speak() → 250 ms → listen     (or hang up when the turn said ended)
listen       → "listening" → live caption from onPartial → onUtterance(text) → turn
turn(text)   → "thinking" → POST /api/quiz/teacher/turn → onRecorded for each result → say
```

- Half-duplex on purpose: the mic is closed while the teacher speaks, because the browser's echo cancellation does not cover `speechSynthesis` and the teacher would hear itself.
- `interrupt()` while speaking: cancel speech, go to listening. `finishUtterance()` while listening: emit now. `sendText()` while speaking or listening: cancel speech or listening and take the text as the turn; false while thinking.
- Turn failure: report through `onError`, go back to listening (the learner can repeat or type). This holds whatever the request was rejected with: the notice is worded by `failureText`, which cannot throw, so even a value that cannot be printed ends in one notice ("Couldn't reach the teacher: unknown error") and an open microphone, never in a silent, stuck session. The same helper words the ElevenLabs tool's `not recorded: …` answer to its agent and the notice for a session that fails to start. A 2xx answer that is not a turn result (anything but a `say` string, a boolean `ended` and a `recorded` list of complete results: a proxy's page, a server from another version) is a failed turn too, not a crash that leaves the session stuck or a stray value that hangs up. The notice carries the server's own words when a failed response has them (`{ "error": "<text>" }`); any other failure body gets the plain line `<route> failed (<status>)`.
- No speech recognition (Firefox, Electron, mic blocked): one notice, session continues with typed turns and spoken replies.
- 3 minutes in "listening" with nothing heard: hang up with a notice, so a forgotten tab does not keep the mic open.
- `stop()` while a turn is in flight: the server may already have written that turn's verdicts, so when the reply arrives its results are still reported through `onRecorded` (the chips must match the disk). Nothing else is emitted after `stop()`: no line, no speech, no phase other than "ended".
- The driver holds the spoken history and sends it with each turn; the server is stateless.
- `speechIn`, `speechOut`, the turn request and timers are injected: the loop is unit-tested with fakes.

### UI (`components/live-teacher.tsx`, replaces `VoiceCall`)

- Mode tabs become **Live teacher** / Hands-free / Text. "Live teacher" is the default when `overview.teacher.active` is not null, and disabled with the reason as its tooltip when it is.
- Idle: "Start talking" button. The click handler primes speech synthesis before any `await`, then `POST /api/quiz/teacher`, then `startTeacherDriver`.
- Live: orb (connecting / speaking / listening / thinking), phase text, timer, `n/m answered`, **End** always; **Interrupt** while speaking; **I'm done** while listening with a non-empty caption; a text box "Or type your answer" with Send when `capabilities.text`.
- Live caption of what is being heard, then the transcript (teacher / you), then the queue with verdict chips — as today.
- "Pause before I answer": Short 1.2 s / Normal 2 s / Long 3.5 s, remembered in `localStorage` under `lh.quiz.teacher.patience`. Shown for the built-in provider only.
- Footer of `/quiz`: `Teacher: <active label> — <detail>` and, while Inkling is not ready, `Inkling Interaction: <reason>`.
- Leaving the page or switching mode hangs up (existing behaviour, kept).

## 6. Decisions

### For Taj (cost, accounts or hard to reverse)

**D1. Provider and fallback.** Inkling Interaction is the target; it is blocked on API access that only Taj can request (waitlist form; the free US playground is also his to sign up for). Until then the teacher runs on the built-in provider.
*Pick:* ship built-in now; Taj joins the waitlist; after trying the demo, decide whether a realtime provider is worth adding before Inkling opens. The two candidates are Gemini Live (he has a Gemini key in Production only; it would need to be in Preview and local env; priced per audio token) and ElevenLabs (code exists, never run against the real service, needs a key and is billed per minute). Neither is built or priced in this branch.

**D2. Client-direct or server-relayed audio.** *Pick:* client-direct. Realtime providers connect browser-to-provider with a short-lived token the server mints; the built-in provider keeps audio in the browser and sends text. Vercel functions cannot hold a long audio socket, and relaying adds latency and function time. If Inkling's API turns out to need a server-held key on a long-lived socket, that needs a small always-on relay outside Vercel — a new decision then.

**D3. How tools write progress.** *Pick:* one server executor (`runTeacherTool`) behind `POST /api/quiz/teacher/tool`, reached from the browser with the owner's session cookie; the built-in provider calls it in-process. It validates the item against the session queue, records at most one verdict per item per session, and calls the existing FSRS `recordAnswer()`. If Inkling's API wants tools as an MCP server rather than client-side calls, the same executor gets an MCP wrapper with a per-session bearer token (the MCP SDK is already a dependency). Not built until that is known.

**D4. Storage.** The Blob store is suspended, production data routes are failing, and preview cannot persist (section 2). Options:

| Option | Cost | Restores | Needs |
|---|---|---|---|
| A. Vercel Pro | $20/month | production now, preview with one env change | Taj upgrades the team |
| B. Cloudflare R2 behind the existing blob-client seam | $0 at this size | production and preview once built | Taj creates a Cloudflare account and adds 4 env vars; about half a day to build and test |
| C. Wait out the 30-day lock and cut listings in the mirror | $0 | production around 2027-01-19; quota stays tight | code change to the mirror; risk of hitting the cap again |
| D. Run locally / desktop app only | $0 | nothing in the cloud | nothing |

*Pick:* B, with D for the demo now. A if Taj prefers no setup and accepts $20/month. Blocked until he chooses; not built.

### Reversible defaults already chosen (say the word to change any)

| Choice | Default | Why |
|---|---|---|
| Teacher brain | Inkling 2 Mini on Fireworks | fastest of five tested, cheap, tool calling works, and it is Inkling. `LH_TEACHER_MODEL` changes it. |
| Reasoning | `low` | default reasoning sometimes produced silence; `none` hangs. |
| Speech in / out | browser Web Speech API | the only option with no new key. Fireworks no longer sells speech. |
| Turn-taking | half-duplex, 2 s pause ends your turn | avoids the teacher hearing itself; 2 s leaves room to think aloud. Adjustable in the UI. |
| Not streamed | whole reply, then speak | replies are 1–3 sentences; streaming would save about 0.3 s and complicate persistence. |
| Teaching style | open question → one nudge → grade → teach | matches "talk it through out loud". Wording lives in one function. |
| Grading with a nudge | needed the nudge = partial | keeps "correct" meaning unaided recall for FSRS. |
| Tab name | "Live teacher" (replaces "Voice call") | one tab for every provider. |
| ElevenLabs | kept, moved behind the adapter | same code, same interface; still untested for lack of a key. |
| Env names | `LH_TEACHER_PROVIDER`, `LH_TEACHER_MODEL`, `LH_TEACHER_REASONING_EFFORT`; `INKLING_API_KEY` reserved | follow `LH_QUIZ_MODEL`. |

## 7. When Inkling API access lands

1. Put the key in env (`INKLING_API_KEY`, or whatever their docs name it).
2. Server (`src/server/teacher.ts`, `inkling` provider): mint a session or ephemeral token carrying `teacherPrompt(…)` and `TEACHER_TOOLS`; add the fields to `InklingTeacherGrant`; set `ready`.
3. Browser (`components/teacher-driver-inkling.ts`): open their connection (WebRTC or WebSocket), send the mic, play their audio, map transcripts to `onLine`, tool-call events to `POST /api/quiz/teacher/tool`, and their turn signals to `onPhase`. Set `capabilities.interrupt` — full-duplex makes it automatic.
4. Optional backend model: their API lets a session attach a slower backend; point it at Inkling 2 Mini / Small if grading quality needs it.
5. If tools must be an MCP server: wrap `runTeacherTool` (D3).
6. Nothing else changes: prompt, tools, FSRS writes, UI and tests are provider-neutral.

## 8. Work packages

Two implementers work in this checkout at the same time. Neither commits. Each stays inside its own files.

### Package S — core, server, routes

Owns: `src/core/teacher.ts` (new, **first**), `src/core/quiz.ts`, `src/core/index.ts`, `src/server/teacher.ts` (new), `src/server/quiz.ts`, `src/server/index.ts`, `app/api/quiz/teacher/route.ts`, `app/api/quiz/teacher/turn/route.ts`, `app/api/quiz/teacher/tool/route.ts` (new), `app/api/quiz/voice/route.ts` (delete), `tests/teacher.test.ts` (new), `tests/quiz.test.ts`.

1. `src/core/teacher.ts`: section 4.1 verbatim plus the implementations (`TEACHER_TOOLS`, `TEACHER_OPENING_CUE`, `teacherPrompt`, `parseRecordArgs`, `sanitizeSpeech`, `failureText`, `splitSentences`). Export from the core barrel.
   - `sanitizeSpeech`: drop markdown markers (`*`, `_`, backticks, leading `#`, list bullets), replace any given item id and anything shaped like `word#12` with nothing, collapse all whitespace to single spaces, trim. It runs to a fixed point: sanitizing its own output changes nothing more.
   - `splitSentences`: split after `.`, `!`, `?` followed by whitespace; keep the punctuation; no empty strings; text without terminal punctuation is one sentence.
2. `src/core/quiz.ts`: `QuizOverview.teacher: TeacherOverview` replaces `voice`; delete `voiceTutorPrompt` and `QuizVoiceSession`.
3. `src/server/teacher.ts`:
   - `teacherModel(env?)` → `{ provider: "fireworks"; id: string }`.
   - Provider registry in `TEACHER_PROVIDER_ORDER`, each `{ id, label, status(), start(session, deps) }`. Labels: "Inkling Interaction", "ElevenLabs agent", "Built-in voice". Built-in `detail`: `browser speech + <model id's last path segment> on Fireworks`; built-in `reason` without a key: "Add FIREWORKS_API_KEY to run the built-in teacher." Inkling `reason`: "Interaction API is a waitlist preview; no access yet." — or, when `INKLING_API_KEY` is set, "Key found, but the adapter is not written yet: the Interaction API has no public docs." ElevenLabs `reason`: "Add ELEVENLABS_API_KEY to use the ElevenLabs agent."
   - `teacherOverview()`, `resolveTeacherProvider(preferred?)` (honours `LH_TEACHER_PROVIDER`; a forced provider that is not ready throws `VoiceUnavailableError` with its reason; none ready throws 503).
   - `startTeacherSession({ setId, limit, provider }, deps)` → `TeacherGrant`; empty queue is the existing 409. `startedAt` is the server clock.
   - `sessionStatus(queueIds, startedAt)`, `runTeacherTool(ctx, deps)`, `teacherTurn(request, deps)` per sections 4.2 and 4.4. The model fetcher is injectable like `callJsonModel`'s.
   - ElevenLabs provider: reuse `ensureVoiceAgent` and the token mint from `src/server/quiz.ts`; `prompt` is `teacherPrompt(…, { canEndSession: false })`. `startVoiceSession` is removed; `quizOverview()` fills `teacher`.
4. Routes, in the style of the existing `app/api/quiz/*` (`withBlobPersistence`, `quizErrorResponse`, `readJsonBody`, `dynamic = "force-dynamic"`): `POST /api/quiz/teacher` (GET → 405, `maxDuration = 90`), `POST /api/quiz/teacher/turn` (`maxDuration = 120`: four tool rounds plus the tool-free retry at 20 s each is 100 s worst case), `POST /api/quiz/teacher/tool`. Bad bodies are 400.
5. Tests (`tests/teacher.test.ts`, same harness as `tests/quiz.test.ts`: scratch data dir, closed network, faked Fireworks):
   - prompt: every item id, question, answer and Why; `(review)` marker; both ending variants; status lines; state block last.
   - `parseRecordArgs`, `sanitizeSpeech`, `splitSentences` edge cases.
   - provider status and selection: order, forced provider, forced-but-not-ready, none ready.
   - `runTeacherTool`: every row of the table in 4.2, including that a duplicate writes nothing and the last-item hint in both variants.
   - `teacherTurn`: opening turn sends `TEACHER_OPENING_CUE`; tool round trip records progress and returns `recorded`; `end_session` sets `ended`; `complete` flips on the last item; reply with content and tool call keeps both parts; the 4-call cap; the empty-reply retry and the fallback line; history mapping and clipping; `reasoning_effort` default, override and `omit`; stale queue → 409; model HTTP error surfaces as `QuizModelError`.
   - ElevenLabs grant through the registry with faked HTTP (port of the existing provisioning test).
   - Update `tests/quiz.test.ts` for the removed and renamed pieces.

### Package C — browser

Owns: `components/teacher-driver.ts`, `components/teacher-driver-builtin.ts`, `components/teacher-speech.ts`, `components/teacher-driver-elevenlabs.ts`, `components/teacher-driver-inkling.ts`, `components/live-teacher.tsx` (all new), `components/quiz-teacher.tsx`, `tests/teacher-driver.test.ts`, `tests/teacher-speech.test.ts` (new).

1. `components/teacher-driver.ts`: section 4.5 verbatim; `startTeacherDriver` imports the provider's module on demand.
2. `components/teacher-speech.ts`: `SpeechIn` / `SpeechOut` per section 5, with factories that take the recognizer class, the `speechSynthesis` object and timers as parameters, plus `browserSpeechIn(patienceMs)` / `browserSpeechOut()` that bind the real ones, and `primeTeacherAudio()`.
3. `components/teacher-driver-builtin.ts`: the loop in section 5, with `speechIn`, `speechOut`, `postTurn` and timers injected; the exported factory binds the browser ones and `fetch("/api/quiz/teacher/turn")`.
4. `components/teacher-driver-elevenlabs.ts`: the existing `Conversation.startSession` code from `VoiceCall`, unchanged in behaviour, behind `TeacherDriver`. `record_answer` posts to `/api/quiz/teacher/tool` with `{ startedAt, queue, name: "record_answer", args }` and returns the result's `message`; a result with `recorded` raises `onRecorded`. Capabilities: all false (interruption is native to the call).
5. `components/teacher-driver-inkling.ts`: the factory rejects with "Inkling Interaction has no public API yet." and a comment pointing at section 7.
6. `components/live-teacher.tsx` and the edits to `components/quiz-teacher.tsx`: section 5 "UI". `components/**` may import only `@/src/core` and other components (lint enforces it).
7. Tests, with fakes and no DOM:
   - speech in: patience timer emits once; each result restarts it; `finish()` emits now; empty text never emits; recognizer ending early restarts and keeps the text; error classes (ignored / fatal / retried network); `cancel()` emits nothing.
   - speech out: sentence queue order; `cancel()` resolves; the watchdog resolves a stuck utterance; voice ranking; unsupported resolves at once.
   - loop: opening turn → speak → listen → utterance → turn → `onRecorded` → speak; `ended` hangs up after speaking; interrupt; `finishUtterance`; `sendText` in each phase; turn failure returns to listening; fatal mic error leaves typed turns working; idle hang-up; `stop()` is idempotent and silences everything; history sent on each turn.

### Done means

`npm run typecheck`, `npm run lint` and `npm run build` clean; `npm test` shows no failures beyond the two that already fail on this machine before the change (`tests/chatgpt-dev-ipc.test.ts:67`, `tests/headless-helper-lifecycle.test.ts:83`).

## 9. Verification after the packages land

1. Server path with the real model: `npm run dev`, build a set from pasted notes, start a session, drive scripted turns over HTTP, confirm `progress.json` gains one FSRS record per item and that a repeated tool call writes nothing.
2. Browser path: open `/quiz`, start the Live teacher, answer by typing and by voice, watch verdict chips and the next-review labels.
3. Real audio where the machine allows it: Chrome with a recorded answer fed in as the microphone.
4. Adversarial pass over the feature (the `battle-test` skill).

## 10. Not in this branch

- Any storage change (D4).
- A realtime provider other than the untested ElevenLabs path (D1).
- An Inkling wire adapter (no public API).
- Camera or screen input, which Inkling Interaction supports and the built-in provider does not.

## 11. Verification results (2026-12-20)

The gate, the live checks (HTTP, Chrome, failing provider) and the planted-bug gate were all run again on commit `18b6ac6f`, the last commit that changes code, and the numbers below are from those runs. Only the run with Chrome's real speech engine (under "What could not be verified") was not repeated.

### Gate

`npm run typecheck` 0 errors, `npm run lint` 0, `npm run build` succeeds. `npm test`: 6,093 tests, 6,090 pass, 2 skipped, 1 failure that exists before this branch and is unrelated (`tests/chatgpt-dev-ipc.test.ts`, "desktop catalog GET…"). The four feature test files hold 139 tests, all passing.

### Real model over HTTP (dev server, scratch data dir, live Inkling 2 Mini)

A scripted learner runs one session: one item answered correctly, one "I don't know", one vague answer followed by the right one. The script was run seven times over the life of the branch; the last run, on the final code, passed 53 of 53 checks.

- Every item was recorded exactly once, with the verdict the script expected (correct / wrong / partial), and `end_session` fired in every session.
- A repeated tool call wrote nothing (`progress.json` byte-identical). Error rows matched the fixed strings in 4.2. Stale queue, blank text and over-long text returned 409, 400 and 413.
- Turn latency measured by the script: fastest 0.5 s, median 0.6 s, slowest 1.1 s (earlier runs: medians of 0.6 to 0.9 s).
- No empty replies, and no item ids or markdown in anything spoken.

### Real Chrome (159) against the same server and model

The page was driven by clicks and keystrokes. What the learner says was injected through a stand-in for Chrome's speech recognizer that emits the recognizer's own event shapes. 46 of 46 checks passed on the final code:

- A refused microphone gives one notice and the session carries on with typed turns.
- A spoken answer survives the recognizer ending by itself mid-sentence and becomes one transcript line; the pause setting ended the turn after 1.23 s (set to 1.2 s); "I'm done" ended it in 36 ms.
- Interrupt stops the teacher and opens the mic; typing while the teacher speaks cuts it off and takes the turn.
- All eight items got a verdict chip and a next-review label, the teacher ended the session itself, the mic was released, and disk matched the chips with exactly one record per item and nothing written outside the queue.

### When the model provider fails (same real server, real Chrome, real Fireworks endpoint)

With a key the provider rejects (Fireworks answered 401), 28 of 28 checks passed:

- A session still opens (a grant needs no model call). `POST /api/quiz/teacher/turn` answers 502 in 0.1 s with `Fireworks accounts/fireworks/models/inkling-2-mini answered 401: …`. Nothing is written to progress, and the key appears nowhere: not in the overview, the grant, the error or the page.
- In Chrome the failure is shown as text ("Couldn't reach the teacher: …") and nothing is spoken. The session stays open and listening. Five failed turns in a row each reach the server and are refused, the list of notices never grows past three, and End hangs up and releases the microphone.

With no key at all, 16 of 16 checks passed:

- The overview reports no active teacher and "Add FIREWORKS_API_KEY to run the built-in teacher." Opening a session is 503 with every provider's reason; a turn sent anyway is 503 "FIREWORKS_API_KEY missing".
- In Chrome the Live teacher tab is disabled with those reasons as its tooltip, the quiz opens in Hands-free instead, and the page never calls the teacher routes.

Not covered live: an unreachable provider (DNS, network) and the 20-second timeout. Both are covered only by unit tests that fault the injected fetcher.

Rough edge: the notice carries the provider's raw JSON body, including its request id (the app's existing convention for model errors), so repeated failures do not collapse into one line. They are capped at three.

### What could not be verified on this machine

- **Audible speech and the real microphone.** During the run the Mac's lid was closed and the screen locked. In that state macOS does not play audio for any process (`afplay` and `say` both block), so Chrome's speech engine accepted each sentence (real `SpeechSynthesisUtterance`, voice "Samantha", `start` events) and never reported it finished. The session still completed 8 of 8 on the watchdog alone, which shows a lost end-of-speech event cannot freeze the conversation, but it says nothing about how the voice sounds or how long real sentences take. Chrome's recognizer needs a live microphone, which an agent-launched browser cannot feed.
- **ElevenLabs.** No key, so the agent path is covered by faked-HTTP tests only.
- **Safari, iOS, Edge, Firefox.** Chrome only.

### Things seen that are worth knowing

- **The queue leads with due reviews from every set**, then new items from the chosen set (existing queue builder), while the teacher is told the topic is the chosen set. It handled this sensibly ("Now the neural network part: …") but the opening can name one topic and ask about another.
- **Rare model slips**, about one in ten sessions: once it said an item "was marked wrong", once "that one's already logged", and once it re-explained the previous question when asked to rephrase the current one. None affected what was recorded.

### Adversarial pass (battle test)

Run with the `battle-test` skill after the packages landed. Its aim is to find where the feature breaks, not to confirm that it works.

**Method**

- *A contract written blind.* One agent (Claude Opus 5.5) wrote down what the feature must do from sections 3 to 5 of this plan alone, without opening the implementation: 190 clauses, 75 open questions and 16 expectations about the live model. Open questions that a test ran into were ruled by the designer (rulings A1 to A18), and each ruling is written into sections 3 to 5 above.
- *Four attack lanes:* Functional, Boundary, State and concurrency, Negative and security. Each was a separate agent (Claude Sonnet 5.5) in its own git worktree, writing tests against the contract rather than against what the code happens to do.
- *No lane checks its own finding.* Every finding went to a fresh agent in a fresh worktree that was given only the clause, the command and expected against actual. Each failure was rerun five times.
- *Planted bugs.* A lane that finds nothing proves nothing unless its tests can fail. A script plants one contract-breaking bug at a time in a throwaway worktree and runs every suite; a lane counts as proven only when its own tests catch every bug planted in its area.

**Result at commit `18b6ac6f`**

| Lane | Tests written | Findings | Planted bugs caught by the lane's own tests |
|---|---|---|---|
| Functional | 195, two of them live-model sessions | 0 | 5 of 5 |
| Boundary | 181 | 0 | 5 of 5 |
| State and concurrency | 103 | 1 | 5 of 5 |
| Negative and security | 530 over three rounds (300, 149, 81) | 15 | 22 of 23 |

The 1,007 lane tests that need no live model, and the feature's own 139, pass on the final code five runs in a row. Of the 38 planted bugs, 37 were caught by the lane they belong to. The one that got through accepts a tool id, an agent id or a token made only of whitespace. That rule was written after the Negative lane's last round, so no lane test knows it; the feature's own regression test catches it.

**Verdict: unproven on failure paths, proven elsewhere.** Functional, Boundary and State have no open finding and caught every planted bug. The Negative lane is the exception: each of its three rounds found new issues (5, then 6, then 4), its three-round budget is spent, the fixes from the last round have not been attacked by a fresh round, and one bug planted in its area was caught only by the feature's own test. Every finding is fixed, none was critical and none was in the normal path of a session, so this does not stand in the way of the demo. It does mean that more low-severity issues of the same kind (odd provider answers, odd key values, odd rejection values) probably remain.

**What was found: 16 issues, 4 medium and 12 low, all fixed**

Round one (`895b750c`, `47dbd8e2`, `54813ce0`):

- STATE-1, medium. A tool call that throws after a verdict was written in the same turn turned the whole turn into an error, so the browser never showed a verdict that was already on disk.
- NEGATIVE-1, low. An item id spelled like a built-in object member (`__proto__`, `constructor`) crashed the turn and tool routes with a 500.
- NEGATIVE-2, low. A provider error that quotes the API key back reached the browser with the key in it.
- NEGATIVE-3, low. A 200 from the model whose body is `null` crashed the turn.
- NEGATIVE-4, medium. If the store became unreadable at the turn's closing read, the verdict that had just been written was missing from the answer.
- NEGATIVE-5, low. A 2xx answer that is not a turn result left the browser session stuck.

Round two (`0f6bd793`):

- NEG2-1, medium. A key saved with a line break in front of it was sent as it was, which `fetch` refuses: every turn failed with 502.
- NEG2-2, low. Two keys that overlap were only partly redacted.
- NEG2-3, low. A model request that rejects with `null` raised a TypeError instead of the 502.
- NEG2-4, low. The prompt's session-state block read an inherited value for an id named like a built-in member.
- NEG2-5, medium. An ElevenLabs 200 whose body is `null` crashed the grant with a 500.
- NEG2-6, low. A token or an id from ElevenLabs that is not text was accepted and passed on.

Round three (`18b6ac6f`):

- NEG3-1, low. A turn request that rejects with a value that cannot be printed gave no notice and never went back to listening.
- NEG3-2 and NEG3-3, low. With the ElevenLabs key removed or blanked while the agent was being created, the grant crashed (500) or asked for a token with an empty key.
- NEG3-4, low. A conversation token that is, or contains, a live API key was handed to the browser.

Twelve of the sixteen were confirmed by an independent re-check. STATE-1, NEG2-5 and NEG2-6 were reproduced by their re-check and then rejected as findings, because the contract did not say what should happen; the designer ruled (A10, A16) and they were fixed anyway. NEGATIVE-5 was reproduced by the designer only. NEG2-3, NEG2-4 and NEG3-1 cannot be reached with the real `fetch` and the real request helper; fixing them guards against a later change.

**Seen and left as it is** (not contract violations; listed so that nobody has to rediscover them)

- Progress storage: two server processes writing `progress.json` at the same moment can lose an update (no lock; older than this branch). A failed Blob flush after a verdict answers 503 although the verdict is on local disk. A corrupt item in the store is a 500.
- Sessions: two sessions open at once share verdicts. A `startedAt` in the future switches off the once-per-session rule. `end_session` does not stop later writes in the same turn. Interrupting the goodbye hangs up.
- Queue and settings: the queue leads with due reviews from other sets. `LH_TEACHER_MODEL` without the `fireworks/` prefix silently falls back to the default model. An unknown `LH_TEACHER_PROVIDER` makes every start a 503. A failed opening turn opens the microphone.
- Speech: `sanitizeSpeech` is slow (quadratic) on a very long unbroken run and can leave punctuation behind where it removed an id. A recognizer `network` error that is not followed by `end` would stall listening. Typed-only mode never hangs up when idle.
- Model answers: `choices` given as an object with a key `"0"` is read as a message. A turn answer holding an infinite number passes the shape check. The 4,000-character limit counts UTF-16 units.
- ElevenLabs, none of it testable without a key: the `record_answer` client tool does not check the shape of a 2xx answer from the tool route. A key that cannot be sent still shows the provider as ready, and the start then fails with a clear 503. The `xi-api-key` header would follow a redirect to another origin. `topic` from the client has no length cap.
- Keys: a blank value in the environment hides a key saved in the auth file (existing precedence). Redaction knows only the current key values. The question generator (`callJsonModel`, older code) still sends its key untrimmed.

**Not exercised by any lane**

- A real microphone and audible speech; Safari, iOS, Edge and Firefox.
- The real ElevenLabs service, and any Inkling session.
- The real 20-second timeout and an unreachable provider. Both were simulated at the injected fetcher.
- The React component under a DOM test runner. The real-Chrome run above drives its main paths; double-clicking Start, hanging up while connecting, switching tabs in the middle of a turn and a start that fails with an odd rejection value were not run.
- Vercel, Blob persistence and races between server instances (the store is suspended).
- How well the live model resists a learner who argues for a better verdict. The 16 expectations about the model were sampled in two live sessions, not measured.

**The lane tests are not committed.** The skill keeps them out of the branch until they are landed on purpose. Each fix is covered in the feature's own test files by regression tests that fail on the code before the fix.
