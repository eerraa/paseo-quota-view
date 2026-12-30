import type { UsageAccount, UsageReport, UsageSourceRegistration } from "@getpaseo/plugin/server/usage";
import { z } from "zod";
import { OPENAI_API } from "./accounts.ts";
import type { QuotaClient } from "./client.ts";
import type { Details } from "./details.ts";
import { QuotaError } from "./errors.ts";
import { toApiReport, toClearedReport, toDeniedReport, toReport } from "./report.ts";

/** 소스마다 카드 하나. 이름을 넣지 않아야 카드 아래에 이름 줄이 생기지 않는다. */
const CARD: UsageAccount = { key: "all", input: {} };

export function createUsageSource(options: {
  client: QuotaClient;
  /** 종량제 OpenAI API는 한도가 없어 구독과 섞지 않고 별도 소스로 둔다. */
  provider: "claude" | "codex" | typeof OPENAI_API;
  label: string;
}): UsageSourceRegistration {
  const { client, provider, label } = options;
  const isApi = provider === OPENAI_API;

  /** 이 소스에 보여줄 것이 없으면 null. */
  const report = (details: Details): UsageReport | null => 
    isApi ? toApiReport(details, label) : toReport(details, provider, label);

  return {
    // OpenAI API의 id에는 사용자의 핀과 카드 순서가 묶여 있어 처음 정한 이름을 그대로 쓴다.
    id: isApi ? "quota-view-codex-api" : `quota-view-${provider}`,
    label: `Quota View · ${label}`,
    icon: `assets/${provider}.svg`,
    input: z.object({}).strict(),

    async discover(scope) {
      // Quota View는 에이전트가 어느 계정으로 실행 중인지 모른다.
      if (scope.kind !== "global") return [];
      const details = await client.load().catch(() => client.last());
      if (details) return report(details) ? [CARD] : [];
      // Paseo는 실패한 discover를 로그에만 남긴다. 카드를 남겨야 fetch가 원인을 보여줄 수 있다.
      // 원인은 구독 카드가 알린다. API 연결이 있는지 모르는 채로 카드를 만들지 않는다.
      return isApi ? [] : [CARD];
    },

    async fetch(): Promise<UsageReport> {
      try {
        return report(await client.load()) ?? toClearedReport("표시할 계정 없음");
      } catch (error) {
        if (!(error instanceof QuotaError)) return { status: "error", error: "Quota View 값을 처리하지 못했습니다." };
        // error로 알리면 Paseo가 거부된 토큰으로 받았던 값을 계속 보여준다.
        if (error.denied) return toDeniedReport(error.message);
        return {
          status: "error",
          error: error.message,
          ...(error.retryAt === undefined ? {} : { retryAt: new Date(error.retryAt).toISOString() }),
        };
      }
    },
  };
}
