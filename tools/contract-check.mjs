// 로컬 Quota View의 실제 서버 코드를 임시 데이터로 띄우고 플러그인이 권한별 응답을 바르게 읽는지 확인한다.
// 사용: node tools/contract-check.mjs <Quota View 저장소 폴더>
// Quota View 폴더는 읽기만 한다. 설치된 서비스, 실제 토큰, CPA에는 접속하지 않는다.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createQuotaClient } from '../server/client.ts';
import { DetailsSchema } from '../server/details.ts';
import { readOverview } from '../server/overview.ts';
import { createUsageSource } from '../server/source.ts';

const root = process.argv[2];
if (!root) { console.error('사용: node tools/contract-check.mjs <Quota View 저장소 폴더>'); process.exit(2); }
const load = (file) => import(pathToFileURL(path.resolve(root, file)).href);
const { digestOf, start } = await load('test/helpers.mjs');
const { saveNote } = await load('src/account-notes.mjs');

const cleanup = [];
const dir = mkdtempSync(path.join(os.tmpdir(), 'qv-contract-'));
try {
  // 월말과 자정에 따라 결과가 달라지지 않게 서버 시계를 고정한다.
  const now = Date.UTC(2026, 11, 20, 5, 0), at = (min) => new Date(now + min * 60_000).toISOString();
  const collectorPath = path.join(dir, 'quota.json'), usagePath = path.join(dir, 'usage.json');
  let clock = now - 5 * 60_000; // 아래의 첫 조회만 5분 앞. 서버가 그 결과를 다시 쓰지 않게 한다.
  const flags = { showApi: 1, showNotes: 2, activity: 4 };
  const name = (mask) => `V${mask}`;
  const server = await start({ after: (f) => cleanup.push(f) }, {
    state: null, clock: () => clock, limits: { requests: 1000 }, settings: { collectorPath, usagePath },
    viewers: (make) => Object.fromEntries(Array.from({ length: 8 }, (_, mask) => [name(mask), make(name(mask),
      Object.fromEntries(Object.entries(flags).map(([key, bit]) => [key, key === 'activity' ? ((mask & bit) !== 0 ? 'all' : 'off') : (mask & bit) !== 0])))])),
  });
  const digest = (id) => digestOf(id);
  const win = (kind, used, reset, over = {}) => ({ kind, used_percent: used, resets_at: at(reset), observed_at: at(-2), ...over });
  const sub = (id, plan, over = {}) => ({ provider: id.split('-')[0], digest: digest(id), plan, disabled: false, priority: 1, usedAt: at(-20),
    windows: [win('five_hour', 20, 100), win('weekly', 40, 5000)], ...over });
  const details = async () => (await fetch(`http://127.0.0.1:${server.port}/quota/api/details`, { headers: server.bearer(name(7)) })).json();
  // 유형을 구분하기 전부터 쓰던 설치에는 OpenAI API의 id가 codex-NN으로 남아 있다. 먼저 codex로 읽혀 그 별칭을 받게 한다.
  writeFileSync(collectorPath, JSON.stringify({ at: at(-6), apiKeysComplete: true, apiKeys: [], accounts: [sub('codex-key', 'pro')] }));
  assert.equal((await details()).accounts[0].id, 'codex-01');
  clock = now;
  writeFileSync(collectorPath, JSON.stringify({ at: at(-1), apiKeysComplete: true,
    accounts: [sub('claude-a', 'max_20x', { windows: [win('five_hour', 20, 100), win('weekly', 40, 5000), win('model_weekly', 100, 5000, { family: 'fable' })] }), sub('claude-b', 'pro', { priority: 9, windows: [win('five_hour', 30, 100), win('weekly', 50, 5000)] }),
      // 요청이 없어 2시간마다 확인하는 계정. 주간과 서버가 모르는 종류의 한도만 있다.
      sub('codex-a', 'pro', { idle: true, windows: [win('weekly', 40, 5000, { observed_at: at(-60) }), win('daily', 10, 700, { observed_at: at(-60) })] }), sub('codex-b', 'team', { disabled: true, windows: [] })],
    // CPA가 구분하는 유형. 비용은 openai에만 붙는다.
    apiKeys: [['codex', 'openai'], ['openai-compatibility', 'openai-compatible', 'Coralbricks'], ['claude', 'claude'], ['vertex', 'vertex'], ['meta', 'meta']]
      .map(([provider, kind, name]) => ({ provider, kind, name, digest: digest(`${provider}-key`), disabled: false })) }));
  const period = (over) => ({ images: 3, requests: 2, usd: 1.25, partial: false, ...over });
  const writeUsage = (rows, slot = {}) => writeFileSync(usagePath, JSON.stringify({ 1: { at: now / 1000 - 60, note: '관리자 키 메모',
    balance: { usd: 45.25, recordedAt: now / 1000 - 7200 }, rows: { [digest('codex-key')]: rows }, ...slot } }));
  writeUsage({ today: period({ usd: null, partial: true }), month: period({ usd: null, partial: true, reportedUsd: 7.75, costThrough: '2026-12-19' }) });
  // 별칭 장부는 첫 조회 때 채워진다.
  const first = await details();
  const connections = first.accounts.filter((a) => a.type === 'api_key');
  assert.deepEqual(connections.map((a) => a.provider).sort(), ['claude-api', 'meta-api', 'openai-api', 'openai-compatible-api', 'vertex-api']);
  assert.ok(connections.every((a) => a.plan === null && a.planLabel === null && ('apiUsage' in a) === (a.provider === 'openai-api')));
  const key = connections.find((a) => a.provider === 'openai-api').id;
  assert.equal(key, 'codex-01');
  for (const a of [...first.accounts, ...first.disabledSubscriptions.accounts]) saveNote(server.dataDir, a.id, '메모-가');

  const overviews = {};
  async function read(mask) {
    const home = path.join(dir, `home-${mask}-${Math.random()}`);
    mkdirSync(home);
    writeFileSync(path.join(home, 'config.json'), JSON.stringify({ url: `http://127.0.0.1:${server.port}/quota/api/details` }));
    writeFileSync(path.join(home, 'token'), server.tokens[name(mask)], { mode: 0o600 });
    const client = createQuotaClient({ directory: home }), out = {};
    for (const [provider, label] of [['claude', 'Claude'], ['codex', 'Codex'], ['openai-api', 'OpenAI API']]) {
      const source = createUsageSource({ client, provider, label });
      for (const account of await source.discover({ kind: 'global' })) out[source.id] = { report: await source.fetch(account.input) };
    }
    overviews[mask] = await readOverview(client);
    return out;
  }

  const expected = {
    showApi: /이번 달 비용 \(12\/19까지\)[^]*45\.25/, showNotes: /메모-가/,
  };
  for (let mask = 0; mask < 8; mask++) {
    const out = await read(mask), text = JSON.stringify(out), notes = (mask & flags.showNotes) !== 0;
    assert.doesNotMatch(text, /최근 요청|이미지|오늘/);
    assert.doesNotMatch(text + JSON.stringify(overviews[mask]), /호환|Coralbricks|Claude API|Vertex|Muse/, '비용이 없는 유형은 표시하지 않는다');
    for (const [key, bit] of Object.entries(flags)) if (expected[key]) assert.equal(expected[key].test(text), (mask & bit) !== 0, `${mask} ${key}\n${text}`);
    const all = overviews[mask], shown = JSON.stringify(all);
    if (!(mask & flags.showApi)) assert.doesNotMatch(text + shown, /비용|잔액|45\.25/);
    assert.doesNotMatch(text + shown, /관리자 키 메모/, '관리 화면에만 보이는 글은 오지 않는다');
    // 키의 메모는 두 권한이 모두 있을 때만 두 화면에 이름으로 나온다.
    const noted = (mask & flags.showApi) !== 0 && notes;
    assert.equal(/메모-가/.test(JSON.stringify(out['quota-view-codex-api'] ?? null)), noted);
    assert.equal(all.providers.some((p) => p.costs.some((c) => c.name === '메모-가')), noted);
    // 메모 권한이 있으면 메모가 이름이고, 같은 메모에는 서버가 번호를 붙인다. 비활성 목록과 API는 따로 센다.
    const off = notes ? '메모-가 Team' : '02 Team';
    assert.deepEqual(all.providers.filter((p) => p.id !== 'openai-api').map((p) => p.accounts.map((a) => a.name)), notes ? [['02 · 메모-가', '01 · 메모-가'], ['메모-가']] : [['02', '01'], ['01']]);
    assert.ok(text.includes(`비활성: ${off}`)); assert.deepEqual(all.providers.find((p) => p.id === 'codex').disabled, [off]);
    assert.doesNotMatch(text, /· 메모"/, '이름이 된 메모를 되풀이하지 않는다');
    for (const [key, pattern] of Object.entries(expected)) assert.equal(pattern.test(shown), (mask & flags[key]) !== 0, `모아 보기 ${mask} ${key}\n${shown}`);
    assert.deepEqual(all.providers.filter((p) => p.id !== 'openai-api').map((p) => p.accounts.map((a) => a.windows.map((w) => w.remainingPercent))), [[[70, 50], [80, 60, 0]], [[60, 90]]]);
    assert.deepEqual(all.providers.slice(0, 2).map((p) => p.accounts.map((a) => [a.status, a.checkedAt])), [[[null, null], [null, null]], [[null, at(-60)]]], '모델 한도를 다 써도 계정은 막히지 않고, 요청이 없는 계정은 확인한 시각을 적는다');
    assert.match(text, / · 모델 주간 \(Fable\)/); assert.match(shown, /"label":"Fable"/);
    assert.match(text, /주간 \([^)]+ 확인\)[^]*기타 한도 \([^)]+ 확인\)[^]*5시간","value":"제공하지 않음"/); assert.doesNotMatch(text, /오래된 값/);
    const windows = Object.entries(out).filter(([, a]) => a.report.windows.length).map(([id, a]) => [id, a.report.windows.map((w) => w.usedPct)]);
    assert.deepEqual(windows, [['quota-view-claude', [30, 50, 20, 40, 100]], ['quota-view-codex', [40, 10]]], '요금제가 낮아도 앞 순위 계정이 먼저다');
    assert.equal('quota-view-codex-api' in out, (mask & flags.showApi) !== 0, 'API 비용 권한이 없으면 API 키를 표시하지 않는다');
  }
  console.log('확인: 모델 한도, 모르는 종류의 한도, 제공하지 않는 한도, 2시간마다 확인하는 계정');
  console.log('확인: 권한 8가지 조합에서 허용한 항목만 표시하고 최근 요청은 표시하지 않으며 구독 값은 그대로. 모아 보기도 같음');

  const api = (out) => out['quota-view-codex-api'].report;
  assert.deepEqual(api(await read(7)).balances.map((b) => b.used ?? b.remaining), [7.75, 45.25]);
  writeUsage({ today: period({}), month: period({ usd: 9.5 }) }, { balance: null });
  assert.deepEqual(api(await read(1)).balances.map((b) => [b.id, b.used]), [[`${key}.month-cost`, 9.5]]);
  writeUsage({ today: period({}), month: period({}) }, { at: now / 1000 - 4000 });
  // 비용이 오래되어도 직접 적은 잔액은 남는다.
  assert.match(JSON.stringify(api(await read(1))), /"remaining":45\.25[^]*· 이번 달 비용","value":"확인 불가"/);
  console.log('확인: API 유형 5가지 중 OpenAI API만, 예전 id로도 Codex 구독과 섞이지 않게 표시');
  console.log('확인: 비용 집계 전, 집계 완료, 1시간 넘은 수집, 잔액 없음');

  // 30분 넘게 수집하지 못하면 이전 값과 멈춘 시각을 함께 보여준다.
  clock = now + 40 * 60_000;
  const stopped = await read(0);
  assert.equal((await details()).source.status, 'stale');
  assert.match(JSON.stringify(stopped['quota-view-claude']), /"label":"Quota View 수집","value":"[^"]+ 이후 멈춤"/);
  assert.equal(overviews[0].stopped.since, at(-1));
  assert.ok(overviews[0].providers.length > 0);
  console.log('확인: 수집이 멈추면 이전 값과 멈춘 시각을 표시');

  // 쓰지 않는 새 필드를 알 수 있게 응답에서 스키마가 모르는 이름을 적는다.
  const parsed = DetailsSchema.parse(first), unused = Object.keys(first.accounts[0]).filter((k) => !(k in parsed.accounts[0]));
  console.log(`참고: 플러그인이 쓰지 않는 계정 필드: ${unused.join(', ')}`);
} finally {
  for (const f of cleanup) await f();
  rmSync(dir, { recursive: true, force: true });
}
