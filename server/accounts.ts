import type { ApiUsage, Details, DisabledSubscription, QuotaAccount, QuotaWindow } from "./details.ts";

// 사용량 카드(report.ts)와 모아 보기(overview.ts)가 함께 쓰는 판단. 두 화면의 이름, 순서, 이유가 달라지지 않게 여기에만 둔다.

// 상태의 이름은 Quota View 대시보드(public/app.js)와 같다.
const NO_VALUE: Record<string, string> = { pending: "갱신 대기", expired: "만료된 값" };
const UNKNOWN = "확인 불가";
const AVAILABILITY: Record<string, string> = {
  limited: "일시 제한",
  exhausted: "한도 소진",
  auth_error: "재로그인 필요",
};

export const statusOf = ({ availability }: QuotaAccount): string | null => AVAILABILITY[availability.status] ?? null;
/** 값이 없는 창을 이유별로 묶는다. 숫자를 만들지 않고 이유만 적는다. */
export function emptyWindows({ windows, availability, lastObservedAt }: QuotaAccount) {
  // 값을 받은 적이 있는 계정의 빈 창은 그 구독에 없는 한도다. 그렇지 않으면 모르는 것이다.
  const missing = lastObservedAt && availability.status !== "auth_error" ? "제공하지 않음" : UNKNOWN;
  const byReason = Map.groupBy(windows.filter((w) => w.usedPercent === null), ({ state }) => (state === "missing" ? missing : NO_VALUE[state] ?? UNKNOWN));
  return [...byReason].map(([reason, group]) => ({ id: group[0]?.id, labels: group.map((w) => w.label).join(", "), reason }));
}
/** 창을 하나도 받지 못했고 막힌 상태도 아닌 계정에 적을 이유. 목록에서 사라지지 않게 한다. */
export const nothingReason = (account: QuotaAccount): string | null => (!account.windows.length && !statusOf(account) ? UNKNOWN : null);
/** 창은 첫 요청 때 시작한다. 사용률 0에 초기화 시각이 없으면 오류가 아니라 사용 전이다. */
export const notStarted = ({ kind, usedPercent, resetsAt }: QuotaWindow): boolean =>
  kind !== "other" && usedPercent === 0 && !resetsAt;
/** 지금 값이 아닐 수 있어 함께 보여줘야 하는 관측 시각. 오래되었는지는 서버의 판정을 따른다. */
export const staleSince = ({ state, observedAt }: QuotaWindow): string | null => (state === "fresh" ? null : observedAt);
/**
 * 서버는 요청이 없는 계정을 2시간마다 확인하고 그동안의 값을 fresh로 보낸다. 오래된 값은 아니지만 언제 확인했는지 적는다.
 * 기기의 시계가 달라도 되게 서버가 응답을 만든 시각과 비교한다.
 */
export function checkedAt({ state, observedAt }: QuotaWindow, { generatedAt, thresholds }: Details): string | null {
  if (state !== "fresh" || !observedAt || !generatedAt || !thresholds) return null;
  return Date.parse(generatedAt) - Date.parse(observedAt) > thresholds.freshMinutes * 60_000 ? observedAt : null;
}
/** 좁은 칸에 쓰는 창 이름. 대시보드처럼 "모델 주간 (Fable)"은 "Fable", "모델 5시간 (Fable)"은 "Fable 5시간"으로 줄인다. */
export function shortWindow({ kind, label }: QuotaWindow): string {
  const model = kind.startsWith("model_") ? /\((.+)\)$/.exec(label)?.[1] : undefined;
  if (!model) return label;
  return kind === "model_five_hour" ? `${model} 5시간` : model;
}

/** 한 공급자의 활성 구독을 앞 순위부터. 순위가 같거나 없으면 API 배열의 순서(요금제 높은 순)가 남는다. */
export function subscriptions(details: Details, provider: string): QuotaAccount[] {
  const rank = (a: QuotaAccount) => a.usageOrder?.rank ?? Number.MAX_SAFE_INTEGER;
  return details.accounts.filter((a) => a.provider === provider && a.type === "subscription").sort((a, b) => rank(a) - rank(b));
}

export const disabledSubscriptions = (details: Details, provider: string): DisabledSubscription[] =>
  (details.disabledSubscriptions?.accounts ?? []).filter((a) => a.provider === provider);

/** Quota View가 비용을 주는 유일한 API 유형. API 연결의 공급자는 유형이고, 예전 연결의 id는 codex-NN이라 id로 판단하지 않는다. */
export const OPENAI_API = "openai-api";
/** OpenAI API 중 비용이나 잔액 하나라도 적을 것이 있는 연결. 나머지와 다른 유형은 있다는 사실도 적지 않는다. */
export const apiKeys = (details: Details): QuotaAccount[] =>
  details.accounts.filter(({ provider, apiUsage, apiBalance }) => provider === OPENAI_API && (apiUsage !== undefined || Boolean(apiBalance)));

type Named = { id: string; name: string; label: string };
/** 사용량 카드의 이름 길이. 한글 12자, 영문 24자쯤. 카드의 줄은 뒤가 잘리므로 이름이 길면 어느 한도인지 보이지 않는다. */
export const CARD_NAME_WIDTH = 24;
/**
 * 이름은 서버가 정한 name이다. 겹치는 메모에는 서버가 번호를 붙여 준다.
 * 제목에 공급자가 있으므로 자동 이름 "Claude 01"만 "01"로 줄인다. 줄여서 메모 "01"과 겹치면 줄이지 않는다.
 * 그래도 같은 것(labels 설정으로 붙인 같은 이름, 앞부분이 같은 긴 이름)은 고정 id로 구분한다.
 */
export function names(accounts: Named[], provider: string, width = Infinity) {
  const full = ({ name }: Named) => fit(name, width);
  const short = (a: Named) => (a.name === a.label && a.name.startsWith(`${provider} `) ? fit(a.name.slice(provider.length + 1), width) : full(a));
  const unique = (text: string, of: (a: Named) => string) => accounts.filter((a) => of(a) === text).length < 2;
  return (a: Named) => [short, full].find((of) => unique(of(a), of))?.(a) ?? `${full(a)} (${a.id})`;
}

function fit(text: string, width: number): string {
  let used = 0;
  const chars = [...text];
  const end = chars.findIndex((c) => (used += c > "\u00ff" ? 2 : 1) > width);
  return end < 0 ? text : `${chars.slice(0, end).join("").trimEnd()}…`;
}

export function disabledNames(disabled: DisabledSubscription[], provider: string, width?: number): string[] {
  const nameOf = names(disabled, provider, width);
  return disabled.map((a) => [nameOf(a), a.planLabel].filter(Boolean).join(" "));
}

/**
 * 이번 달 비용. 오늘 비용이 아직 없으면 서버가 따로 준 전일까지의 누계를 쓴다.
 * Paseo가 받은 값을 달이 바뀐 뒤에도 보여줄 수 있어 기간을 UTC로 적는다. 모르면 null.
 */
export function monthCost(usage: ApiUsage | null | undefined): { label: string; usd: number } | null {
  if (!usage) return null;
  const { observedAt, month } = usage;
  if (month.costThrough && month.reportedUsd !== undefined)
    return { label: `이번 달 비용 (${utcDay(month.costThrough)}까지)`, usd: month.reportedUsd };
  if (month.usd === null) return null;
  return { label: `이번 달 비용 (${utcMonth(observedAt)}${month.partial ? ", 일부 누락" : ""})`, usd: month.usd };
}

/**
 * 조직 전체의 금액을 사람이 적은 것이라 같은 조직의 키마다 같은 값이 온다.
 * 금액과 입력 시각이 모두 같으면 키 이름을 나란히 적어 하나로 보여준다. 더하거나 비용을 빼지 않는다.
 */
export function orgBalances(keys: QuotaAccount[], nameOf: (key: QuotaAccount) => string) {
  const same = Map.groupBy(keys.filter((key) => key.apiBalance), ({ apiBalance }) => JSON.stringify(apiBalance));
  return [...same.values()].flatMap((group) => {
    const balance = group[0]?.apiBalance;
    if (!balance) return [];
    return [{
      // 키의 순서가 바뀌어도 핀이 남도록 가장 앞선 id를 쓴다.
      id: `${group.map((key) => key.id).sort()[0]}.org-balance`,
      name: group.map(nameOf).join(", "),
      ...balance,
    }];
  });
}

const utcMonth = (iso: string) => `${Number(iso.slice(5, 7))}월`;
const utcDay = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
