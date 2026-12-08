import { reportAiFailure } from '@/services/aiFailureTelemetry';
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
/** 서버 무응답 시 로컬 대체 타이머(대기 중인 요청 1건). 새 요청·stop()·연결 변경이 정리한다 */
let replyTimer: ReturnType<typeof setTimeout> | null = null;

function clearReplyTimer(): void {
  if (replyTimer) {
    clearTimeout(replyTimer);
    replyTimer = null;
  }
}

/** 재생 중인 서버 응답의 eventType(응답 재생이 끝나거나 stop()이면 비움) */
let playingReply: string | null = null;
/** awaitReply: 해당 응답의 재생이 끝나면(또는 한도가 지나면) 이어갈 안내 1건. stop()이 취소한다 */
let replyWaiter: { eventType: string; next: () => void; timer: ReturnType<typeof setTimeout> } | null = null;

function dropReplyWaiter(): void {
  if (replyWaiter) {
    clearTimeout(replyWaiter.timer);
    replyWaiter = null;
  }
}

function settleReplyWaiter(eventType: string): void {
  if (!replyWaiter || replyWaiter.eventType !== eventType) return;
  const { next } = replyWaiter;
  dropReplyWaiter();
  next();
}

/** 재생만 멈추고 대기 중인 요청을 무효화한다. stop()과 같되 awaitReply 대기는 남긴다(응답 자신의 재생 시작에 쓰임) */
function haltPlayback(): void {
  speechGeneration++;
  pendingEventType = null;
  clearReplyTimer();
  void cleanupSpeech();
  releaseActivePlayer();
  useTtsStore.setState({ isPlaying: false, currentText: '' });
}

/** 서버 응답이 timeoutMs 안에 오지 않으면 text를 로컬 Speech로 재생. canPlay가 false면(단계가 바뀜 등) 생략 */
export interface CoachReplyFallback {
  text: string;
  timeoutMs: number;
  canPlay?: () => boolean;
}

let speechStopPromise: Promise<void> = Promise.resolve();
let audioSessionActivated = false;

async function ensureAudioMode(): Promise<void> {
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'doNotMix',
      allowsRecording: false,
      shouldPlayInBackground: false,
    });
    if (!audioSessionActivated && typeof setIsAudioActiveAsync === 'function') {
      await setIsAudioActiveAsync(true);
      audioSessionActivated = true;
    }
  } catch {
    // 오디오 모드 설정 실패 시 기본 모드로 동작
  }
}

function cleanupSpeech(): Promise<void> {
  const next = speechStopPromise.then(async () => {
    try {
      await Speech.stop();
    } catch {
      // 무시
    }
  });
  speechStopPromise = next;
  return next;
}

function clearFallbackTimer(): void {
  if (fallbackTimer) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
}

/** 해제한 플레이어는 늦게 재생을 시작해도 들리지 않도록 무음 처리 후 정지·해제한다 */
function silencePlayer(player: AudioPlayer): void {
  try {
    player.muted = true;
    player.pause();
    player.remove();
  } catch {
    // 이미 해제된 경우 무시
  }
}

function releaseActivePlayer(): void {
  clearFallbackTimer();
  if (!activePlayer) return;
  const player = activePlayer;
  activePlayer = null;
  silencePlayer(player);
}

const getDefaultWsUrl = () => {
  const apiUrl = (process.env.EXPO_PUBLIC_API_URL || 'http://localhost:3002').replace(/\/+$/, '');
  const wsBase = apiUrl.replace(/^http/, 'ws');
  return `${wsBase}/ws/coaching`;
};

function sanitizeFeedbackMessages(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [code, text] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof text === 'string' && text.trim().length > 0 && /^[A-Z][A-Z0-9_]{1,49}$/.test(code)) {
      result[code] = text.trim();
    }
  }
  return result;
}

interface TtsState {
  socketStatus: SocketConnectionStatus;
  wsUrl: string;
  isPlaying: boolean;
  currentText: string;
  lastMessage: CoachMessage | null;
  /** 서버 AUTH_OK에서 내려준 오류 코드 -> 기본 교정 문구 맵(단일 원본은 서버) */
  feedbackMessages: Record<string, string>;

  setFeedbackMessages: (messages: Record<string, string>) => void;
  connectWebSocket: (customUrl?: string, auth?: CoachingAuthentication) => void;
  /** fallback: 전송 성공 후 서버 무응답이면 로컬 대체. 대체 시점 이후 도착한 같은 요청의 응답은 버린다 */
  sendCoachEvent: (event: CoachingEvent, fallback?: CoachReplyFallback) => boolean;
  disconnectWebSocket: () => void;
  /**
   * eventType 서버 응답을 기다렸다가(최대 replyMs) 도착하면 끝까지 들은 뒤 next. 미도착이면 이후 응답을 버리고 next.
   * 재생 중이어도 maxMs가 지나면 next(끊기는 next 쪽 stop()이 한다). 대기·재생 중인 응답이 없거나 maxMs ≤ 0이면 바로 next
   */
  awaitReply: (eventType: string, limits: { replyMs: number; maxMs: number }, next: () => void) => void;
  /** onDone: 끝까지 재생(또는 폴백 Speech 종료·오류)됐을 때 1회. 중단되면 호출하지 않는다 */
  playAudio: (source: AudioSource, text?: string, type?: string, onDone?: () => void) => Promise<void>;
  /**
   * onDone: 이 발화가 끝까지 재생(또는 오류)됐을 때만 호출. stop·다른 발화로 중단되면 호출하지 않는다.
   * completed: 끝까지 재생됐으면 true, 오류로 끝났으면 false(정상 안내 여부를 기록할 때만 쓴다)
   */
  playSpeech: (text: string, type?: string, onDone?: (completed: boolean) => void) => void;
  stop: () => void;
}

export const useTtsStore = create<TtsState>((set, get) => ({
  socketStatus: 'disconnected',
  wsUrl: getDefaultWsUrl(),
  isPlaying: false,
  currentText: '',
  lastMessage: null,
  feedbackMessages: {},

  setFeedbackMessages: (messages) => set({ feedbackMessages: sanitizeFeedbackMessages(messages) }),

  // 1. 운동 시작 시 웹소켓 연결 및 백엔드 오디오 수신 리스닝
  connectWebSocket: (customUrl?: string, auth?: CoachingAuthentication) => {
    const targetUrl = customUrl || get().wsUrl;

    if (wsInstance) {
      wsInstance.onclose = null;
      wsInstance.close();
      wsInstance = null;
    }
    pendingEventType = null;
    clearReplyTimer();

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
            const feedbackMessages = sanitizeFeedbackMessages(payload.feedbackMessages);
            if (wsInstance === ws) {
              set(
                Object.keys(feedbackMessages).length > 0
                  ? { socketStatus: 'connected', feedbackMessages }
                  : { socketStatus: 'connected' },
              );
            }
            return;
          }
          devLog('WS', `← ${payload.type ?? 'UNKNOWN'}`, payload);
          if (!payload.text) return;
          if (!payload.type || payload.type !== pendingEventType) {
            devLog('WS', `← ${payload.type ?? 'UNKNOWN'} 무시 (대기 중인 요청 ${pendingEventType ?? '없음'})`);
            return;
          }
          pendingEventType = null;
          clearReplyTimer();
          const label = payload.text || '백엔드 코칭 음성';
          const type = payload.type || 'BACKEND_PUSH';
          // 이 응답을 기다리는 안내(awaitReply)는 응답 재생이 끝난 뒤 이어간다
          const finishReply = () => {
            if (playingReply === type) playingReply = null;
            settleReplyWaiter(type);
          };

          if (payload.audioUrl) {
            get().playAudio({ uri: payload.audioUrl }, label, type, finishReply);
          } else if (payload.audioBase64) {
            const cleanBase64 = payload.audioBase64.replace(/^data:audio\/\w+;base64,/, '');
            get().playAudio({ uri: `data:audio/mp3;base64,${cleanBase64}` }, label, type, finishReply);
          } else {
            get().playSpeech(label, type, finishReply);
          }
          playingReply = type;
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

  sendCoachEvent: (event, fallback) => {
    if (!wsInstance || wsInstance.readyState !== WebSocket.OPEN || get().socketStatus !== 'connected') {
      devLog('WS', `→ ${event.eventType} 미전송 (socket ${get().socketStatus}) → 로컬 폴백`);
      return false;
    }
    try {
      wsInstance.send(JSON.stringify({ type: 'COACH_EVENT', ...event }));
      pendingEventType = event.eventType;
      clearReplyTimer(); // 새 요청이 이전 요청의 대기(응답·대체)를 대신한다
      if (fallback) {
        replyTimer = setTimeout(() => {
          replyTimer = null;
          if (pendingEventType !== event.eventType) return;
          // 이후 도착하는 이 요청의 서버 응답은 버린다(같은 eventType 새 요청 전까지)
          pendingEventType = null;
          if (fallback.canPlay && !fallback.canPlay()) {
            devLog('WS', `← ${event.eventType} ${fallback.timeoutMs}ms 무응답 → 로컬 대체 생략(현재 단계에서 무효)`);
            return;
          }
          devWarn('WS', `← ${event.eventType} ${fallback.timeoutMs}ms 무응답 → 로컬 대체`);
          get().playSpeech(fallback.text, event.eventType);
        }, fallback.timeoutMs);
      }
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
    clearReplyTimer();
    set({ socketStatus: 'disconnected' });
  },

  awaitReply: (eventType, { replyMs, maxMs }, next) => {
    dropReplyWaiter();
    // 재생 중 판단은 실제 재생 상태도 함께 본다(다른 재생에 밀려 끝난 응답을 기다리지 않음)
    const replyPlaying = () => playingReply === eventType && get().isPlaying;
    if (maxMs <= 0 || (pendingEventType !== eventType && !replyPlaying())) {
      next();
      return;
    }
    // 대기 중이던 응답은 이후 도착해도 버리고(다음 안내와 겹치지 않게) 다음 안내로 넘어간다
    const giveUp = (reason: string) => {
      devLog('WS', `← ${eventType} ${reason} → 다음 안내`);
      if (pendingEventType === eventType) {
        pendingEventType = null;
        clearReplyTimer();
      }
      settleReplyWaiter(eventType);
    };
    const timer = setTimeout(() => {
      if (!replyWaiter) return;
      if (!replyPlaying()) { giveUp(`${Math.min(replyMs, maxMs)}ms 무응답`); return; }
      replyWaiter.timer = setTimeout(() => giveUp('재생 중 준비시간 부족'), Math.max(0, maxMs - replyMs));
    }, Math.min(replyMs, maxMs));
    replyWaiter = { eventType, next, timer };
  },

  // 2. MP3 오디오 출력 (백엔드 수신 오디오 및 로컬 assets/audio/*.mp3 공용)
  playAudio: async (source: AudioSource, text = '코칭 음성 출력', type = 'AUDIO', onDone) => {
    haltPlayback();
    const generation = ++speechGeneration;
    // 완료(또는 폴백 Speech 종료)를 1회만 알린다. 중단된 재생은 호출하지 않는다(폴백 Speech가 세대로 걸러냄)
    let completed = false;
    const complete = () => {
      if (completed) return;
      completed = true;
      onDone?.();
    };
    await Promise.all([ensureAudioMode(), cleanupSpeech()]);
    // 오디오 모드 준비 중 stop()·새 재생이 있었으면 이 요청은 무효(BUG-01: 늦게 만든 플레이어가 새 음성과 겹침)
    if (speechGeneration !== generation) {
      devLog('TTS', `MP3 ${type} 취소 (오디오 준비 중 중단·새 재생)`);
      return;
    }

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
        // 해제된(중단·폴백·새 재생으로 교체된) 플레이어의 늦은 이벤트는 새 재생 상태를 건드리지 않고 소리만 막는다
        if (activePlayer !== player) {
          if (status.playing) silencePlayer(player);
          return;
        }
        const statusWithError = status as typeof status & { error?: string | null };
        if (statusWithError.error) {
          devWarn('TTS', `MP3 error → Speech 폴백 (${type})`, { error: statusWithError.error });
          clearFallbackTimer();
          if (!started && text) {
            get().playSpeech(text, type, complete);
          } else {
            complete();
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
            releaseActivePlayer();
            complete();
          } else if (text) {
            devWarn('TTS', `MP3 길이 0 → Speech 폴백 (${type})`);
            clearFallbackTimer();
            get().playSpeech(text, type, complete);
          } else {
            complete();
          }
        }
      });

      player.play();

      if (text) {
        fallbackTimer = setTimeout(() => {
          fallbackTimer = null;
          if (activePlayer === player && !started) {
            devWarn('TTS', `MP3 900ms 내 미시작 → Speech 폴백 (${type})`);
            get().playSpeech(text, type, complete);
          }
        }, 900);
      }
    } catch (err) {
      devWarn('TTS', `MP3 player 생성 실패 → Speech 폴백 (${type})`, err);
      if (text) get().playSpeech(text, type, complete);
      else {
        set({ isPlaying: false, currentText: '' });
        complete();
      }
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
    // onDone은 이 발화가 현재 재생일 때 한 번만(완료 또는 오류). 오류여도 다음 안내는 이어간다(운동을 막지 않음)
    let settled = false;
    const finish = (completed: boolean) => {
      if (settled || speechGeneration !== generation) return;
      settled = true;
      set({ isPlaying: false, currentText: '' });
      onDone?.(completed);
    };
    const speakNow = () => {
      if (speechGeneration !== generation) return;
      const fail = (err: unknown) => {
        if (settled || speechGeneration !== generation) return;
        reportAiFailure('LOCAL_TTS_FAILED');
        devWarn('TTS', `Speech error (${type}) → 로컬 음성 실패, 운동은 계속`, err);
        finish(false);
      };
      try {
        Speech.speak(text, { language: 'ko-KR',
          onDone: () => finish(true),
          onStopped: () => { if (speechGeneration === generation) set({ isPlaying: false, currentText: '' }); },
          onError: fail,
        });
      } catch (err) {
        fail(err);
      }
    };
    void cleanupSpeech().then(speakNow, speakNow);
  },

  stop: () => {
    haltPlayback();
    dropReplyWaiter();
    playingReply = null;
  },
}));
