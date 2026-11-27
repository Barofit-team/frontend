import {
  AudioPlayer,
  AudioSource,
  createAudioPlayer,
  setAudioModeAsync,
  setIsAudioActiveAsync,
} from 'expo-audio';
import { create } from 'zustand';
import * as Speech from 'expo-speech';

import {
  BackendCoachingPayload,
  CoachingAuthentication,
  CoachingEvent,
  CoachMessage,
  SocketConnectionStatus,
} from '@/types/tts';
import { devLog, devWarn } from '@/utils/devLog';

let wsInstance: WebSocket | null = null;
let activePlayer: AudioPlayer | null = null;
let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
let speechGeneration = 0;
/**
 * 서버 응답에는 요청 식별자가 없어(type·text·audio·timestamp만 옴) 마지막으로 보낸 eventType으로만 응답을 대조한다.
 * stop()·연결 해제가 이 값을 비우므로 일시정지·단계 전환 이후 도착한 이전 요청의 응답은 재생하지 않는다.
 */
let pendingEventType: string | null = null;

async function ensureAudioMode(): Promise<void> {
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'mixWithOthers',
      allowsRecording: false,
      shouldPlayInBackground: false,
    });
    if (typeof setIsAudioActiveAsync === 'function') {
      await setIsAudioActiveAsync(true);
    }
  } catch {
    // 오디오 모드 설정 실패 시 기본 모드로 동작
  }
}

async function cleanupSpeech(): Promise<void> {
  try {
    await Speech.stop();
  } catch {
    // 무시
  }
}

function clearFallbackTimer(): void {
  if (fallbackTimer) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
}

function releaseActivePlayer(): void {
  clearFallbackTimer();
  if (!activePlayer) return;
  const player = activePlayer;
  activePlayer = null;
  try {
    player.pause();
    player.remove();
  } catch {
    // 이미 해제된 경우 무시
  }
}

const getDefaultWsUrl = () => {
  const apiUrl = (process.env.EXPO_PUBLIC_API_URL || 'http://localhost:3002').replace(/\/+$/, '');
  const wsBase = apiUrl.replace(/^http/, 'ws');
  return `${wsBase}/ws/coaching`;
};

interface TtsState {
  socketStatus: SocketConnectionStatus;
  wsUrl: string;
  isPlaying: boolean;
  currentText: string;
  lastMessage: CoachMessage | null;

  connectWebSocket: (customUrl?: string, auth?: CoachingAuthentication) => void;
  sendCoachEvent: (event: CoachingEvent) => boolean;
  disconnectWebSocket: () => void;
  playAudio: (source: AudioSource, text?: string, type?: string) => Promise<void>;
  /** onDone: 이 발화가 끝까지 재생(또는 오류)됐을 때만 호출. stop·다른 발화로 중단되면 호출하지 않는다 */
  playSpeech: (text: string, type?: string, onDone?: () => void) => void;
  stop: () => void;
}

export const useTtsStore = create<TtsState>((set, get) => ({
  socketStatus: 'disconnected',
  wsUrl: getDefaultWsUrl(),
  isPlaying: false,
  currentText: '',
  lastMessage: null,

  // 1. 운동 시작 시 웹소켓 연결 및 백엔드 오디오 수신 리스닝
  connectWebSocket: (customUrl?: string, auth?: CoachingAuthentication) => {
    const targetUrl = customUrl || get().wsUrl;

    if (wsInstance) {
      wsInstance.onclose = null;
      wsInstance.close();
      wsInstance = null;
    }
    pendingEventType = null;

    if (!auth?.accessToken || !auth.sessionId) {
      devWarn('WS', 'connect skipped: accessToken/sessionId 없음');
      set({ socketStatus: 'error', wsUrl: targetUrl });
      return;
    }
    devLog('WS', `connecting ${targetUrl}`, { sessionId: auth.sessionId });
    set({ socketStatus: 'connecting', wsUrl: targetUrl });

    try {
      const ws = new WebSocket(targetUrl);
      wsInstance = ws;

      ws.onopen = () => {
        if (wsInstance !== ws) return;
        ws.send(JSON.stringify({ type: 'AUTH', accessToken: auth.accessToken, sessionId: auth.sessionId }));
      };

      ws.onmessage = (event) => {
        if (wsInstance !== ws) return;
        const raw = String(event.data ?? '').trim();
        if (!raw) return;

        try {
          const payload = JSON.parse(raw) as BackendCoachingPayload;
          if (payload.type === 'AUTH_OK') {
            devLog('WS', 'AUTH_OK (connected)');
            if (wsInstance === ws) set({ socketStatus: 'connected' });
            return;
          }
          devLog('WS', `← ${payload.type ?? 'UNKNOWN'}`, payload);
          if (!payload.text) return;
          if (!payload.type || payload.type !== pendingEventType) {
            devLog('WS', `← ${payload.type ?? 'UNKNOWN'} 무시 (대기 중인 요청 ${pendingEventType ?? '없음'})`);
            return;
          }
          pendingEventType = null;
          const label = payload.text || '백엔드 코칭 음성';
          const type = payload.type || 'BACKEND_PUSH';

          if (payload.audioUrl) {
            get().playAudio({ uri: payload.audioUrl }, label, type);
          } else if (payload.audioBase64) {
            const cleanBase64 = payload.audioBase64.replace(/^data:audio\/\w+;base64,/, '');
            get().playAudio({ uri: `data:audio/mp3;base64,${cleanBase64}` }, label, type);
          } else {
            get().playSpeech(label, type);
          }
        } catch (err) {
          devWarn('WS', 'invalid message (JSON 파싱 실패)', { raw: raw.slice(0, 300), error: String(err) });
        }
      };

      ws.onerror = (event) => {
        devWarn('WS', 'error', { message: (event as unknown as { message?: string }).message });
        if (wsInstance === ws) set({ socketStatus: 'error' });
      };

      ws.onclose = (event) => {
        if (wsInstance !== ws) return;
        devLog('WS', 'closed', { code: event.code, reason: event.reason });
        set({ socketStatus: get().socketStatus === 'connecting' ? 'error' : 'disconnected' });
        wsInstance = null;
      };
    } catch (err) {
      devWarn('WS', 'connect failed', err);
      set({ socketStatus: 'error' });
    }
  },

  sendCoachEvent: (event) => {
    if (!wsInstance || wsInstance.readyState !== WebSocket.OPEN || get().socketStatus !== 'connected') {
      devLog('WS', `→ ${event.eventType} 미전송 (socket ${get().socketStatus}) → 로컬 폴백`);
      return false;
    }
    try {
      wsInstance.send(JSON.stringify({ type: 'COACH_EVENT', ...event }));
      pendingEventType = event.eventType;
      devLog('WS', `→ ${event.eventType}`, event);
      return true;
    } catch (err) {
      devWarn('WS', `→ ${event.eventType} send failed`, err);
      return false;
    }
  },

  disconnectWebSocket: () => {
    if (wsInstance) {
      wsInstance.onclose = null;
      wsInstance.close();
      wsInstance = null;
    }
    pendingEventType = null;
    set({ socketStatus: 'disconnected' });
  },

  // 2. MP3 오디오 출력 (백엔드 수신 오디오 및 로컬 assets/audio/*.mp3 공용)
  playAudio: async (source: AudioSource, text = '코칭 음성 출력', type = 'AUDIO') => {
    get().stop();
    await ensureAudioMode();

    const msg: CoachMessage = {
      id: `${Date.now()}`,
      text,
      type,
      timestamp: new Date().toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };

    set({
      isPlaying: true,
      currentText: text,
      lastMessage: msg,
    });

    try {
      const isRemoteHttp =
        typeof source === 'object' &&
        source !== null &&
        'uri' in source &&
        typeof source.uri === 'string' &&
        /^https?:\/\//.test(source.uri);
      const player = createAudioPlayer(source, {
        downloadFirst: isRemoteHttp,
        keepAudioSessionActive: true,
      });
      activePlayer = player;
      let started = false;

      player.addListener('playbackStatusUpdate', (status) => {
        const statusWithError = status as typeof status & { error?: string | null };
        if (statusWithError.error) {
          devWarn('TTS', `MP3 error → Speech 폴백 (${type})`, { error: statusWithError.error });
          clearFallbackTimer();
          if (activePlayer === player && !started && text) {
            get().playSpeech(text, type);
          }
          return;
        }
        if (status.currentTime > 0.05) {
          if (!started) devLog('TTS', `▶ MP3 ${type} (${status.duration.toFixed(1)}s): ${text}`);
          started = true;
          clearFallbackTimer();
        }
        if (status.didJustFinish) {
          if (status.duration > 0 || started) {
            started = true;
            clearFallbackTimer();
            set({ isPlaying: false, currentText: '' });
            if (activePlayer === player) {
              releaseActivePlayer();
            } else {
              try {
                player.remove();
              } catch {
                // 무시
              }
            }
          } else if (activePlayer === player && text) {
            devWarn('TTS', `MP3 길이 0 → Speech 폴백 (${type})`);
            clearFallbackTimer();
            get().playSpeech(text, type);
          }
        }
      });

      player.play();

      if (text) {
        fallbackTimer = setTimeout(() => {
          fallbackTimer = null;
          if (activePlayer === player && !started) {
            devWarn('TTS', `MP3 900ms 내 미시작 → Speech 폴백 (${type})`);
            get().playSpeech(text, type);
          }
        }, 900);
      }
    } catch (err) {
      devWarn('TTS', `MP3 player 생성 실패 → Speech 폴백 (${type})`, err);
      if (text) get().playSpeech(text, type);
      else set({ isPlaying: false, currentText: '' });
    }
  },

  playSpeech: (text, type = 'LOCAL_SPEECH', onDone) => {
    if (!text.trim()) return;
    devLog('TTS', `▶ Speech ${type}: ${text}`);
    releaseActivePlayer();
    const generation = ++speechGeneration;
    const msg: CoachMessage = { id: `${Date.now()}`, text, type,
      timestamp: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) };
    set({ isPlaying: true, currentText: text, lastMessage: msg });
    void ensureAudioMode();
    const speakNow = () => {
      if (speechGeneration !== generation) return;
      Speech.speak(text, { language: 'ko-KR',
        onDone: () => {
          if (speechGeneration !== generation) return;
          set({ isPlaying: false, currentText: '' });
          onDone?.();
        },
        onStopped: () => { if (speechGeneration === generation) set({ isPlaying: false, currentText: '' }); },
        onError: (err) => {
          devWarn('TTS', `Speech error (${type})`, err);
          if (speechGeneration !== generation) return;
          set({ isPlaying: false });
          onDone?.();
        },
      });
    };
    void Speech.stop().then(speakNow, speakNow);
  },

  stop: () => {
    speechGeneration++;
    pendingEventType = null;
    void cleanupSpeech();
    releaseActivePlayer();
    set({ isPlaying: false, currentText: '' });
  },
}));
