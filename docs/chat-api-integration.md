# 로피 챗봇 API 연동

2026-12-07 기준 AI 원격 `dev` 커밋 `f618cf904cd94971f535fe758cd4dda7f0ed33dc`의 `docs/handoff/docs/API_SPEC.md`와 API 구현을 기준으로 한다. 프론트 작업 브랜치는 `feat/rofi-live-api`. 자세 안내 PR #114와 독립적으로 최신 프론트 dev에서 분기했다.

## 연결 설정

`EXPO_PUBLIC_COACH_API_URL`에 배포팀이 확정한 HTTPS 서비스 base URL을 설정한다. `/api/v1/chat` 경로는 앱이 붙인다. 빈 값이면 전송을 비활성화한다. 배포 주소는 아직 미정이며 임의의 운영 주소로 대체하지 않는다.

실제 계정은 기존 Access Token을 Authorization Bearer 헤더에 전달한다. 401에는 기존 인증 모듈의 single-flight refresh를 사용해 한 번 재시도한다. 계정 변경 시 요청을 취소하고 대화·사용량·재시도 정보를 비운다. 리다이렉트는 허용하지 않는다.

`EXPO_PUBLIC_COACH_LOCAL_QA=true`의 `dev-user`만 무인증 Mock 요청을 사용할 수 있다. 해당 경로에는 저장된 운영 토큰을 전달하지 않는다. 실제 계정은 QA 환경변수가 켜져도 HTTPS 및 JWT가 필요하다. 운영 빌드에서 QA 플래그를 활성화하지 않는다.

## API와 화면

| 기능 | 요청 | 처리 |
| --- | --- | --- |
| 새 대화 | POST /api/v1/chat/sessions | 본문 없이 생성 후 session_id 유지 |
| 채팅 | POST /api/v1/chat/stream | POST SSE, start/status/delta/routine_cards/done/error |
| 일반 채팅 | POST /api/v1/chat | 서비스 함수 지원, SSE와 동일 키/본문 계약 |
| 목록 | GET /api/v1/chat/sessions | 100개씩 조회, 이전 대화 더 보기 |
| 기록 | GET /api/v1/chat/sessions/{id} | 200개씩 전체 기록 및 카드 복원 |
| 삭제 | DELETE /api/v1/chat/sessions/{id} | 204 성공, 404는 이미 삭제된 것으로 처리 |
| 사용량 | GET /api/v1/chat/usage | 남은 횟수·서버 limit·KST 초기화 일자 표시 |

- 목록은 서버 데이터가 기준이다. 이전 버전의 기기별 AsyncStorage 목록을 서버 목록에 섞지 않는다.
- `expo/fetch`의 네이티브 스트림을 사용한다. UTF-8 바이트 및 SSE 프레임 경계를 별도로 처리한다. 알 수 없는 이벤트와 heartbeat는 무시한다.
- `delta`는 임시 텍스트이며 `done`만 완료로 인정한다. 최종 answer로 대체해 중복 표시하지 않는다. 중단 시 임시 텍스트를 지운다.
- 추천 카드는 `done`에 포함된 JSON으로 표시하고 기록에서도 복원한다. null 시간·열량은 숨긴다. 카드의 종목명 문자열을 실행 가능한 루틴이나 운동 계획으로 추측하지 않는다. 현재 계약은 표시용 요약이며 자동 계획 저장/시작은 하지 않는다.
- 질문마다 UUID Idempotency-Key를 한 번 만들고, 네트워크 오류·처리 중 오류의 재시도는 같은 키·메시지·session_id를 재사용한다. 앱 실행 중 메모리에 유지하며 앱 재시작 후에는 서버 대화 기록을 확인한다. 미완료 요청의 디스크 복구는 구현하지 않았다.
- HTTP 200 + success=false 및 SSE error도 실패이다. 지원하지 않는 질문·주간 한도는 무조건 재시도하지 않는다. 성공·실패·삭제 후 사용량을 다시 조회한다. 완료된 요청 재생은 잔여 횟수 0이어도 허용한다.
- 사용량 조회 실패 시 임의의 5회/0회를 표시하지 않는다. 요청의 최종 허용 여부는 서버가 판정한다. 서버가 제공한 0회와 초기화 시각이 유효하면 새 질문을 막는다.
- 이용 횟수 바텀시트 하단은 Figma `2626:20144`의 2px blue100 테두리, 14px 진행 막대, 잔여/전체 비율을 사용한다.

## 서버 측 확인 필요

- 실제 공개 주소, Gateway 라우팅 및 JWT issuer/audience/JWKS, SSE 버퍼링·타임아웃 검증 필요.
- 서버에서 영속성·이용 횟수·멱등성 기능을 활성화해야 한다. Idempotency-Key를 보내는데 USE_IDEMPOTENCY=false이면 서버는 403을 반환한다.
- 인계 문서는 실제 인증 Gateway E2E, 운영 APP_ENV/배포, 다중 replica SQLite 운용을 아직 미검증/제한 사항으로 명시한다.
- `/usage.mock_mode`는 현재 True 고정이라는 알려진 문제가 있다. 프론트 기능 분기에 사용하지 않는다. 카드의 is_mock도 실행 권한 판단에 사용하지 않는다.
- 실제 모델 토큰의 실시간 생성이 아니라, 인증 Agent는 완성 답변을 64자씩 보내는 구현이다.
- 웹 배포는 CORS와 Authorization/Idempotency-Key 헤더 허용이 추가로 필요하다. 최종 제품의 검증 대상은 Android APK다.

## 로컬 검증

AI 저장소에서 requirements 설치 후:

```sh
APP_ENV=local USE_MOCK_API=true USE_MOCK_LLM=true USE_MCP_TOOLS=true \
USE_PERSISTENT_SESSIONS=true USE_USAGE_LIMITS=true USE_IDEMPOTENCY=true \
SESSION_DATABASE_PATH=data/frontend-qa.db \
python -m uvicorn app.main:app --host 127.0.0.1 --port 8016
```

프론트: `node scripts/test-chat.cjs`. 실제 로컬 서버: `CHAT_TEST_URL=http://127.0.0.1:8016 node scripts/test-chat.cjs`. 실제 서버 테스트는 성공 질문 1회 사용량을 차감하므로 테스트 DB만 사용한다.

USB: `adb reverse tcp:8016 tcp:8016`. QA APK에 `EXPO_PUBLIC_COACH_API_URL=http://127.0.0.1:8016`, `EXPO_PUBLIC_COACH_LOCAL_QA=true`를 빌드 시 지정한다. 개발용 localhost HTTP 허용은 무시된 Android 로컬 QA 설정에만 둔다.

## 이번 검증 결과

- 타입 검사, 챗봇 서비스·스토어 테스트 통과(인증 갱신, QA 토큰 격리, 한글 바이트 분할, SSE 중단/error, 기록 페이지네이션, 재시도 키 유지, 계정 전환 차단).
- AI 원본 코드의 로컬 서버로 SSE 완료 → 같은 키 REST 재생 → 1회만 차감/2개 메시지만 저장 → 목록·기록·삭제 검증 통과.
- Android Release APK 빌드 및 S24 Ultra 설치. USB 로컬 서버로 질문 전송, 추천 카드, 사용량 4회 및 초기화 날짜 표시를 화면에서 확인. 이후 실기기 질문 1회 추가 사용.
- 운영 Gateway/JWT/실제 사용자 운동 데이터 및 운영 SSE 지연·재연결은 배포 URL 확인 후 공동 검증 필요.
