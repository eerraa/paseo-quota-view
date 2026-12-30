import { DetailsSchema, type Details } from "./details.ts";
import { QuotaError } from "./errors.ts";
import { readSettings, type Settings } from "./settings.ts";

/** Paseo는 소스마다 discover와 fetch를 부른다. 한 번의 갱신이 요청 하나로 끝나도록 결과를 잠깐 공유한다. */
const SHARE_MS = 15_000;
/** 서버는 인증 실패 10회(10분)에 접속을 막는다. 거부된 토큰을 그 한도에 닿지 않게 드물게 다시 보낸다. */
const REJECTED_MS = 5 * 60_000;
const DEFAULT_RETRY_MS = 60_000;
const MAX_RETRY_MS = 60 * 60_000;
/** Paseo의 fetch 제한 20초보다 짧아야 원인을 구분해 알릴 수 있다. */
const TIMEOUT_MS = 10_000;

export interface QuotaClient {
  load(): Promise<Details>;
  /** 지금 주소와 토큰으로 마지막에 받은 응답. 토큰이 거부되거나 바뀌면 버린다. */
  last(): Details | null;
}

type Outcome = { details: Details } | { error: QuotaError };

export function createQuotaClient(options: {
  directory: string;
  timeoutMs?: number;
  now?: () => number;
}): QuotaClient {
  const { directory, timeoutMs = TIMEOUT_MS, now = Date.now } = options;
  let shared: { settings: Settings; until: number; outcome: Outcome } | null = null;
  let received: { settings: Settings; details: Details } | null = null;
  let pending: Promise<Details> | null = null;

  async function run(): Promise<Details> {
    const settings = await readSettings(directory);
    if (received && !same(received.settings, settings)) received = null;
    const reusable = shared !== null && same(shared.settings, settings) && now() < shared.until;
    if (!shared || !reusable) {
      const { outcome, holdMs } = await request(settings, timeoutMs, now);
      shared = { settings, until: now() + holdMs, outcome };
    }
    if ("error" in shared.outcome) {
      if (shared.outcome.error.denied) received = null;
      throw shared.outcome.error;
    }
    received = { settings, details: shared.outcome.details };
    return shared.outcome.details;
  }

  return {
    load() {
      pending ??= run().finally(() => {
        pending = null;
      });
      return pending;
    },
    last: () => received?.details ?? null,
  };
}

const same = (a: Settings, b: Settings) => a.url === b.url && a.token === b.token;

async function request(
  settings: Settings,
  timeoutMs: number,
  now: () => number,
): Promise<{ outcome: Outcome; holdMs: number }> {
  const fail = (message: string, holdMs = SHARE_MS, retryAt?: number, denied = false) => ({
    outcome: { error: new QuotaError(message, retryAt, denied) },
    holdMs,
  });

  let body: unknown;
  try {
    const response = await fetch(settings.url, {
      headers: { Authorization: `Bearer ${settings.token}`, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      const retryMs = retryAfterMs(response.headers.get("retry-after"), now());
      switch (response.status) {
        case 401:
          return fail("토큰이 거부됨", REJECTED_MS, undefined, true);
        case 429: {
          const waitMs = retryMs ?? DEFAULT_RETRY_MS;
          return fail("Quota View 요청 한도를 넘었습니다.", waitMs, now() + waitMs);
        }
        case 503:
          return fail(
            "Quota View가 수집 데이터를 읽지 못하고 있습니다.",
            SHARE_MS,
            retryMs === null ? undefined : now() + retryMs,
          );
        case 502:
          return fail("메인 PC의 Quota View 서비스가 꺼져 있습니다.");
        case 421:
          return fail("Quota View가 이 주소를 허용하지 않습니다.");
        default:
          return fail(`Quota View가 요청을 처리하지 못했습니다(HTTP ${response.status}).`);
      }
    }
    body = await response.json();
  } catch (error) {
    // 원래 예외 문구는 주소나 헤더를 담을 수 있어 쓰지 않는다.
    if (error instanceof DOMException && error.name === "TimeoutError")
      return fail("Quota View가 제시간에 응답하지 않았습니다.");
    if (error instanceof SyntaxError) return fail("Quota View 응답이 JSON이 아닙니다. 주소를 확인하세요.");
    return fail("Quota View에 연결할 수 없습니다. Tailscale 연결과 메인 PC를 확인하세요.");
  }

  const details = DetailsSchema.safeParse(body);
  if (!details.success) return fail("Quota View 응답 형식이 이 플러그인과 맞지 않습니다.");
  return { outcome: { details: details.data }, holdMs: SHARE_MS };
}

/** 초 또는 HTTP 날짜. 해석할 수 없으면 null. */
function retryAfterMs(value: string | null, now: number): number | null {
  if (!value) return null;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_RETRY_MS) : null;
}
