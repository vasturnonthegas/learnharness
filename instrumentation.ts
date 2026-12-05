/** Plugins use the documented per-server initialization hook. A plugin failure
 * must not prevent access to existing learning data or teaching/practice. */
export async function register() {
	if (process.env.NEXT_RUNTIME === "nodejs") {
		const { blobSyncActive, ensureBlobHydrated } = await import("./src/server/blob-sync.ts");
		if (blobSyncActive()) {
			try { await ensureBlobHydrated(); }
			catch (error) { console.error("[blob-sync] Cold-start hydration failed:", error); }
		}
		const { initializeModelCatalog } = await import("./src/server/remote-model-catalog.ts");
		initializeModelCatalog();
		const { initializePlugins } = await import("./src/server/plugins.ts");
		try { await initializePlugins(); }
		catch (error) { console.error("[plugins] Initialization failed; plugin management will report the error:", error); }
	}
}
