/** 화면에 그대로 보여도 되는 오류. 토큰, 응답 본문, 원래 예외 문구를 넣지 않는다. */
export class QuotaError extends Error {
  readonly retryAt: number | undefined;
  /** 토큰이 거부됨. 이전에 받은 값도 더 보여주면 안 된다. */
  readonly denied: boolean;

  constructor(message: string, retryAt?: number, denied = false) {
    super(message);
    this.name = "QuotaError";
    this.retryAt = retryAt;
    this.denied = denied;
  }
}
