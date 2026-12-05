/**
 * Login focus (PR 1 UI repair): after a failed attempt the cleared field
 * gets focus back — but only once it is enabled again (busy cleared, any
 * rate-limit countdown finished). A browser ignores focus() on a disabled
 * input, which is how focus used to land on the document. Success and normal
 * typing never move focus.
 *
 * linkedom + in-memory fetch fixture; no server.
 */
import React, { act } from "react";
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import type { Root } from "react-dom/client";
import { parseHTML } from "linkedom";

// The DOM exists BEFORE react-dom loads, so React wires its modern input
// events (the custom-provider-key-clear.test.tsx pattern).
const dom = parseHTML("<!doctype html><html><body><div id='root'></div><button id='elsewhere'>elsewhere</button></body></html>");
const { window, document } = dom;
Object.defineProperty(document, "oninput", { configurable: true, value: null });
let active: Element = document.body;
Object.defineProperty(document, "activeElement", { configurable: true, get: () => active });
window.HTMLElement.prototype.focus = function () {
	// A browser ignores focus() on a disabled control.
	if (this.hasAttribute("disabled")) return;
	active = this;
};
const assigned: string[] = [];
Object.defineProperty(window, "location", { configurable: true, value: { assign: (url: string) => { assigned.push(url); } } });
let respond: () => Promise<Response> = async () => new Response(null, { status: 500 });
Object.assign(globalThis, {
	React, window, document,
	Element: window.Element, HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement,
	Node: window.Node, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true,
	fetch: () => respond(),
});
const { createRoot } = await import("react-dom/client");
const { LoginForm } = await import("../components/login-form.tsx");

let root: Root | null = null;
const input = () => document.querySelector<HTMLInputElement>("#lh-password")!;
const elsewhere = () => document.querySelector<HTMLElement>("#elsewhere")!;

beforeEach(async () => {
	assigned.length = 0;
	active = document.body;
	root = createRoot(document.querySelector("#root")!);
	await act(async () => { root!.render(<LoginForm next="/chat/new" />); });
});

afterEach(async () => {
	await act(async () => { root?.unmount(); });
	root = null;
});

async function type(value: string) {
	await act(async () => {
		Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input(), value);
		input().dispatchEvent(new window.Event("input", { bubbles: true }));
	});
}

async function submit() {
	await act(async () => {
		document.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
	});
	// Let the awaited fetch/json chain and the finally block commit.
	await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
}

it("a wrong passphrase clears the field and focuses the re-enabled input", async () => {
	respond = async () => new Response(JSON.stringify({ error: "nope" }), { status: 401 });
	await type("wrong");
	await act(async () => { elsewhere().focus(); });
	await submit();
	assert.equal(input().value, "");
	assert.equal(input().hasAttribute("disabled"), false);
	assert.ok(document.activeElement === input(), `focus on the input; got ${document.activeElement?.outerHTML}`);
	assert.match(document.querySelector("#lh-login-error")!.textContent ?? "", /didn't work/);
});

it("a network error focuses the input once it is enabled again", async () => {
	respond = async () => { throw new TypeError("offline"); };
	await type("pass");
	await act(async () => { elsewhere().focus(); });
	await submit();
	assert.ok(document.activeElement === input(), `focus on the input; got ${document.activeElement?.outerHTML}`);
	assert.match(document.querySelector("#lh-login-error")!.textContent ?? "", /Couldn't reach the server/);
});

it("a rate limit keeps focus off the locked input, then focuses it when the countdown ends", async () => {
	respond = async () => new Response(null, { status: 429, headers: { "Retry-After": "1" } });
	await type("pass");
	await act(async () => { elsewhere().focus(); });
	await submit();
	assert.equal(input().hasAttribute("disabled"), true, "locked during the countdown");
	assert.ok(document.activeElement === elsewhere(), "no focus move while locked");
	await act(async () => { await new Promise(resolve => setTimeout(resolve, 1300)); });
	assert.equal(input().hasAttribute("disabled"), false);
	assert.ok(document.activeElement === input(), `focus on the input after the countdown; got ${document.activeElement?.outerHTML}`);
});

it("success navigates without moving focus, and typing never refocuses", async () => {
	respond = async () => new Response(null, { status: 200 });
	await type("right");
	await act(async () => { elsewhere().focus(); });
	await type("right!");
	assert.ok(document.activeElement === elsewhere(), "typing does not refocus");
	await submit();
	assert.deepEqual(assigned, ["/chat/new"]);
	assert.ok(document.activeElement === elsewhere(), `no focus steal during navigation; got ${document.activeElement?.outerHTML}`);
});
