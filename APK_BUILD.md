# Android APK 로컬 빌드 가이드

팀원 공유·QA 테스트용 **Android APK**를 로컬에서 빌드하는 가이드입니다.  
*(초기 환경 세팅이 안 되어 있다면 [GETTING_STARTED_ANDROID.md](./GETTING_STARTED_ANDROID.md)를 먼저 진행하세요.)*

---

## 1. 빌드 전 필수 체크 (`.env` 확인)

Release APK는 빌드 시점에 JS 번들과 환경변수가 앱 내부에 고정 포함됩니다. 빌드 전에 반드시 `frontend/.env`를 확인하세요.

```bash
cd frontend
cat .env   # EXPO_PUBLIC_API_URL=https://api.barofit.cloud 등 확인
```

---

## 2. `android/` 네이티브 프로젝트 준비

`.gitignore`에 `/android`가 제외되어 있으므로, `android/` 폴더가 없거나 `app.json`·네이티브 모듈(`modules/`)이 변경된 상태라면 먼저 생성합니다.

```bash
# android 폴더 생성 (이미 있고 네이티브 변경이 없다면 생략 가능)
npx expo prebuild --platform android

# SDK 경로 연결 (local.properties가 없을 때만)
echo "sdk.dir=/opt/homebrew/share/android-commandlinetools" > android/local.properties
```

---

## 3. Release APK 빌드 (팀원 공유·독립 실행용)

Metro 개발 서버 없이 휴대폰에서 단독 실행되는 APK를 만들려면 **`assembleRelease`**를 사용합니다.

```bash
cd android
./gradlew assembleRelease
```

- **생성 경로 (기본 설정 기준)**:  
  `frontend/android/app/build/outputs/apk/release/app-release.apk`  
  *(로컬에서 `android/app/build.gradle`의 `outputFileName`을 수정한 경우에는 해당 파일명으로 생성됩니다.)*

> **참고**: `./gradlew assembleDebug`로 만든 `app-debug.apk`는 Metro 서버 연결이 필요한 개발용이므로, 공유용은 반드시 `assembleRelease`를 사용하세요.

---

## 4. 실기기 설치 방법

1. **파일 직접 전달**: 생성된 `app-release.apk`를 메신저·드라이브 등으로 전달해 Android 폰에서 열기 *(출처를 알 수 없는 앱 설치 허용 필요)*

---

## 5. 자주 쓰는 빌드 명령어 요약

| 목적 | 명령어 (`frontend/android` 기준) | 생성 위치 |
| :--- | :--- | :--- |
| **Release APK (공유용)** | `./gradlew assembleRelease` | `app/build/outputs/apk/release/app-release.apk` |
| **Play 스토어용 AAB** | `./gradlew bundleRelease` | `app/build/outputs/bundle/release/app-release.aab` *(별도 Release Keystore 서명 필요)* |
| **빌드 캐시 초기화 후 재빌드** | `./gradlew clean && ./gradlew assembleRelease` | `app/build/outputs/apk/release/app-release.apk` |
