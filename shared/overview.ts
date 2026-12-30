import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const WindowSchema = z.object({
  id: z.string(),
  label: z.string(),
  remainingPercent: z.number(),
  resetsAt: z.string().nullable(),
  /** 오래된 값일 때만 있는 관측 시각. */
  observedAt: z.string().nullable(),
  notStarted: z.boolean(),
});

const ProviderSchema = z.object({
  id: z.enum(["claude", "codex", "openai-api"]),
  label: z.string(),
  accounts: z.array(z.object({
    id: z.string(),
    name: z.string(),
    plan: z.string().nullable(),
    status: z.string().nullable(),
    until: z.string().nullable(),
    /** 오래된 값은 아니지만 방금 확인한 값도 아닐 때만 있는 관측 시각. */
    checkedAt: z.string().nullable(),
    /** 값이 있는 창. */
    windows: z.array(WindowSchema),
    /** 값이 없는 창과 이유. 이유가 같으면 한 줄이다. */
    empty: z.array(z.string()),
  })),
  disabled: z.array(z.string()),
  /** costs와 balances는 OpenAI API에만 있다. 금액이 없으면(확인 불가) usd가 null이다. */
  costs: z.array(z.object({ id: z.string(), name: z.string(), label: z.string(), usd: z.number().nullable() })),
  balances: z.array(z.object({ id: z.string(), name: z.string(), usd: z.number(), recordedAt: z.string() })),
});

const OverviewSchema = z.object({
  /** 화면에 그대로 보여도 되는 고정 문구. 있으면 providers는 비어 있다. */
  error: z.string().nullable(),
  /** 메인 PC의 수집이 멈췄을 때만 있다. */
  stopped: z.object({ since: z.string().nullable() }).nullable(),
  providers: z.array(ProviderSchema),
});

export type Overview = z.infer<typeof OverviewSchema>;
export type OverviewProvider = Overview["providers"][number];
export type OverviewAccount = OverviewProvider["accounts"][number];
export type OverviewWindow = OverviewAccount["windows"][number];

/** permissions를 적지 않으면 데몬 소유자만 부를 수 있다. 토큰의 권한으로 읽은 값이라 그대로 둔다. */
export const overviewRpc = defineRpc({ name: "overview.read", input: z.object({}), output: OverviewSchema });
