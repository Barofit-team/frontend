import { Asset } from 'expo-asset';
import { AudioPlayer, AudioSource, createAudioPlayer, setAudioModeAsync } from 'expo-audio';

import { useTtsStore } from '@/stores/useTtsStore';
import { tokenStorage } from '@/services/tokenStorage';

/**
 * 브라우저에서 다운로드해 로컬 폴더(frontend/assets/audio/)에 넣은 MP3 파일 즉시 출력
 * 사용 예: playLocalMp3(require('../../assets/audio/sample1.mp3'), '1세트 종료 피드백');
 */
export async function playLocalMp3(
  assetModule: AudioSource,
  text = '로컬 샘플 MP3 출력',
  /** asset 준비 후 재생 직전에 확인. false면 재생하지 않는다(준비 중 단계가 바뀌었거나 다른 음성이 시작됨) */
  canPlay?: () => boolean,
): Promise<void> {
  try {
    if (typeof assetModule === 'number') {
      const asset = Asset.fromModule(assetModule);
      if (!asset.localUri) {
        await asset.downloadAsync();
      }
      if (canPlay && !canPlay()) return;
      const resolvedUri = asset.localUri || asset.uri;
      if (resolvedUri) {
        await useTtsStore.getState().playAudio({ uri: resolvedUri }, text, 'LOCAL_MP3');
        return;
      }
    }
    if (canPlay && !canPlay()) return;
    await useTtsStore.getState().playAudio(assetModule, text, 'LOCAL_MP3');
  } catch (err) {
    if (__DEV__) console.warn('[TTS] playLocalMp3 error, fallback to Speech:', err);
    useTtsStore.getState().playSpeech(text, 'LOCAL_MP3');
  }
}

/** Workout 세션 저장 성공 후 호출합니다. 인증 응답을 받은 뒤에만 이벤트를 보낼 수 있습니다. */
export async function connectSessionCoach(sessionId: string, customWsUrl?: string): Promise<() => void> {
  const accessToken = await tokenStorage.getAccessToken();
  if (!accessToken) throw new Error('로그인이 필요합니다.');
  const { connectWebSocket, disconnectWebSocket, stop } = useTtsStore.getState();
  connectWebSocket(customWsUrl, { accessToken, sessionId });
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      if (error) reject(error); else resolve();
    };
    const unsubscribe = useTtsStore.subscribe((state) => {
      if (state.socketStatus === 'connected') finish();
      else if (state.socketStatus === 'error' || state.socketStatus === 'disconnected')
        finish(new Error('운동 코칭 연결에 실패했습니다.'));
    });
    const timer = setTimeout(() => finish(new Error('운동 코칭 연결 시간이 초과됐습니다.')), 10000);
    if (useTtsStore.getState().socketStatus === 'connected') finish();
    else if (useTtsStore.getState().socketStatus === 'error') finish(new Error('운동 코칭 연결에 실패했습니다.'));
  }).catch((error: unknown) => {
    disconnectWebSocket();
    throw error;
  });
  return () => { disconnectWebSocket(); stop(); };
}

export interface CountdownBeeper {
  playTick: () => void;
  playStart: () => void;
  dispose: () => void;
}

async function resolveAssetSource(assetModule: AudioSource): Promise<AudioSource> {
  if (typeof assetModule === 'number') {
    const asset = Asset.fromModule(assetModule);
    if (!asset.localUri) await asset.downloadAsync();
    const resolvedUri = asset.localUri || asset.uri;
    if (resolvedUri) return { uri: resolvedUri };
  }
  return assetModule;
}

/**
 * 5초 카운트다운 비프음(4·3·2·1 짧은 삐 + 0초 시작 높은 삐!!) 전용 프리로드 플레이어.
 * 매 초 새로 생성하지 않고 미리 로드해 두어 iOS에서 짧은 비프음이 씹히거나 지연되는 현상을 방지한다.
 */
export function createCountdownBeeper(
  tickAsset: AudioSource,
  startAsset: AudioSource,
): CountdownBeeper {
  let disposed = false;
  let tickPlayer: AudioPlayer | null = null;
  let startPlayer: AudioPlayer | null = null;

  void (async () => {
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        interruptionMode: 'doNotMix',
        allowsRecording: false,
        shouldPlayInBackground: false,
      });
      const [tickSource, startSource] = await Promise.all([
        resolveAssetSource(tickAsset),
        resolveAssetSource(startAsset),
      ]);
      if (disposed) return;
      tickPlayer = createAudioPlayer(tickSource, { keepAudioSessionActive: true });
      startPlayer = createAudioPlayer(startSource, { keepAudioSessionActive: true });
    } catch {
      // 프리로드 실패 시 호출 시점 playLocalMp3로 폴백
    }
  })();

  const replay = (player: AudioPlayer | null, fallbackAsset: AudioSource) => {
    if (disposed) return;
    if (player) {
      try {
        void Promise.resolve(player.seekTo(0))
          .catch(() => {})
          .finally(() => {
            if (!disposed) {
              try { player.play(); } catch { /* 무시 */ }
            }
          });
        return;
      } catch {
        // 아래 폴백으로 진행
      }
    }
    void playLocalMp3(fallbackAsset, '');
  };

  return {
    playTick: () => replay(tickPlayer, tickAsset),
    playStart: () => replay(startPlayer, startAsset),
    dispose: () => {
      disposed = true;
      for (const player of [tickPlayer, startPlayer]) {
        if (!player) continue;
        try {
          player.muted = true;
          player.pause();
          player.remove();
        } catch { /* 이미 해제됨 */ }
      }
      tickPlayer = null;
      startPlayer = null;
    },
  };
}
