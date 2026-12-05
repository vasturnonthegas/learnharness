/**
 * The mobile sidebar drawer (PR 1 UI repair): below 768px the sidebar's one
 * <aside> becomes a modal interaction layer — focus moves in, Escape and the
 * backdrop gesture close it through requestClose, focus returns to the
 * opener, popups/dialogs inside keep working. Desktop stays inline: no layer,
 * no trap, no focus theft. Closed = inert on both.
 *
 * linkedom fixture, the host-dialog.test.tsx pattern; no browser or server.
 */
import React, { act, useRef, useState } from "react";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { HostDialog } from "../components/host-dialog.tsx";
import { InteractionLayersProvider, useInteractionLayers, type CloseReason, type InteractionLayersController } from "../components/interaction-layers.tsx";
import { SidebarDrawerFrame, SidebarProvider, SidebarToggle, useSidebar } from "../components/sidebar.tsx";
import { kbdEventForAction } from "../src/core/index.ts";

let root: Root | null = null;
let cleanupGlobals: (() => void) | null = null;

function fixture({ mobileQuery = false }: { mobileQuery?: boolean } = {}) {
	const dom = parseHTML("<html><head></head><body><div id='root'></div><button id='launcher'>launch</button></body></html>");
	let active: Element = dom.document.querySelector("#launcher")!;
	Object.defineProperty(dom.document, "activeElement", { get: () => active });
	const prototype = dom.window.HTMLElement.prototype;
	const originalFocus = prototype.focus;
	const originalSetAttribute = prototype.setAttribute;
	const legacyInputDescriptors = new Map(["attachEvent", "detachEvent"].map(key => [key, Object.getOwnPropertyDescriptor(prototype, key)]));
	Object.assign(prototype, { attachEvent() {}, detachEvent() {} });
	prototype.setAttribute = function (name: string, value: string) { originalSetAttribute.call(this, name.toLowerCase(), value); };
	let focusCalls = 0;
	prototype.focus = function () {
		// A browser ignores focus() on inert or disabled elements.
		if (this.closest("[inert]") || this.hasAttribute("disabled")) return;
		if (++focusCalls > 200) throw new Error("fixture focus recursion");
		active = this;
		this.dispatchEvent(new dom.window.Event("focusin", { bubbles: true }));
	};
	const style = (element: HTMLElement) => ({
		display: element.style.display || "block", visibility: element.style.visibility || "visible",
		position: element.style.position || "static", overflow: element.style.overflow || "visible",
		paddingLeft: "0px", paddingRight: "0px", marginLeft: "0px", marginRight: "0px", borderLeftWidth: "0px", borderRightWidth: "0px",
	});
	const mediaListeners = new Set<(event: { matches: boolean }) => void>();
	const storage = new Map<string, string>();
	const localStorage = {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => { storage.set(key, String(value)); },
		removeItem: (key: string) => { storage.delete(key); },
	};
	const globals = {
		React, window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement,
		Element: dom.window.Element, Node: dom.window.Node, HTMLInputElement: dom.window.HTMLInputElement,
		MutationObserver: dom.window.MutationObserver, CustomEvent: dom.window.CustomEvent,
		NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
		getComputedStyle: style, IS_REACT_ACT_ENVIRONMENT: true, localStorage,
	};
	const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	Object.assign(globalThis, globals);
	Object.assign(dom.window, {
		getComputedStyle: style, innerWidth: mobileQuery ? 390 : 1440, localStorage,
		matchMedia: (media: string) => ({
			matches: mobileQuery, media,
			addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => { mediaListeners.add(listener); },
			removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => { mediaListeners.delete(listener); },
		}),
	});
	cleanupGlobals = () => {
		prototype.focus = originalFocus;
		prototype.setAttribute = originalSetAttribute;
		for (const [key, descriptor] of legacyInputDescriptors) {
			if (descriptor) Object.defineProperty(prototype, key, descriptor);
			else Reflect.deleteProperty(prototype, key);
		}
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	root = createRoot(dom.document.querySelector("#root")!);
	let controller!: InteractionLayersController;
	function Probe() { controller = useInteractionLayers(); return null; }
	async function render(children: React.ReactNode) {
		await act(async () => { root!.render(<InteractionLayersProvider><Probe />{children}</InteractionLayersProvider>); });
	}
	async function key(target: Element, name: string) {
		const event = new dom.window.Event("keydown", { bubbles: true, cancelable: true });
		Object.assign(event, { key: name });
		await act(async () => {
			// linkedom has no window capture: run the provider's capture step first.
			controller.captureKeyDown(event as unknown as KeyboardEvent);
			target.dispatchEvent(event);
		});
		return event as unknown as KeyboardEvent;
	}
	async function pointer(target: Element, type: string) {
		const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
		Object.assign(event, { isPrimary: true, button: 0, pointerId: 1 });
		await act(async () => { target.dispatchEvent(event); });
	}
	/** Lets restoreFocus's setTimeout(0) and FocusScope's delayed cleanup run. */
	async function settle() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); }); }
	const changeBreakpoint = async (matches: boolean) => { await act(async () => { for (const listener of mediaListeners) listener({ matches }); }); };
	return { dom, render, key, pointer, settle, changeBreakpoint, storage, controller: () => controller, launcher: dom.document.querySelector<HTMLElement>("#launcher")! };
}

afterEach(async () => {
	await act(async () => { root?.unmount(); });
	root = null;
	await new Promise(resolve => setTimeout(resolve, 5));
	cleanupGlobals?.();
	cleanupGlobals = null;
});

/** A stand-in for SessionsSidebar: the real frame with controlled state. */
const harness: {
	setOpen: (open: boolean) => void;
	setMobile: (mobile: boolean) => void;
	setDialog: (open: boolean) => void;
	reasons: CloseReason[];
	mounts: number;
} = { setOpen: () => {}, setMobile: () => {}, setDialog: () => {}, reasons: [], mounts: 0 };

function Mounts() {
	React.useEffect(() => { harness.mounts++; }, []);
	return null;
}

function Harness({ mobile: initialMobile }: { mobile: boolean }) {
	const [open, setOpen] = useState(false);
	const [mobile, setMobile] = useState(initialMobile);
	const [dialog, setDialog] = useState(false);
	Object.assign(harness, { setOpen, setMobile, setDialog });
	const closeRef = useRef<HTMLButtonElement>(null);
	return (
		<SidebarDrawerFrame layerId="drawer" open={open} mobile={mobile} initialFocusRef={closeRef}
			onClose={(reason) => { harness.reasons.push(reason); setOpen(false); return "closed"; }}
			className="drawer">
			<button ref={closeRef} data-testid="drawer-close">Close sidebar</button>
			<input data-testid="drawer-search" />
			<button data-testid="drawer-open-dialog">Delete…</button>
			<Mounts />
			<HostDialog open={dialog} layerId="child-dialog" onClose={() => { setDialog(false); return "closed"; }} aria-label="Child">
				<h2>Delete session</h2>
			</HostDialog>
		</SidebarDrawerFrame>
	);
}

function reset() { harness.reasons = []; harness.mounts = 0; }
const aside = () => document.querySelector<HTMLElement>("aside")!;

describe("SidebarDrawerFrame — mobile drawer is a modal layer", () => {
	it("opening moves focus in, isolates the page, and Escape closes it without reaching the global abort", async () => {
		reset();
		const f = fixture();
		await f.render(<Harness mobile />);
		assert.equal(aside().hasAttribute("inert"), true, "closed drawer is inert");
		assert.equal(f.controller().getActiveModal(), null);

		await act(async () => { harness.setOpen(true); });
		assert.equal(f.controller().getActiveModal()?.id, "drawer");
		assert.ok(document.activeElement === document.querySelector("[data-testid='drawer-close']"), `focus moved into the drawer; got ${document.activeElement?.outerHTML}`);
		assert.equal(aside().getAttribute("role"), "dialog");
		assert.equal(aside().getAttribute("aria-modal"), "true");
		assert.equal(aside().hasAttribute("inert"), false);
		assert.equal(f.launcher.getAttribute("aria-hidden"), "true", "the obscured page is hidden from AT");
		// Tab's field cycle (useFieldCycle) only visits eligible fields: the
		// obscured page's are not, the drawer's are.
		assert.equal(f.controller().isElementEligible(f.launcher), false);
		assert.equal(f.controller().isElementEligible(document.querySelector<HTMLElement>("[data-testid='drawer-search']")), true);

		const escape = await f.key(document.activeElement!, "Escape");
		assert.deepEqual(harness.reasons, ["escape"]);
		// KeyboardShortcuts returns before lh:kbd-abort-turn on either signal.
		assert.equal(escape.defaultPrevented, true);
		assert.equal(f.controller().isEscapeOwned(escape), true);
		assert.equal(aside().hasAttribute("inert"), true);
		assert.equal(f.controller().getActiveModal(), null);
		await f.settle();
		assert.equal(f.launcher.hasAttribute("aria-hidden"), false);
		assert.ok(document.activeElement === f.launcher, `focus restored to the opener; got ${document.activeElement?.outerHTML}`);
	});

	it("the backdrop is a scrim, not a tab stop, and the shared gesture closes and restores focus", async () => {
		reset();
		const f = fixture();
		await f.render(<Harness mobile />);
		assert.equal(document.querySelector("[data-testid='sidebar-backdrop']"), null);
		await act(async () => { harness.setOpen(true); });
		const backdrop = document.querySelector<HTMLElement>("[data-testid='sidebar-backdrop']")!;
		assert.equal(backdrop.tagName, "DIV");
		assert.equal(backdrop.hasAttribute("tabindex"), false);
		assert.equal(backdrop.getAttribute("aria-hidden"), "true");

		await f.pointer(backdrop, "pointerdown");
		await f.pointer(backdrop, "pointerup");
		await f.pointer(backdrop, "click");
		assert.deepEqual(harness.reasons, ["backdrop"]);
		assert.equal(document.querySelector("[data-testid='sidebar-backdrop']"), null);
		await f.settle();
		assert.ok(document.activeElement === f.launcher, `focus restored after backdrop close; got ${document.activeElement?.outerHTML}`);
	});

	it("a press that starts inside the drawer and ends on the backdrop does not close it", async () => {
		reset();
		const f = fixture();
		await f.render(<Harness mobile />);
		await act(async () => { harness.setOpen(true); });
		const backdrop = document.querySelector<HTMLElement>("[data-testid='sidebar-backdrop']")!;
		await f.pointer(document.querySelector("[data-testid='drawer-close']")!, "pointerdown");
		await f.pointer(backdrop, "pointerup");
		await f.pointer(backdrop, "click");
		assert.deepEqual(harness.reasons, []);
		assert.equal(f.controller().getActiveModal()?.id, "drawer");
	});

	it("popups portal inside the drawer; a dialog opened from it takes over and hands focus back", async () => {
		reset();
		const f = fixture();
		await f.render(<Harness mobile />);
		await act(async () => { harness.setOpen(true); });
		const opener = document.querySelector<HTMLElement>("[data-testid='drawer-open-dialog']")!;
		assert.ok(f.controller().getPortalContainer(opener) === aside(), "drawer menus stay inside the trapped drawer");

		await act(async () => { opener.focus(); });
		await act(async () => { harness.setDialog(true); });
		assert.equal(f.controller().getActiveModal()?.id, "child-dialog");
		assert.equal(aside().hasAttribute("aria-modal"), false, "the covered drawer is not the active modal");
		assert.equal(f.controller().isElementEligible(opener), false);

		// Escape closes only the foreground dialog.
		await f.key(document.activeElement!, "Escape");
		assert.equal(f.controller().getActiveModal()?.id, "drawer");
		assert.deepEqual(harness.reasons, []);
		await f.settle();
		assert.ok(document.activeElement === opener, `focus returned inside the drawer; got ${document.activeElement?.outerHTML}`);
		assert.equal(aside().getAttribute("aria-modal"), "true");
	});

	it("crossing the breakpoint never remounts the sidebar's contents", async () => {
		reset();
		const f = fixture();
		await f.render(<Harness mobile />);
		const element = aside();
		await act(async () => { harness.setOpen(true); });
		await act(async () => { harness.setMobile(false); });
		assert.equal(f.controller().getActiveModal(), null, "desktop drops the modal layer");
		await act(async () => { harness.setMobile(true); });
		await act(async () => { harness.setOpen(false); });
		assert.ok(aside() === element, "same <aside> element");
		assert.equal(harness.mounts, 1, "children mounted once");
		assert.equal(document.querySelectorAll("[data-interaction-layer='drawer']").length, 0);
	});
});

describe("SidebarDrawerFrame — desktop stays inline", () => {
	it("open on desktop registers no layer, takes no focus, hides nothing; closed is inert", async () => {
		reset();
		const f = fixture();
		await f.render(<Harness mobile={false} />);
		await act(async () => { harness.setOpen(true); });
		await f.settle();
		assert.equal(f.controller().getActiveModal(), null);
		assert.ok(document.activeElement === f.launcher, "no focus theft");
		assert.equal(f.launcher.hasAttribute("aria-hidden"), false);
		assert.equal(aside().hasAttribute("role"), false);
		assert.equal(aside().hasAttribute("tabindex"), false, "empty sidebar space is not focusable");
		assert.equal(aside().hasAttribute("inert"), false);
		assert.equal(document.querySelector("[data-testid='sidebar-backdrop']"), null);
		assert.ok(f.controller().getPortalContainer(document.querySelector("[data-testid='drawer-close']")) === document.body);
		const escape = await f.key(document.querySelector("[data-testid='drawer-close']")!, "Escape");
		assert.equal(f.controller().isEscapeOwned(escape), false, "Escape stays with the page (turn abort etc.)");
		assert.deepEqual(harness.reasons, []);

		await act(async () => { harness.setOpen(false); });
		assert.equal(aside().hasAttribute("inert"), true, "a closed sidebar's controls are unreachable");
	});
});

describe("SidebarProvider — drawer state below 768px", () => {
	let sidebar!: ReturnType<typeof useSidebar>;
	function Consumer() {
		sidebar = useSidebar();
		return <><SidebarToggle /><button data-testid="inside">Settings</button></>;
	}

	it("the mobile toggle never persists; a modal blocks opening; yielding to a dialog closes and focuses the header toggle", async () => {
		const f = fixture({ mobileQuery: true });
		f.storage.set("lh:sidebar-open", "1");
		await f.render(<SidebarProvider><Consumer /></SidebarProvider>);
		assert.equal(sidebar.mobile, true);
		assert.equal(sidebar.open, false, "phones start closed despite the desktop preference");

		await act(async () => { sidebar.toggle(); });
		assert.equal(sidebar.open, true);
		assert.equal(f.storage.get("lh:sidebar-open"), "1", "mobile toggles are not the desktop preference");

		await act(async () => { sidebar.closeDrawer(); });
		assert.equal(sidebar.open, false);

		sidebar.openBlockedRef.current = () => true;
		await act(async () => { window.dispatchEvent(new CustomEvent(kbdEventForAction("toggle-sidebar"))); });
		assert.equal(sidebar.open, false, "⌘B cannot open the drawer under another modal");
		sidebar.openBlockedRef.current = null;
		await act(async () => { window.dispatchEvent(new CustomEvent(kbdEventForAction("toggle-sidebar"))); });
		assert.equal(sidebar.open, true, "⌘B opens it otherwise");

		await act(async () => { document.querySelector<HTMLElement>("[data-testid='inside']")!.focus(); });
		let openAtDialog: boolean | null = null;
		await act(async () => {
			sidebar.closeDrawerForDialog();
			// Synchronous: whatever opens next already sees the closed drawer.
			openAtDialog = document.querySelector("[aria-label='Open sidebar']")!.getAttribute("aria-hidden") === "true";
		});
		assert.equal(openAtDialog, false);
		assert.equal(sidebar.open, false);
		assert.ok(document.activeElement === document.querySelector("[aria-label='Open sidebar']"), `focus on the header toggle; got ${document.activeElement?.outerHTML}`);
	});

	it("leaving mobile restores the desktop preference; desktop keeps ⌘B persistence and ignores drawer closes", async () => {
		const f = fixture({ mobileQuery: true });
		f.storage.set("lh:sidebar-open", "1");
		await f.render(<SidebarProvider><Consumer /></SidebarProvider>);
		await f.changeBreakpoint(false);
		assert.equal(sidebar.mobile, false);
		assert.equal(sidebar.open, true);

		await act(async () => { sidebar.closeDrawer(); sidebar.closeDrawerForDialog(); });
		assert.equal(sidebar.open, true, "desktop sidebar is not a drawer");

		await act(async () => { window.dispatchEvent(new CustomEvent(kbdEventForAction("toggle-sidebar"))); });
		assert.equal(sidebar.open, false);
		assert.equal(f.storage.get("lh:sidebar-open"), "0", "desktop preference persisted");
	});

	it("Electron narrow window widening persists open and shows the sidebar on the first click", async () => {
		const origNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: { userAgent: "Mozilla/5.0 Electron/35.0.0" },
		});
		try {
			const f = fixture({ mobileQuery: true });
			f.storage.set("lh:sidebar-open", "0");
			let expanded = 0;
			window.lh = {
				expandWindow() {
					expanded += 1;
					Object.assign(window, { innerWidth: 928 });
					window.dispatchEvent(new window.Event("resize"));
				},
			};
			await f.render(<SidebarProvider><Consumer /></SidebarProvider>);
			assert.equal(sidebar.mobile, false, "Electron narrow windows stay out of mobile drawer mode");
			assert.equal(sidebar.open, false, "narrow Electron window starts with sidebar closed");

			await act(async () => { sidebar.toggle(); });
			assert.equal(expanded, 1, "toggle asks Electron to widen the window");
			assert.equal(f.storage.get("lh:sidebar-open"), "1", "widening persists open preference");
			assert.equal(sidebar.open, true, "sidebar opens immediately once widened past SIDEBAR_AUTOCLOSE");

			// Also cover an auto-closed narrow window (stored preference already "1").
			await act(async () => {
				Object.assign(window, { innerWidth: 600 });
				window.dispatchEvent(new window.Event("resize"));
			});
			assert.equal(sidebar.open, false, "narrowing below SIDEBAR_AUTOCLOSE auto-closes the sidebar");
			await act(async () => { sidebar.toggle(); });
			assert.equal(expanded, 2, "toggle while auto-closed still widens the Electron window");
			assert.equal(f.storage.get("lh:sidebar-open"), "1");
			assert.equal(sidebar.open, true, "sidebar opens on the first click after widening");
		} finally {
			if (origNavigator) Object.defineProperty(globalThis, "navigator", origNavigator);
			else Reflect.deleteProperty(globalThis, "navigator");
		}
	});
});
