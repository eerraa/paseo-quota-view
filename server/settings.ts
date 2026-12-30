import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { QuotaError } from "./errors.ts";

const ConfigSchema = z.object({ url: z.string() }).strict();
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface Settings {
  url: string;
  token: string;
}

/** 매번 다시 읽으므로 주소나 토큰을 바꾼 뒤 플러그인을 다시 불러올 필요가 없다. */
export async function readSettings(directory: string): Promise<Settings> {
  const url = await readUrl(join(directory, "config.json"));
  return { url, token: await readToken(join(directory, "token")) };
}

async function readUrl(path: string): Promise<string> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) throw new QuotaError("config.json이 없습니다. Quota View 주소를 먼저 적으세요.");
    throw new QuotaError("config.json을 읽을 수 없습니다.");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new QuotaError("config.json이 올바른 JSON이 아닙니다.");
  }
  const config = ConfigSchema.safeParse(value);
  if (!config.success) throw new QuotaError('config.json에는 "url" 하나만 적어야 합니다.');
  return checkUrl(config.data.url);
}

function checkUrl(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url) throw new QuotaError("config.json의 url이 올바른 주소가 아닙니다.");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname)))
    throw new QuotaError("config.json의 url은 https 주소여야 합니다.");
  if (url.username || url.password || url.search || url.hash)
    throw new QuotaError("config.json의 url에는 인증 정보나 쿼리를 넣을 수 없습니다.");
  return url.href;
}

async function readToken(path: string): Promise<string> {
  let text: string;
  try {
    const { mode } = await stat(path);
    if (process.platform !== "win32" && (mode & 0o077) !== 0)
      throw new QuotaError("토큰 파일을 다른 사용자도 읽을 수 있습니다. chmod 600으로 제한하세요.");
    text = await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof QuotaError) throw error;
    if (isMissing(error)) throw new QuotaError("토큰 파일이 없습니다. 설치 안내의 토큰 저장 단계를 확인하세요.");
    throw new QuotaError("토큰 파일을 읽을 수 없습니다.");
  }
  const token = text.trim();
  // 줄바꿈 등이 섞인 값을 헤더에 넣으면 예외 문구에 토큰이 그대로 실린다.
  if (!/^[\x21-\x7e]+$/.test(token)) throw new QuotaError("토큰 파일의 내용이 올바르지 않습니다.");
  return token;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}
