# Paseo용 Quota View 플러그인

[Quota View](https://github.com/eerraa/quota-view)가 모은 Claude·Codex 구독 잔여량과 OpenAI API 비용을 [Paseo](https://paseo.sh)에서 보여 주는 읽기 전용 플러그인입니다. Quota View와 한 세트이며 단독으로는 동작하지 않습니다.

*A read-only Paseo plugin that shows the remaining Claude and Codex subscription quota and OpenAI API costs collected by [Quota View](https://github.com/eerraa/quota-view). The UI and docs are in Korean.*

![Paseo 사이드바에서 연 모아 보기에 계정별 5시간·주간 잔여율이 표시된 모습](docs/images/overview.png)

## 할 수 있는 일

- 계정마다 5시간·주간 잔여율, 초기화까지 남은 시간, 요금제를 Paseo 안에서 봅니다.
- 사이드바 아이콘을 누르면 모든 계정을 [모아 보기](docs/guide/usage.md#모아-보기)로 한 번에 봅니다.
- Paseo 사용량 화면에도 Claude와 Codex 카드가 하나씩 생기고, 자주 보는 값은 사이드바에 고정합니다.
- 쓴 만큼 내는 OpenAI API는 구독과 따로 두고 이번 달 비용을 봅니다.
- Quota View에 메모를 적은 계정은 메모가 이름으로 나옵니다.
- 계정 메모, API 비용, 조직 잔액은 Quota View에서 이 기기에 허용한 것만 나옵니다.
- 연결이 안 되면 이유를 표시합니다.

Paseo에는 자주 보는 값만 간단히 나옵니다. 오늘 비용, 이미지 장수, 최근 사용 시각 같은 상세는 [Quota View 웹 화면](docs/guide/usage.md#상세-보기)에서 봅니다. 토큰 발급이나 권한 변경은 하지 않습니다. 확인하지 못한 값은 추측하지 않고 이유를 적습니다.

## 빠른 시작

Paseo 0.23.0 이상과, 이 기기에서 접속할 수 있는 Quota View 0.0.7 이상이 필요합니다. Paseo가 실행되는 기기에서 진행합니다. 아래는 macOS와 Linux 명령이고, Windows는 [설치](docs/guide/install.md#3-주소와-토큰-저장)를 보세요.

```sh
mkdir -p ~/.config/quota-view-paseo
echo '{ "url": "https://my-pc.example.ts.net:9443/quota/api/details" }' > ~/.config/quota-view-paseo/config.json
printf '토큰: '; read -rs T; echo; (umask 077; printf '%s\n' "$T" > ~/.config/quota-view-paseo/token); unset T
paseo plugin install github:eerraa/paseo-quota-view
```

첫 주소는 내 Quota View 주소로 바꿉니다. 앱에서 플러그인 실행을 허용할지 물으면 **허용**을 누르세요. 사이드바 아래에 막대그래프 아이콘이 생깁니다.

## 사용 설명서

| 하고 싶은 일 | 문서 |
|---|---|
| Paseo와 플러그인 설치, 업데이트, 제거 | [설치](docs/guide/install.md) |
| 화면 읽는 법, 상세 보기, 잔여율로 보기 | [사용법](docs/guide/usage.md) |
| 카드가 안 보이거나 오류가 나올 때 | [문제 해결](docs/guide/troubleshooting.md) |
| Quota View 설치와 원격 접속 | [Quota View](https://github.com/eerraa/quota-view#사용-설명서) |

코드를 고치려면 [AGENTS.md](AGENTS.md)에서 시작하세요. AI 에이전트와 개발자를 위한 문서입니다.

## 알아 둘 점

- 잔여율은 **공급자 구독 계정의 한도**입니다. Paseo 에이전트별 사용량이 아닙니다.
- API 비용은 OpenAI가 늦게 집계할 수 있습니다. 청구 금액은 OpenAI 결제 화면에서 확인하세요.
- Paseo, Anthropic, OpenAI와 관계없는 비공식 플러그인입니다.
- 설정한 Quota View 주소에만 요청합니다. 공급자에게 직접 묻지 않습니다.
- Paseo 플러그인은 격리되지 않고 Paseo와 같은 권한으로 실행됩니다. 설치 전에 코드를 확인하세요.
- macOS에서는 아직 실제로 확인하지 못했습니다. Windows의 Paseo 0.23.0과 0.23.2에서 확인했습니다.

## 라이선스

[MIT](LICENSE)
