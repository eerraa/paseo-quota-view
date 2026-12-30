import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export const TOKEN = `qv_${"SecretTokenForTests".padEnd(43, "x")}`;

type Named = { provider?: string; label: string; note?: string | null };
/** 서버가 name을 정하는 규칙. 메모가 이름이고, 같은 공급자에서 겹치면 번호를 앞에 붙인다. 실제 서버와는 contract-check.mjs가 대조한다. */
export function named<T extends Named>(accounts: T[]): (T & { name: string })[] {
  const key = (a: Named) => `${a.provider} ${a.note || a.label}`;
  return accounts.map((a) => {
    const same = accounts.filter((b) => key(b) === key(a)).length > 1;
    return { ...a, name: !a.note ? a.label : same ? `${a.label.split(" ").at(-1)} · ${a.note}` : a.note };
  });
}

export type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/** GET /quota/api/details 형식. 메모, 최근 사용, API 비용과 잔액 권한이 없는 토큰의 응답이다. */
export function details() {
  const window = (over: object) => ({
    id: "weekly", kind: "weekly", label: "주간", state: "fresh",
    usedPercent: 17, remainingPercent: 83,
    resetsAt: "2027-01-04T07:00:00.000Z", observedAt: "2026-12-28T07:45:00.000Z",
    ...over,
  });
  const fiveHour = { id: "five_hour", kind: "five_hour", label: "5시간" };
  const none = { usedPercent: null, remainingPercent: null };
  const account = (id: string, label: string, planLabel: string | null, windows: object[], over: object = {}) => ({
    id, name: label, label, provider: id.split("-")[0], providerLabel: "", plan: "x", planLabel, type: "subscription",
    availability: { status: "available", until: null }, lastObservedAt: null, windows, usageOrder: null as { rank: number } | null, ...over,
  });
  const api = { type: "api_key", plan: null, availability: { status: "not_applicable", until: null } };
  return {
    version: 1,
    metric: "provider_subscription_quota",
    generatedAt: "2026-12-28T07:50:00.000Z",
    viewer: { name: "Work-Mac" },
    source: { status: "ok", updatedAt: "2026-12-28T07:49:58.000Z", ageSeconds: 2 },
    thresholds: { freshMinutes: 30, pendingMinutes: 15, sourceStaleMinutes: 30 },
    providers: [],
    accounts: [
      account("claude-03", "Claude 01", "Ultra", [
        window({ ...fiveHour, usedPercent: 42.5, remainingPercent: 57.5, resetsAt: "2026-12-28T10:00:00.000Z" }),
        window({}),
      ]),
      account("claude-01", "Claude 02", "Max", [
        window({ ...fiveHour, usedPercent: 0, remainingPercent: 100, resetsAt: null }),
        window({ state: "stale", observedAt: "2026-12-28T00:05:00.000Z" }),
      ]),
      account("codex-07", "Codex 01", "Pro 200", [
        window({ ...fiveHour, ...none, state: "expired" }),
        window({ ...none, state: "pending" }),
        window({ ...none, id: "monthly", kind: "monthly", label: "월간", state: "missing", resetsAt: null, observedAt: null }),
      ], { availability: { status: "auth_error", until: null } }),
      account("codex-02", "Codex 02", null, [window({ usedPercent: 100, remainingPercent: 0 })], {
        availability: { status: "exhausted", until: "2027-01-04T07:00:00.000Z" },
      }),
      // API 연결의 공급자는 유형이고 요금제가 없다. 예전 연결의 id는 codex-NN으로 남아 있다.
      account("codex-09", "OpenAI API", null, [], { ...api, provider: "openai-api" }),
      account("codex-11", "OpenAI 호환 API", null, [], { ...api, provider: "openai-compatible-api" }),
      account("vertex-api-01", "Vertex API", null, [], { ...api, provider: "vertex-api" }),
    ],
    disabledSubscriptions: {
      count: 1,
      accounts: [{ id: "codex-05", name: "Codex 04", label: "Codex 04", provider: "codex", providerLabel: "Codex", plan: "team", planLabel: "Team" }],
    },
  };
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Handler => (_req, res) => {
  res.writeHead(status, { "Content-Type": "application/json", ...headers }).end(JSON.stringify(body));
};
/** 서버가 토큰을 되돌려 보내는 최악의 경우까지 막는지 보려고 본문에 토큰을 넣는다. */
export const failure = (status: number, headers: Record<string, string> = {}) =>
  json({ error: { code: "x", message: `echo ${TOKEN}` } }, status, headers);

export async function mock(t: TestContext, handler: Handler = json(details())) {
  const requests: { url: string; authorization: string | undefined }[] = [];
  const state = { handler };
  const server = createServer((req, res) => {
    requests.push({ url: req.url ?? "", authorization: req.headers.authorization });
    state.handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  t.after(close);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/quota/api/details`;
  return { url, requests, state, close, directory: await directory(t, { config: { url }, token: TOKEN }) };
}

export async function directory(t: TestContext, files: { config?: unknown; token?: string }) {
  const path = await mkdtemp(join(tmpdir(), "quota-view-paseo-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  if (files.config !== undefined)
    await writeFile(join(path, "config.json"), typeof files.config === "string" ? files.config : JSON.stringify(files.config));
  if (files.token !== undefined) {
    await writeFile(join(path, "token"), files.token);
    await chmod(join(path, "token"), 0o600);
  }
  return path;
}
