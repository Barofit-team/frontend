import { toKstDateString } from '@/services/postureScoreService';
import { useEffect, useMemo, useState } from 'react';

import { useExerciseScoreHistory } from '@/hooks/useExerciseScoreHistory';
import { useGeneratedReport } from '@/hooks/useGeneratedReport';
import { useWorkoutSessionResult } from '@/hooks/useWorkoutSessionResult';
import type { GeneratedReportScreenParts } from '@/services/generatedReportService';
import { getReportRecentScores } from '@/services/reportService';
import { toWorkoutRecordErrorMessage } from '@/services/workoutRecordService';
import type { WorkoutResultScreenParts } from '@/services/workoutSessionResultService';
import type { ReportRecentScoreTrend, ReportWorkoutResult } from '@/types/report';
import type { ExerciseResult, PostureScoreHistory, WorkoutSessionResult } from '@/types/workoutResult';

/**
 * F01에 표시할 결과. Mock 결과(WorkoutSessionResult)와 같은 모양입니다.
 *  - 총 소요 = /result elapsedSeconds, 휴식 = /result restSeconds (null이면 비움, 0은 그대로 표시)
 *  - 운동 시간(activeDurationSeconds)·nextFocus는 화면 의미가 정해지지 않아 비워 둡니다.
 */
export type WorkoutResultView = Pick<WorkoutSessionResult, 'completedSets' | 'totalReps' | 'exercises'> &
  Partial<
    Pick<
      WorkoutSessionResult,
      | 'exerciseDurationSeconds'
      | 'restDurationSeconds'
      | 'totalDurationSeconds'
      | 'postureScore'
      | 'routineScore'
      | 'weeklyWorkoutCount'
      | 'recentScores'
      | 'nextFocus'
    >
  >;

/**
 * /result 종목 카드에 /generated의 잘한 점·개선할 점을 붙입니다.
 * (다음 목표 nextGoal 포함) 두 응답은 모두 루틴 스냅샷의 종목 순서이므로, 종목 수가 같고 같은 위치의 exerciseId가 같을 때만 붙입니다.
 * 맞지 않으면 문구 없이 /result 값만 씁니다(다른 종목 문구가 섞이지 않게).
 */
export function mergeExerciseResults(
  result: WorkoutResultScreenParts,
  generated: GeneratedReportScreenParts | null
): ExerciseResult[] {
  const aligned = generated !== null && generated.exercises.length === result.exercises.length;
  return result.exercises.map((exercise, index) => {
    const report = aligned ? generated.exercises[index] : undefined;
    if (!report || report.exerciseId !== exercise.exerciseId) return { ...exercise };
    return {
      ...exercise,
      ...(report.durationSeconds !== undefined ? { durationSeconds: report.durationSeconds } : {}),
      ...(report.goodFeedback !== undefined ? { goodFeedback: report.goodFeedback } : {}),
      ...(report.improvementFeedback !== undefined ? { improvementFeedback: report.improvementFeedback } : {}),
      ...(report.nextGoal !== undefined ? { nextGoal: report.nextGoal } : {}),
      ...(report.feedbackMessages !== undefined ? { feedbackMessages: report.feedbackMessages } : {}),
    };
  });
}

/**
 * 점수 차트에 쓸 종목: 이번 세션에서 자세 점수가 나온 첫 종목.
 * 차트는 마지막 막대를 '오늘'로 표시하므로, 이번 점수가 없는 종목은 고르지 않습니다.
 */
export function pickScoreExercise(result: ReportWorkoutResult | null) {
  const exercise = result?.exercises.find((item) => item.postureScore !== null);
  return exercise && exercise.postureScore !== null
    ? { exerciseId: exercise.exerciseId, name: exercise.name, score: exercise.postureScore }
    : null;
}

/** /scores의 마지막(가장 최근) 점수가 이번 세션 점수와 같을 때만 '오늘' 막대로 쓸 수 있습니다 */
export function isCurrentScoreLast(history: PostureScoreHistory, currentScore: number): boolean {
  const last = history.history[history.history.length - 1];
  return last !== undefined && last.score === currentScore;
}

/**
 * F01 Report API 조회 (GET /result, GET /generated, GET /scores). 조회만 하며 리포트를 생성(POST)하지 않습니다.
 *  - sessionId가 null이면 세 API 모두 요청하지 않습니다(Mock 화면).
 *  - /scores는 /result에서 이번 점수가 있는 종목을 찾은 뒤에만 요청합니다.
 *  - 세 API의 로딩·오류는 따로 돌려줘, 한 API 실패가 다른 영역 표시를 막지 않습니다.
 *  - asOfDate: 과거 리포트를 열 때(record 탭 등) 그 리포트의 날짜. 비교 그래프(/recent-scores)가
 *    그 이후에 생성된 리포트를 끌어오지 않도록 기준으로 전달합니다. 방금 완료한 운동 직후처럼
 *    기준 날짜가 없으면 생략해 지금 시점 기준 최신 그래프를 그립니다.
 */
export function useWorkoutResultReport(sessionId: string | null, asOfDate?: string | null) {
  const resultQuery = useWorkoutSessionResult(sessionId);
  const generatedQuery = useGeneratedReport(sessionId);
  const target = useMemo(() => pickScoreExercise(resultQuery.result), [resultQuery.result]);
  const scoresQuery = useExerciseScoreHistory(target?.exerciseId ?? null, target?.name ?? '');
  const [recentTrend, setRecentTrend] = useState<ReportRecentScoreTrend | null>(null);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [recentAttempt, setRecentAttempt] = useState(0);

  useEffect(() => {
    if (!sessionId) {
      setRecentTrend(null);
      setRecentError(null);
      return;
    }
    let cancelled = false;
    setRecentError(null);
    getReportRecentScores(5, asOfDate)
      .then((data) => {
        if (!cancelled) setRecentTrend(data);
      })
      .catch((error: unknown) => {
        // 실패를 숨기지 않고 화면이 안내·재시도할 수 있게 오류 문구를 돌려줍니다.
        if (!cancelled) {
          setRecentTrend(null);
          setRecentError(toWorkoutRecordErrorMessage(error, '운동기록'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, asOfDate, recentAttempt]);

  const resultParts = resultQuery.screenParts;
  const elapsedSeconds = resultQuery.result?.elapsedSeconds ?? null;
  const restSeconds = resultQuery.result?.restSeconds ?? null;
  const routineScore = generatedQuery.report?.routineScore ?? resultQuery.result?.routineScore ?? null;
  const generatedParts = generatedQuery.screenParts;
  const scoreHistory = scoresQuery.postureScore;
  const targetScore = target?.score ?? null;

  const view = useMemo<WorkoutResultView | null>(() => {
    if (!resultParts) return null;
    const postureScore =
      scoreHistory && targetScore !== null && isCurrentScoreLast(scoreHistory, targetScore) ? scoreHistory : undefined;
    const recentScores = Array.isArray(recentTrend?.recentScores)
      ? recentTrend.recentScores
          .filter(
            (item) =>
              typeof item?.completedAt === 'string' &&
              item.completedAt.length >= 10 &&
              typeof item?.score === 'number' &&
              Number.isFinite(item.score)
          )
          .sort((a, b) => a.completedAt.localeCompare(b.completedAt))
          .flatMap((item) => {
            const date = toKstDateString(item.completedAt);
            return date ? [{ date, score: item.score }] : [];
          })
      : undefined;
    const weeklyWorkoutCount =
      typeof recentTrend?.weeklyWorkoutCount === 'number' && Number.isFinite(recentTrend.weeklyWorkoutCount)
        ? recentTrend.weeklyWorkoutCount
        : undefined;
    return {
      completedSets: resultParts.summary.completedSets,
      totalReps: resultParts.summary.totalReps,
      exercises: mergeExerciseResults(resultParts, generatedParts),
      ...(elapsedSeconds !== null ? { totalDurationSeconds: elapsedSeconds } : {}),
      ...(restSeconds !== null ? { restDurationSeconds: restSeconds } : {}),
      ...(routineScore !== null ? { routineScore } : {}),
      ...(weeklyWorkoutCount !== undefined ? { weeklyWorkoutCount } : {}),
      ...(recentScores && recentScores.length > 0 ? { recentScores } : {}),
      ...(postureScore ? { postureScore } : {}),
    };
  }, [resultParts, generatedParts, elapsedSeconds, restSeconds, routineScore, recentTrend, scoreHistory, targetScore]);

  return {
    view,
    /** /result의 저장된 피드백. 아직 응답 전이면 undefined, 저장된 피드백이 없으면 null */
    serverFeedback: resultQuery.result ? resultQuery.result.feedback : undefined,
    result: {
      isLoading: resultQuery.isLoading,
      error: resultQuery.error,
      isNotFound: resultQuery.isNotFound,
      retry: resultQuery.retry,
    },
    generated: {
      isLoading: generatedQuery.isLoading,
      error: generatedQuery.error,
      /** 서버 404: 아직 생성된 리포트 없음 (생성 요청은 하지 않음) */
      isNotFound: generatedQuery.isNotFound,
      /** 리포트 전체 피드백 문장. 리포트가 없으면 null */
      overallFeedback: generatedQuery.report?.overallFeedback ?? null,
      retry: generatedQuery.retry,
    },
    scores: {
      /** 이번 세션 점수가 있는 종목이 있어 /scores를 요청하는지 */
      enabled: target !== null,
      exerciseId: target?.exerciseId ?? null,
      isLoading: scoresQuery.isLoading,
      error: scoresQuery.error,
      retry: scoresQuery.retry,
    },
    /** 최근 점수 추이·이번 주 횟수(/recent-scores). 실패해도 다른 영역 표시는 막지 않습니다 */
    recent: {
      error: recentError,
      retry: () => setRecentAttempt((n) => n + 1),
    },
  };
}
