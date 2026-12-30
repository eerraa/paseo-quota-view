import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { UsageReport } from "@getpaseo/plugin/server/usage";
import { createQuotaClient } from "../server/client.ts";
import { readOverview } from "../server/overview.ts";
import { createUsageSource } from "../server/source.ts";
import { TOKEN, details, directory, failure, json, mock, type Handler } from "./mock-server.ts";

process.env.TZ = "Asia/Seoul";
const GLOBAL = { kind: "global" } as const;

function sources(path: string, timeoutMs?: number) {
  const client = createQuotaClient({ directory: path, timeoutMs });
  return {
    claude: createUsageSource({ client, provider: "claude", label: "Claude" }),
    codex: createUsageSource({ client, provider: "codex", label: "Codex" }),
    openaiApi: createUsageSource({ client, provider: "openai-api", label: "OpenAI API" }),
  };
}

function available(report: UsageReport) {
  assert.equal(report.status, "available");
  return report as Extract<UsageReport, { status: "available" }>;
}

const CARD = [{ key: "all", input: {} }];

/** 화면에 나오는 줄. */
async function rows(source: { fetch(input: unknown): Promise<UsageReport> }) {
  const report = available(await source.fetch({}));
  return { windows: report.windows.map((w) => [w.label, w.usedPct]), details: (report.details ?? []).map((d) => [d.label, d.value]), report };
}

test("공급자마다 카드 하나에 계정을 모으고 요청은 한 번만 한다", async (t) => {
  const { directory, requests } = await mock(t);
  const { claude, codex, openaiApi } = sources(directory);
  assert.deepEqual(await claude.discover(GLOBAL), CARD);
  assert.deepEqual(await codex.discover(GLOBAL), CARD);
  assert.deepEqual(await openaiApi.discover(GLOBAL), [], "비용이나 잔액이 없는 API 키는 카드를 만들지 않는다");
  assert.deepEqual((await rows(claude)).windows, [
    ["🟧 01 · Ultra · 5시간", 42.5], ["\u2003 01 · 주간", 17],
    ["🟧 02 · Max · 5시간 (사용 전)", 0], ["\u2003 02 · 주간 (오래된 값, 12/28 09:05)", 17],
  ]);
  assert.equal(requests.length, 1);
});

test("앞 순위부터 놓고, 순위가 같거나 없으면 API 순서를 지킨다", async (t) => {
  const order = async (ranks: Record<string, number | null>) => {
    const body = details();
    const [first] = body.accounts;
    if (!first) throw new Error("계정 없음");
    body.accounts = Object.entries(ranks).map(([id, rank], i) => ({
      ...first, id, name: `Claude 0${i + 1}`, label: `Claude 0${i + 1}`, usageOrder: rank === null ? null : { rank }, windows: first.windows.slice(1),
    }));
    const { directory } = await mock(t, json(body));
    return available(await sources(directory).claude.fetch({})).windows.map((w) => w.id);
  };
  assert.deepEqual(await order({ a: 2, b: 1, c: 2, d: 1 }), ["b.weekly", "d.weekly", "a.weekly", "c.weekly"]);
  assert.deepEqual(await order({ a: null, b: 1, c: null }), ["b.weekly", "a.weekly", "c.weekly"]);
  assert.deepEqual(await order({ a: null, b: null }), ["a.weekly", "b.weekly"]);
});

test("고정한 값은 계정마다 다르고 이름이 붙는다. 기본 고정은 맨 앞 계정의 주간 하나다", async (t) => {
  const { directory } = await mock(t);
  const { report } = await rows(sources(directory).claude);
  assert.deepEqual(report.windows.map((w) => [w.id, w.shortLabel, w.summary ?? false]), [
    ["claude-03.five_hour", "01 5시간", false], ["claude-03.weekly", "01", true],
    ["claude-01.five_hour", "02 5시간", false], ["claude-01.weekly", "02", false],
  ]);
});

test("이름은 서버의 name이고 자동 이름만 줄인다. 서버가 구분하지 않은 것만 따로 구분한다", async (t) => {
  /** 계정마다 [name, label]. label만 적으면 메모가 없는 계정이다. */
  const shown = async (...accounts: (string | [string, string])[]) => {
    const body = details();
    body.accounts.filter((a) => a.provider === "claude").forEach((a, i) => {
      const it = accounts[i] ?? "";
      [a.name, a.label] = typeof it === "string" ? [it, it] : it;
    });
    const { directory } = await mock(t, json(body));
    const card = available(await sources(directory).claude.fetch({})).windows.filter((w) => w.id.endsWith("weekly")).map((w) => w.shortLabel);
    const overview = (await readOverview(createQuotaClient({ directory }))).providers[0]?.accounts.map((a) => a.name);
    return { card, overview };
  };
  const both = (...expected: string[]) => ({ card: expected, overview: expected });
  assert.deepEqual(await shown(["개발용", "Claude 01"], "Claude 02"), both("개발용", "02"));
  assert.deepEqual(await shown(["01 · 개발용", "Claude 01"], ["02 · 개발용", "Claude 02"]), both("01 · 개발용", "02 · 개발용"), "서버가 붙인 번호를 다시 붙이지 않는다");
  assert.deepEqual(await shown(["Claude 팀", "Claude 01"], "Claude 02"), both("Claude 팀", "02"), "메모는 줄이지 않는다");
  assert.deepEqual(await shown("Claude 01", ["01", "Claude 02"]), both("Claude 01", "01"), "줄인 번호가 메모와 같으면 줄이지 않는다");
  assert.deepEqual(await shown("회사", "회사"), both("회사 (claude-03)", "회사 (claude-01)"), "labels 설정으로 붙인 같은 이름");
  // 긴 이름은 카드에서만 줄인다. 앞부분이 같으면 id로 구분한다.
  const [long, other] = ["가".repeat(39) + "1", "가".repeat(39) + "2"];
  assert.deepEqual(await shown([long, "Claude 01"], ["someone.long.name@example.com", "Claude 02"]), {
    card: [`${"가".repeat(12)}…`, "someone.long.name@exampl…"], overview: [long, "someone.long.name@example.com"],
  });
  assert.deepEqual(await shown([long, "Claude 01"], [other, "Claude 02"]), {
    card: [`${"가".repeat(12)}… (claude-03)`, `${"가".repeat(12)}… (claude-01)`], overview: [long, other],
  });
});

test("name이 없는 옛 응답은 이름을 만들지 않고 형식이 다르다고 알린다", async (t) => {
  const body = details();
  const { directory } = await mock(t, json({ ...body, accounts: body.accounts.map(({ name: _, ...a }) => a) }));
  assert.match(JSON.stringify(await sources(directory).claude.fetch({})), /응답 형식이 이 플러그인과 맞지 않습니다/);
});

test("비활성 구독은 응답에 있을 때만 그 공급자 카드에 한 줄로 적는다", async (t) => {
  const { directory, state } = await mock(t);
  assert.doesNotMatch(JSON.stringify(await rows(sources(directory).claude)), /비활성/, "Claude에는 비활성 구독이 없다");
  assert.deepEqual((await rows(sources(directory).codex)).details.at(-1), ["비활성: 04 Team", "1개"]);

  // 활성 구독이 없어도 비활성 구독만으로 카드가 남는다.
  state.handler = json({ ...details(), accounts: [] });
  const only = sources(directory);
  assert.deepEqual([await only.claude.discover(GLOBAL), await only.codex.discover(GLOBAL)], [[], CARD]);

  // 필드가 없어도 나머지는 그대로다.
  const { disabledSubscriptions: _, ...hidden } = details();
  state.handler = json(hidden);
  assert.doesNotMatch(JSON.stringify(await rows(sources(directory).codex)), /비활성/);
});

test("에이전트 세션에는 계정을 추측해 돌려주지 않는다", async (t) => {
  const { directory, requests } = await mock(t);
  assert.deepEqual(await sources(directory).claude.discover({ kind: "session", provider: "claude", env: {} }), []);
  assert.equal(requests.length, 0);
});

test("정상 값", async (t) => {
  const body = details();
  body.accounts = body.accounts.slice(0, 1);
  const { directory } = await mock(t, json(body));
  assert.deepEqual(await sources(directory).claude.fetch({}), {
    status: "available",
    observedAt: "2026-12-28T07:45:00.000Z",
    windows: [
      { id: "claude-03.five_hour", label: "🟧 01 · Ultra · 5시간", shortLabel: "01 5시간", usedPct: 42.5, remainingPct: 57.5, resetsAt: "2026-12-28T10:00:00.000Z", durationSeconds: 18000 },
      { id: "claude-03.weekly", label: "\u2003 01 · 주간", shortLabel: "01", summary: true, usedPct: 17, remainingPct: 83, resetsAt: "2027-01-04T07:00:00.000Z", durationSeconds: 604800 },
    ],
    details: [],
  });
});

test("가장 최근 관측과 5분 넘게 차이 나는 계정은 소진 시점을 예측하지 않게 한다", async (t) => {
  const { directory } = await mock(t);
  const { report } = await rows(sources(directory).claude);
  assert.equal(report.observedAt, "2026-12-28T07:45:00.000Z");
  assert.deepEqual(report.windows.map((w) => [w.id, w.durationSeconds]), [
    ["claude-03.five_hour", 18000], ["claude-03.weekly", 604800], ["claude-01.five_hour", 18000], ["claude-01.weekly", undefined],
  ]);
});

test("값이 없는 창은 숫자를 만들지 않고 계정마다 이유를 적는다", async (t) => {
  const body = details();
  body.accounts = body.accounts.filter((a) => a.id === "codex-07");
  const { directory, state } = await mock(t, json(body));
  const { windows, details: shown, report } = await rows(sources(directory).codex);
  assert.deepEqual(windows, []);
  assert.equal(report.observedAt, undefined);
  assert.deepEqual(shown, [
    ["01 · Pro 200 · 상태", "재로그인 필요"],
    ["01 · Pro 200 · 5시간", "만료된 값"],
    ["01 · Pro 200 · 주간", "갱신 대기"],
    ["01 · Pro 200 · 월간", "확인 불가"],
    ["비활성: 04 Team", "1개"],
  ]);

  // 이유가 같은 창은 한 줄로 합치고, 창이 하나도 없는 계정도 남긴다.
  const [account] = body.accounts;
  account?.windows.forEach((w) => { Object.assign(w, { state: "missing" }); });
  state.handler = json({ ...body, accounts: [account, { ...account, id: "codex-08", name: "Codex 02", label: "Codex 02", availability: { status: "unknown", until: null }, windows: [] }] });
  assert.deepEqual((await rows(sources(directory).codex)).details.slice(1, 3), [
    ["01 · Pro 200 · 5시간, 주간, 월간", "확인 불가"], ["02 · Pro 200", "확인 불가"],
  ]);

  // 값을 받은 적이 있는 계정이면 그 구독에 없는 한도다. 로그인이 풀렸으면 알 수 없다.
  const seen = { ...account, lastObservedAt: "2026-12-28T07:45:00.000Z" };
  state.handler = json({ ...body, accounts: [seen, { ...seen, id: "codex-08", name: "Codex 02", label: "Codex 02", availability: { status: "available", until: null } }] });
  assert.deepEqual((await rows(sources(directory).codex)).details.slice(1, 3), [
    ["01 · Pro 200 · 5시간, 주간, 월간", "확인 불가"], ["02 · Pro 200 · 5시간, 주간, 월간", "제공하지 않음"],
  ]);
});

/** 첫 계정의 창을 바꾼 응답. */
function withWindows(...windows: object[]) {
  const body = details();
  const [first] = body.accounts;
  if (!first) throw new Error("계정 없음");
  const base = first.windows[1];
  return { ...body, accounts: [{ ...first, windows: windows.map((w) => ({ ...base, ...w })) }] };
}

test("오래되었는지는 서버의 판정을 따르고, 30분이 지난 정상 값에는 확인한 시각만 적는다", async (t) => {
  const observedAt = "2026-12-28T06:30:00.000Z"; // 응답을 만들기 80분 전
  const body = withWindows({ observedAt }, { id: "monthly", kind: "monthly", label: "월간", state: "stale", observedAt });
  const { directory, state } = await mock(t, json(body));
  assert.deepEqual((await rows(sources(directory).claude)).windows, [
    ["🟧 01 · Ultra · 주간 (12/28 15:30 확인)", 17], ["\u2003 01 · 월간 (오래된 값, 12/28 15:30)", 17],
  ]);
  // 기준을 모르면 직접 정하지 않는다.
  state.handler = json({ ...body, thresholds: undefined });
  assert.equal((await rows(sources(directory).claude)).windows[0]?.[0], "🟧 01 · Ultra · 주간");
});

test("모델별 한도, 월간, 모르는 종류의 창도 표시하고 길이는 아는 것만 적는다", async (t) => {
  const { directory } = await mock(t, json(withWindows(
    { id: "monthly", kind: "monthly", label: "월간", usedPercent: 0, resetsAt: null },
    { id: "model_five_hour_fable", kind: "model_five_hour", label: "모델 5시간 (Fable)" },
    { id: "model_weekly_fable", kind: "model_weekly", label: "모델 주간 (Fable)", usedPercent: 100 },
    { id: "daily", kind: "other", label: "기타 한도", usedPercent: 0, resetsAt: null },
    { id: "next", kind: "앞으로 생길 종류", label: "새 한도", state: "새 상태" },
  )));
  const { report } = await rows(sources(directory).claude);
  assert.deepEqual(report.windows.map((w) => [w.label, w.shortLabel, w.durationSeconds]), [
    ["🟧 01 · Ultra · 월간 (사용 전)", "01 월간", undefined],
    ["\u2003 01 · 모델 5시간 (Fable)", "01 Fable 5시간", 18000],
    ["\u2003 01 · 모델 주간 (Fable)", "01 Fable", 604800],
    ["\u2003 01 · 기타 한도", "01 기타 한도", undefined],
    ["\u2003 01 · 새 한도 (오래된 값, 12/28 16:45)", "01 새 한도", undefined],
  ]);
  assert.deepEqual(report.details, [], "모델 하나의 한도를 다 써도 계정이 막힌 것은 아니다");
});

test("잔여율을 소수 둘째 자리로 맞춘다", async (t) => {
  const body = details();
  Object.assign(body.accounts[0]?.windows[0] ?? {}, { usedPercent: 23.46 });
  const { directory } = await mock(t, json(body));
  const report = available(await sources(directory).claude.fetch({}));
  assert.equal(report.windows[0]?.remainingPct, 76.54);
});

test("한도 소진, 숨긴 요금제, 멈춘 수집을 표시한다", async (t) => {
  const { directory } = await mock(t, json({
    ...details(), source: { status: "stale", updatedAt: "2026-12-28T01:00:00.000Z" },
  }));
  const { windows, details: shown } = await rows(sources(directory).codex);
  assert.deepEqual(windows, [["🟣 02 · 한도 소진 · 주간", 100]]);
  assert.deepEqual(shown.slice(-3), [["02 · 상태", "한도 소진 (1/4 16:00까지)"], ["비활성: 04 Team", "1개"], ["Quota View 수집", "12/28 10:00 이후 멈춤"]]);
});

test("보여줄 계정이 없어지면 카드를 없애고 이전 값을 지운다", async (t) => {
  const { directory } = await mock(t, json({ ...details(), accounts: [], disabledSubscriptions: undefined }));
  const { claude } = sources(directory);
  assert.deepEqual(await claude.discover(GLOBAL), []);
  // unavailable이면 Paseo가 이전 목록을 계속 보여준다.
  assert.deepEqual(await claude.fetch({}), {
    status: "available", windows: [], details: [{ id: "cleared", label: "상태", value: "표시할 계정 없음" }],
  });
});

test("처음부터 실패하면 같은 카드가 원인을 보여주고, 회복하면 계정이 나온다", async (t) => {
  const { directory } = await mock(t);
  const token = join(directory, "token");
  const { readFile, writeFile } = await import("node:fs/promises");
  const saved = await readFile(token, "utf8");
  await rm(token);
  const { claude, openaiApi } = sources(directory);
  assert.deepEqual(await claude.discover(GLOBAL), CARD);
  assert.deepEqual(await openaiApi.discover(GLOBAL), [], "API 연결이 있는지 모르는 채로 카드를 만들지 않는다");
  assert.match(JSON.stringify(await claude.fetch({})), /"error".*토큰 파일이 없습니다/);
  await writeFile(token, saved, { mode: 0o600 });
  assert.equal(available(await claude.fetch({})).windows.length, 4);
});

test("한 번 받은 카드는 이후 실패해도 남는다", async (t) => {
  const { directory } = await mock(t);
  const { claude } = sources(directory);
  const before = await claude.discover(GLOBAL);
  await rm(join(directory, "token"));
  assert.deepEqual(await claude.discover(GLOBAL), before);
  assert.equal((await claude.fetch(before[0]?.input)).status, "error");
});

/** 어떤 실패에서도 Paseo로 나가는 값과 로그에 토큰이 없어야 한다. */
async function outputs(t: TestContext, path: string) {
  const logged: unknown[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const)
    t.mock.method(console, method, (...args: unknown[]) => logged.push(...args));
  const results = [];
  for (const source of Object.values(sources(path, 200))) {
    const accounts = await source.discover(GLOBAL);
    results.push(accounts, ...(await Promise.all(accounts.map((a) => source.fetch(a.input)))));
  }
  return { text: JSON.stringify(results), results, logged };
}

test("토큰이 결과, 오류 문구, 로그에 새지 않는다", async (t) => {
  const echo: Handler = (req, res) => { res.writeHead(200).end(`not json ${req.headers.authorization}`); };
  const handlers: Record<string, Handler> = {
    200: json({ ...details(), viewer: { name: TOKEN } }),
    400: failure(400), 401: failure(401), 421: failure(421), 500: failure(500), 502: failure(502),
    429: failure(429, { "Retry-After": "60" }), 503: failure(503),
    timeout: () => {},
    reset: (_req, res) => { res.destroy(); },
    echo,
    shape: json({ version: 1, accounts: TOKEN }),
  };
  for (const [name, handler] of Object.entries(handlers)) {
    await t.test(name, async (t) => {
      const { directory } = await mock(t, handler);
      const { text, logged } = await outputs(t, directory);
      assert.ok(!text.includes(TOKEN) && !text.includes(TOKEN.slice(3)));
      assert.deepEqual(logged, []);
      assert.equal(text.includes('"status":"error"'), name !== "200" && name !== "401");
      assert.equal(text.includes("토큰이 거부됨"), name === "401");
    });
  }
  await t.test("헤더에 넣을 수 없는 토큰", async (t) => {
    const path = await directory(t, { config: { url: "http://127.0.0.1:1/" }, token: `${TOKEN}\n${TOKEN}` });
    const { text, logged } = await outputs(t, path);
    assert.ok(!text.includes(TOKEN));
    assert.deepEqual(logged, []);
  });
});
