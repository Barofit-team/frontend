# 로피 챗봇 연동

- 작업 브랜치: `feat/rofi-chat`
- 기준: 2026-12-06에 fetch한 `origin/dev`, `9bf56ccf876cd0bb730cc8cc258286e80da201a7`
- AI 소스: 전달받은 `barofit-coach-feature-mcp-coach.zip`, `e7f40934271c65494fef4e4e233ac9bc3bf1a3e5`
- 디자인: Figma `EhvSyNFtPGD6OuZRL3Z79u`, `2741:36393`
- 캐릭터: 전달받은 `barofit-mascot-120px-v2.zip`의 `app/MascotCharacter.tsx`, `app/mascot-html.ts` 사용. WebView 타입 정의 보완, 접합부 겹침 및 공통 몸 변형, 목 연결점 추적, 고개/호흡 진폭 조정과 외부 렌더 여백을 적용. 별도의 웹 어댑터도 같은 컨트롤러를 사용한다.

## 화면과 동작

하단 `대화` 탭에서 추천 질문 또는 직접 입력으로 `/coach-chat` 화면을 연다. 질문 전송, 연속 대화, 서버 기록 조회, 대화 삭제, 요청 실패와 세션 만료를 처리한다. 다른 계정으로 전환하면 진행 중 요청을 취소하고 화면 상태를 비운다.

응답은 스트리밍이 아닌 완성된 문자열이다. 캐릭터는 입력 시 typing, 요청 중 thinking, 완료 시 done, 실패 시 error로 전환한다. streaming 상태는 첨부 컨트롤러에 보존되어 있으나 현재 API에서는 사용하지 않는다. 사용자가 과거 답변을 읽으면 자동 스크롤을 멈추고 최신 답변 이동 버튼을 표시한다. 탭을 벗어나거나 앱이 백그라운드로 가면 캐릭터 애니메이션을 정지한다.

## API 계약

| 기능 | 요청 | 응답 |
| --- | --- | --- |
| 세션 생성 | `POST /api/v1/chat/sessions`, 본문 없음 | `session_id`, 생성/수정 시각, `message_count` |
| 질문 | `POST /api/v1/chat`, `{message, session_id}` | `session_id`, `answer`, `success`, `error`, Mock 여부 등 |
| 기록 조회 | `GET /api/v1/chat/sessions/{id}` | 세션 정보와 `messages[{role, content, created_at}]` |
| 삭제 | `DELETE /api/v1/chat/sessions/{id}` | 204 |

질문은 공백 제거 후 1~2,000자이다. HTTP 200이라도 `success:false`는 실패로 처리한다. 403은 서버 이용 불가, 404는 세션 만료, 409는 세션 처리 중, 422는 입력 오류, 503은 세션 수용량 초과이다. 전송 실패 후 다시 확인할 때 먼저 서버 히스토리를 조회하여 이미 완료된 같은 질문을 중복 전송하지 않는다. 다만 서버에는 멱등 키/진행 중 상태 조회가 없어, 타임아웃 이후에도 서버가 처리 중인 요청의 완전한 중복 방지는 서버 보완이 필요하다.

## 현재 서버의 제한

- `APP_ENV=local`, `USE_MOCK_API=true`, `USE_MOCK_LLM=true`일 때만 호출 가능하다. 실제 사용자 운동 기록·JWT·실제 LLM과 연결되지 않았다. 화면에 테스트 기록 기반 안내를 표시한다.
- 세션은 서버 메모리에 저장된다. 비활성 60분 후 또는 서버 재시작 시 사라진다. 최대 100세션, 세션별 최근 20메시지, LLM 문맥 최근 10메시지이다.
- 대화 목록 API가 없어 이 기기에서 생성한 세션의 ID·제목·시각만 AsyncStorage에 계정/서버별로 저장한다. 메시지는 서버에서 조회한다. 다른 기기의 목록 동기화는 지원하지 않는다.
- 주간 사용량/초기화 일자/요금제 API가 없다. 시안의 `주 5회`, 잔여 횟수, 진행률을 임의 표시하거나 프론트에서 강제하지 않는다.
- 추천 카드 JSON/루틴 ID가 없으므로 답변 원문을 표시한다. 운동 개수·시간·열량·루틴 이동을 답변 문자열에서 추측하지 않는다. 카드 연동에는 AI팀의 응답 명세가 필요하다.
- 서버에 CORS 설정이 없어 브라우저 직접 연동은 별도 설정이 필요하다. Android 네이티브 요청에는 해당 제약이 없다.

## 실행

카카오 로그인 장애 시 로컬 QA 빌드에만 `EXPO_PUBLIC_COACH_LOCAL_QA=true`를 지정하면 챗봇 메인에 `로컬 테스트 계정으로 대화 시작` 버튼이 표시된다. 기존 `devLogin`을 사용하며 실제 인증 토큰을 생성하지 않는다. 기본값은 false이고, 운영 빌드에서는 활성화하지 않는다. 앱 재실행 후에는 버튼을 다시 눌러 테스트 계정으로 진입한다.

기존 백엔드 주소와 분리된 `EXPO_PUBLIC_COACH_API_URL`을 설정한다. 설정하지 않으면 준비 중 안내와 비활성 전송 상태를 표시한다. 운영 JWT는 코치 서버로 전달하지 않는다.

Android USB 실기기 QA:

```sh
# AI 저장소에서 실행. 전달된 requirements.txt 설치 필요.
python -m uvicorn app.main:app --host 127.0.0.1 --port 8015
adb reverse tcp:8015 tcp:8015

# frontend/android에서 실행. S24 Ultra용 arm64 Release APK.
EXPO_PUBLIC_COACH_API_URL=http://127.0.0.1:8015 ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a -Pandroid.enableMinifyInReleaseBuilds=false -Pandroid.enableShrinkResourcesInReleaseBuilds=false
```

Release APK에는 주소가 빌드 시 고정된다. USB 연결과 맥의 코치 서버가 있어야 이번 QA의 답변이 동작한다. Metro는 필요 없다. 배포용 APK는 운영 코치 HTTPS 주소와 인증 계약이 준비된 후 별도 빌드해야 한다.

로컬의 git 제외된 `android/app/src/release/AndroidManifest.xml`과 `res/xml/coach_usb_qa_network.xml`에는 이번 USB QA용으로 `127.0.0.1`/`localhost`만 HTTP 허용한 네트워크 설정이 있다. 기본 트래픽은 HTTPS만 허용한다. 운영 빌드에서 이 QA 오버레이를 사용하지 않는다.

## 검증

```sh
npx tsc --noEmit
node scripts/test-chat.cjs
CHAT_TEST_URL=http://127.0.0.1:8015 node scripts/test-chat.cjs
```

`test-chat.cjs`는 API 본문/인증 분리, 입력 제한, 계정별 저장, 쓰기 순서, 중복 전송, 의미적 실패, 재조회 실패 시 질문 보존, 완료 응답 재전송 방지, 만료/삭제, 이전 계정의 늦은 응답 무시를 확인한다. `CHAT_TEST_URL` 지정 시 실제 AI 서버로 세션 생성 → 3종 질문 → 6메시지 기록 → 삭제 → 404를 확인한다.

PR #107은 확인 시 OPEN/미머지 상태였다. 챗봇 변경은 해당 PR의 홈·기록·캘린더·리포트 6개 파일을 수정하지 않는다. 공통 화면 변경은 하단 탭에 `대화` 추가, 4개 탭 폭 확보, 챗봇 입력 시 탭바 숨김이다.

2026-12-06 확인 결과: TypeScript 통과, 프론트 회귀 테스트 통과, 실제 AI 서버 연동 테스트 통과, AI 저장소의 chat 테스트 16개 통과. PR #107 패치의 `git apply --check` 통과. S24 Ultra(SM-S928N)에 arm64 Release APK 설치·실행 및 메인 화면/캐릭터 렌더 확인. 실기기에서 SVG 블러 미지원이 확인되어 Figma 해당 배경 노드의 PNG export로 교체했다. 키보드·대화·히스토리의 전체 실기기 시나리오는 로그인 후 추가 확인이 필요하다.


## 2026-12-07 최종 인계 점검

- 첨부 AI 저장소 전체 단위 테스트 70개 통과. 프론트 타입 검사와 `test:chat`, 실제 로컬 서버 4개 엔드포인트 연동 테스트 통과.
- 원격 dev는 `9bf56cc`이며 PR #107은 OPEN이다. frontend 작업 디렉터리에서 해당 PR의 패치 적용 가능 검사 통과.
- 로딩은 실제 HTTP 요청 pending에 연결되어 있고, shimmer는 좌→우 1.4초 주기이다. 백그라운드/화면 비활성 시 정지하고 모션 줄이기를 존중한다.
- 히스토리 편집/완료는 52px 고정 버튼, 삭제 아이콘 배경은 42×42px/라운드 4/`#FFEDF2`이다. 추천 질문은 완료 턴 수에 따라 세 가지를 순환한다.
- 캐릭터는 고개 진폭 gain 4, 호흡은 해당 진폭의 80%이다. SVG 내부 16px 여백과 `size+32` 렌더 영역을 사용하므로 80/120px 표시 크기가 줄지 않는다. 몸 접합부를 겹치고 동일 변형을 적용하며 머리가 목 연결점을 추적한다.
- 메인 캐릭터 단일 터치는 done, 1.2초 내 3회 이상 터치는 error이며 각각 2.5초/3초 후 idle로 복귀한다. 실제 대화 요청 중에는 터치 반응을 억제한다.
- `EXPO_PUBLIC_COACH_LOCAL_QA` 기본값은 false이며 테스트 계정 버튼과 테스트 기록 안내 모두 이 값이 true인 빌드에만 표시한다. 소스에 QA 서버 주소를 고정하지 않는다.
- APK 설치와 메인 렌더 확인은 완료했다. 이후 조정한 모션의 모든 상태 전환 및 shimmer/키보드/그라데이션의 최종 실기기 육안 회귀 검증을 완료했다고 주장하지 않는다.
- 운영 API 준비 완료를 의미하지 않는다. AI 서버의 local/mock 제한, JWT, HTTPS 배포 주소, 카드/사용량/대화 목록 응답 계약은 후속 작업이다.
