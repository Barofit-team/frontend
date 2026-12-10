import { apiFetch } from '@/services/api';
import type { RoutineDetail, WorkoutPlanDay } from '@/types/routine';

export function getWorkoutPlanDate(date: string) {
  return apiFetch<WorkoutPlanDay>(
    `/api/v1/workout-plans/${encodeURIComponent(date)}`,
    { auth: true },
  );
}
/** 선택한 날짜용 복사본을 저장한다. 원본·다른 날짜는 보존한다. */
export function saveDailyRoutine(
  date: string,
  source: RoutineDetail,
  draft: RoutineDetail,
  expectedRoutineId: string | null,
) {
  return apiFetch<WorkoutPlanDay>(
    `/api/v1/workout-plans/${encodeURIComponent(date)}/customization`,
    {
      method: 'PUT',
      auth: true,
      body: JSON.stringify({
        sourceRoutineId: source.id,
        sourceUpdatedAt: source.updatedAt,
        expectedRoutineId,
        interExerciseRestSeconds: draft.interExerciseRestSeconds ?? 60,
        exercises: draft.exercises.map((e) => ({
          sourceRoutineExerciseId: e.id,
          sets: e.sets.map((s) => ({
            targetReps: e.measurementType === 'REPS' ? s.targetReps : null,
            targetDurationSeconds:
              e.measurementType === 'DURATION' ? s.targetDurationSeconds : null,
            timeLimitSeconds:
              e.measurementType === 'REPS' ? (s.timeLimitSeconds ?? 60) : null,
            weightKg: s.weightKg,
            restSeconds: s.restSeconds,
          })),
        })),
      }),
    },
  );
}

/**
 * 추천 카드의 종목 조합을 선택한 날짜 전용 루틴으로 저장한다.
 * 추천 응답의 exercises[].id는 템플릿 슬롯 ID라서, 슬롯과 종목을 함께 보내면 서버가 규칙을 다시 검증한다.
 */
export function chooseRecommendedRoutine(date: string, recommended: RoutineDetail) {
  return apiFetch<WorkoutPlanDay>(
    `/api/v1/workout-plans/${encodeURIComponent(date)}/recommendation`,
    {
      method: 'PUT',
      auth: true,
      body: JSON.stringify({
        templateId: recommended.templateId ?? recommended.id,
        exercises: recommended.exercises.map((e) => ({
          slotId: e.id,
          exerciseId: e.exerciseId,
        })),
      }),
    },
  );
}

/**
 * 추천 원본(슬롯 ID) 기준으로 편집한 draft를 저장된 조합 루틴의 종목 ID로 옮긴다.
 * 저장된 루틴은 추천 원본과 같은 순서이므로 원본에서의 위치로 대응시킨다.
 */
export function rebaseRecommendedDraft(
  recommended: RoutineDetail,
  saved: RoutineDetail,
  draft: RoutineDetail,
): RoutineDetail {
  return {
    ...draft,
    exercises: draft.exercises.map((e) => {
      const index = recommended.exercises.findIndex((source) => source.id === e.id);
      const target = saved.exercises[index];
      if (index < 0 || !target || target.exerciseId !== e.exerciseId)
        throw new Error('추천 루틴 저장본과 편집 내용이 맞지 않아요. 다시 시도해 주세요.');
      return { ...e, id: target.id };
    }),
  };
}
