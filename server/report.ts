import { windowFromUsedPct, type UsageBalance, type UsageDetail, type UsageReport, type UsageWindow } from "@getpaseo/plugin/server/usage";
import { formatTime, formatUsd } from "../shared/format.ts";
import { CARD_NAME_WIDTH, apiKeys, checkedAt, disabledNames, disabledSubscriptions, emptyWindows, monthCost, names, nothingReason, notStarted, orgBalances, shortWindow, staleSince, statusOf, subscriptions } from "./accounts.ts";
import type { Details, QuotaAccount, QuotaWindow } from "./details.ts";

const DURATION_SECONDS: Record<string, number> = {
  five_hour: 18_000,
  weekly: 604_800,
  model_five_hour: 18_000,
  model_weekly: 604_800,
};
/** 계정이 바뀌는 줄의 앞에 붙인다. 소스 아이콘과 같은 색과 모양이다. */
const MARK: Record<string, string> = { claude: "🟧", codex: "🟣" };
/** 한 보고서의 창들을 같은 시점에 관측한 것으로 볼 차이. */
const SAME_READING_MS = 5 * 60_000;

/**
 * 한 공급자의 구독 전체. Paseo는 창을 모두 그린 다음 details를 그리고 그 사이에 계정 제목이나 여백을 넣을 수 없다.
 * 그래서 계정의 첫 줄에 표식과 요금제를 적고, 다음 줄은 이름만 적어 들여 쓴다. 보여줄 것이 없으면 null.
 */
export function toReport(details: Details, providerId: string, provider: string): UsageReport | null {
  const accounts = subscriptions(details, providerId);
  const disabled = disabledNames(disabledSubscriptions(details, providerId), provider, CARD_NAME_WIDTH);
  if (!accounts.length && !disabled.length) return null;
  const nameOf = names(accounts, provider, CARD_NAME_WIDTH);
  const observedAt = accounts
    .flatMap((a) => a.windows.flatMap((w) => (w.usedPercent === null ? [] : (w.observedAt ?? []))))
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);

  const windows = accounts.flatMap((a) =>
    a.windows.filter((w) => w.usedPercent !== null).map((w, i) => {
      const name = nameOf(a);
      const title = i === 0 ? [`${MARK[providerId] ?? "●"} ${name}`, a.planLabel, statusOf(a)].filter(Boolean).join(" · ") : `\u2003 ${name}`;
      return toWindow(a.id, name, title, w, checkedAt(w, details), observedAt);
    }),
  );
  // 사이드바가 좁으면 Paseo가 이름을 빼고 값만 적는다. 기본으로는 이름이 들어갈 만큼만, 맨 앞 계정 하나를 고정한다.
  const first = windows.find((w) => w.summary);
  for (const window of windows) if (window !== first) delete window.summary;

  // 값이 하나도 없어도 unavailable로 보내지 않는다. 그러면 Paseo가 이미 만료된 이전 값을 계속 보여준다.
  return {
    status: "available",
    ...(observedAt ? { observedAt } : {}),
    windows,
    details: [
      ...accounts.flatMap((a) => accountDetails(a, nameOf(a))),
      // 한도를 수집하지 않으므로 한 줄에 적는다. 길면 이름이 잘리고 개수는 남는다.
      ...(disabled.length ? [{ id: "disabled", label: `비활성: ${disabled.join(", ")}`, value: `${disabled.length}개` }] : []),
      ...sourceDetail(details.source),
    ],
  };
}

/**
 * 종량제 OpenAI API 전체. 한도가 없으므로 창과 비율을 만들지 않는다. 오늘 비용과 이미지는 Quota View 화면에서 본다.
 * 키끼리의 비용은 더하지 않는다. 권한이 없는 항목은 응답에 없고, 없다는 사실도 화면에 적지 않는다. 보여줄 것이 없으면 null.
 */
export function toApiReport(source: Details, provider: string): UsageReport | null {
  const keys = apiKeys(source);
  if (!keys.length) return null;
  const nameOf = names(keys, provider, CARD_NAME_WIDTH);
  const costs: UsageBalance[] = [];
  const details: UsageDetail[] = [];
  for (const key of keys) {
    const name = nameOf(key);
    const cost = monthCost(key.apiUsage);
    if (cost) {
      costs.push({ id: `${key.id}.month-cost`, label: `${name} · ${cost.label}`, shortLabel: name, used: cost.usd, unit: "usd" });
      // Paseo의 금액 칸은 아주 적은 금액을 US$0으로 반올림한다. 0과 구분되게 따로 적는다.
      if (cost.usd !== 0 && Math.abs(cost.usd) < 0.005)
        details.push({ id: `${key.id}.month-cost-exact`, label: `${name} · 이번 달 비용 (소액)`, value: formatUsd(cost.usd) });
    } else if (key.apiUsage !== undefined) {
      details.push({ id: `${key.id}.month-cost-missing`, label: `${name} · 이번 달 비용`, value: "확인 불가" });
    }
  }
  const balances = orgBalances(keys, nameOf).map(({ id, name, usd, recordedAt }) => ({
    id,
    label: `${name} · 조직 잔액 (${formatTime(recordedAt)} 직접 입력)`,
    shortLabel: "잔액",
    remaining: usd,
    unit: "usd" as const,
  }));
  return { status: "available", windows: [], balances: [...costs, ...balances], details };
}

/** 이전 값을 지우고 이유만 남긴다. unavailable이나 error로는 Paseo가 이전 값을 계속 보여준다. */
export function toClearedReport(reason: string): UsageReport {
  return { status: "available", windows: [], details: [{ id: "cleared", label: "상태", value: reason }] };
}

export function toDeniedReport(reason: string): UsageReport {
  return {
    status: "available",
    windows: [],
    details: [
      { id: "cleared", label: "상태", value: reason },
      { id: "check", label: "확인할 것", value: "토큰 폐기 여부, 인터넷 접속 허용 여부" },
    ],
  };
}

function toWindow(accountId: string, name: string, title: string, window: QuotaWindow, checked: string | null, reportObservedAt: string | undefined): UsageWindow {
  const stale = staleSince(window);
  const notes = [
    ...(notStarted(window) ? ["사용 전"] : []),
    ...(stale ? [`오래된 값, ${formatTime(stale)}`] : []),
    ...(checked ? [`${formatTime(checked)} 확인`] : []),
  ];
  // Paseo는 보고서의 observedAt 하나로 소진 시점을 예측한다. 다른 때 관측한 창은 길이를 빼서 예측하지 않게 한다.
  const sameReading =
    window.observedAt !== null &&
    reportObservedAt !== undefined &&
    Date.parse(reportObservedAt) - Date.parse(window.observedAt) <= SAME_READING_MS;
  const result = windowFromUsedPct({
    id: `${accountId}.${window.id}`,
    label: `${title} · ${window.label}${notes.length ? ` (${notes.join(", ")})` : ""}`,
    shortLabel: window.kind === "weekly" ? name : `${name} ${shortWindow(window)}`,
    summary: window.kind === "weekly",
    utilizationPct: window.usedPercent,
    resetsAt: window.resetsAt,
    durationSeconds: sameReading ? DURATION_SECONDS[window.kind] : undefined,
  });
  // 100 - 23.46이 76.53999999999999로 보이지 않게 API와 같은 소수 둘째 자리로 맞춘다.
  return { ...result, remainingPct: Math.round((result.remainingPct ?? 0) * 100) / 100 };
}

/** 막대로 그릴 수 없는 것: 막힌 상태와 풀리는 시각, 값이 없는 창의 이유. */
function accountDetails(account: QuotaAccount, name: string): UsageDetail[] {
  const { id, availability, planLabel } = account;
  const title = [name, planLabel].filter(Boolean).join(" · ");
  const status = statusOf(account);
  const nothing = nothingReason(account);
  const until = availability.until ? ` (${formatTime(availability.until)}까지)` : "";
  return [
    ...(status ? [{ id: `${id}.availability`, label: `${title} · 상태`, value: `${status}${until}`, tone: "danger" as const }] : []),
    ...emptyWindows(account).map((w) => ({ id: `${id}.no-value-${w.id}`, label: `${title} · ${w.labels}`, value: w.reason })),
    ...(nothing ? [{ id: `${id}.no-window`, label: title, value: nothing }] : []),
  ];
}

function sourceDetail(source: Details["source"]): UsageDetail[] {
  if (!isStopped(source)) return [];
  const since = source.updatedAt ? `${formatTime(source.updatedAt)} 이후 멈춤` : "멈춤";
  return [{ id: "source", label: "Quota View 수집", value: since, tone: "warning" }];
}

export const isStopped = ({ status }: Details["source"]): boolean => status === "stale" || status === "unavailable";
