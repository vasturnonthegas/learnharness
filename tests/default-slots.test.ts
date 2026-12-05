/**
 * Cloud web mode first-run model slots: env overrides, then Gemini, then
 * Fireworks; written once, never over slots the owner configured.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-default-slots-"));
const originalDataDir = process.env.LH_DATA_DIR;
process.env.LH_DATA_DIR = tmp;

const { defaultModelSlotsFromEnv, parseModelRef, seedDefaultModelSlots } = await import("../src/server/default-slots.ts");
const { readSettings, writeSettings } = await import("../src/store/settings.ts");

beforeEach(() => fs.rmSync(path.join(tmp, "settings.json"), { force: true }));
after(() => {
	if (originalDataDir === undefined) delete process.env.LH_DATA_DIR; else process.env.LH_DATA_DIR = originalDataDir;
	fs.rmSync(tmp, { recursive: true, force: true });
});

const slot = (provider: string, id: string) => ({ model: { provider, id } });

describe("defaultModelSlotsFromEnv", () => {
	it("Gemini only", () => {
		assert.deepEqual(defaultModelSlotsFromEnv({ GEMINI_API_KEY: "g" }), {
			strong: slot("google", "gemini-4-hydrogen"),
			cheap: slot("google", "gemini-3.5-flash"),
			vision: slot("google", "gemini-4-hydrogen"),
		});
	});

	it("Fireworks only (ids keep their own slashes)", () => {
		assert.deepEqual(defaultModelSlotsFromEnv({ FIREWORKS_API_KEY: "f" }), {
			strong: slot("fireworks", "accounts/fireworks/models/deepseek-v4p1-flash"),
			cheap: slot("fireworks", "accounts/fireworks/models/deepseek-v4p1-flash"),
			vision: slot("fireworks", "accounts/fireworks/models/qwen4-max"),
		});
	});

	it("prefers Gemini when both keys are present", () => {
		assert.equal(defaultModelSlotsFromEnv({ GEMINI_API_KEY: "g", FIREWORKS_API_KEY: "f" })?.strong?.model?.provider, "google");
	});

	it("per-slot env overrides win, split on the first slash", () => {
		assert.deepEqual(defaultModelSlotsFromEnv({
			FIREWORKS_API_KEY: "f",
			LH_DEFAULT_STRONG_MODEL: "openrouter/anthropic/claude-x",
			LH_DEFAULT_VISION_MODEL: " google/gemini-4-hydrogen ",
		}), {
			strong: slot("openrouter", "anthropic/claude-x"),
			cheap: slot("fireworks", "accounts/fireworks/models/deepseek-v4p1-flash"),
			vision: slot("google", "gemini-4-hydrogen"),
		});
		assert.ok(defaultModelSlotsFromEnv({ LH_DEFAULT_STRONG_MODEL: "a/b", LH_DEFAULT_CHEAP_MODEL: "a/c", LH_DEFAULT_VISION_MODEL: "a/d" }), "overrides alone suffice");
	});

	it("null when any slot is unresolved", () => {
		assert.equal(defaultModelSlotsFromEnv({}), null);
		assert.equal(defaultModelSlotsFromEnv({ LH_DEFAULT_STRONG_MODEL: "a/b" }), null);
		assert.equal(parseModelRef("noslash"), undefined);
		assert.equal(parseModelRef("/id"), undefined);
		assert.equal(parseModelRef("provider/"), undefined);
	});
});

describe("seedDefaultModelSlots", () => {
	const env = { LH_WEB_AUTH: "1", GEMINI_API_KEY: "g" };

	it("writes the defaults once in web-auth mode, keeping other settings", () => {
		writeSettings({ version: 1, general: {} });
		assert.equal(seedDefaultModelSlots(env), true);
		const record = readSettings();
		assert.equal(record?.models?.strong?.model?.id, "gemini-4-hydrogen");
		assert.ok(record?.general, "other sections survive");
		assert.equal(seedDefaultModelSlots(env), false, "configured now: no second write");
	});

	it("never writes without web auth", () => {
		assert.equal(seedDefaultModelSlots({ GEMINI_API_KEY: "g" }), false);
		assert.equal(readSettings(), null);
	});

	it("never overwrites configured slots, and keeps a partial owner choice", () => {
		writeSettings({ version: 1, models: { strong: slot("x", "s"), cheap: slot("x", "c"), vision: slot("x", "v") } });
		assert.equal(seedDefaultModelSlots(env), false);
		assert.equal(readSettings()?.models?.strong?.model?.provider, "x");

		writeSettings({ version: 1, models: { strong: slot("x", "s") } });
		assert.equal(seedDefaultModelSlots(env), true);
		const models = readSettings()?.models;
		assert.equal(models?.strong?.model?.provider, "x", "owner's pick kept");
		assert.equal(models?.cheap?.model?.id, "gemini-3.5-flash");
	});

	it("does nothing without keys or overrides", () => {
		assert.equal(seedDefaultModelSlots({ LH_WEB_AUTH: "1" }), false);
		assert.equal(readSettings(), null);
	});
});
