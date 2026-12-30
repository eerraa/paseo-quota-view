import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { UsageReport, UsageSourceRegistration } from "@getpaseo/plugin/server/usage";
import { createQuotaClient } from "../server/client.ts";
import { readOverview } from "../server/overview.ts";
import { createUsageSource } from "../server/source.ts";
import { details, failure, json, mock, named } from "./mock-server.ts";

process.env.TZ = "Asia/Seoul";
const GLOBAL = { kind: "global" } as const;
const CARD = [{ key: "all", input: {} }];

const period = (over: object = {}) => ({ images: 12, requests: 5, usd: 3.5, partial: false, ...over });
const usage = (over: object = {}) => ({
  observedAt: "2026-12-28T07:40:00.000Z",
  today: period({ images: 2, requests: 1, usd: 0.42 }),
  month: period(),
  ...over,
});
const FULL = {
  apiUsage: usage() as object | null,
  apiBalance: { usd: 45.25, recordedAt: "2026-12-27T00:05:00.000Z" } as object | null,
  note: "메모-가" as string | null,
  lastUsedAt: "2026-12-28T07:30:00.000Z" as string | null,
};

/** 계정마다 권한에 따라 붙는 필드를 더한 응답. 서버처럼 권한이 없는 필드는 아예 넣지 않는다. */
function body(fields: Partial<typeof FULL>) {
  const { note, lastUsedAt, ...api } = fields;
  const shared = { ...(note === undefined ? {} : { note }), ...(lastUsedAt === undefined ? {} : { lastUsedAt }) };
  const base = details();
  return {
    ...base,
    accounts: named(base.accounts.map((a) => ({ ...a, ...shared, ...(a.provider === "openai-api" ? api : {}) }))),
    disabledSubscriptions: {
      ...base.disabledSubscriptions,
      accounts: named(base.disabledSubscriptions.accounts.map((a) => ({ ...a, ...(note === undefined ? {} : { note }) }))),
    },
  };
}

function plugin(directory: string, now?: () => number) {
  const client = createQuotaClient({ directory, now });
  const make = (provider: "claude" | "codex" | "openai-api", label: string) =>
    createUsageSource({ client, provider, label });
  return { claude: make("claude", "Claude"), codex: make("codex", "Codex"), api: make("openai-api", "OpenAI API") };
}

async function everything(sources: Record<string, UsageSourceRegistration>) {
  const out = [];
  for (const source of Object.values(sources)) {
    const accounts = await source.discover(GLOBAL);
    out.push({ accounts, reports: await Promise.all(accounts.map((a) => source.fetch(a.input))) });
  }
  return JSON.stringify(out);
}

function available(report: UsageReport) {
  assert.equal(report.status, "available");
  return report as Extract<UsageReport, { status: "available" }>;
}
/** 화면에 나오는 이름과 값. */
async function shown(t: TestContext, fields: Partial<typeof FULL>) {
  const { directory } = await mock(t, json(body(fields)));
  const report = available(await plugin(directory).api.fetch({}));
  assert.deepEqual(report.windows, []);
  assert.ok((report.balances ?? []).every((b) => !("limit" in b)), "한도를 만들지 않는다");
  return {
    balances: (report.balances ?? []).map((b) => [b.label, b.used ?? null, b.remaining ?? null]),
    details: Object.fromEntries((report.details ?? []).map((d) => [d.label, d.value])),
  };
}

test("API 키는 구독과 다른 소스에 놓고 구독 카드에 섞지 않는다", async (t) => {
  const { directory, requests } = await mock(t, json(body(FULL)));
  const { claude, codex, api } = plugin(directory);
  assert.deepEqual([claude.id, codex.id, api.id], ["quota-view-claude", "quota-view-codex", "quota-view-codex-api"]);
  assert.doesNotMatch(JSON.stringify(await codex.fetch({})), /codex-09|비용/);
  assert.deepEqual(await api.discover(GLOBAL), CARD);
  assert.deepEqual(await api.discover({ kind: "session", provider: "codex", env: {} }), []);
  assert.equal(requests.length, 1);
  const labels = [api, codex, claude].map((s) => s.label);
  for (const locale of ["ko", "en"])
    assert.deepEqual(labels.toSorted((a, b) => a.localeCompare(b, locale)), ["Quota View · Claude", "Quota View · Codex", "Quota View · OpenAI API"]);
});

test("비용과 잔액만 간단히 보여주고 메모는 이름으로 쓴다", async (t) => {
  const { directory } = await mock(t, json(body(FULL)));
  assert.deepEqual(await plugin(directory).api.fetch({}), {
    status: "available",
    windows: [],
    balances: [
      { id: "codex-09.month-cost", label: "메모-가 · 이번 달 비용 (12월)", shortLabel: "메모-가", used: 3.5, unit: "usd" },
      { id: "codex-09.org-balance", label: "메모-가 · 조직 잔액 (12/27 09:05 직접 입력)", shortLabel: "잔액", remaining: 45.25, unit: "usd" },
    ],
    details: [],
  });
});

test("키가 여러 개여도 비용을 더하지 않고, 같은 조직 잔액은 키 이름을 나란히 적어 한 번만 보여준다", async (t) => {
  const base = body(FULL);
  const key = base.accounts.find((a) => a.type === "api_key");
  if (key) key.label = "OpenAI API 01";
  const other = { usd: 45.25, recordedAt: "2026-12-27T00:06:00.000Z" };
  base.accounts.push(
    { ...key, id: "codex-08", label: "OpenAI API 02", note: null } as never,
    { ...key, id: "codex-10", label: "OpenAI API 03", note: null, apiUsage: null, apiBalance: other } as never,
  );
  const { directory } = await mock(t, json({ ...base, accounts: named(base.accounts) }));
  const report = available(await plugin(directory).api.fetch({}));
  assert.deepEqual(report.balances?.map((b) => [b.id, b.label, b.used ?? b.remaining]), [
    ["codex-09.month-cost", "메모-가 · 이번 달 비용 (12월)", 3.5],
    ["codex-08.month-cost", "02 · 이번 달 비용 (12월)", 3.5],
    ["codex-08.org-balance", "메모-가, 02 · 조직 잔액 (12/27 09:05 직접 입력)", 45.25],
    ["codex-10.org-balance", "03 · 조직 잔액 (12/27 09:06 직접 입력)", 45.25],
  ]);
  assert.deepEqual(report.details?.map((d) => [d.label, d.value]), [["03 · 이번 달 비용", "확인 불가"]]);
});

test("권한 16가지 조합에서 허용한 항목만 나오고 나머지는 흔적이 없다. 최근 요청은 항상 적지 않는다", async (t) => {
  const marks: Record<keyof typeof FULL, RegExp> = {
    apiUsage: /비용|month-cost/,
    apiBalance: /잔액|45\.25/,
    note: /메모/,
    lastUsedAt: /$^/,
  };
  const keys = Object.keys(FULL) as (keyof typeof FULL)[];
  for (let mask = 0; mask < 16; mask++) {
    const allowed = keys.filter((_, i) => mask & (1 << i));
    const { directory } = await mock(t, json(body(Object.fromEntries(allowed.map((k) => [k, FULL[k]])))));
    const text = await everything(plugin(directory));
    for (const key of keys) assert.equal(marks[key].test(text), allowed.includes(key) && key !== "lastUsedAt", `${allowed.join("+") || "없음"}: ${key}`);
    assert.doesNotMatch(text, /권한|허용|최근 요청|이미지|오늘/);
  }
});

test("비용과 잔액이 없는 API 키는 카드도 만들지 않는다", async (t) => {
  for (const fields of [{}, { apiBalance: null }, { note: "메모-가", lastUsedAt: null }]) {
    const { directory } = await mock(t, json(body(fields)));
    assert.deepEqual(await plugin(directory).api.discover(GLOBAL), []);
  }
});

test("비용이 없는 API 유형은 메모가 있어도 어느 화면에도 나오지 않고 구독에 섞이지 않는다", async (t) => {
  // OpenAI API만 비용을 받는다. 나머지는 이름, 0달러, 빈 비용 칸 어느 것도 만들지 않는다.
  const { directory } = await mock(t, json(body(FULL)));
  const text = (await everything(plugin(directory))) + JSON.stringify(await readOverview(createQuotaClient({ directory })));
  assert.match(text, /OpenAI API/);
  assert.doesNotMatch(text, /호환|Vertex|vertex|codex-11/);
  const only = details();
  only.accounts = only.accounts.filter((a) => a.type === "api_key" && a.provider !== "openai-api");
  const { directory: rest } = await mock(t, json({ ...only, disabledSubscriptions: { count: 0, accounts: [] } }));
  assert.deepEqual(JSON.parse(await everything(plugin(rest))).map((s: { accounts: unknown[] }) => s.accounts), [[], [], []]);
  assert.deepEqual((await readOverview(createQuotaClient({ directory: rest }))).providers, []);
});

test("오늘 비용이 늦으면 전일까지의 누계를 쓰고 0으로 적지 않는다", async (t) => {
  const { balances, details } = await shown(t, { apiUsage: usage({
    today: period({ images: 2, requests: 1, usd: null, partial: true }),
    month: period({ usd: null, partial: true, reportedUsd: 7.25, costThrough: "2026-12-27" }),
  }) });
  assert.deepEqual(balances, [["OpenAI API · 이번 달 비용 (12/27까지)", 7.25, null]]);
  assert.deepEqual(details, {});
});

test("누락과 0을 구분한다", async (t) => {
  assert.deepEqual(await shown(t, { apiUsage: usage({ month: period({ usd: 0 }) }) }), { balances: [["OpenAI API · 이번 달 비용 (12월)", 0, null]], details: {} });
  for (const apiUsage of [null, usage({ month: period({ usd: null, partial: true }) })])
    assert.deepEqual(await shown(t, { apiUsage }), { balances: [], details: { "OpenAI API · 이번 달 비용": "확인 불가" } });
});

test("일부 누락, 음수, 소액", async (t) => {
  assert.deepEqual(await shown(t, { apiUsage: usage({ month: period({ usd: -1.5, partial: true }) }) }), {
    balances: [["OpenAI API · 이번 달 비용 (12월, 일부 누락)", -1.5, null]], details: {},
  });
  for (const [usd, text] of [[0.0042, "US$0.0042"], [0.00001, "US$0.0001 미만"]] as const)
    assert.deepEqual((await shown(t, { apiUsage: usage({ month: period({ usd }) }) })).details, { "OpenAI API · 이번 달 비용 (소액)": text });
});

test("달은 UTC로 적는다", async (t) => {
  const { balances } = await shown(t, { apiUsage: usage({ observedAt: "2026-12-31T23:30:00.000Z" }) });
  assert.equal(balances[0]?.[0], "OpenAI API · 이번 달 비용 (12월)");
});

test("권한에 따른 필드의 형식이 달라도 나머지는 그대로 보여준다", async (t) => {
  const broken = { apiUsage: { observedAt: "x", month: 1 }, apiBalance: { usd: "45" }, lastUsedAt: "어제" };
  assert.deepEqual(await shown(t, broken as never), {
    balances: [], details: { "OpenAI API · 이번 달 비용": "확인 불가" },
  });
  const { directory } = await mock(t, json(body(broken as never)));
  assert.equal(available(await plugin(directory).claude.fetch({})).windows.length, 4);
});

test("구독과 비활성 구독도 메모가 이름이고 같은 메모를 되풀이하지 않는다", async (t) => {
  const { directory } = await mock(t, json(body(FULL)));
  const { claude, codex } = plugin(directory);
  const card = available(await claude.fetch({}));
  assert.deepEqual(card.windows.map((w) => w.shortLabel), ["01 · 메모-가 5시간", "01 · 메모-가", "02 · 메모-가 5시간", "02 · 메모-가"]);
  assert.deepEqual(card.details, []);
  assert.deepEqual(available(await codex.fetch({})).details?.at(-1), { id: "disabled", label: "비활성: 메모-가 Team", value: "1개" });
});

const PRIVATE = /메모-가|45\.25|3\.5|잔액|비용/;

test("권한을 줄이면 이전 값이 캐시와 이후 오류에 남지 않는다", async (t) => {
  let clock = 1_000_000;
  const { directory, state } = await mock(t, json(body(FULL)));
  const sources = plugin(directory, () => clock);
  assert.match(await everything(sources), PRIVATE);
  state.handler = json(body({}));
  clock += 15_001;
  assert.doesNotMatch(await everything(sources), PRIVATE);
  state.handler = failure(500);
  clock += 15_001;
  assert.doesNotMatch(await everything(sources), PRIVATE);
});

test("범위에서 빠진 API 키의 카드를 따로 새로 고쳐도 이전 값을 지운다", async (t) => {
  let clock = 1_000_000;
  const { directory, state } = await mock(t, json(body(FULL)));
  const { api } = plugin(directory, () => clock);
  assert.match(JSON.stringify(await api.fetch({})), PRIVATE);
  state.handler = json({ ...details(), accounts: details().accounts.filter((a) => a.type !== "api_key") });
  clock += 15_001;
  assert.deepEqual(await api.fetch({}), { status: "available", windows: [], details: [{ id: "cleared", label: "상태", value: "표시할 계정 없음" }] });
  assert.deepEqual(await api.discover(GLOBAL), []);
});

test("토큰이 거부되면 이전 값을 버리고 같은 카드에 원인만 알린다", async (t) => {
  let clock = 1_000_000;
  const { directory, state, requests } = await mock(t, json(body(FULL)));
  const { codex, api } = plugin(directory, () => clock);
  await codex.discover(GLOBAL);
  state.handler = failure(401);
  clock += 15_001;
  for (const source of [api, codex]) {
    // error이면 Paseo가 이전 값을 계속 보여준다.
    const report = available(await source.fetch({}));
    assert.deepEqual([report.windows, report.balances, report.details?.[0]?.value], [[], undefined, "토큰이 거부됨"]);
  }
  assert.deepEqual(await codex.discover(GLOBAL), CARD);
  assert.deepEqual(await api.discover(GLOBAL), [], "API 키가 있었다는 사실도 남기지 않는다");
  assert.equal(requests.length, 2, "거부된 토큰을 다시 보내지 않는다");
  // 권한을 되돌리면 같은 창 id로 돌아와 핀이 유지된다.
  state.handler = json(body(FULL));
  clock += 5 * 60_000 + 1;
  assert.deepEqual(available(await codex.fetch({})).windows.map((w) => w.id), ["codex-02.weekly"]);
});

test("다른 토큰으로 바꾼 뒤 실패하면 이전 토큰의 목록을 쓰지 않는다", async (t) => {
  const { directory, state } = await mock(t, json(body(FULL)));
  const { codex, api } = plugin(directory);
  await codex.discover(GLOBAL);
  await writeFile(join(directory, "token"), `qv_${"x".repeat(43)}`);
  state.handler = failure(500);
  assert.deepEqual(await codex.discover(GLOBAL), CARD);
  assert.match(JSON.stringify(await codex.fetch({})), /"status":"error"/);
  assert.deepEqual(await api.discover(GLOBAL), []);
});
