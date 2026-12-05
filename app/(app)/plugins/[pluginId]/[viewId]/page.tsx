import { PluginViewScreen } from "@/components/plugin-view";
import { ensureBlobHydrated, requireWebPageSession } from "@/src/server";

export default async function PluginPage({ params }: { params: Promise<{ pluginId: string; viewId: string }> }) {
	const { pluginId, viewId } = await params;
	await requireWebPageSession(`/plugins/${encodeURIComponent(pluginId)}/${encodeURIComponent(viewId)}`);
	await ensureBlobHydrated();
	return <PluginViewScreen pluginId={pluginId} viewId={viewId} />;
}
