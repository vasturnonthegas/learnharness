/**
 * Cloud web mode: the first-run model slots.
 *
 * Without configured slots every chat refuses (models_not_configured), and a
 * phone is a poor place for first-run setup. In web-auth mode, when the
 * settings record has no complete slot set, the defaults below are written
 * into settings.json once. They are ordinary settings afterwards: the owner
 * can change them freely in Settings or the model picker.
 *
 * Per slot, LH_DEFAULT_{STRONG,CHEAP,VISION}_MODEL ("provider/id", split on
 * the first "/") wins. Otherwise Gemini is used when GEMINI_API_KEY is set,
 * else Fireworks when FIREWORKS_API_KEY is set.
 */
import { slotsConfigured, type ModelSlotName, type ModelsSettings } from "../core/settings.ts";
import { readSettings, writeSettings } from "../store/settings.ts";
import { webAuthEnabled } from "./web-auth.ts";

type Env = Record<string, string | undefined>;

const SLOTS = ["strong", "cheap", "vision"] as const satisfies readonly ModelSlotName[];

const OVERRIDE_VARS: Record<(typeof SLOTS)[number], string> = {
	strong: "LH_DEFAULT_STRONG_MODEL",
	cheap: "LH_DEFAULT_CHEAP_MODEL",
	vision: "LH_DEFAULT_VISION_MODEL",
};

export const GEMINI_DEFAULT_SLOTS: Record<(typeof SLOTS)[number], string> = {
	strong: "google/gemini-4-hydrogen",
	cheap: "google/gemini-3.5-flash",
	vision: "google/gemini-4-hydrogen",
};

export const FIREWORKS_DEFAULT_SLOTS: Record<(typeof SLOTS)[number], string> = {
	strong: "fireworks/accounts/fireworks/models/deepseek-v4p1-flash",
	cheap: "fireworks/accounts/fireworks/models/deepseek-v4p1-flash",
	vision: "fireworks/accounts/fireworks/models/qwen4-max",
};

/** "provider/id" split on the first "/", or undefined when either half is empty. */
export function parseModelRef(value: string | undefined): { provider: string; id: string } | undefined {
	const trimmed = value?.trim();
	if (!trimmed) return;
	const slash = trimmed.indexOf("/");
	if (slash <= 0 || slash === trimmed.length - 1) return;
	return { provider: trimmed.slice(0, slash), id: trimmed.slice(slash + 1) };
}

/** All three slots, or null when any slot has no override and no provider key. */
export function defaultModelSlotsFromEnv(env: Env = process.env): ModelsSettings | null {
	const providerDefaults = env.GEMINI_API_KEY?.trim()
		? GEMINI_DEFAULT_SLOTS
		: env.FIREWORKS_API_KEY?.trim()
			? FIREWORKS_DEFAULT_SLOTS
			: undefined;
	const out: ModelsSettings = {};
	for (const slot of SLOTS) {
		const model = parseModelRef(env[OVERRIDE_VARS[slot]]) ?? parseModelRef(providerDefaults?.[slot]);
		if (!model) return null;
		out[slot] = { model };
	}
	return out;
}

export function modelSlotsConfigured(): boolean {
	return slotsConfigured(readSettings()?.models);
}

/** Write the default slots when web auth is on and the record lacks a full
 * slot set. Slots the owner already chose are kept. True when it wrote. */
export function seedDefaultModelSlots(env: Env = process.env): boolean {
	if (!webAuthEnabled(env)) return false;
	const record = readSettings();
	if (slotsConfigured(record?.models)) return false;
	const defaults = defaultModelSlotsFromEnv(env);
	if (!defaults) return false;
	const models: ModelsSettings = { ...defaults };
	for (const slot of SLOTS) if (record?.models?.[slot]?.model) models[slot] = record.models[slot];
	writeSettings({ ...(record ?? {}), models });
	return true;
}
