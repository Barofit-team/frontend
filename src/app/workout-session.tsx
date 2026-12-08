import { hasCelebrationToday } from '@/services/celebrationDay';
import { getEngagement } from '@/services/engagementService';
/** 서버 운동 세션과 코칭 연결 화면. AI 측정 결과 연동 전에는 세트 완료를 추정하지 않습니다. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SESSION_CONFIG, type PoseFrame, type SessionPhase as ControllerPhase, type SessionState as ControllerState } from '@barofit/pose';
import { randomUUID } from 'expo-crypto';
import { useKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PrepColors } from '@/components/workout-preparation/palette';
import { ExerciseCameraArea } from '@/components/workout-session/ExerciseCameraArea';
import { AutoPauseOverlay } from '@/components/workout-session/AutoPauseOverlay';
import { PhaseTimer } from '@/components/workout-session/PhaseTimer';
import { SessionStage } from '@/components/workout-session/SessionStage';
import { SessionColors } from '@/components/workout-session/sessionPalette';
import { countSets, estimateRemainingSeconds, recognitionGuideText, routineSummaryOf } from '@/components/workout-session/sessionProgress';
import {
  EXERCISES,
  START_COUNTDOWN_SECONDS,
  type ExerciseConfig,
  type RoutineItem,
} from '@/components/workout-session/sessionConfig';
import {
  INITIAL_PHASE,
  nextPhase,
  phaseDurationSeconds,
  type ActivePhase,
  type SessionPhase,
} from '@/components/workout-session/sessionFlow';
import { WorkoutCompleteView } from '@/components/workout-session/WorkoutCompleteView';
import { composeExerciseStartText } from '@/components/workout-session/sessionAnnouncement';
import { poseBodyView } from '@/services/poseExerciseIds';
import { createWorkoutSessionDraft, type WorkoutSessionSync, type WorkoutStatus } from '@/services/workoutSessionService';
import { clearLocalWorkout, flushWorkoutQueue, getLocalWorkout, pendingCount, queueSession, savePosition, settleStaleWorkout } from '@/services/offlineWorkout';
import { kstDateOf, kstDateOfIso } from '@/services/kstDate';
import { createExerciseAnalyzer, createPosePipeline } from '@/services/posePipeline';
import { SESSION_WATCHDOG_MS, sessionNow } from '@/services/sessionClock';
import { useAuthStore } from '@/stores/useAuthStore';
import type { WorkoutDraft } from '@/stores/useWorkoutDraftStore';
import { connectSessionCoach, createCountdownBeeper, playLocalMp3, type CountdownBeeper } from '@/services/ttsService';
import { useTtsStore } from '@/stores/useTtsStore';
import { useTodayRoutineStore } from '@/stores/useTodayRoutineStore';
import { useWorkoutResultStore } from '@/stores/useWorkoutResultStore';
import { useWorkoutDraftStore } from '@/stores/useWorkoutDraftStore';
import { devLog } from '@/utils/devLog';

/**
 * none: 정상 진행 / paused: 일시 정지 화면 / stop-confirm: 중단 확인 시트 /
 * resuming: 운동 재개 전 5초 카운트다운 (Phase 타이머는 계속 정지 상태)
 */
type PauseState = 'none' | 'paused' | 'stop-confirm' | 'resuming';

/**
 * 일시 정지 상태가 바뀐 직후 이 시간 동안은 화면 탭을 무시합니다.
 * (예: X를 빠르게 두 번 탭 → 일시 정지 직후 같은 위치의 X가 다시 눌려 중단 시트가 열리는 것 방지)
 */
const TAP_LOCK_MS = 400;


/** 5초 카운트다운 비프음(4·3·2·1 짧은 삐 + 0초 시작 높은 삐!!) */
const COUNTDOWN_TICK_AUDIO = require('../../assets/audio/countdown_tick.wav');
const SESSION_START_AUDIO = require('../../assets/audio/session_start.wav');
/** 서버 ElevenLabs 동일 보이스로 프리렌더된 고정 안내 MP3 */
const BODY_LOST_AUDIO = require('../../assets/audio/body_lost.mp3');
const WORKOUT_FINISH_AUDIO = require('../../assets/audio/workout_finish.mp3');
const BODY_LOST_TTS_TEXT = '카메라에 전신이 감지되지 않습니다.';
const WORKOUT_FINISH_TTS_TEXT = '오늘 운동을 마쳤습니다. 수고하셨습니다.';
/**
 * 서버 코칭 응답(EXERCISE_START·REP_FEEDBACK) 대기 한도. 넘으면 로컬 Speech로 대체하고 늦은 응답은 버린다.
 */
const COACH_REPLY_TIMEOUT_MS = 3000;
const COACHING_FEEDBACK_CACHE_KEY = '@barofit/coaching_feedback_messages_v1';
/** 세트 수행 중 실시간 자세 교정(REP_FEEDBACK) 발화 여부. false여도 세트 종료 SET_FEEDBACK용 오류 집계는 계속 수행한다. */
const ENABLE_REP_FEEDBACK = false;
/** 종목 간 휴식에서 다음 종목 설명(EXERCISE_START)을 시작하는 남은 시간(초) */
const NEXT_EXERCISE_INTRO_TRIGGER_SECONDS = 20;
/** 운동 시작 직전 5초 카운트다운: 남은 4·3·2·1초에 짧은 삐 × 4 + 0초(운동 시작)에 높은 삐!! */
const COUNTDOWN_BEEP_START_SECONDS = 4;

/** 일시 정지 화면·중단 시트에 표시할 진행 상태 문구 */
function describePause(phase: ActivePhase, exerciseName: string) {
  switch (phase.kind) {
    case 'exercising':
      return {
        set: phase.set,
        subtitle: `세트 ${phase.set} 진행 중`,
        statusText: `${exerciseName} · ${phase.set}세트 진행 중`,
      };
    case 'countdown':
      return {
        set: phase.set,
        subtitle: `세트 ${phase.set} 시작 전`,
        statusText: `${exerciseName} · ${phase.set}세트 시작 전`,
      };
    case 'resting':
      return {
        set: phase.completedSet,
        subtitle: `세트 ${phase.completedSet} 완료 · 휴식 중`,
        statusText: `${exerciseName} · ${phase.completedSet}세트 완료`,
      };
  }
}

/** 목표값을 읽을 세트 번호. 휴식 중에는 휴식 뒤 이어질 같은 종목의 다음 세트 */
function targetSetNumber(phase: ActivePhase) {
  return phase.kind === 'resting' ? phase.completedSet + 1 : phase.set;
}

const isTargetReps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

/**
 * 현재 세트의 목표 횟수. REPS 종목이 아니거나 목표를 결정할 수 없으면 null (임의 목표로 세트를 완료하지 않는다).
 *  - 서버 snapshot 세트 목표가 있으면 해당 세트의 targetReps
 *  - 명시적 로컬 세트 증가(세트 수 > 서버 세트 수)로 생긴 세트만 백엔드 정책과 같이 마지막 세트 목표를 복사
 *  - snapshot 세트 목표가 아예 없는 DEV·기존 테스트 환경만 종목 단위 목표(session.reps) 사용
 *  - 그 외 목표 누락·배열 길이 불일치는 다른 세트 값으로 대체하지 않는다
 */
function resolveTargetReps(
  item: RoutineItem | undefined,
  session: { sets: number; defaultSets: number; reps: number; measurementType: 'REPS' | 'DURATION' } | undefined,
  setNumber: number,
): number | null {
  if (session?.measurementType !== 'REPS') return null;
  const targets = item?.targets;
  if (!targets) return isTargetReps(session.reps) ? session.reps : null;
  const target = targets[setNumber - 1];
  if (target) return isTargetReps(target.targetReps) ? target.targetReps : null;
  const locallyAdded = session.sets > session.defaultSets && targets.length === session.defaultSets
    && setNumber > targets.length && setNumber <= session.sets;
  const last = targets.at(-1)?.targetReps;
  return locallyAdded && isTargetReps(last) ? last : null;
}

/** 운동 세션이 완료되기 전까지 화면 자동 절전을 방지한다. */
function SessionKeepAwake() {
  useKeepAwake('barofit-workout-session', { suppressDeactivateWarnings: true });
  return null;
}

export default function WorkoutSessionScreen() {
  const insets = useSafeAreaInsets();
  const owner = useAuthStore(state => state.user?.id);
  const params = useLocalSearchParams<{ resume?: string }>();
  const resumeDraft = useRef(params.resume === '1' ? useWorkoutDraftStore.getState().draft : null);
  /**
   * 운동 이어하기는 중단 당시 단계(운동 중·휴식·준비)·횟수·남은 시간과 무관하게
   * 첫 시작과 동일한 20초 시작 카운트다운(15초 종목 설명 + 5초 카운트 비프)으로 시작한다.
   */
  const initialPhase: SessionPhase = !resumeDraft.current
    ? INITIAL_PHASE
    : {
        id: 0,
        kind: 'countdown',
        exerciseIndex: resumeDraft.current.exerciseIndex,
        set: resumeDraft.current.phase === 'resting' ? resumeDraft.current.set + 1 : resumeDraft.current.set,
      };
  const sessions = useTodayRoutineStore((state) => state.sessions);
  const snapshot = useTodayRoutineStore((state) => state.routineSnapshot);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const serverSession = useRef<{ sessionId: string; session: WorkoutSessionSync } | null>(null);
  const startPromise = useRef<Promise<{ sessionId: string; session: WorkoutSessionSync }> | null>(null);
  const updateQueue = useRef<Promise<void>>(Promise.resolve());
  const running = useRef<{ started: number; kind: 'active' | 'rest' } | null>(null);
  const remainingRef = useRef(START_COUNTDOWN_SECONDS);
  const positionRef = useRef<WorkoutDraft | null>(resumeDraft.current);
  const coachCleanup = useRef<(() => void) | null>(null);
  const coachAttempting = useRef(false);
  const elapsed = useRef({ activeMs: 0, restMs: 0 });
  const phaseRef = useRef<SessionPhase>(initialPhase);

  // 카메라 바인딩과 TTS 시작이 같은 타이밍에 몰리면(기기 쪽 리소스 경합) 카메라가 잠깐
  // 끊겼다 자동 복구되는 현상이 있어, 첫 안내 음성은 카메라가 준비된 뒤로 미룬다.
  const [cameraReady, setCameraReadyState] = useState(false);
  const cameraReadyRef = useRef(false);
  const pendingCameraReadyAction = useRef<(() => void) | null>(null);
  const handleCameraReady = useCallback(() => {
    cameraReadyRef.current = true;
    setCameraReadyState(true);
  }, []);
  const runWhenCameraReady = useCallback((action: () => void) => {
    if (cameraReadyRef.current) action();
    else pendingCameraReadyAction.current = action;
  }, []);
  /**
   * 종목 첫 세트 시작 카운트다운 안내(phase당 1회): (종목 간이면 휴식 안내 +) [종목 이름] [촬영 방향] → 핵심 팁(EXERCISE_START 서버 TTS).
   * 앞 발화가 끝난 뒤(onDone) 팁을 요청해 서로 끊지 않는다. 서버 미연결·무응답(COACH_REPLY_TIMEOUT_MS)이면 남은 준비시간 안에
   * 읽을 수 있을 때만 introTtsText를 로컬로 읽는다. 선정 규칙(이슈 #96 D1·D3, 팁 > 이름 = 방향 > 휴식)은 planExerciseIntro.
   * 카운트다운이 끝나거나(운동 시작) 일시정지되면 남은 안내는 재생하지 않는다. 타이머는 건드리지 않는다.
   */
  const announcedPhaseId = useRef<number | null>(null);
  /** 종목 간 휴식 후반부(남은 시간 <= 20초)에 실행할 다음 종목 EXERCISE_START 예약 */
  const pendingNextIntroRef = useRef<{ phaseId: number; triggerAtSeconds: number; fire: () => void } | null>(null);
  /** 5초 카운트다운 비프음(4·3·2·1 짧은 삐 + 0초 시작 높은 삐!!) 프리로드 플레이어 */
  const countdownBeeperRef = useRef<CountdownBeeper | null>(null);
  const lastCountdownBeepKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const beeper = createCountdownBeeper(COUNTDOWN_TICK_AUDIO, SESSION_START_AUDIO);
    countdownBeeperRef.current = beeper;
    return () => {
      countdownBeeperRef.current = null;
      beeper.dispose();
    };
  }, []);
  const announceExercise = useCallback((target: SessionPhase) => {
    if (target.kind !== 'countdown' || (target.id !== 0 && target.set !== 1) || announcedPhaseId.current === target.id) return;
    const exercise = snapshot?.exercises[target.exerciseIndex];
    if (!exercise) return;
    announcedPhaseId.current = target.id;
    const bodyView = poseBodyView(exercise.exerciseId);
    const fallbackText = composeExerciseStartText({
      name: exercise.name,
      introTtsText: exercise.introTtsText,
      bodyView,
    });
    if (!fallbackText) return;
    const isCurrent = () => phaseRef.current.id === target.id && pauseRef.current === 'none';
    const start = () => {
      if (!isCurrent()) return;
      devLog('TTS', `종목 안내 phase#${target.id}`, {
        remainingSeconds: remainingRef.current,
        exerciseId: exercise.exerciseId,
        bodyView,
      });
      const tts = useTtsStore.getState();
      tts.stop(); // 남은 세트 피드백·늦은 응답 정리
      const sent = tts.sendCoachEvent(
        {
          eventType: 'EXERCISE_START',
          exerciseId: exercise.exerciseId,
          ...(bodyView ? { bodyView } : {}),
        },
        { text: fallbackText, timeoutMs: COACH_REPLY_TIMEOUT_MS, canPlay: isCurrent },
      );
      if (!sent) tts.playSpeech(fallbackText, 'EXERCISE_START');
    };
    if (target.id === 0 || target.exerciseIndex === 0) {
      start();
      return;
    }
    // 종목 간 휴식(타이머 유지, 최소 30초): 전반부(~20초 전)는 직전 운동 SET_FEEDBACK,
    // 남은 시간 20초부터 다음 종목 EXERCISE_START(약 15초), 남은 5초(4·3·2·1·0)는 카운트 비프음으로 진행한다.
    const triggerAtSeconds = NEXT_EXERCISE_INTRO_TRIGGER_SECONDS;
    const fireSecondHalf = () => {
      if (!isCurrent()) return;
      // 남은 20초 시점에 SET_FEEDBACK이 아직 재생 중이면 끝까지 기다린 뒤(최대 4초 안전 상한) 이어서 재생하고,
      // 이미 끝났거나 미도착이면 즉시 다음 종목 안내를 시작한다.
      const maxWaitMs = Math.max(0, Math.floor((remainingRef.current - 16) * 1000));
      useTtsStore.getState().awaitReply('SET_FEEDBACK', { replyMs: 0, maxMs: maxWaitMs }, start);
    };
    if (remainingRef.current <= triggerAtSeconds) {
      fireSecondHalf();
      return;
    }
    pendingNextIntroRef.current = { phaseId: target.id, triggerAtSeconds, fire: fireSecondHalf };
  }, [snapshot]);
  useEffect(() => {
    if (!cameraReady) return;
    const action = pendingCameraReadyAction.current;
    if (action) {
      pendingCameraReadyAction.current = null;
      action();
    }
  }, [cameraReady]);

  const currentElapsed = useCallback(() => {
    const value = { ...elapsed.current };
    if (running.current) {
      const delta = Math.max(0, Date.now() - running.current.started);
      if (running.current.kind === 'active') value.activeMs += delta;
      else value.restMs += delta;
    }
    return value;
  }, []);
  const updateServerStatus = useCallback((status: WorkoutStatus) => {
    const operation = updateQueue.current.then(async () => {
      const currentRef = serverSession.current;
      if (!currentRef || !owner || !positionRef.current) throw new Error('운동 세션이 아직 준비되지 않았어요.');
      const local = await getLocalWorkout(owner);
      if (!local || local.sessionId !== currentRef.sessionId) throw new Error('저장된 운동 세션을 찾지 못했어요.');
      const current = { sessionId: local.sessionId, session: local.session };
      const duration = currentElapsed();
      const next: WorkoutSessionSync = { ...current.session, status, revision: current.session.revision + 1,
        endedAt: status === 'COMPLETED' || status === 'ABANDONED' ? new Date().toISOString() : null,
        activeDurationSeconds: Math.floor(duration.activeMs / 1000),
        restDurationSeconds: Math.floor(duration.restMs / 1000) };
      await queueSession(owner, current.sessionId, next, positionRef.current);
      serverSession.current = { sessionId: current.sessionId, session: next };
      void flushWorkoutQueue(owner, () => useAuthStore.getState().user?.id === owner).catch(() => {});
    });
    updateQueue.current = operation.catch(() => {});
    return operation;
  }, [owner, currentElapsed]);

  useEffect(() => {
    let cancelled = false;
    if (!snapshot) { setSessionError('오늘의 운동 계획을 먼저 선택해 주세요.'); return; }
    if (!owner) { setSessionError('로그인이 필요해요.'); return; }
    if (!startPromise.current) {
      if (resumeDraft.current) {
        const saved = resumeDraft.current;
        startPromise.current = getLocalWorkout(owner).then(local => {
          if (!local || local.sessionId !== saved.sessionId || local.session.routineId !== snapshot.id ||
              local.session.status === 'COMPLETED' || local.session.status === 'ABANDONED')
            throw new Error('이어갈 수 없는 세션입니다.');
          // 날짜 경계(Asia/Seoul): 이전 날짜에 시작한 세션은 이어하지 않는다(종료 처리는 진입 화면의 settleStaleWorkout이 한다)
          const startedDay = kstDateOfIso(local.session.startedAt), today = kstDateOf(Date.now());
          if (startedDay && today && startedDay < today) throw new Error('이전 날짜의 운동은 이어할 수 없어요.');
          positionRef.current = local.draft;
          return { sessionId: local.sessionId, session: local.session };
        });
      } else {
        const draft = createWorkoutSessionDraft(snapshot);
        const first = snapshot.exercises[0];
        if (!first) { setSessionError('운동 종목이 없어요.'); return; }
        const currentSessions = useTodayRoutineStore.getState().sessions;
        const position: WorkoutDraft = { sessionId: draft.sessionId, routineId: snapshot.id,
          exerciseIndex: 0, totalExercises: snapshot.exercises.length, exerciseId: first.exerciseId,
          exerciseName: first.name, phase: 'countdown', set: 1, totalSets: first.sets.length,
          reps: null, targetReps: first.sets[0]?.targetReps ?? 0,
          remainingSeconds: phaseDurationSeconds(INITIAL_PHASE, currentSessions.map(s => ({ exerciseId: s.exerciseId, sets: s.sets }))) ?? 0,
          savedAt: new Date().toISOString(), activeDurationSeconds: 0, restDurationSeconds: 0 };
        positionRef.current = position;
        remainingRef.current = position.remainingSeconds;
        // 새 운동 시작 전에 이전 날짜의 미완료 세션을 ABANDONED로 끝낸다(전송 대기 큐는 유지)
        startPromise.current = settleStaleWorkout(owner)
          .then(() => getLocalWorkout(owner))
          .then(async (local) => {
            if (local && local.sessionId !== draft.sessionId) {
              await clearLocalWorkout(owner, local.sessionId);
            }
            await queueSession(owner, draft.sessionId, draft.session, position);
            return draft;
          });
      }
    }
    startPromise.current.then((draft) => {
      if (cancelled) return;
      serverSession.current = draft;
      elapsed.current = { activeMs: (positionRef.current?.activeDurationSeconds ?? draft.session.activeDurationSeconds) * 1000,
        restMs: (positionRef.current?.restDurationSeconds ?? draft.session.restDurationSeconds ?? 0) * 1000 };
      setSessionReady(true);
      coachAttempting.current = true;
      flushWorkoutQueue(owner, () => useAuthStore.getState().user?.id === owner).then(() => connectSessionCoach(draft.sessionId)).then((cleanup) => {
        if (cancelled) { cleanup(); return; }
        coachCleanup.current = cleanup;
        runWhenCameraReady(() => { if (!cancelled) announceExercise(phaseRef.current); });
      }).catch(() => {
        // 연결 실패: sendCoachEvent가 false라 announceExercise가 introTtsText 로컬 Speech로 대체한다
        if (!cancelled) runWhenCameraReady(() => { if (!cancelled) announceExercise(phaseRef.current); });
      }).finally(() => { coachAttempting.current = false; });
    }).catch(() => { if (!cancelled) setSessionError('운동 세션을 저장하지 못했어요. 연결을 확인한 후 다시 시작해 주세요.'); });
    return () => {
      cancelled = true;
      coachCleanup.current?.();
      coachCleanup.current = null;
      // 서버 미연결(로컬 음성만) 세션도 화면을 떠나면 남은 음성·대기 중인 대체를 정리한다(연결 세션은 cleanup이 이미 stop)
      useTtsStore.getState().stop();
    };
  }, [snapshot, owner]);

  // Reconnect after an offline workout without interrupting local speech or delaying the session.
  useEffect(() => {
    // 완전 오프라인 시작 대비: 마지막 AUTH_OK에서 받은 서버 피드백 문구 맵을 기기 캐시에서 복원하고, 갱신 시 저장한다
    const current = useTtsStore.getState().feedbackMessages ?? {};
    if (Object.keys(current).length === 0) {
      void AsyncStorage.getItem(COACHING_FEEDBACK_CACHE_KEY).then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw) as Record<string, string>;
        if (Object.keys(useTtsStore.getState().feedbackMessages ?? {}).length === 0) {
          useTtsStore.getState().setFeedbackMessages?.(parsed);
        }
      }).catch(() => {});
    }
    return useTtsStore.subscribe((state, prev) => {
      if (state.feedbackMessages && state.feedbackMessages !== prev.feedbackMessages &&
          Object.keys(state.feedbackMessages).length > 0) {
        void AsyncStorage.setItem(COACHING_FEEDBACK_CACHE_KEY, JSON.stringify(state.feedbackMessages)).catch(() => {});
      }
    });
  }, []);

  useEffect(() => {
    if (!sessionReady || !owner) return;
    let disposed = false;
    const reconnect = () => {
      const session = serverSession.current;
      const state = useTtsStore.getState().socketStatus;
      if (disposed || coachAttempting.current || !session || state === 'connected' || state === 'connecting') return;
      coachAttempting.current = true;
      void flushWorkoutQueue(owner, () => useAuthStore.getState().user?.id === owner)
        .then(() => {
          if (disposed || useAuthStore.getState().user?.id !== owner) return null;
          return connectSessionCoach(session.sessionId);
        }).then(cleanup => {
          if (!cleanup) return;
          if (disposed) cleanup();
          else coachCleanup.current = cleanup;
        }).catch(() => {}).finally(() => { coachAttempting.current = false; });
    };
    const timer = setInterval(reconnect, 15000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') reconnect(); });
    return () => { disposed = true; clearInterval(timer); subscription.remove(); };
  }, [sessionReady, owner]);

  const activeRoutine = useMemo<readonly RoutineItem[]>(
    () =>
      sessions.map((s, index) => ({ exerciseId: s.exerciseId, sets: s.sets, interExerciseRestSeconds: snapshot?.interExerciseRestSeconds, targets: snapshot?.exercises[index]?.sets })),
    [sessions, snapshot],
  );

  /**
   * 현재 Phase의 종목 데이터. targetReps = 현재 세트의 목표 횟수(REPS만, 결정할 수 없으면 0 = 횟수로 완료하지 않음).
   * 목표 시간·휴식은 기존대로 sessionFlow가 세트별 targets에서 읽는다.
   */
  const resolveExercise = useCallback(
    (current: ActivePhase): ExerciseConfig => {
      const session = sessions[current.exerciseIndex];
      const exerciseId = session?.exerciseId ?? activeRoutine[current.exerciseIndex]?.exerciseId ?? '';
      const base = EXERCISES[exerciseId] ?? { id: exerciseId, name: session?.name ?? exerciseId,
        targetReps: 0 };
      return {
        ...base,
        name: session?.name ?? base.name,
        targetReps: resolveTargetReps(activeRoutine[current.exerciseIndex], session, targetSetNumber(current)) ?? 0,
      };
    },
    [sessions, activeRoutine],
  );
  /** REPS 세트인데 유효한 목표 횟수를 결정할 수 없음(snapshot 목표 누락·불일치). 이런 세트는 정상 완료·결과 저장하지 않는다 */
  const hasInvalidRepsTarget = useCallback(
    (current: ActivePhase) =>
      sessions[current.exerciseIndex]?.measurementType === 'REPS' && resolveExercise(current).targetReps <= 0,
    [sessions, resolveExercise],
  );

  const [phase, setPhase] = useState<SessionPhase>(initialPhase);
  const [pause, setPause] = useState<PauseState>('none');
  const pauseRef = useRef<PauseState>(pause);
  pauseRef.current = pause;
  /**
   * 현재 세트 ExerciseSessionController의 phase(07-A). 인식 이탈·자동 일시정지·복귀 판정의 단일 주체이며 FE는 다시 판정하지 않는다.
   * 세트(phase)가 바뀌면 null. 전체 상태(recognition·countdownRemainingMs·summary 등)는 controllerStateRef로 07-B에서 사용한다.
   */
  const [controllerPhase, setControllerPhase] = useState<ControllerPhase | null>(null);
  const controllerPhaseRef = useRef<ControllerPhase | null>(null);
  const controllerStateRef = useRef<ControllerState | null>(null);
  /** 07-B: Controller countdown 표시 초. Controller countdown 중에만 값이 있고 FE는 시간을 따로 세지 않는다 */
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  /** 09: Controller 인식 사유(recognition.reasonCode). 세트 최초 인식 대기 안내 문구에만 쓴다(판정은 Controller) */
  const [recognitionReason, setRecognitionReason] = useState<string | null>(null);
  /**
   * 자동 일시정지 화면 상태는 Controller phase를 기존 화면에 최소 매핑한 값이다(서버 상태는 바꾸지 않음).
   *  - auto_paused → LOST(AutoPauseOverlay, PhaseTimer 정지) / countdown → RECOVERING(기존 복귀 화면, PhaseTimer 정지)
   *  - recognition_lost(2초 미만)·waiting_for_pose·active → TRACKING (측정 차단 여부는 Controller가 결정)
   * 수동 일시정지·재개 중(pause !== 'none')에는 수동 화면이 우선이다.
   */
  const autoPause: 'TRACKING' | 'LOST' | 'RECOVERING' = pause !== 'none' || phase.kind !== 'exercising' ? 'TRACKING'
    : controllerPhase === 'auto_paused' ? 'LOST' : controllerPhase === 'countdown' ? 'RECOVERING' : 'TRACKING';
  const autoPaused = autoPause !== 'TRACKING';
  const [exiting, setExiting] = useState(false);
  /** AI 측정 횟수(count). 세트(phase)가 바뀌면 초기화하고 일시정지·복귀 중에는 유지 */
  const [measuredCount, setMeasuredCount] = useState<number | null>(null);
  /** AI 유효 자세 유지 시간(holdSeconds, 초 내림). PhaseTimer 잔여·경과 시간과 별개이며 서로 대체하지 않는다 */
  const [measuredHoldSeconds, setMeasuredHoldSeconds] = useState<number | null>(null);
  const [selectedSide, setSelectedSide] = useState<'left' | 'right' | 'both'>('both');
  const poseSetRef = useRef<{
    phaseId: number;
    setNumber: number;
    routineSetId: string;
    exerciseId: string;
    /** Routine 측정 유형. SET_FEEDBACK 주 측정값 선택에 사용 */
    measurementType: 'REPS' | 'DURATION';
    pipeline: ReturnType<typeof createPosePipeline>;
    /** Controller가 분석기로 보낸(측정한) 프레임 수. 0이면 측정 결과 없는 세트(M10) */
    frameCount: number;
    lastCount: number | null;
    lastHoldSeconds: number | null;
    finishing: boolean;
  } | null>(null);
  /**
   * 08-3: 세트에서 아직 한 번도 측정하지 않은 최초 신체 인식 대기(Controller waiting_for_pose, 분석기 전달 프레임 0) 동안은
   * 운동 타이머·운동 시간을 멈춘다(인식 준비 시간이 목표 시간·제한 시간을 소모하지 않음).
   * 측정을 시작한 뒤의 짧은 재인식 안정화·이탈(2초 미만)은 07-B 동작(타이머 진행)을 유지하고, 2초 이탈은 기존 자동 일시정지가 처리한다.
   * 프레임이 오기 전(Controller 없음, 기존 M10 경로)은 그대로 진행한다. 판정은 Controller phase만 쓴다. 별도 준비 화면은 09단계 범위.
   */
  const waitingForPose = pause === 'none' && phase.kind === 'exercising' && controllerPhase === 'waiting_for_pose' &&
    (poseSetRef.current?.phaseId !== phase.id || poseSetRef.current.frameCount === 0);

  useEffect(() => {
    const previous = phaseRef.current;
    phaseRef.current = phase;
    // 시작 카운트다운 또는 휴식이 끝나 새 세트가 시작될 때 시작음(삐!!).
    // 재개·M10 재시도·이어하기는 countdown/resting을 거치지 않음. 남은 안내·늦은 서버 응답은 운동 시작 이후로 넘기지 않는다.
    let soundValid = true;
    if ((previous.kind === 'countdown' || previous.kind === 'resting') && phase.kind === 'exercising' && previous.id !== phase.id) {
      useTtsStore.getState().stop();
      if (countdownBeeperRef.current) {
        countdownBeeperRef.current.playStart();
      } else {
        void playLocalMp3(SESSION_START_AUDIO, '', () =>
          soundValid && pauseRef.current === 'none' && !useTtsStore.getState().isPlaying);
      }
    }
    // 새 세트(또는 M10 재시도의 새 phase)는 측정값을 새로 시작. 일시정지·복귀는 phase가 그대로라 유지된다
    setMeasuredCount(null);
    setMeasuredHoldSeconds(null);
    setSelectedSide('both');
    // 단계가 바뀌면 이전 단계에 예약된 종목 간 후반부 안내도 정리한다
    if (pendingNextIntroRef.current && pendingNextIntroRef.current.phaseId !== phase.id) {
      pendingNextIntroRef.current = null;
    }
    // 단계가 바뀌면 이전 세트 Controller 상태를 이어받지 않는다(새 세트는 첫 프레임에서 새 Controller 생성)
    controllerPhaseRef.current = null;
    controllerStateRef.current = null;
    setControllerPhase(null);
    setCountdownSeconds(null);
    setRecognitionReason(null);
    return () => { soundValid = false; };
  }, [phase]);
  useEffect(() => {
    if (!sessionReady || pause !== 'none' || autoPaused || waitingForPose || phase.kind === 'completed') return;
    const kind = phase.kind === 'exercising' ? 'active'
      : phase.kind === 'resting' || (phase.id > 0 && phase.kind === 'countdown' && phase.exerciseIndex > 0 && phase.set === 1) ? 'rest' : null;
    if (!kind) return;
    running.current = { started: Date.now(), kind };
    return () => {
      if (!running.current) return;
      const duration = Math.max(0, Date.now() - running.current.started);
      if (running.current.kind === 'active') elapsed.current.activeMs += duration;
      else elapsed.current.restMs += duration;
      running.current = null;
    };
  }, [phase, pause, autoPaused, waitingForPose, sessionReady]);

  // 종목 간 휴식(진행 중 id > 0에서 두 번째 종목부터의 첫 세트 카운트다운) 진입 시 후반부 다음 종목 안내 예약
  useEffect(() => {
    if (!sessionReady || !cameraReady || pause !== 'none' || phase.id === 0 || phase.kind !== 'countdown' || phase.set !== 1 || phase.exerciseIndex === 0) return;
    announceExercise(phase);
  }, [phase, pause, sessionReady, cameraReady, announceExercise]);
  /**
   * 신체 인식 실패(자동 일시정지 LOST) 안내: 장애 구간당 1회. 자세 조언·늦은 응답을 끊고 고정 문구를 로컬 Speech로 안내한다.
   * 장애 구간은 Controller가 다시 active(정상 운동)가 되거나 새 세트(Controller 없음)가 될 때만 끝난다.
   * RECOVERING 중 재이탈·수동 일시정지를 거친 재이탈은 같은 구간이라 다시 안내하지 않는다. Controller 판정은 읽기만 한다
   */
  const lostAnnouncedRef = useRef(false);
  useEffect(() => {
    if (autoPause === 'LOST') {
      if (lostAnnouncedRef.current) return;
      lostAnnouncedRef.current = true;
      useTtsStore.getState().stop();
      void playLocalMp3(BODY_LOST_AUDIO, BODY_LOST_TTS_TEXT);
    } else if (controllerPhase === 'active' || controllerPhase === null) {
      lostAnnouncedRef.current = false;
    }
  }, [autoPause, controllerPhase]);
  const checkpoint = useCallback((remainingSeconds: number) => {
    remainingRef.current = remainingSeconds;
    const pendingIntro = pendingNextIntroRef.current;
    if (pendingIntro && pendingIntro.phaseId === phase.id && pauseRef.current === 'none' &&
        remainingSeconds <= pendingIntro.triggerAtSeconds) {
      pendingNextIntroRef.current = null;
      pendingIntro.fire();
    }
    // 5초 카운트다운: 휴식/준비 종료 직전 남은 4·3·2·1초에 짧은 삐 × 4 (0초 운동 시작 시 높은 삐!!)
    if ((phase.kind === 'countdown' || phase.kind === 'resting') && pauseRef.current === 'none' &&
        remainingSeconds >= 1 && remainingSeconds <= COUNTDOWN_BEEP_START_SECONDS) {
      const beepKey = `${phase.id}:${remainingSeconds}`;
      if (lastCountdownBeepKeyRef.current !== beepKey) {
        lastCountdownBeepKeyRef.current = beepKey;
        if (remainingSeconds === COUNTDOWN_BEEP_START_SECONDS && useTtsStore.getState().isPlaying) {
          useTtsStore.getState().stop();
        }
        countdownBeeperRef.current?.playTick();
      }
    }
    const current = serverSession.current;
    if (!owner || !current || phase.kind === 'completed') return;
    const exercise = resolveExercise(phase);
    const duration = currentElapsed();
    const position: WorkoutDraft = { sessionId: current.sessionId, routineId: current.session.routineId,
      exerciseIndex: phase.exerciseIndex, totalExercises: activeRoutine.length, exerciseId: exercise.id,
      exerciseName: exercise.name, phase: phase.kind, set: describePause(phase, exercise.name).set,
      totalSets: activeRoutine[phase.exerciseIndex]?.sets ?? 1, reps: null, targetReps: exercise.targetReps,
      remainingSeconds, savedAt: new Date().toISOString(),
      activeDurationSeconds: Math.floor(duration.activeMs / 1000), restDurationSeconds: Math.floor(duration.restMs / 1000) };
    positionRef.current = position;
    void savePosition(owner, current.sessionId, position).catch(() => Alert.alert('저장 실패', '기기에 운동 진행 상태를 저장하지 못했어요.'));
  }, [owner, phase, resolveExercise, activeRoutine, currentElapsed]);
  const exitingRef = useRef(false);
  const [confettiMode, setConfettiMode] = useState<'pending' | 'play' | 'skip'>('pending');
  const [completionStatus, setCompletionStatus] = useState<'saving' | 'ready' | 'pending' | 'empty' | 'error'>('saving');
  const [completionAttempt, setCompletionAttempt] = useState(0);
  const [openingReport, setOpeningReport] = useState(false);
  const completionPromise = useRef<Promise<{ sessionId: string; reportDate: string | null; uploaded: boolean; hasResult: boolean }> | null>(null);
  const completedResult = useRef<{ sessionId: string; reportDate: string | null; uploaded: boolean; hasResult: boolean } | null>(null);

  /**
   * 세트 분석기. 측정 계약은 진행 중 세션에 고정된 routineSnapshot(결과 저장 검증과 같은 값) 기준이며,
   * 화면 snapshot과 종목·측정 유형이 다르면(예: 이어하기한 V13 이전 DURATION 마운틴 클라이머 세션) 연결하지 않는다
   */
  const createSessionAnalyzer = useCallback((exerciseIndex: number) => {
    const planned = snapshot?.exercises[exerciseIndex];
    const frozen = serverSession.current?.session.routineSnapshot?.exercises[exerciseIndex];
    if (!planned || !frozen || planned.exerciseId !== frozen.exerciseId || planned.measurementType !== frozen.measurementType) return null;
    return createExerciseAnalyzer(frozen.exerciseId, frozen.measurementType);
  }, [snapshot]);

  /**
   * M10: 측정 결과 없이 0초에 도달해 멈춘 운동 세트의 phase id. 사용자가 '운동 재개'를 눌러야만(명시적 선택) 같은 세트를 처음부터 다시 시작.
   * 이어하기로 재진입한 운동 단계는 세트를 처음부터(전체 시간) 시작하므로 0초 상태로 시작하지 않는다.
   * 자동 일시정지(남은 시간 보존 후 5초 복귀)와는 별개 기능.
   */
  const stalledPhaseIdRef = useRef<number | null>(null);

  /** 멈춘 세트를 같은 운동·세트 번호로 새 phase id에 다시 시작. 분석기 미지원 종목은 재시도해도 측정할 수 없어 하지 않는다 */
  const restartStalledSet = useCallback((): boolean => {
    const current = phaseRef.current;
    if (current.kind !== 'exercising' || stalledPhaseIdRef.current !== current.id) return false;
    if (!createSessionAnalyzer(current.exerciseIndex)) return false;
    // 목표 횟수를 결정할 수 없는 REPS 세트도 재시도해도 같은 무효 목표라 재시작하지 않는다(무한 재시도 방지)
    if (hasInvalidRepsTarget(current)) return false;
    stalledPhaseIdRef.current = null; // 연속 입력 시 한 번만
    poseSetRef.current = null; // 측정 결과 없는 이전 pipeline은 버림 (finish 호출 안 함 → AI 결과 없음)
    // 새 id → PhaseTimer key 변경으로 타이머 remount(completedRef 초기화), 목표 시간 재적용. 이전 타이머의 늦은 완료는 id 불일치로 무시
    setPhase(p => (p.id === current.id ? { ...current, id: current.id + 1 } : p));
    return true;
  }, [createSessionAnalyzer, hasInvalidRepsTarget]);

  const checkpointRef = useRef(checkpoint);
  checkpointRef.current = checkpoint;

  // 일시 정지 상태를 바꾼 시각. 렌더·effect를 기다리지 않도록 전환을 요청하는 즉시 기록
  const pauseChangedAtRef = useRef(0);
  const markPauseChange = useCallback(() => {
    pauseChangedAtRef.current = Date.now();
  }, []);
  /** 방금 화면이 바뀌어 탭을 무시해야 하면 true */
  const isTapLocked = useCallback(() => Date.now() - pauseChangedAtRef.current < TAP_LOCK_MS, []);

  /**
   * Controller 상태 반영(프레임·watchdog 공통). 전이 판단은 하지 않고 Controller 결과만 화면 상태로 옮긴다.
   *  - auto_paused 진입: 기존과 같이 남은 시간 checkpoint (분석기 연속성 끊기는 Controller가 이미 수행)
   *  - 수동 재개(pause 'resuming') 중 Controller가 active가 되는 순간에만 재개 확정(FE 5초 완료 이벤트는 확정 권한 없음)
   */
  const applyControllerState = useCallback((state: ControllerState) => {
    if (state.ignored) return;
    controllerStateRef.current = state;
    // countdown 표시 = Controller countdownRemainingMs (5 → 1, Pose 문서 Math.ceil). countdown이 끝나거나 취소되면 바로 비움.
    // countdown 만료 후 다음 카메라 프레임에서 active가 되기 전(watchdog tick)까지 0이 보이지 않도록 1에서 멈춘다
    const seconds = state.phase === 'countdown' && state.countdownRemainingMs !== null
      ? Math.max(1, Math.ceil(state.countdownRemainingMs / 1000)) : null;
    setCountdownSeconds(prev => (prev === seconds ? prev : seconds));
    const reason = state.phase === 'waiting_for_pose' ? state.recognition?.reasonCode ?? null : null;
    setRecognitionReason(prev => (prev === reason ? prev : reason));
    if (state.phase !== controllerPhaseRef.current) {
      controllerPhaseRef.current = state.phase;
      setControllerPhase(state.phase);
      if (state.phase === 'auto_paused' && pauseRef.current === 'none') checkpointRef.current(remainingRef.current);
    }
    if (state.phase === 'active' && pauseRef.current === 'resuming') {
      pauseChangedAtRef.current = Date.now();
      pauseRef.current = 'none';
      setPause(p => (p === 'resuming' ? 'none' : p));
    }
  }, []);

  // 타이머가 끝난 Phase의 id를 받아 다음 Phase로 전환. 이미 지나간 Phase면 무시(중복 완료 방지)
  const completePhase = useCallback(
    (finishedId: number) => {
      setPhase((current) =>
        current.id === finishedId ? nextPhase(current, activeRoutine) : current,
      );
    },
    [activeRoutine],
  );

  const finishCurrentPoseSet = useCallback(
    (finishedPhaseId: number) => {
      const activeSet = poseSetRef.current;
      if (!activeSet || activeSet.phaseId !== finishedPhaseId || activeSet.finishing || !owner) return;
      activeSet.finishing = true;
      const operation = updateQueue.current.then(async () => {
        const completed = await activeSet.pipeline.finish();
        const local = await getLocalWorkout(owner);
        if (local && serverSession.current && local.sessionId === serverSession.current.sessionId) {
          serverSession.current = { sessionId: local.sessionId, session: local.session };
        }
        const summary = completed.summary as { count?: number | null; holdSeconds?: number | null } | undefined;
        devLog('WorkoutSession', `set 분석 결과 (exerciseId=${activeSet.exerciseId}, routineSetId=${activeSet.routineSetId})`, completed.summary);
        // 주 측정값만 전달: REPS = count, DURATION = floor(holdSeconds). 보조값을 다른 측정 유형 값으로 보내지 않는다.
        // 마지막 종목·마지막 세트 완료 직후에는 바로 WORKOUT_FINISH가 이어지므로 SET_FEEDBACK 중복 전송을 생략한다.
        const upcomingPhase = nextPhase(phaseRef.current, activeRoutine);
        if (upcomingPhase.kind !== 'completed') {
          const isReps = activeSet.measurementType === 'REPS';
          const setFeedback = activeSet.pipeline.getSetFeedback();
          useTtsStore.getState().sendCoachEvent({
            eventType: 'SET_FEEDBACK',
            exerciseId: activeSet.exerciseId,
            feedbackCode: setFeedback.feedbackCode,
            ...(setFeedback.errorCounts ? { errorCounts: setFeedback.errorCounts } : {}),
            actualReps: isReps && typeof summary?.count === 'number' ? summary.count : undefined,
            actualDurationSeconds:
              !isReps && typeof summary?.holdSeconds === 'number' ? Math.floor(summary.holdSeconds) : undefined,
          });
        }
        completePhase(finishedPhaseId);
      });
      updateQueue.current = operation.catch(async (err) => {
        if (__DEV__) console.warn('[WorkoutSession] finishCurrentPoseSet failed', err);
        // 08-3: 결과가 불확실하면 기기 기록으로 확인한다. 이미 저장된 세트면 중복 저장 없이 다음 단계로
        const local = await getLocalWorkout(owner).catch(() => null);
        if (local && local.sessionId === serverSession.current?.sessionId &&
            local.session.sets.some(set => set.routineSetId === activeSet.routineSetId)) {
          serverSession.current = { sessionId: local.sessionId, session: local.session };
          completePhase(finishedPhaseId);
          return;
        }
        // 기기에 저장하지 못한 세트는 완료로 처리하지 않는다. 확정된 AI 결과는 pipeline에 남아 같은 결과로 다시 저장할 수 있다
        activeSet.finishing = false;
        if (phaseRef.current.id !== finishedPhaseId) return;
        pendingCommitPhaseIdRef.current = finishedPhaseId;
        requestPauseRef.current();
        Alert.alert('세트 기록 저장 실패', '이번 세트 결과를 기기에 저장하지 못했어요. 운동 재개를 누르면 다시 저장하고, 운동 종료를 누르면 이 세트는 기록하지 않고 종료해요.');
      });
    },
    [owner, completePhase, activeRoutine],
  );
  /** 08-3: 세트 결과를 기기에 저장하지 못해 멈춘 세트의 phase id. '운동 재개'를 누르면 같은 결과로 다시 저장한다 */
  const pendingCommitPhaseIdRef = useRef<number | null>(null);
  const requestPauseRef = useRef<() => void>(() => {});

  /**
   * 카메라 프레임 → 현재 세트 Controller. 운동 단계에서는 수동·자동 일시정지 중에도 계속 전달한다
   * (측정은 Controller가 active일 때만 분석기로 보낸다 → 재인식 판정 가능, 프레임당 측정 1회).
   * timestampMs는 콜백 처리 시점의 sessionNow()로 찍어 watchdog tick과 같은 시간축을 쓴다.
   */
  const handlePoseFrame = useCallback(
    (frame: PoseFrame) => {
      const currentPhase = phaseRef.current;
      if (currentPhase.kind !== 'exercising' || !owner || !serverSession.current || !snapshot) {
        return;
      }
      let activeSet = poseSetRef.current;
      if (!activeSet || activeSet.phaseId !== currentPhase.id) {
        const routineExercise = snapshot.exercises[currentPhase.exerciseIndex];
        const routineSet = routineExercise?.sets[currentPhase.set - 1];
        if (!routineExercise || !routineSet) return;
        const analyzer = createSessionAnalyzer(currentPhase.exerciseIndex);
        if (!analyzer) return;
        const pipeline = createPosePipeline({
          analyzer,
          owner,
          sessionId: serverSession.current.sessionId,
          routineSetId: routineSet.id,
          resultId: randomUUID(),
          isOwner: () => useAuthStore.getState().user?.id === owner,
          // REP_FEEDBACK 임시 비활성화 시에도 poseCoaching의 세트 오류 집계(SET_FEEDBACK용)는 유지한다
          sendCoach: (event, fallbackText) =>
            ENABLE_REP_FEEDBACK
              ? useTtsStore.getState().sendCoachEvent(event, {
                  text: fallbackText,
                  timeoutMs: COACH_REPLY_TIMEOUT_MS,
                  canPlay: () => phaseRef.current.id === currentPhase.id && pauseRef.current === 'none' && controllerPhaseRef.current === 'active',
                })
              : true,
          speak: (text) => {
            if (ENABLE_REP_FEEDBACK) useTtsStore.getState().playSpeech(text, 'REP_FEEDBACK');
          },
          getFeedbackMessages: () => useTtsStore.getState().feedbackMessages ?? {},
        });
        // 수동 일시정지 중 생성(이어하기·재시도)되면 같은 상태로 맞춘다: 정지 중이면 manually_paused, 재개 중이면 resume 경로
        if (pauseRef.current !== 'none') pipeline.pause();
        if (pauseRef.current === 'resuming') pipeline.resume();
        activeSet = {
          phaseId: currentPhase.id,
          setNumber: currentPhase.set,
          routineSetId: routineSet.id,
          exerciseId: routineExercise.exerciseId,
          measurementType: routineExercise.measurementType,
          pipeline,
          frameCount: 0,
          lastCount: null,
          lastHoldSeconds: null,
          finishing: false,
        };
        poseSetRef.current = activeSet;
      }
      if (activeSet.finishing) return;

      try {
        const state = activeSet.pipeline.pushFrame({ ...frame, timestampMs: sessionNow() });
        applyControllerState(state);
        const output = state.frameResult as { count?: unknown; holdSeconds?: unknown; side?: unknown } | null;
        if (!output) return; // Controller가 측정을 차단한 프레임(대기·이탈·복귀·일시정지)
        activeSet.frameCount += 1;

        const side = output.side;
        if (side === 'left' || side === 'right' || side === 'both') {
          setSelectedSide((prev) => (prev === side ? prev : side));
        }

        const count = typeof output.count === 'number' ? output.count : null;
        const holdSeconds = typeof output.holdSeconds === 'number' ? Math.floor(output.holdSeconds) : null;
        if (count !== null && count !== activeSet.lastCount) {
          activeSet.lastCount = count;
          setMeasuredCount(count);
        }
        if (holdSeconds !== null && holdSeconds !== activeSet.lastHoldSeconds) {
          activeSet.lastHoldSeconds = holdSeconds;
          setMeasuredHoldSeconds(holdSeconds);
        }

        // REPS: 현재 세트 목표 횟수 도달로 종료(제한 시간 만료는 PhaseTimer). DURATION: AI 유효 유지 시간(floor)이 목표 시간에 도달하면 종료.
        // 목표 미달로 시간이 끝나면 PhaseTimer 만료에서 실제 측정값으로 종료한다. 동시에 일어나도 finishCurrentPoseSet이 한 번만 처리한다
        const exercise = resolveExercise(currentPhase);
        const measurementType = sessions[currentPhase.exerciseIndex]?.measurementType;
        const targetSeconds = snapshot.exercises[currentPhase.exerciseIndex]?.sets[currentPhase.set - 1]?.targetDurationSeconds;
        if (
          (measurementType === 'REPS' && count !== null && exercise.targetReps > 0 && count >= exercise.targetReps) ||
          (measurementType === 'DURATION' && holdSeconds !== null && typeof targetSeconds === 'number' && targetSeconds > 0 &&
            holdSeconds >= targetSeconds)
        ) {
          finishCurrentPoseSet(currentPhase.id);
        }
      } catch (err) {
        if (__DEV__) console.warn('[WorkoutSession] pose frame error', err);
      }
    },
    [owner, snapshot, sessions, resolveExercise, finishCurrentPoseSet, applyControllerState, createSessionAnalyzer],
  );

  // watchdog: 운동 단계 동안 SESSION_WATCHDOG_MS마다 같은 시간축으로 tick → 카메라 콜백 자체가 멈춰도 이탈 감지.
  // 일시정지 중에도 동작(Controller 계약). 세트가 바뀌거나 화면이 사라지면 interval을 정리한다
  useEffect(() => {
    if (!sessionReady || phase.kind !== 'exercising') return;
    const phaseId = phase.id;
    const timer = setInterval(() => {
      const activeSet = poseSetRef.current;
      if (!activeSet || activeSet.phaseId !== phaseId || activeSet.finishing) return;
      applyControllerState(activeSet.pipeline.tick(sessionNow()));
    }, SESSION_WATCHDOG_MS);
    return () => clearInterval(timer);
  }, [sessionReady, phase, applyControllerState]);

  // 단계(phase.id)·일시정지 상태가 실제로 바뀔 때만 1회 기록 (렌더마다 찍지 않음)
  useEffect(() => {
    devLog('WorkoutSession', `phase#${phase.id} ${phase.kind}`, { ...phase, pause });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.id, pause]);

  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/home');
  }, []);

  // 상태 전환은 모두 "현재 상태가 기대한 값일 때만" 적용 → 연속 탭에도 한 번만 전환
  const requestPause = useCallback(() => {
    markPauseChange();
    // 수동 일시정지·백그라운드: Controller manually_paused(진행 중 자동 복귀 취소, 자동 해제 없음). 카메라 관측은 계속
    const activeSet = poseSetRef.current;
    if (activeSet && activeSet.phaseId === phaseRef.current.id && !activeSet.finishing) applyControllerState(activeSet.pipeline.pause());
    useTtsStore.getState().stop(); // 재생 중 음성·대기 중인 서버 응답 무효화
    if (pauseRef.current === 'none' || pauseRef.current === 'resuming') pauseRef.current = 'paused';
    setPause(p => (p === 'none' || p === 'resuming' ? 'paused' : p));
    if (serverSession.current) void updateServerStatus('PAUSED').catch(() => Alert.alert('동기화 실패', '운동 일시 정지 상태를 저장하지 못했어요.'));
  }, [markPauseChange, updateServerStatus, applyControllerState]);
  requestPauseRef.current = requestPause;
  const resume = useCallback(() => {
    if (isTapLocked()) return;
    markPauseChange();
    // 08-3: 세트 결과 저장에 실패해 멈춘 세트면 측정을 다시 하지 않고 확정된 같은 결과를 다시 저장한다(성공해야 다음 단계)
    if (pause === 'paused' && phase.kind === 'exercising' && pendingCommitPhaseIdRef.current === phase.id) {
      pendingCommitPhaseIdRef.current = null;
      pauseRef.current = 'none';
      setPause(p => (p === 'paused' ? 'none' : p));
      void updateServerStatus('ACTIVE').catch(() => Alert.alert('동기화 실패', '운동 재개 상태를 저장하지 못했어요.'));
      finishCurrentPoseSet(phase.id);
      return;
    }
    // M10: 0초에 멈춘 세트면 같은 세트를 처음부터 (재개 5초 카운트다운 동안 새 타이머는 정지 상태로 대기)
    if (pause === 'paused') restartStalledSet();
    // 운동 중: Controller resume(재인식 안정 → 5초 countdown → active). 시작·휴식 카운트다운 중이었다면 바로 이어서
    if (pause === 'paused' && phase.kind === 'exercising') {
      pauseRef.current = 'resuming';
      const activeSet = poseSetRef.current;
      if (activeSet && activeSet.phaseId === phase.id && !activeSet.finishing) applyControllerState(activeSet.pipeline.resume());
    }
    setPause(p => (p !== 'paused' ? p : phase.kind === 'exercising' ? 'resuming' : 'none'));
    void updateServerStatus('ACTIVE').catch(() => Alert.alert('동기화 실패', '운동 재개 상태를 저장하지 못했어요.'));
  }, [phase.kind, phase.id, pause, isTapLocked, markPauseChange, updateServerStatus, restartStalledSet, applyControllerState, finishCurrentPoseSet]);
  const finishResumeCountdown = useCallback(() => {
    markPauseChange();
    setPause(p => (p === 'resuming' ? 'none' : p));
  }, [markPauseChange]);
  /**
   * Controller가 없는 세트(분석기 미연결·프레임 없음 M10 재시도)의 수동 재개 5초 종료만 처리한다.
   * Controller 세트의 복귀 화면은 countdownRemainingMs만 표시하고 자체 타이머가 없어 이 콜백이 오지 않으며, 재개·복귀는 Controller active에서만 확정된다.
   */
  const handleResumeCountdownFinished = useCallback(() => {
    if (pause === 'none' || controllerPhaseRef.current !== null) return;
    finishResumeCountdown();
  }, [pause, finishResumeCountdown]);
  const openStopConfirm = useCallback(() => {
    if (isTapLocked()) return;
    markPauseChange();
    setPause(p => (p === 'paused' ? 'stop-confirm' : p));
  }, [isTapLocked, markPauseChange]);
  const cancelStop = useCallback(() => {
    if (isTapLocked()) return;
    markPauseChange();
    setPause(p => (p === 'stop-confirm' ? 'paused' : p));
  }, [isTapLocked, markPauseChange]);

  /** 상단 X · Android 뒤로가기 */
  const handleClose = useCallback(() => {
    if (exitingRef.current || isTapLocked()) return;
    if (phase.kind === 'completed') {
      if (completionStatus === 'saving') return;
      exitingRef.current = true;
      router.dismissTo('/home');
    }
    else if (pause === 'paused') openStopConfirm();
    else if (pause !== 'stop-confirm') requestPause(); // 시트가 열려 있으면 Modal이 뒤로가기를 처리
  }, [phase.kind, pause, close, openStopConfirm, requestPause, isTapLocked, completionStatus]);

  const saveAndExit = useCallback(
    (remainingSeconds: number) => {
      if (exitingRef.current || isTapLocked() || phase.kind === 'completed') return;
      exitingRef.current = true;
      setExiting(true);
      const exercise = resolveExercise(phase);
      const current = serverSession.current;
      if (!current) { exitingRef.current = false; setExiting(false); return; }
      const draft = {
        sessionId: current.sessionId,
        routineId: current.session.routineId,
        exerciseIndex: phase.exerciseIndex,
        totalExercises: activeRoutine.length,
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        phase: phase.kind,
        set: describePause(phase, exercise.name).set,
        totalSets: activeRoutine[phase.exerciseIndex]?.sets ?? 1,
        reps: null,
        targetReps: exercise.targetReps,
        remainingSeconds,
        savedAt: new Date().toISOString(),
      };
      checkpoint(remainingSeconds);
      void updateServerStatus('PAUSED').then(async () => {
        const saved = positionRef.current ?? draft;
        if (owner) await savePosition(owner, current.sessionId, saved);
        useWorkoutDraftStore.getState().saveDraft(saved);
        close();
      }).catch(() => {
        exitingRef.current = false; setExiting(false);
        Alert.alert('저장 실패', '운동 상태를 저장하지 못했어요. 연결 후 다시 시도해 주세요.');
      });
    },
    [phase, close, isTapLocked, resolveExercise, activeRoutine, updateServerStatus, checkpoint, owner]
  );

  // Persist completion and generate/upload the report once. Navigation belongs to the CTA.
  useEffect(() => {
    if (phase.kind !== 'completed' || !sessionReady) return;
    let cancelled = false;
    setCompletionStatus('saving');
    if (!completionPromise.current) completionPromise.current = (async () => {
      if (serverSession.current?.session.status !== 'COMPLETED') {
        await updateServerStatus('COMPLETED');
        void playLocalMp3(WORKOUT_FINISH_AUDIO, WORKOUT_FINISH_TTS_TEXT);
      }
      const current = serverSession.current;
      if (!owner || !current || useAuthStore.getState().user?.id !== owner) throw new Error('운동 세션을 찾지 못했어요.');
      const hasResult = current.session.sets.some(set => (set.actualReps ?? 0) > 0 || (set.actualDurationSeconds ?? 0) > 0);
      await clearLocalWorkout(owner, current.sessionId);
      useWorkoutDraftStore.getState().clearDraft();
      let uploaded = false;
      const syncNow = () => flushWorkoutQueue(owner, () => useAuthStore.getState().user?.id === owner).catch(() => {});
      try {
        await syncNow();
        if (await pendingCount(owner, current.sessionId)) await syncNow();
        uploaded = await pendingCount(owner, current.sessionId) === 0;
      } catch { /* Persisted requests will retry after connectivity returns. */ }
      return { sessionId: current.sessionId, reportDate: kstDateOfIso(current.session.endedAt), uploaded, hasResult };
    })();
    void completionPromise.current.then(value => {
      if (cancelled || useAuthStore.getState().user?.id !== owner) return;
      completedResult.current = value;
      setCompletionStatus(!value.hasResult ? 'empty' : value.uploaded ? 'ready' : 'pending');
      void (async () => {
        const alreadyCelebrated = owner ? await hasCelebrationToday(owner) : false;
        // Do not block the report action indefinitely when engagement is unavailable.
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const state = value.uploaded && value.hasResult ? await Promise.race([
          getEngagement().catch(() => null),
          new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), 5000); }),
        ]) : null;
        if (timeout) clearTimeout(timeout);
        if (cancelled || useAuthStore.getState().user?.id !== owner) return;
        const notice = state?.celebrations[0];
        setConfettiMode(alreadyCelebrated || notice || !state ? 'skip' : 'play');
        if (notice) router.push({ pathname: '/engagement-celebration', params: { id: notice.id, kind: notice.kind } });
      })();
    }).catch(() => {
      if (!cancelled) { completionPromise.current = null; setCompletionStatus('error'); setConfettiMode('skip'); }
    });
    return () => { cancelled = true; };
  }, [phase.kind, sessionReady, updateServerStatus, owner, completionAttempt]);

  const openCompletedReport = useCallback(async () => {
    if (exitingRef.current || completionStatus === 'saving' || !owner || useAuthStore.getState().user?.id !== owner) return;
    if (completionStatus === 'error') { setCompletionAttempt(value => value + 1); return; }
    const result = completedResult.current;
    if (!result) return;
    exitingRef.current = true;
    setOpeningReport(true);
    try {
      if (!result.hasResult) { router.dismissTo('/home'); return; }
      if (!result.uploaded) {
        await flushWorkoutQueue(owner, () => useAuthStore.getState().user?.id === owner);
        if (await pendingCount(owner, result.sessionId)) throw new Error('pending');
        result.uploaded = true;
      }
      if (useAuthStore.getState().user?.id !== owner) return;
      useWorkoutResultStore.getState().openApiSession(result.sessionId, 'workout', result.reportDate);
      router.replace('/workout-result');

    } catch {
      exitingRef.current = false;
      setCompletionStatus('pending');
      Alert.alert('리포트 동기화 대기', '운동 기록은 기기에 보관됐어요. 인터넷 연결 후 리포트 보기를 다시 눌러 주세요.');
    } finally { setOpeningReport(false); }
  }, [completionStatus, owner]);

  // 앱이 백그라운드로 가면 일시 정지 (복귀 후에는 사용자가 '운동 이어하기'로 재개)
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') { checkpoint(remainingRef.current); requestPause(); }
    });
    return () => sub.remove();
  }, [requestPause, checkpoint]);

  // Android 하드웨어 뒤로가기 → 상단 X와 동일하게 처리
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleClose();
      return true;
    });
    return () => sub.remove();
  }, [handleClose]);

  /** 화면 표시만 담당하는 SessionStage에 현재 상태를 넘깁니다. 타이머·단계 전환은 PhaseTimer/completePhase가 그대로 담당 */
  const renderStage = (current: ActivePhase, remainingSeconds: number, phaseSeconds: number) => {
    const exercise = resolveExercise(current);
    const isDuration = sessions[current.exerciseIndex]?.measurementType === 'DURATION';
    // SessionStage의 currentReps: 횟수 운동 = AI 횟수, 시간 운동 = AI 유효 자세 유지 시간(타이머 잔여 시간과 별개)
    const displayedMeasure = isDuration ? measuredHoldSeconds : measuredCount;
    // 수동 일시정지 화면이 항상 우선. 자동 일시정지는 pause === 'none'일 때만 표시.
    // 수동 재개 중(Controller 있는 세트)에는 Controller가 countdown에 들어가기 전까지 기존 이탈 화면, countdown부터 복귀 화면(Controller 초 표시)
    const controlledResume = pause === 'resuming' && current.kind === 'exercising' && controllerPhase !== null;
    if ((pause === 'none' && autoPause === 'LOST') || (controlledResume && controllerPhase !== 'countdown')) {
      return (
        <AutoPauseOverlay
          alternate={isDuration
            ? { kind: 'duration', seconds: remainingSeconds, progress: phaseSeconds > 0 ? 1 - remainingSeconds / phaseSeconds : 0, holdSeconds: measuredHoldSeconds }
            : { kind: 'reps', reps: measuredCount, target: exercise.targetReps, seconds: remainingSeconds }}
          exerciseName={exercise.name}
          subtitle={describePause(current, exercise.name).subtitle}
          onPressMenu={handleClose}
        />
      );
    }
    const stagePause = pause !== 'none' ? pause : autoPause === 'RECOVERING' ? 'resuming' : 'none';
    return (
      <SessionStage
        key={pause === 'none' && autoPause === 'RECOVERING' ? 'auto-resume' : controlledResume ? 'controller-resume' : 'stage'}
        phase={current}
        pause={stagePause}
        remainingSeconds={remainingSeconds}
        phaseSeconds={phaseSeconds}
        exerciseName={exercise.name}
        targetReps={exercise.targetReps}
        currentReps={displayedMeasure}
        isDuration={isDuration}
        resumeSubtitle={describePause(current, exercise.name).subtitle}
        // Controller 세트의 복귀(자동·수동 재개) 화면 초 = Controller countdownRemainingMs. Controller 없는 세트만 기존 5초 타이머
        // (countdown 진입과 같은 갱신에서 값이 채워지며, 없으면 Pose SESSION_CONFIG 기준 시작값. FE 타이머로 대체하지 않음)
        resumeCountdownSeconds={(pause === 'none' && autoPause === 'RECOVERING') || controlledResume
          ? countdownSeconds ?? Math.ceil(SESSION_CONFIG.countdownMs / 1000) : null}
        // 09: 시작 카운트다운 동안 이번 종목 준비 안내(진행 중 세션 snapshot의 Routine 가이드 원문), 최초 인식 대기 안내
        guide={current.kind === 'countdown'
          ? (serverSession.current?.session.routineSnapshot ?? snapshot)?.exercises[current.exerciseIndex]?.preparation?.trim() || null
          : null}
        recognitionGuide={current.kind === 'exercising' && waitingForPose ? recognitionGuideText(recognitionReason) : null}
        // 이슈 #96: 준비 카운트다운 HUD 촬영 방향(음성 생략 여부와 무관, 같은 종목 다음 세트 포함). 미지원 종목은 null → 타이머만
        direction={current.kind === 'countdown'
          ? poseBodyView((serverSession.current?.session.routineSnapshot ?? snapshot)?.exercises[current.exerciseIndex]?.exerciseId ?? '')
          : null}
        getPauseSummary={() => {
          const spent = currentElapsed();
          const time = {
            elapsedSeconds: Math.floor((spent.activeMs + spent.restMs) / 1000),
            remainingSeconds: estimateRemainingSeconds(current, remainingSeconds, activeRoutine),
          };
          // 09: 진행 중인 세션의 snapshot과 실제 완료 기록 기준(저장되지 않은 세트는 완료로 세지 않음)
          const session = serverSession.current?.session;
          if (session) return { ...time, ...routineSummaryOf(session, current.exerciseIndex) };
          const sets = countSets(current, activeRoutine);
          return {
            completedSets: sets.completed,
            totalSets: sets.total,
            ...time,
            exercises: sessions.map((item, index) => ({
              key: `${item.id}-${index}`,
              name: item.name,
              detail: `${item.sets}세트 · ${item.reps}${item.measurementType === 'DURATION' ? '초' : '개'}`,
              current: index === current.exerciseIndex,
            })),
          };
        }}
        busy={exiting}
        onPressMenu={handleClose}
        onFinishResume={handleResumeCountdownFinished}
        onPressStop={openStopConfirm}
        onPressResume={resume}
        onConfirmStop={() => saveAndExit(remainingSeconds)}
        onCancelStop={cancelStop}
      />
    );
  };

  const duration = phase.id === 0 && phase.kind === 'countdown'
    ? START_COUNTDOWN_SECONDS : phaseDurationSeconds(phase, activeRoutine);

  return (
    <>
      {/* 운동 완료 화면은 밝은 배경 */}
      <StatusBar style={sessionReady && phase.kind !== 'completed' ? 'light' : 'dark'} />
      {phase.kind !== 'completed' && <SessionKeepAwake />}
      {!sessionReady ? (
        <View style={[styles.screen, { paddingTop: insets.top + 30, paddingHorizontal: 20 }]}>
          <Text>{sessionError ?? '운동 세션을 준비하고 있어요.'}</Text>
          {sessionError && <Pressable onPress={close}><Text>돌아가기</Text></Pressable>}
        </View>
      ) : phase.kind === 'completed' || duration === null ? (
        // Camera stops; the completion screen stays until the report CTA is pressed.
        <WorkoutCompleteView
          confettiMode={confettiMode}
          onPressReport={openCompletedReport}
          busy={completionStatus === 'saving' || confettiMode === 'pending' || openingReport}
          actionLabel={completionStatus === 'error' ? '다시 시도' : completionStatus === 'empty' ? '홈으로' : '리포트 보기'}
          message={completionStatus === 'saving' ? '운동 기록을 저장하고 있어요.'
            : completionStatus === 'pending' ? '운동 기록은 기기에 보관됐어요. 연결 후 리포트를 확인할 수 있어요.'
            : completionStatus === 'error' ? '운동 기록 저장에 실패했어요. 다시 시도해 주세요.'
            : completionStatus === 'empty' ? '측정된 자세 기록이 없어 리포트를 만들 수 없어요.' : null}
        />
      ) : (
        // 카메라는 세션 화면 동안 한 번만 마운트(단계·일시정지 전환 시 재시작 없음). 판정은 handlePoseFrame이 운동 단계에서만 수행
        <View style={styles.stage}>
          <ExerciseCameraArea blurred={pause === 'paused' || pause === 'stop-confirm'} onPoseFrame={handlePoseFrame} selectedSide={selectedSide} onCameraReady={handleCameraReady} />
        <PhaseTimer
          key={phase.id}
          durationSeconds={duration}
          paused={pause !== 'none' || autoPaused || waitingForPose}
          onTick={checkpoint}
          onComplete={() => {
            if (phase.kind === 'exercising') {
              const activeSet = poseSetRef.current;
              // 목표 횟수를 결정할 수 없는 REPS 세트는 측정이 있어도 정상 완료·AI 결과·세트 결과를 만들지 않는다
              if (activeSet && activeSet.phaseId === phase.id && activeSet.frameCount > 0 && !hasInvalidRepsTarget(phase)) {
                finishCurrentPoseSet(phase.id);
                return;
              }
              // 측정 결과 없는 세트(또는 목표 무효 세트)는 완료 처리하지 않는다. '운동 재개'를 누르면 restartStalledSet으로 같은 세트 재시작(목표 무효·미지원은 재시작 안 함)
              stalledPhaseIdRef.current = phase.id;
              requestPause();
              Alert.alert('자세 측정 연결 대기', 'AI 모델이 연결되면 세트 수행 결과를 기록할 수 있어요.');
              return;
            }
            completePhase(phase.id);
          }}>
          {remainingSeconds => renderStage(phase, remainingSeconds, duration)}
        </PhaseTimer>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: PrepColors.cameraBackground },
  stage: { flex: 1, backgroundColor: SessionColors.base },
});
