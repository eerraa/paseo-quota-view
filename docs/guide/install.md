# 설치

플러그인과 설정 파일은 **Paseo 데몬이 실행되는 기기**에 둡니다. 데스크톱 앱을 쓴다면 그 앱이 설치된 기기입니다. 휴대폰이나 다른 PC의 Paseo가 그 기기에 연결하면 따로 설치하지 않아도 같은 화면이 보입니다.

## 1. Quota View 준비

메인 PC에서 다음을 마칩니다.

1. [Quota View를 설치](https://github.com/eerraa/quota-view/blob/main/docs/guide/install.md)합니다. **0.0.7 이상**이어야 합니다.
2. Paseo가 다른 기기에 있다면 [원격 접속](https://github.com/eerraa/quota-view/blob/main/docs/guide/remote-access.md)을 설정합니다.
3. **Quota View 토큰 관리**에서 플러그인용 토큰을 새로 발급합니다. 이름은 `Work-Mac-Paseo`처럼 구분되게 짓습니다. 브라우저용과 나누면 하나만 폐기할 수 있습니다.
   - 처음 값 그대로 발급하면 됩니다. Paseo에 보이지 않게 할 것이 있으면 **권한 설정**에서 끕니다. 항목별 설명은 [사용법](usage.md#보이는-정보-고르기)에 있습니다. 나중에 바꿔도 토큰은 그대로입니다
   - **인터넷에서도 접속 허용**은 Paseo가 `Funnel` 주소로 접속할 때만 켭니다

## 2. Paseo 설치

이미 쓰고 있다면 버전만 확인합니다. **0.23.0 이상**이어야 합니다. 앱에서는 **설정 → 정보**, 터미널에서는 `paseo --version`으로 봅니다.

처음이라면 둘 중 하나를 설치합니다.

| 방법 | 설치 |
|---|---|
| 데스크톱 앱 (macOS, Windows, Linux) | [paseo.sh/download](https://paseo.sh/download)에서 받습니다. 데몬이 들어 있어 따로 켤 것이 없습니다 |
| 화면 없는 서버, 터미널 | Node.js를 설치하고 `npm install -g @getpaseo/cli`, 이어서 `paseo`를 실행합니다 |

자세한 내용은 [Paseo 설치 문서](https://paseo.sh/docs/installation)에 있습니다.

## 3. 주소와 토큰 저장

주소는 내 것으로 바꿉니다. 끝이 `/quota/api/details`여야 합니다. Quota View와 Paseo가 같은 PC에 있으면 `http://127.0.0.1:18320/quota/api/details`를 씁니다.

마지막 줄을 실행하면 토큰을 묻습니다. 붙여 넣고 Enter를 누르세요. 입력한 토큰은 화면과 명령 기록에 남지 않습니다.

**macOS, Linux**

```sh
mkdir -p ~/.config/quota-view-paseo
echo '{ "url": "https://my-pc.example.ts.net:9443/quota/api/details" }' > ~/.config/quota-view-paseo/config.json
printf '토큰: '; read -rs T; echo; (umask 077; printf '%s\n' "$T" > ~/.config/quota-view-paseo/token); unset T
```

**Windows (PowerShell 7)**

```powershell
$dir = New-Item -ItemType Directory -Force "$HOME\.config\quota-view-paseo"
'{ "url": "https://my-pc.example.ts.net:9443/quota/api/details" }' | Set-Content "$dir\config.json"
Read-Host '토큰' -MaskInput | Set-Content "$dir\token"
```

토큰을 `config.json`이나 주소에 넣지 마세요. 플러그인이 거부합니다.

## 4. 플러그인 설치

**앱에서**

1. **설정 → 플러그인**을 열고 **플러그인 활성화**를 켭니다. 이 스위치는 모든 플러그인에 적용됩니다.
2. **플러그인 소스**에 `github:eerraa/paseo-quota-view`를 넣고 **플러그인 설치**를 누릅니다.

**터미널에서**

```sh
paseo plugin install github:eerraa/paseo-quota-view
paseo plugin ls quota-view
```

`paseo` 명령이 없다면 데스크톱 앱의 **설정 → 통합 → 명령줄**에서 설치하거나, 위의 앱에서 설치하는 방법을 쓰세요.

상태가 `running`이면 됩니다. 그 기기에 Git이 있어야 합니다. Git을 쓸 수 없다면 이 저장소를 ZIP으로 받아 계속 둘 폴더에 풀고, 소스 대신 그 폴더의 전체 경로를 넣으세요.

## 5. 확인

앱을 열면 **이 앱에서 플러그인 실행을 허용할까요?**라고 묻습니다. 플러그인이 `Quota View (quota-view)`이고 호스트가 내 기기인지 확인하고 **허용**을 누릅니다. 휴대폰처럼 다른 앱에서 열 때도 앱마다 한 번씩 묻습니다. 허용하지 않으면 모아 보기 아이콘만 나오지 않고 사용량 카드는 그대로 쓸 수 있습니다.

사이드바 아래의 막대그래프 아이콘을 눌러 계정이 나오는지 봅니다. 휴대폰에서는 사이드바의 더 보기 메뉴에 **Quota View**가 있습니다. 사용량 카드는 터미널에서도 확인할 수 있습니다.

```sh
paseo usage ls --refresh
```

`Quota View · Claude`와 `Quota View · Codex`가 나오면 끝입니다. 토큰에 API 비용을 허용했으면 `Quota View · OpenAI API`도 나옵니다. [사용법](usage.md)으로 넘어가세요. 오류가 나오면 [문제 해결](troubleshooting.md)을 봅니다.

## 설정 바꾸기

`~/.config/quota-view-paseo`의 파일을 고치고 사용량 화면에서 새로 고칩니다. 플러그인을 다시 설치하지 않아도 됩니다.

| 파일 | 내용 |
|---|---|
| `config.json` | `url` 하나. `https` 주소여야 하며, 같은 PC를 가리키는 `http://127.0.0.1`만 예외입니다 |
| `token` | 조회 토큰. macOS와 Linux에서는 나만 읽을 수 있어야 합니다(`chmod 600`) |

## 업데이트

macOS, Windows, Linux 모두 같습니다. 주소와 토큰은 그대로 남습니다.

| 설치한 방법 | 업데이트 |
|---|---|
| `github:eerraa/paseo-quota-view` | `paseo plugin update quota-view`를 실행하고, 바뀔 버전이 나오면 승인합니다 |
| 폴더 | 폴더의 파일을 새 버전으로 바꾸고 `paseo plugin reload quota-view`를 실행합니다 |
| 앱에서 설치했고 `paseo` 명령이 없음 | **설정 → 플러그인**에서 Quota View를 제거하고 [다시 설치](#4-플러그인-설치)합니다. 주소와 토큰 파일은 지워지지 않습니다 |

어느 방법으로 설치했는지는 `paseo plugin ls`에서 볼 수 있습니다.

업데이트하면 앱이 **변경된 플러그인 코드를 허용할까요?**라고 다시 물을 수 있습니다. 방금 업데이트한 것이 맞으면 **허용**을 누릅니다.

**쓰던 버전이 0.1~0.4라면** 0.0.2가 더 새 버전입니다. 번호를 0.0.1부터 다시 셉니다. 올린 뒤 다음을 확인합니다.

- 메인 PC의 Quota View도 0.0.7 이상으로 올립니다. Quota View의 번호도 다시 세므로 1.x보다 0.0.7이 새 버전입니다. 토큰은 그대로 씁니다.
- 모아 보기 아이콘이 없으면 플러그인 실행을 [허용](#5-확인)합니다.
- 사이드바에 고정한 값이 사라졌으면 [다시 고정](usage.md#사이드바에-고정하기)합니다. 0.2 이하에서 올렸을 때만 그렇습니다.

## 제거

```sh
paseo plugin remove quota-view
rm -r ~/.config/quota-view-paseo
```

메인 PC의 **Quota View 토큰 관리**에서 플러그인용 토큰도 폐기합니다.
