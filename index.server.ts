import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createQuotaClient } from "./server/client.ts";
import { readOverview } from "./server/overview.ts";
import { createUsageSource } from "./server/source.ts";
import { overviewRpc } from "./shared/overview.ts";

export default function contribute(server: PluginServerContext) {
  const client = createQuotaClient({ directory: join(homedir(), ".config", "quota-view-paseo") });
  // 소스마다 카드가 하나이고 Paseo는 카드를 소스 이름순으로 놓는다.
  server.registerUsageSource(createUsageSource({ client, provider: "claude", label: "Claude" }));
  server.registerUsageSource(createUsageSource({ client, provider: "codex", label: "Codex" }));
  // 비용을 받을 수 있는 유형은 OpenAI API뿐이다. 보여줄 연결이 없으면 카드도 없다.
  server.registerUsageSource(createUsageSource({ client, provider: "openai-api", label: "OpenAI API" }));
  server.handle(overviewRpc, () => readOverview(client));
  return () => {};
}
