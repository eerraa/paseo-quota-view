import { z } from "zod";

// 쓰는 필드만 적는다. 나머지는 무시하므로 API에 필드가 추가되어도 된다.
const time = z.iso.datetime().nullable();

/**
 * 없어도 되는 필드. 권한에 따른 필드가 없으면(undefined) 권한이 없는 것이고 null이면 값을 모르는 것이다.
 * 형식이 예상과 다르면 그 값만 모르는 것으로 두고 구독 잔여율은 그대로 보여준다.
 */
const optional = <T extends z.ZodType>(schema: T) => schema.nullish().catch(null);

const WindowSchema = z.object({
  id: z.string().min(1),
  kind: z.string(),
  label: z.string(),
  state: z.string(),
  usedPercent: z.number().nullable(),
  resetsAt: time,
  observedAt: time,
});

const MonthSchema = z.object({
  usd: z.number().nullable(),
  partial: z.boolean(),
  /** 오늘 비용만 아직 집계되지 않았을 때의 누계와 그 누계에 포함된 마지막 UTC 날짜. */
  reportedUsd: z.number().optional(),
  costThrough: z.iso.date().optional(),
});
const ApiUsageSchema = z.object({ observedAt: z.iso.datetime(), month: MonthSchema });
const ApiBalanceSchema = z.object({ usd: z.number(), recordedAt: z.iso.datetime() });

const AccountSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/),
  /** 화면에 적을 이름. 볼 수 있는 메모가 있으면 메모이고 없으면 label이다. */
  name: z.string(),
  label: z.string(),
  provider: z.string(),
  planLabel: z.string().nullish(),
  type: z.string(),
  availability: z.object({ status: z.string(), until: time }),
  /** 값을 받은 적이 없으면 null. */
  lastObservedAt: optional(z.iso.datetime()),
  windows: z.array(WindowSchema),
  /** CPA가 쓰는 순서. 순서를 모르면 null. */
  usageOrder: optional(z.object({ rank: z.number() })),
  apiUsage: optional(ApiUsageSchema),
  apiBalance: optional(ApiBalanceSchema),
});

const DisabledSchema = z.object({
  id: z.string(),
  name: z.string(),
  label: z.string(),
  provider: z.string(),
  planLabel: z.string().nullish(),
});

export const DetailsSchema = z.object({
  version: z.literal(1),
  generatedAt: optional(z.iso.datetime()),
  thresholds: optional(z.object({ freshMinutes: z.number() })),
  source: z.object({ status: z.string(), updatedAt: time }),
  accounts: z.array(AccountSchema),
  /** CPA에서 꺼 둔 구독. 권한과 관계없이 오지만, 없어도 나머지는 보여준다. */
  disabledSubscriptions: z.object({ accounts: z.array(DisabledSchema) }).nullish(),
});

export type Details = z.infer<typeof DetailsSchema>;
export type QuotaAccount = z.infer<typeof AccountSchema>;
export type DisabledSubscription = z.infer<typeof DisabledSchema>;
export type ApiUsage = z.infer<typeof ApiUsageSchema>;
export type QuotaWindow = z.infer<typeof WindowSchema>;
