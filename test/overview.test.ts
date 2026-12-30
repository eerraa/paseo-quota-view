import assert from "node:assert/strict";
import test from "node:test";
import { createQuotaClient } from "../server/client.ts";
import { readOverview } from "../server/overview.ts";
import { createUsageSource } from "../server/source.ts";
import { formatLeft, formatUsd } from "../shared/format.ts";
import { overviewRpc } from "../shared/overview.ts";
import { TOKEN, details, failure, json, mock, named, type Handler } from "./mock-server.ts";

process.env.TZ = "Asia/Seoul";

const usage = (month: object) => ({ observedAt: "2026-12-28T07:40:00.000Z", month: { usd: 3.5, partial: false, ...month } });
const BALANCE = { usd: 45.25, recordedAt: "2026-12-27T00:05:00.000Z" };

/** 권한이 모두 켜진 응답. 키마다 비용이 다르고 조직 잔액은 같다. */
function full() {
  const base = details();
  const accounts = base.accounts.map((a) => ({ ...a, note: a.id === "claude-03" ? "메모-가" : null }));
  const key = accounts.find((a) => a.provider === "openai-api");
  const others = accounts.filter((a) => a !== key);
  return { ...base, accounts: named([...others,
    { ...key, label: "OpenAI API 01", note: "메모-나", apiUsage: usage({}), apiBalance: BALANCE },
    { ...key, id: "codex-10", label: "OpenAI API 02", apiUsage: null, apiBalance: BALANCE }]) };
}

async function read(t: Parameters<typeof mock>[0], body: unknown) {
  const { directory } = await mock(t, json(body));
  const overview = await readOverview(createQuotaClient({ directory }));
  // Paseo가 계약과 다른 결과를 거부하므로 스키마로도 확인한다.
  assert.deepEqual(overviewRpc.output.parse(overview), overview);
  return overview;
}

test("모아 보기는 공급자 아래 계정, 계정 아래 한도로 나눈다", async (t) => {
  const { error, stopped, providers } = await read(t, full());
  assert.deepEqual([error, stopped, providers.map((p) => p.label)], [null, null, ["Claude", "Codex", "OpenAI API"]]);
  const [claude, codex, api] = providers;
  assert.deepEqual(claude?.accounts[0], {
    id: "claude-03", name: "메모-가", plan: "Ultra", status: null, until: null, checkedAt: null, empty: [],
    windows: [
      { id: "five_hour", label: "5시간", remainingPercent: 57.5, resetsAt: "2026-12-28T10:00:00.000Z", observedAt: null, notStarted: false },
      { id: "weekly", label: "주간", remainingPercent: 83, resetsAt: "2027-01-04T07:00:00.000Z", observedAt: null, notStarted: false },
    ],
  });
  assert.deepEqual(claude?.accounts[1]?.windows.map((w) => [w.notStarted, w.observedAt]), [[true, null], [false, "2026-12-28T00:05:00.000Z"]]);
  assert.deepEqual(codex?.accounts.map((a) => [a.name, a.status, a.until, a.windows.length, a.empty]), [
    ["01", "재로그인 필요", null, 0, ["5시간 · 만료된 값", "주간 · 갱신 대기", "월간 · 확인 불가"]],
    ["02", "한도 소진", "2027-01-04T07:00:00.000Z", 1, []],
  ]);
  assert.deepEqual(codex?.disabled, ["04 Team"]);
  assert.deepEqual([codex?.costs, codex?.balances, api?.accounts, api?.disabled], [[], [], [], []], "API 연결과 구독을 섞지 않는다");
  assert.deepEqual(api?.costs.map((c) => [c.name, c.label, c.usd]), [["메모-나", "이번 달 비용 (12월)", 3.5], ["02", "이번 달 비용", null]]);
  assert.deepEqual(api?.balances.map((b) => [b.name, b.usd]), [["메모-나, 02", 45.25]]);
});

test("모아 보기는 모델 이름을 짧게 적고 30분이 지난 정상 값은 계정에 확인한 시각을 적는다", async (t) => {
  const body = details();
  const [first] = body.accounts;
  if (!first) throw new Error("계정 없음");
  const [fiveHour, weekly] = first.windows;
  const fable = { ...weekly, id: "model_weekly_fable", kind: "model_weekly", label: "모델 주간 (Fable)", observedAt: "2026-12-28T06:30:00.000Z" };
  const { providers } = await read(t, { ...body, accounts: [{ ...first, windows: [{ ...fiveHour, observedAt: "2026-12-28T06:40:00.000Z" }, weekly, fable, { ...weekly, id: "daily", kind: "other", label: "기타 한도 (Daily)" }] }] });
  const account = providers[0]?.accounts[0];
  assert.equal(account?.checkedAt, "2026-12-28T06:30:00.000Z");
  assert.deepEqual(account?.windows.map((w) => [w.label, w.observedAt]), [["5시간", null], ["주간", null], ["Fable", null], ["기타 한도 (Daily)", null]]);
});

test("모아 보기도 응답에 없는 항목은 흔적을 남기지 않는다", async (t) => {
  const { disabledSubscriptions: _, ...body } = details();
  const { providers } = await read(t, body);
  assert.ok(providers.every((p) => !p.disabled.length && !p.costs.length && !p.balances.length && p.accounts.every((a) => /^\d\d$/.test(a.name))));
  assert.doesNotMatch(JSON.stringify(providers), /codex-09|codex-05|codex-11|API/);
  assert.deepEqual((await read(t, { ...body, accounts: [] })).providers, []);
});

test("모아 보기와 사용량 카드는 요청 하나를 나눠 쓴다", async (t) => {
  const { directory, requests } = await mock(t);
  const client = createQuotaClient({ directory });
  await Promise.all([readOverview(client), createUsageSource({ client, provider: "claude", label: "Claude" }).fetch({}), readOverview(client)]);
  assert.equal(requests.length, 1);
});

test("수집이 멈춘 시각을 알린다", async (t) => {
  const { stopped } = await read(t, { ...details(), source: { status: "stale", updatedAt: "2026-12-28T01:00:00.000Z" } });
  assert.deepEqual(stopped, { since: "2026-12-28T01:00:00.000Z" });
});

test("모아 보기는 실패하면 값 없이 원인만 보내고 토큰을 넣지 않는다", async (t) => {
  const handlers: Record<string, Handler> = {
    401: failure(401), 429: failure(429), 500: failure(500), shape: json({ version: 1, accounts: TOKEN }),
    window: json({ ...details(), accounts: details().accounts.map((a) => ({ ...a, windows: a.windows.map((w) => ({ ...w, usedPercent: undefined })) })) }),
    echo: (req, res) => { res.writeHead(200).end(`not json ${req.headers.authorization}`); },
  };
  for (const [name, handler] of Object.entries(handlers)) {
    const { directory, state } = await mock(t);
    let now = Date.now();
    const client = createQuotaClient({ directory, now: () => now });
    assert.equal((await readOverview(client)).error, null);
    state.handler = handler; now += 60_000;
    const failed = await readOverview(client);
    assert.ok(failed.error, name);
    assert.deepEqual([failed.stopped, failed.providers], [null, []]);
    assert.ok(!JSON.stringify(failed).includes(TOKEN.slice(3)), name);
  }
});

test("남은 시간과 금액을 짧게 적는다", () => {
  const now = Date.parse("2026-12-28T00:00:00Z");
  const left = (minutes: number) => formatLeft(new Date(now + minutes * 60_000).toISOString(), now);
  assert.deepEqual([0.5, 59, 60, 159, 1440, 3060, 0, -5].map(left), ["1분", "59분", "1시간", "2시간 39분", "1일", "2일 3시간", null, null]);
  assert.deepEqual([18.37, 0, 0.0012, 0.00001].map(formatUsd), ["US$18.37", "US$0.00", "US$0.0012", "US$0.0001 미만"]);
});
