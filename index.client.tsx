import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarFooterIcon } from "@getpaseo/plugin/client/ui";
import { OverviewPopover } from "./client/overview.tsx";

function OverviewIcon({ openPopover }: PluginSidebarItemProps) {
  return <SidebarFooterIcon icon="ChartBarBig" onPress={() => openPopover(OverviewPopover)} />;
}

export default function contribute(client: PluginClientContext) {
  client.addSidebarFooterIcon({ id: "overview", title: "Quota View", Component: OverviewIcon });
  return () => {};
}
