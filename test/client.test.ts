import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { createQuotaClient } from "../server/client.ts";
import { details, failure, json, mock } from "./mock-server.ts";

function clock() {
  const state = { ms: Date.parse("2026-12-28T08:00:00.000Z") };
  return { now: () => state.ms, advance: (ms: number) => { state.ms += ms; } };
}

test("동시 호출과 잇단 호출이 요청 하나를 나눠 쓰고, 토큰은 헤더로만 보낸다", async (t) => {
  const { directory, requests } = await mock(t);
  const time = clock();
  const client = createQuotaClient({ directory, now: time.now });
  await Promise.all(Array.from({ length: 30 }, () => client.load()));
  await client.load();
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "/quota/api/details");
  assert.match(requests[0]?.authorization ?? "", /^Bearer qv_/);
  time.advance(15_001);
  await client.load();
  assert.equal(requests.length, 2);
});

test("거부된 토큰은 5분 동안 다시 보내지 않고, 토큰을 바꾸면 바로 보낸다", async (t) => {
  const server = await mock(t, failure(401));
  const time = clock();
  const client = createQuotaClient({ directory: server.directory, now: time.now });
  // 10분 동안 30초마다 갱신해도 서버의 인증 실패 한도 10회에 닿지 않아야 한다.
  for (let i = 0; i < 20; i++) {
    await assert.rejects(client.load(), /토큰이 거부됨/);
    time.advance(30_000);
  }
  assert.equal(server.requests.length, 2);

  server.state.handler = json(details());
  await writeFile(join(server.directory, "token"), "qv_replacement");
  await client.load();
  assert.equal(server.requests.at(-1)?.authorization, "Bearer qv_replacement");
});

test("429는 Retry-After까지 다시 요청하지 않는다", async (t) => {
  const { directory, requests } = await mock(t, failure(429, { "Retry-After": "120" }));
  const time = clock();
  const client = createQuotaClient({ directory, now: time.now });
  const expected = { message: "Quota View 요청 한도를 넘었습니다.", retryAt: time.now() + 120_000 };
  await assert.rejects(client.load(), expected);
  time.advance(119_000);
  await assert.rejects(client.load(), expected);
  assert.equal(requests.length, 1);
  time.advance(1_000);
  await assert.rejects(client.load());
  assert.equal(requests.length, 2);
});

test("Retry-After의 날짜, 누락, 해석 불가, 지나치게 큰 값을 처리한다", async (t) => {
  const cases: [string | null, number][] = [
    ["Mon, 28 Dec 2026 08:02:00 GMT", 120_000],
    [null, 60_000],
    ["soon", 60_000],
    ["99999999999999", 3_600_000],
  ];
  for (const [value, waitMs] of cases) {
    const { directory } = await mock(t, failure(429, value === null ? {} : { "Retry-After": value }));
    const time = clock();
    await assert.rejects(createQuotaClient({ directory, now: time.now }).load(), { retryAt: time.now() + waitMs });
  }
});

test("503은 데이터 0개가 아니라 오류다", async (t) => {
  const time = clock();
  const plain = await mock(t, json({ ...details(), accounts: [] }, 503));
  await assert.rejects(createQuotaClient({ directory: plain.directory, now: time.now }).load(), {
    message: /수집 데이터/, retryAt: undefined,
  });
  const timed = await mock(t, failure(503, { "Retry-After": "30" }));
  await assert.rejects(createQuotaClient({ directory: timed.directory, now: time.now }).load(), {
    message: /수집 데이터/, retryAt: time.now() + 30_000,
  });
});

test("응답이 없거나 본문이 멈추면 시간 초과로 끝낸다", async (t) => {
  for (const handler of [
    () => {},
    (_req: unknown, res: import("node:http").ServerResponse) => { res.writeHead(200).write("{"); },
  ]) {
    const { directory } = await mock(t, handler);
    await assert.rejects(createQuotaClient({ directory, timeoutMs: 200 }).load(), /제시간에/);
  }
});

test("연결 실패를 알리고, 서버가 돌아오면 회복한다", async (t) => {
  const server = await mock(t);
  const time = clock();
  const client = createQuotaClient({ directory: server.directory, now: time.now });
  const back = await mock(t);
  await server.close();
  await assert.rejects(client.load(), /연결할 수 없습니다/);
  await writeFile(join(server.directory, "config.json"), JSON.stringify({ url: back.url }));
  assert.equal((await client.load()).accounts.length, details().accounts.length);
});

test("리다이렉트를 따라가지 않아 토큰이 다른 주소로 가지 않는다", async (t) => {
  const target = await mock(t);
  const { directory } = await mock(t, (_req, res) => { res.writeHead(302, { Location: target.url }).end(); });
  await assert.rejects(createQuotaClient({ directory }).load(), /HTTP 302/);
  assert.equal(target.requests.length, 0);
});

test("JSON이 아니거나 규격이 다른 응답을 구분한다", async (t) => {
  const html = await mock(t, (_req, res) => { res.end("<html>"); });
  await assert.rejects(createQuotaClient({ directory: html.directory }).load(), /JSON이 아닙니다/);
  const newer = await mock(t, json({ ...details(), version: 2 }));
  await assert.rejects(createQuotaClient({ directory: newer.directory }).load(), /형식이/);
});
