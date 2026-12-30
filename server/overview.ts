import type { Overview, OverviewProvider } from "../shared/overview.ts";
import { OPENAI_API, apiKeys, checkedAt, disabledNames, disabledSubscriptions, emptyWindows, monthCost, names, nothingReason, notStarted, orgBalances, shortWindow, staleSince, statusOf, subscriptions } from "./accounts.ts";
import type { QuotaClient } from "./client.ts";
import type { Details, QuotaAccount } from "./details.ts";
import { QuotaError } from "./errors.ts";
import { isStopped } from "./report.ts";

const PROVIDERS = [{ id: "claude", label: "Claude" }, { id: "codex", label: "Codex" }, { id: OPENAI_API, label: "OpenAI API" }] as const;

/** 모아 보기 화면의 값. 사용량 카드와 같은 클라이언트를 써서 요청을 늘리지 않는다. */
export async function readOverview(client: QuotaClient): Promise<Overview> {
  try {
    return toOverview(await client.load());
  } catch (error) {
    // 예외의 원래 문구는 헤더나 주소가 섞일 수 있어 옮기지 않는다. 이전 값도 함께 보내지 않는다.
    const message = error instanceof QuotaError ? error.message : "Quota View 값을 처리하지 못했습니다.";
    return { error: message, stopped: null, providers: [] };
  }
}

export function toOverview(details: Details): Overview {
  return {
    error: null,
    stopped: isStopped(details.source) ? { since: details.source.updatedAt } : null,
    providers: PROVIDERS.map(({ id, label }) => {
      const accounts = subscriptions(details, id);
      const keys = id === OPENAI_API ? apiKeys(details) : [];
      const [nameOf, keyName] = [names(accounts, label), names(keys, label)];
      return {
        id,
        label,
        accounts: accounts.map((a) => toAccount(a, nameOf(a), details)),
        disabled: disabledNames(disabledSubscriptions(details, id), label),
        costs: keys.flatMap((key): OverviewProvider["costs"] => {
          const row = { id: key.id, name: keyName(key) };
          const cost = monthCost(key.apiUsage);
          if (cost) return [{ ...row, ...cost }];
          return key.apiUsage === undefined ? [] : [{ ...row, label: "이번 달 비용", usd: null }];
        }),
        balances: orgBalances(keys, keyName),
      };
    }).filter((p) => p.accounts.length || p.disabled.length || p.costs.length || p.balances.length),
  };
}

function toAccount(account: QuotaAccount, name: string, details: Details) {
  const nothing = nothingReason(account);
  return {
    id: account.id,
    name,
    plan: account.planLabel ?? null,
    status: statusOf(account),
    until: statusOf(account) ? account.availability.until : null,
    checkedAt: account.windows.flatMap((w) => checkedAt(w, details) ?? []).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null,
    windows: account.windows.flatMap((w) => (w.usedPercent === null ? [] : [{
      id: w.id,
      label: shortWindow(w),
      remainingPercent: Math.round((100 - w.usedPercent) * 100) / 100,
      resetsAt: w.resetsAt,
      observedAt: staleSince(w),
      notStarted: notStarted(w),
    }])),
    empty: nothing ? [nothing] : emptyWindows(account).map((w) => `${w.labels} · ${w.reason}`),
  };
}
