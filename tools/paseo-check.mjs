// 실제 Paseo 데몬에 플러그인을 설치하고 헤드리스 Edge로 사용량 화면을 확인한다. Windows 전용.
// 사용: node tools/paseo-check.mjs <@getpaseo/cli를 설치한 폴더> <캡처 폴더> [플러그인 소스]
// 소스를 생략하면 임시 Git 저장소에 공개된 버전(origin/main)을 넣어 설치한 뒤 이 폴더의 내용으로 업데이트한다. github:eerraa/paseo-quota-view처럼 적으면 공개본을 받아 확인한다.
// 홈, 설정, 환경 변수를 모두 임시로 만들고 가짜 서버에만 연결한다. 이 PC의 Paseo와 로그인 정보는 쓰지 않는다.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [cliArg, outArg = 'artifacts', source] = process.argv.slice(2);
if (!cliArg) { console.error('사용: node tools/paseo-check.mjs <@getpaseo/cli를 설치한 폴더> <캡처 폴더> [플러그인 소스]'); process.exit(2); }
const repo = path.join(import.meta.dirname, '..');
const out = path.resolve(outArg); mkdirSync(out, { recursive: true });
const pkg = path.resolve(cliArg, 'node_modules/@getpaseo/cli');
const { bin, version } = JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8'));
const cli = path.join(pkg, typeof bin === 'string' ? bin : bin.paseo);
const nap = (ms) => new Promise((r) => { setTimeout(r, ms); });
const freePort = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const ok = (text) => console.log(`확인: ${text}`);

// --- 가짜 Quota View -------------------------------------------------------
const token = `qv_${randomBytes(32).toString('base64url')}`;
const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
const LABELS = { five_hour: '5시간', weekly: '주간', monthly: '월간', model_five_hour: '모델 5시간 (Fable)', model_weekly: '모델 주간 (Fable)', other: '기타 한도 (Daily)' };
const win = (kind, usedPercent, resetsIn, seen = -2) => ({
  id: kind, kind, label: LABELS[kind], state: usedPercent === null ? 'missing' : seen < -30 ? 'stale' : 'fresh',
  usedPercent, resetsAt: resetsIn === null ? null : at(resetsIn), observedAt: usedPercent === null ? null : at(seen),
});
const plan = (id, label, planLabel) => ({ id, name: label, label, provider: id.split('-')[0], planLabel });
const active = (id, label, planLabel, rank, windows, over = {}) => ({ ...plan(id, label, planLabel), type: 'subscription', availability: { status: 'available', until: null }, windows, usageOrder: { rank }, ...over });
/** 요청이 없어 2시간마다 확인하는 계정의 값. 30분이 지나도 fresh다. */
const idle = (...args) => ({ ...win(...args, -75), state: 'fresh' });
/** 자주 나오지 않는 종류의 한도. 좁은 칸에서도 이름이 잘리지 않아야 한다. */
const RARE = [win('monthly', 0, null), win('model_five_hour', 30, 100), win('other', 10, 700)];
/** 이름은 40자까지 온다. 권한과 관계없는 labels 설정의 이름으로도 올 수 있다. */
const LONG = '이름이 아주 길어서 한 줄에 다 들어가지 않는 계정은 뒤쪽이 잘려도 된다'.padEnd(40, '가');
const server = { extras: true, rare: false, revoked: false, requests: 0 };
const today = new Date().toISOString().slice(0, 10), yesterday = new Date(Date.parse(today) - 1).toISOString();
const utc = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const period = (images, requests, usd, over = {}) => ({ images, requests, usd, partial: usd === null, ...over });
const apiKey = (id, label, usage) => ({ ...plan(id, label, null), provider: 'openai-api', type: 'api_key', availability: { status: 'not_applicable', until: null }, windows: [], usage });
/** 비용을 받을 수 없는 유형. 어느 화면에도 나오지 않아야 한다. */
const costless = [['codex-10', 'OpenAI 호환 API', 'openai-compatible-api'], ['vertex-api-01', 'Vertex API', 'vertex-api']]
  .map(([id, label, provider]) => ({ ...apiKey(id, label), provider, usage: undefined }));
// 예전 연결의 id는 codex-NN으로 남아 있다.
const keys = [
  apiKey('codex-08', 'OpenAI API 01', { today: period(4, 3, 0.4215), month: period(128, 61, 18.37) }),
  // 오늘 비용이 아직 집계되지 않은 키
  apiKey('codex-09', 'OpenAI API 02', { today: period(0, 0, null), month: period(12, 9, null, { reportedUsd: 2.5, costThrough: yesterday.slice(0, 10) }) }),
];
/** 관리 화면의 권한을 모두 켠 응답과 모두 끈 응답. 서버처럼 권한이 없으면 필드를 넣지 않는다. */
const reply = () => {
  const seen = accounts.map((a, i) => ({ ...a, windows: i || !server.rare ? a.windows : [...a.windows, ...RARE], lastObservedAt: a.windows.map((w) => w.observedAt).filter(Boolean).sort().at(-1) ?? null }));
  const long = seen.map((a, i) => (server.rare && (i === 2 || i === 3) ? { ...a, name: `${i} ${LONG}`, label: `${i} ${LONG}` } : a));
  const subs = server.extras ? long.map((a, i) => ({ ...a, ...(i ? { note: null } : { name: '개인용', note: '개인용' }), lastUsedAt: i ? null : at(-9) })) : long;
  const apis = keys.map(({ usage, ...a }, i) => (server.extras ? { ...a, ...(i ? { note: null } : { name: '이미지 작업용', note: '이미지 작업용' }), lastUsedAt: null, apiUsage: { observedAt: at(-3), ...usage },
    apiBalance: { usd: 45.25, recordedAt: at(-1500) } } : a));
  return { version: 1, generatedAt: at(0), thresholds: { freshMinutes: 30 }, source: { status: 'ok', updatedAt: at(0) }, accounts: [...subs, ...apis, ...costless.map((a) => (server.extras ? { ...a, name: '서비스 이름', note: '서비스 이름', lastUsedAt: null } : a))],
    disabledSubscriptions: { count: disabled.length, accounts: disabled } };
};
const accounts = [ // id의 번호와 요금제 순서를 일부러 다르게 둔다.
  active('claude-03', 'Claude 01', 'Ultra', 1, [win('five_hour', 38, 160), win('weekly', 24, 6900), win('model_weekly', 85, 6900)]),
  active('claude-01', 'Claude 02', 'Max', 1, [win('five_hour', 0, null), win('weekly', 41, 5200, -190)]),
  active('claude-05', 'Claude 03', 'Max', 2, [win('five_hour', 100, 95, -1), win('weekly', 62, 4100, -1)], { availability: { status: 'exhausted', until: at(95) } }),
  active('claude-02', 'Claude 04', 'Pro', 2, [idle('five_hour', 0, null), idle('weekly', 9, 9200)]),
  active('claude-04', 'Claude 05', 'Pro', 2, [win('five_hour', null, null), win('weekly', null, null)], { availability: { status: 'auth_error', until: null } }),
  active('codex-04', 'Codex 01', 'Pro 200', 1, [win('five_hour', 12, 220), win('weekly', 17, 8000)]),
  active('codex-01', 'Codex 02', 'Team', 1, [win('five_hour', null, null), win('weekly', 55, 3600)]),
];
const disabled = [plan('claude-06', 'Claude 06', 'Pro'), plan('codex-02', 'Codex 03', 'Team'), plan('codex-03', 'Codex 04', 'Plus')];
const quota = http.createServer((req, res) => {
  server.requests++;
  const allowed = !server.revoked && req.headers.authorization === `Bearer ${token}`;
  res.writeHead(allowed ? 200 : 401, { 'Content-Type': 'application/json' }).end(JSON.stringify(allowed
    ? reply()
    : { error: { code: 'unauthorized', message: '' } }));
});
await new Promise((r) => { quota.listen(0, '127.0.0.1', r); });

// --- 격리된 Paseo ----------------------------------------------------------
const root = mkdtempSync(path.join(os.tmpdir(), 'paseo-check-'));
const home = path.join(root, 'home'), paseoHome = path.join(home, '.paseo'), config = path.join(home, '.config', 'quota-view-paseo'), plugin = path.join(root, 'plugin');
for (const d of [paseoHome, config, path.join(home, 'AppData/Roaming'), path.join(home, 'AppData/Local')]) mkdirSync(d, { recursive: true });
const git = (...args) => { const run = spawnSync('git', ['-C', plugin, '-c', 'user.name=check', '-c', 'user.email=check@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); return run.stdout; };
/** 사용자가 설치해 둔 공개 버전에서 시작한다. */
function published() {
  mkdirSync(plugin); git('init', '-q', '-b', 'main');
  const tar = path.join(root, 'old.tar');
  const run = spawnSync('git', ['-C', repo, 'archive', '-o', tar, 'origin/main']); assert.equal(run.status, 0, 'origin/main이 필요함');
  assert.equal(spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', tar, '-C', plugin]).status, 0);
  git('add', '-A'); git('commit', '-qm', 'old');
}
/** 공개 저장소는 커밋 하나만 남기므로 이력이 이어지지 않는 업데이트를 확인한다. */
function upgrade() {
  git('checkout', '-q', '--orphan', 'next');
  for (const f of readdirSync(plugin)) if (f !== '.git') rmSync(path.join(plugin, f), { recursive: true });
  cpSync(repo, plugin, { recursive: true, filter: (f) => !['node_modules', '.git', 'artifacts'].includes(path.basename(f)) });
  git('add', '-A'); git('commit', '-qm', 'new'); git('branch', '-M', 'main');
}
if (!source) published();
const port = await freePort();
writeFileSync(path.join(paseoHome, 'config.json'), JSON.stringify({
  version: 1, pluginsEnabled: true, daemon: { listen: `127.0.0.1:${port}`, relay: { enabled: false } },
  features: { dictation: { enabled: false }, voiceMode: { enabled: false }, webUi: { enabled: true } },
}));
const sys = process.env.SystemRoot;
const env = {
  SystemRoot: sys, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, PATH: [path.dirname(process.execPath), path.join(sys, 'System32'), 'C:/Program Files/Git/cmd'].join(';'),
  TEMP: root, TMP: root, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData/Roaming'), LOCALAPPDATA: path.join(home, 'AppData/Local'), PASEO_HOME: paseoHome,
};
let output = '';
const daemon = spawn(process.execPath, [cli, 'daemon', 'run', '--home', paseoHome], { env, cwd: root });
for (const s of [daemon.stdout, daemon.stderr]) s.on('data', (d) => { output += d; });
const paseo = (...args) => new Promise((yes, no) => {
  execFile(process.execPath, [cli, ...args], { env, cwd: root, timeout: 30_000, maxBuffer: 1e8 }, (e, stdout, stderr) => { output += stdout + stderr; e ? no(new Error(`paseo ${args.join(' ')}: ${stdout}${stderr}`)) : yes(stdout); });
});
const usage = async (...args) => {
  const data = JSON.parse(await paseo('usage', 'ls', '--json', ...args));
  return (Array.isArray(data) ? data : data.data ?? data.reports).filter((r) => r.sourceId.startsWith('quota-view-'));
};

let edge, cdp;
try {
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false)) break;
    assert.ok(i < 100, '데몬이 시작되지 않음'); await nap(300);
  }
  await paseo('plugin', 'install', source ?? `git:${pathToFileURL(plugin).href}`);
  assert.match(await paseo('plugin', 'ls'), /quota-view\s+running/);
  ok(`Paseo ${version}에 ${source ?? '공개된 버전'} 설치`);

  const settings = { url: `http://127.0.0.1:${quota.address().port}/quota/api/details` };
  const configure = () => { writeFileSync(path.join(config, 'config.json'), JSON.stringify(settings)); writeFileSync(path.join(config, 'token'), `${token}\n`); };
  if (!source) {
    const read = () => JSON.parse(readFileSync(path.join(plugin, 'package.json'), 'utf8')).version;
    const minor = (v) => Number(v.split('.')[1]);
    configure();
    const before = (await usage('--refresh')).map((r) => r.id), old = read();
    upgrade();
    await paseo('plugin', 'update', 'quota-view', '--yes');
    assert.match(await paseo('plugin', 'ls'), /quota-view\s+running/);
    const after = (await usage('--refresh')).map((r) => r.id);
    const lost = before.filter((id) => !after.includes(id));
    // 카드 구조는 0.x의 x를 올릴 때만 바꾼다.
    if (minor(read()) <= minor(old)) assert.deepEqual(lost, []);
    ok(`공개된 ${old}에서 ${read()}로 업데이트해도 설정이 그대로. 바뀐 카드 ID ${lost.length}개`);
    rmSync(path.join(config, 'config.json'));
    await paseo('plugin', 'reload', 'quota-view');
  }

  let reports = await usage('--refresh');
  assert.deepEqual(reports.map((r) => r.id), ['quota-view-claude:all', 'quota-view-codex:all']);
  assert.match(reports[0].report.error, /config\.json이 없습니다/);
  ok('설정 전에는 구독 카드가 원인을 알림');
  configure(); server.requests = 0;
  reports = await usage('--refresh');
  assert.ok(reports.every((r) => r.report.status === 'available'), JSON.stringify(reports.map((r) => r.report)));
  assert.equal(server.requests, 1);
  ok(`카드 ${reports.length}개를 요청 1회로 갱신`);

  // --- 화면 ----------------------------------------------------------------
  const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  const debug = await freePort();
  // 새 프로필이어도 Edge는 Windows 계정으로 로그인해 확장을 동기화하고 그 환영 페이지를 연다. 게스트로 열고 이 PC 밖으로는 접속하지 못하게 한다.
  const isolated = ['--guest', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'];
  edge = spawn(exe, ['--headless=new', ...isolated, `--remote-debugging-port=${debug}`, `--user-data-dir=${path.join(root, 'edge')}`, '--no-first-run', '--lang=ko', '--window-size=1000,1180', 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 60 && !page; i++) { page = await fetch(`http://127.0.0.1:${debug}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page'), () => undefined); if (!page) await nap(200); }
  assert.ok(page, '브라우저가 시작되지 않음');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const waits = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); waits.get(m.id)?.(m.result); waits.delete(m.id); };
  cdp = (method, params = {}) => new Promise((yes, no) => {
    const timer = setTimeout(() => no(new Error(`브라우저가 응답하지 않음: ${method}`)), 15_000);
    waits.set(++id, (result) => { clearTimeout(timer); yes(result); }); ws.send(JSON.stringify({ id, method, params }));
  });
  const js = async (expression) => (await cdp('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  const byId = (testId) => `document.querySelector('[data-testid="${testId}"]')`;
  const byText = (text) => `[...document.querySelectorAll('*')].find((e) => !e.children.length && e.textContent.trim() === '${text}')`;
  const tap = async (target) => {
    for (let i = 0; i < 60; i++) {
      const box = await js(`(() => { const r = ${target}?.getBoundingClientRect(); return r && r.width ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`);
      if (box) { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: box[0], y: box[1], button: 'left', clickCount: 1 }); await nap(900); return; }
      await nap(200);
    }
    await shot('failed');
    const labels = await js(`[...document.querySelectorAll('[aria-label],[data-testid]')].map((e) => e.dataset.testid ?? e.ariaLabel).join(' ')`);
    throw new Error(`화면에서 찾지 못함: ${target}\n${labels}`);
  };
  const cards = () => js(`[...document.querySelectorAll('[data-testid^="usage-report-quota-view"]')].map((e) => e.dataset.testid.replace('usage-report-quota-view-', ''))`);
  /** 첫 카드 위에서 마지막 카드 아래까지. 스크롤해야 보이는 부분도 포함한다. */
  const height = () => js(`(() => { const r = [...document.querySelectorAll('[data-testid^="usage-report-quota-view"]')].map((e) => e.getBoundingClientRect()); return Math.round(Math.max(...r.map((b) => b.bottom)) - Math.min(...r.map((b) => b.top))); })()`);
  const until = async (what, want) => { let got; for (let i = 0; i < 50; i++) { got = await cards(); if (JSON.stringify(got) === JSON.stringify(want)) return; await nap(200); } assert.deepEqual(got, want, what); };
  const shot = async (name, clip) => writeFileSync(path.join(out, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', clip ? { clip: { ...clip, scale: 1 } } : {})).data, 'base64'));

  await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  await tap(byText('설정 건너뛰기'));

  const escape = async () => { await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await nap(500); };
  /** 사용량 창이 떠 있으면 사이드바를 누를 수 없다. 창 바깥을 눌러 닫는다. */
  const closeUsage = async () => {
    for (let i = 0; i < 10 && (await cards()).length; i++) {
      if (i % 2) for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: 900, y: 1060, button: 'left', clickCount: 1 });
      await escape();
    }
    assert.deepEqual(await cards(), [], '사용량 창이 닫히지 않음');
  };
  /** 사이드바 아이콘으로 모아 보기를 열어 기다리는 문구가 나오면 캡처하고 닫는다. */
  const popover = async (want, name, item = 'document.querySelector(\'[aria-label="Quota View"]\')') => {
    await tap(item);
    let got; for (let i = 0; i < 40; i++) { got = await js(`${byId('quota-view-overview')}?.innerText`); if (got?.includes(want)) break; await nap(200); }
    assert.ok(got?.includes(want), `모아 보기에 ${want} 없음\n${got}`);
    const scroll = (end) => js(`[...${byId('quota-view-overview')}.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== 'visible').forEach((e) => { e.scrollTop = ${end ? 1e5 : 0}; })`);
    // 사이드바의 아이콘까지 함께 담는다. 문서 이미지로도 쓴다.
    const clip = await js(`(() => { const r = ${byId('quota-view-overview')}.getBoundingClientRect(); return { x: 0, y: r.top - 12, width: r.right + 14, height: innerHeight - r.top + 12 }; })()`);
    await shot(name, clip); await scroll(true); await nap(200); await shot(`${name}-end`, clip); await escape();
    return got;
  };
  // 앱 화면을 그리는 플러그인은 앱마다 처음 한 번 실행을 허용해야 한다.
  for (let i = 0; i < 50 && !await js(`Boolean(${byId('plugin-execution-approval-allow')})`); i++) await nap(200);
  await shot('approval');
  await tap(byId('plugin-execution-approval-allow'));
  const requests = server.requests;
  const overview = await popover('조직 잔액', 'overview');
  await popover('조직 잔액', 'overview');
  assert.ok(server.requests - requests <= 1, '열 때마다 Quota View에 요청함');
  for (const want of ['Ultra', '62%', '한도 소진 · ', '재로그인 필요', '사용 전', '오래된 값, ', ' 확인', 'Fable', '제공하지 않음', '개인용', '이미지 작업용', 'US$18.37', 'US$45.25', '비활성 2개: 03 Team, 04 Plus'])
    assert.ok(overview.includes(want), `모아 보기에 ${want} 없음\n${overview}`);
  ok('사이드바 아이콘으로 계정별 모아 보기를 열고, 다시 열어도 요청이 늘지 않음');
  // 휴대폰 폭에서는 사이드바가 접혀 있고 아이콘이 더 보기 메뉴에 들어가며 팝오버가 아래에서 올라오는 시트로 바뀐다.
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await nap(800);
  if (!await js(`(${byId('sidebar-settings')}?.getBoundingClientRect().width ?? 0) > 0`)) await tap(byId('menu-button'));
  await tap(byId('sidebar-more')); await shot('phone-more');
  await popover('조직 잔액', 'overview-phone', byText('Quota View'));
  assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), '휴대폰 폭에서 가로로 넘침');
  await cdp('Emulation.clearDeviceMetricsOverride'); await nap(800);
  ok('휴대폰 폭에서도 모아 보기가 열림');

  await tap(byId('sidebar-usage'));
  await until('켜짐', ['claude:all', 'codex:all', 'codex-api:all']);
  ok('공급자마다 카드 하나이고 OpenAI API는 구독 뒤');
  await tap(byId('usage-options-menu')); await tap(byText('남음'));
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await nap(500);
  if (!(await cards()).length) await tap(byId('sidebar-usage'));
  await shot('usage');
  console.log(`참고: 구독 ${accounts.length}개와 OpenAI API ${keys.length}개의 카드 높이 ${await height()}px`);
  const text = () => js('document.body.innerText');
  const seen = await text();
  for (const want of ['US$18.37', `이번 달 비용 (${utc(yesterday)}까지)`, 'US$45.25', '개인용 · Ultra · 5시간', '이미지 작업용, 02 · 조직 잔액', '03 · Max · 한도 소진 · 5시간', '개인용 · 모델 주간 (Fable)', ' 확인)', '(오래된 값, ', '05 · Pro · 상태', '비활성: 03 Team, 04 Plus']) assert.ok(seen.includes(want), `${want} 없음\n${seen}`);
  assert.doesNotMatch(seen + overview, /호환|Vertex|서비스 이름/, '비용이 없는 유형은 나오지 않는다');
  assert.doesNotMatch(seen + overview, /메모/, '이름이 된 메모를 되풀이하지 않는다');
  assert.doesNotMatch(seen, /오늘 비용|요청 \d+회|최근 요청|조회 시각/, '상세는 웹 화면에서만 본다');
  const sidebar = () => js(`${byId('sidebar-usage')}?.innerText.replace(/\\s+/g, ' ').trim()`);
  console.log(`참고: 기본으로 고정된 값 "${await sidebar()}"`);
  await tap(byId('usage-pin-quota-view-claude-claude-01.weekly'));
  console.log(`참고: 두 번째 계정을 더 고정하면 "${await sidebar()}"`);
  await shot('pinned');
  const pin = byId('usage-pin-quota-view-codex-api-balance-codex-08.month-cost');
  await js(`${byId('usage-report-quota-view-codex-api:all')}.scrollIntoView({ block: 'end' })`); await nap(300);
  if (await js(`Boolean(${pin})`)) { await tap(pin); ok('월 비용을 사이드바에 고정할 수 있음'); } else ok('이 버전은 금액 고정을 지원하지 않음');
  await shot('api-key');
  ok('메모를 이름으로 쓰고 이번 달 비용과 잔액만 표시하며 상세 값은 넣지 않음');

  // 토큰은 그대로 두고 관리 화면에서 권한만 끈 상황. 플러그인은 같은 응답을 15초 동안 나눠 쓴다.
  server.extras = false; server.rare = true; await nap(15_500);
  await tap(byId('usage-refresh-all'));
  await until('꺼짐', ['claude:all', 'codex:all']);
  const hidden = /OpenAI API|비용|잔액|US\$|이미지|개인용|메모/;
  for (let i = 0; i < 25 && hidden.test(await text()); i++) await nap(200);
  assert.doesNotMatch(await text(), hidden);
  assert.doesNotMatch(JSON.stringify(await usage()), hidden);
  ok('권한을 끄면 OpenAI API, 비용, 잔액, 메모가 흔적 없이 사라지고 나머지는 그대로');
  assert.match(await text(), /01 · Ultra · 5시간/, '메모 대신 번호가 이름이다');
  assert.match(await text(), /2 이름이 아주 길어서 한….* · 5시간/, '긴 이름은 줄이고 한도의 종류는 남긴다');
  assert.match(await text(), /비활성: 03 Team/, '비활성 구독은 권한과 관계없이 나온다');
  await shot('permissions-off');
  await closeUsage();
  const rare = await popover('62%', 'overview-off');
  assert.doesNotMatch(rare, hidden);
  for (const want of ['월간', 'Fable 5시간', '기타 한도 (Daily)', LONG]) assert.ok(rare.includes(want), `모아 보기에 ${want} 없음\n${rare}`);
  ok('모아 보기도 권한을 끄면 흔적이 없음');
  await tap(byId('sidebar-usage'));

  server.revoked = true; await nap(15_500);
  await tap(byId('usage-refresh-all'));
  await until('토큰 거부', ['claude:all', 'codex:all']);
  const denied = JSON.stringify(await usage());
  assert.match(denied, /토큰이 거부됨/); assert.ok(!denied.includes('lastSuccessful') && !denied.includes('usedPct'));
  ok('토큰이 거부되면 이전 값과 OpenAI API 카드를 지우고 원인만 알림');
  await shot('denied');
  await closeUsage();
  assert.doesNotMatch(await popover('토큰이 거부됨', 'overview-denied'), /\d%|Ultra/);
  ok('모아 보기도 토큰이 거부되면 원인만 알림');

  const tabs = await fetch(`http://127.0.0.1:${debug}/json`).then((r) => r.json());
  assert.deepEqual(tabs.filter((t) => /^(https?|chrome-extension):/.test(t.url) && !t.url.startsWith('http://127.0.0.1:')).map((t) => t.url), [], '검사용 브라우저가 다른 곳에 접속함');
  await paseo('plugin', 'remove', 'quota-view');
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  const leaked = files.filter((f) => { try { return readFileSync(f).includes(token.slice(3)); } catch { return false; } });
  assert.deepEqual(leaked, [path.join(config, 'token')]);
  assert.ok(!output.includes(token.slice(3)));
  ok('토큰은 토큰 파일에만 있음');
} catch (e) {
  console.error(e); process.exitCode = 1;
} finally {
  if (cdp) await Promise.race([cdp('Browser.close').catch(() => {}), nap(1500)]);
  for (const p of [edge, daemon]) if (p) spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']);
  quota.close(); quota.closeAllConnections(); await nap(500);
  try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { console.error(`임시 폴더가 남음: ${root}`); }
  process.exit();
}
