import assert from "node:assert/strict";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { readSettings } from "../server/settings.ts";
import { TOKEN, directory } from "./mock-server.ts";

const CONFIG = { url: "https://my-pc.example.ts.net:9443/quota/api/details" };

test("주소를 읽고 토큰의 앞뒤 공백과 BOM을 뗀다", async (t) => {
  const path = await directory(t, { config: CONFIG, token: `\uFEFF${TOKEN}\r\n` });
  assert.deepEqual(await readSettings(path), { ...CONFIG, token: TOKEN });
});

test("토큰을 평문으로 보내거나 URL에 싣는 주소를 거부한다", async (t) => {
  for (const url of [
    "http://main.example.test/quota/api/details",
    `https://user:${TOKEN}@main.example.test/`,
    `https://main.example.test/?token=${TOKEN}`,
    TOKEN,
  ]) {
    await assert.rejects(readSettings(await directory(t, { config: { url }, token: TOKEN })), (error: Error) => {
      assert.equal(error.name, "QuotaError");
      assert.ok(!error.message.includes(TOKEN));
      return true;
    });
  }
});

test("잘못된 설정과 토큰 파일은 내용을 드러내지 않고 알린다", async (t) => {
  const cases = [
    { files: { config: `{"token": "${TOKEN}"`, token: TOKEN }, message: /올바른 JSON/ },
    { files: { config: { token: TOKEN }, token: TOKEN }, message: /"url" 하나만/ },
    { files: { config: {}, token: TOKEN }, message: /"url" 하나만/ },
    { files: { token: TOKEN }, message: /config.json이 없습니다/ },
    { files: { config: CONFIG }, message: /토큰 파일이 없습니다/ },
    { files: { config: CONFIG, token: "" }, message: /올바르지 않습니다/ },
    { files: { config: CONFIG, token: `${TOKEN}\n${TOKEN}` }, message: /올바르지 않습니다/ },
  ];
  for (const { files, message } of cases) {
    await assert.rejects(readSettings(await directory(t, files)), (error: Error) => {
      assert.match(error.message, message);
      assert.ok(!error.message.includes(TOKEN));
      return true;
    });
  }
});

test("다른 사용자가 읽을 수 있는 토큰 파일을 거부한다", { skip: process.platform === "win32" }, async (t) => {
  const path = await directory(t, { config: CONFIG, token: TOKEN });
  await chmod(join(path, "token"), 0o644);
  await assert.rejects(readSettings(path), /chmod 600/);
});
