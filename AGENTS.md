# AGENTS.md

Paseo용 Quota View 플러그인을 고치거나 설치하는 AI 에이전트와 개발자를 위한 진입점이다. 사용법은 [README.md](README.md)와 `docs/guide/`에 있다.

[Quota View](https://github.com/eerraa/quota-view)의 `GET /quota/api/details`를 Paseo의 usage source(Claude 구독, Codex 구독, OpenAI API. 소스마다 카드 하나)로 옮기고, 같은 값을 계정별로 묶은 모아 보기 팝오버를 사이드바에 더하는 플러그인이다. 실행 의존성은 모두 Paseo가 제공하고 빌드 단계가 없다.

## 먼저 읽을 것

| 작업 | 문서 |
|---|---|
| 구조, Paseo 대응 관계, 그렇게 만든 이유 | [docs/agents/architecture.md](docs/agents/architecture.md) |
| 테스트, 실제 Paseo로 확인, 변경별 체크리스트 | [docs/agents/development.md](docs/agents/development.md) |
| 응답 형식 | Quota View의 [api.md](https://github.com/eerraa/quota-view/blob/main/docs/agents/api.md) |
| Paseo 플러그인 API | [paseo.sh/docs/reference/plugins.md](https://paseo.sh/docs/reference/plugins.md)와 SDK의 `dist/server/usage.d.ts` |

## 명령

```sh
npm install --ignore-scripts
npm run typecheck
npm test                                  # 가짜 서버만 사용
node tools/contract-check.mjs <Quota View 폴더>   # 로컬 Quota View의 실제 서버 코드와 임시 데이터
node tools/paseo-check.mjs <CLI 폴더> artifacts   # 실제 Paseo와 헤드리스 Edge (Windows)
```

## 반드시 지킬 것

1. **토큰을 내보내지 않는다.** `input`, 보고서, 오류 문구, 로그, 테스트 데이터, 커밋에 넣지 않는다. 원래 예외 문구와 응답 본문도 화면에 옮기지 않는다. 헤더나 파일 내용이 섞일 수 있다.
2. **값을 지어내지 않는다.** 비율이 `null`인 창은 `windows`에 넣지 않고 `details`에 이유를 적는다. 오래된 값은 관측 시각을 함께 보여 준다. API 비용의 누락을 0으로 적지 않고, 한도나 비율을 만들지 않고, 키별 값이나 조직 잔액을 더하지 않는다.
3. **설정한 Quota View 주소에만 요청한다.** 공급자나 CPA에 묻지 않고, 리다이렉트를 따라가지 않고, 토큰을 평문 HTTP로 보내지 않는다(루프백 제외).
4. **요청을 늘리지 않는다.** Paseo는 소스마다 `discover`와 `fetch`를 부른다. 서버에는 분당 240회, 인증 실패 10분 10회 제한이 있다.
5. **권한이 없으면 있다는 사실도 알리지 않는다.** `apiUsage`와 `apiBalance`(API 비용)는 필드가 없으면(`undefined`) 줄도 안내도 만들지 않는다. 비용이 오는 유형은 `openai-api`뿐이다. 비용과 잔액이 없는 API 연결은 연결이 있다는 것도 적지 않는다. 메모는 서버가 권한에 맞춰 정한 `name`으로만 쓰고 `note`를 따로 읽지 않는다. 공급자는 `provider`로만 판단하고 `id`로 추측하지 않는다. 권한이 줄면 이전 값도 [지운다](docs/agents/architecture.md#이전-값-지우기).
6. **세션 `discover`는 `[]`를 돌려준다.** 에이전트가 어느 계정으로 실행되는지 알 수 없다.
7. **Paseo 화면은 간단하게 둔다.** 지금 쓸 수 있는지와 얼마나 썼는지만 보여 주고 나머지는 Quota View 웹 화면에 맡긴다. 값이 덜 집계되었거나 오래되었다는 표시는 빼지 않는다.
8. **소스 ID, 카드 `key`(`all`), 창과 금액의 `id`(`<계정 id>.<창 id>`, `<계정 id>.month-cost`, `<계정 id>.org-balance`), 사이드바 아이콘의 `id`(`overview`)를 바꾸지 않는다.** 사용자의 핀과 카드 순서가 여기에 묶여 있다. 화면 이름이나 순서로 `id`를 만들지 않는다. 구조를 바꿔야 하면 `0.x`의 x를 올리고 `install.md`에 다시 고정하라고 적는다. 버전은 0.0.1부터 다시 셌다. 0.1~0.4는 그보다 옛 버전이다.

## 사용자 기기에 설치할 때

- 순서는 [install.md](docs/guide/install.md)를 따른다. 설정 파일은 데몬이 실행되는 기기, 데몬과 같은 사용자의 홈에 둔다.
- 토큰을 대화나 명령 인자로 받지 않는다. 사용자가 직접 토큰 저장 명령을 실행하게 한다. 토큰 파일을 읽어 출력하지 않는다.
- **플러그인 활성화**(`pluginsEnabled`)는 모든 플러그인에 적용된다. 현재 값을 확인하고 사용자의 허락을 받은 뒤에만 켠다.
- 확인은 `paseo plugin ls quota-view`와 `paseo usage ls --refresh --json`으로 한다. 뒤의 명령은 다른 공급자의 사용량도 새로 조회한다.
- Quota View의 토큰 권한, Tailscale 설정은 바꾸지 않는다.

## 글쓰기

- 화면 문구, 문서, 주석은 한국어로 쓴다.
- `README.md`와 `docs/guide/`는 사용자가 할 일을 존댓말로 적는다. 내부 구현은 넣지 않는다.
- `AGENTS.md`와 `docs/agents/`는 구현과 근거를 적는다. 같은 내용을 두 곳에 쓰지 않고 연결한다.
- 동작을 바꾸면 같은 변경에서 해당 문서도 고친다. 오류 문구를 바꾸면 `troubleshooting.md`도 맞춘다.
