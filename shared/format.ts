/** 보는 기기(데몬 쪽 코드에서는 데몬)의 시간대로 `12/28 09:05`. */
export function formatTime(iso: string): string {
  const at = new Date(iso);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${at.getMonth() + 1}/${at.getDate()} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** 초기화까지 남은 시간. 큰 단위 둘까지만 적는다. 지났으면 null. */
export function formatLeft(iso: string, now: number): string | null {
  const minutes = Math.ceil((Date.parse(iso) - now) / 60_000);
  if (!(minutes > 0)) return null;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return hours ? `${days}일 ${hours}시간` : `${days}일`;
  if (!hours) return `${minutes}분`;
  return minutes % 60 ? `${hours}시간 ${minutes % 60}분` : `${hours}시간`;
}

export function formatUsd(usd: number): string {
  if (usd !== 0 && Math.abs(usd) < 0.0001) return `${usd < 0 ? "-" : ""}US$0.0001 미만`;
  const small = usd !== 0 && Math.abs(usd) < 0.005;
  return usd.toLocaleString("ko-KR", { style: "currency", currency: "USD", maximumFractionDigits: small ? 4 : 2 });
}
