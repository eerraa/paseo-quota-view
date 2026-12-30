# 개발과 검증

Node.js 24 이상이 필요하다. TypeScript를 빌드하지 않고 바로 실행하므로 상대 경로 import에 `.ts`를 적고, 지워지지 않는 문법(`enum`, 매개변수 속성)을 쓰지 않는다.

`index.client.tsx`와 `client/`는 Paseo 앱에서 실행된다. `react-native`의 `View`, `Text`와 테마 색만 쓰고 DOM을 쓰지 않는다. `react`, `react-native`, `@tanstack/react-query`는 Paseo가 제공하며 여기서는 타입 때문에만 설치한다. 이 타입이 Node의 전역 타입과 충돌하므로 설정을 `tsconfig.client.json`으로 나눴다. Node로는 JSX를 실행할 수 없으니 계산은 `server/`나 `shared/`에 두고 테스트한다. `client/`와 `server/`는 서로 가져올 수 없다.

## 테스트

| 명령 | 범위 |
|---|---|
| `npm run typecheck` | SDK 타입과 대조 |
| `npm test` | 가짜 서버로 정상, 값 없음, stale, 401, 429, 503, 시간 초과, 연결 실패, 정렬, 토큰 유출. 계정 순서와 이름(메모, 겹침, 긴 이름), 핀 `id`. OpenAI API의 권한 16가지 조합, 비용이 없는 API 유형, 지연 집계, 누락과 0, 권한 축소. 모아 보기의 구조, 권한, 실패, 요청 공유. 모델별 한도와 모르는 종류의 창, 30분이 지난 정상 값 |
| `node tools/contract-check.mjs <Quota View 폴더>` | 로컬 Quota View의 실제 서버 코드에 임시 데이터를 넣고 권한 8가지 조합, API 유형, 한도의 종류, 요청이 없는 계정을 플러그인으로 읽음. 쓰지 않는 새 계정 필드도 알려 줌 |
| `node tools/paseo-check.mjs <CLI 폴더> <캡처 폴더>` | 실제 데몬에 공개된 버전 설치 후 업데이트, 실행 허용, 모아 보기(PC와 휴대폰 폭), 화면 순서와 카드 높이, 사이드바 고정, OpenAI API 카드, 권한 켜기와 끄기, 토큰 거부, 요청 수, 디스크의 토큰 유출 |

실제 토큰이나 Quota View는 쓰지 않는다. 토큰 파일 권한 검사는 Windows에서 건너뛰므로 macOS나 Linux에서도 한 번 실행한다.

## 실제 Paseo로 확인

Paseo를 전역으로 설치하지 않고 임시 폴더에 받는다. 최소 버전보다 높은 버전이 나왔으면 둘 다 확인한다.

```powershell
npm install --ignore-scripts --prefix "$env:TEMP\paseo-latest" '@getpaseo/cli@latest'
node tools\paseo-check.mjs "$env:TEMP\paseo-latest" artifacts\latest
```

- 버전마다 포트와 홈이 따로라 동시에 실행해도 된다. 하나에 1분쯤 걸린다.
- 공개된 버전은 로컬의 `origin/main`에서 꺼낸다. 먼저 `git fetch`를 실행한다.
- 홈 폴더와 환경 변수를 새로 만들어 데몬이 이 PC의 로그인 정보를 보지 못하게 한다. 이 격리를 풀면 Paseo에 내장된 usage source가 실제 계정으로 공급자에게 요청한다.
- 검사용 Edge는 게스트로 열고 `127.0.0.1` 밖의 접속을 막는다. 새 프로필만으로는 Edge가 Windows 계정으로 로그인해 확장을 동기화하고, 확장이 연 탭 때문에 검사가 멈춘다.
- 도중에 강제로 끄면 임시 데몬과 Edge가 남는다. 명령줄에 `paseo-check-`가 있는 프로세스와 `%TEMP%\paseo-check-*`를 정리한다.
- 캡처는 Git이 무시하는 `artifacts/`에 두고 직접 열어 본다. 문서 이미지 `docs/images/`의 `overview.png`, `usage.png`, `api-key.png`는 여기서 나온 `overview.png`, `usage.png`, `api-key.png`이다.
- 세 번째 인자에 `github:eerraa/paseo-quota-view`를 주면 공개본의 설치를 확인한다.

화면 요소는 Paseo의 `data-testid`와 한국어 문구로 찾는다. Paseo가 바뀌어 실패하면 플러그인 문제인지 먼저 구분한다.

## 변경별 체크리스트

**표시 추가**: 카드와 모아 보기 양쪽을 확인하고 판단은 `accounts.ts`에 둔다. 값의 출처가 API에 있는지 확인한다. 라벨과 `details`는 한 줄로 잘리므로 짧게 쓰고 앞에 계정 이름을 붙인다. 계정마다 한 줄이 늘면 카드가 그만큼 길어지므로 `paseo-check.mjs`가 적는 높이를 비교한다. `usage.md`의 표를 고친다.

**API 필드 사용**: Quota View는 필드 이름과 문구를 바꾸면서 옛것을 남기지 않는다. 여기에도 변환 코드를 두지 않고 새 이름으로 고친다. 권한에 따른 필드와 없어도 되는 필드는 `details.ts`의 `optional`로 읽고, 필드가 없는 응답과 `null`을 구분해 테스트한다. 원격 저장소의 문서가 로컬보다 늦을 수 있으므로 `contract-check.mjs`로 실제 코드와 대조한다. `optional` 필드는 이름이 바뀌어도 오류 없이 사라지므로 이 검사로만 알 수 있다.

**권한에 따른 항목**: `api-key.test.ts`의 조합 테스트와 `contract-check.mjs`에 표시를 더하고, 권한을 줄였을 때 사라지는지 확인한다.

**Paseo API 사용**: 그 기능이 들어온 버전을 이전 SDK의 `usage.d.ts`로 확인하고 `paseo-plugin.json`의 최소 버전, `install.md`, `README.md`를 함께 고친다. 문서에 "Unreleased API"라고 적힌 기능은 쓰지 않는다.

**오류 추가**: `QuotaError`에 고정된 문구만 넣는다. `source.test.ts`의 유출 테스트에 경우를 더하고 `troubleshooting.md`에 할 일을 적는다.

## 커밋하기 전에

실제 주소(`*.ts.net`), 기기 이름, 사용자 폴더, 이메일, 토큰이 들어가지 않았는지 `git diff`를 확인한다. 예시는 `my-pc.example.ts.net`과 `Work-Mac`을 쓴다.
