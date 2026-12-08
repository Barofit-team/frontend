/**
 * 앱을 나갔다가(중도 종료·앱 재실행) 같은 세션을 이어할 때의 진행 위치. 화면과 무관한 순수 로직이다.
 *
 * 기준: 세션에 저장된 완료 세트(session.sets)가 진실이다.
 * 중단 시점의 단계(운동 중·휴식·준비)·횟수·남은 시간과 무관하게, 아직 완료 기록이 없는 첫 계획 세트를
 * 첫 시작과 동일한 20초 시작 카운트다운(15초 종목 설명 + 5초 카운트 비프)으로 시작한다.
 * 화면 안의 수동·자동 일시정지와 재개는 이 함수를 쓰지 않는다(Controller 진행량 유지).
 */
import type { WorkoutDraft } from '@/stores/useWorkoutDraftStore';
import type { WorkoutSessionSync } from '@/services/workoutSessionService';

import { START_COUNTDOWN_SECONDS, type RoutineItem } from './sessionConfig';

/** 세션 snapshot → 운동 흐름(sessionFlow)이 쓰는 종목 목록. 화면의 activeRoutine과 같은 구성 */
export function routineItemsOf(snapshot: WorkoutSessionSync['routineSnapshot']): RoutineItem[] {
  return snapshot.exercises.map(exercise => ({
    exerciseId: exercise.exerciseId,
    sets: exercise.sets.length,
    interExerciseRestSeconds: snapshot.interExerciseRestSeconds,
    targets: exercise.sets,
  }));
}

/** 완료 기록이 없는 첫 계획 세트. 모두 완료했으면 null */
export function firstUnfinishedSet(session: WorkoutSessionSync): { exerciseIndex: number; set: number } | null {
  const done = new Set(session.sets.map(set => set.routineSetId));
  for (let exerciseIndex = 0; exerciseIndex < session.routineSnapshot.exercises.length; exerciseIndex++) {
    const sets = session.routineSnapshot.exercises[exerciseIndex].sets;
    for (let index = 0; index < sets.length; index++) {
      if (!done.has(sets[index].id)) return { exerciseIndex, set: index + 1 };
    }
  }
  return null;
}

/** 이어하기 위치: 완료되지 않은 첫 계획 세트의 20초 시작 카운트다운으로 통일한다 */
export function restoredPosition(draft: WorkoutDraft, session: WorkoutSessionSync): WorkoutDraft {
  const next = firstUnfinishedSet(session);
  if (!next) return draft;
  const exercise = session.routineSnapshot.exercises[next.exerciseIndex];
  const targetSet = exercise.sets[next.set - 1];
  return {
    ...draft,
    exerciseIndex: next.exerciseIndex,
    totalExercises: session.routineSnapshot.exercises.length,
    exerciseId: exercise.exerciseId,
    exerciseName: exercise.name,
    phase: 'countdown',
    set: next.set,
    totalSets: exercise.sets.length,
    reps: null,
    targetReps: targetSet?.targetReps ?? 0,
    remainingSeconds: START_COUNTDOWN_SECONDS,
  };
}
