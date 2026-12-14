import type { RoutineDetail } from '@/types/routine';
import type { RecommendedRoutineItem } from '@/types/weeklyPlan';

export type HomeRoutineRequest =
  | { kind: 'main' }
  | { kind: 'catalog'; item: RecommendedRoutineItem }
  | { kind: 'edited'; routine: RoutineDetail };

/** Explicit destinations prevent a saved daily plan from silently replacing the AI recommendation. */
export function homeRoutineTarget(
  request: HomeRoutineRequest,
  recommendation: RecommendedRoutineItem | undefined,
  resumable: RoutineDetail | null,
) {
  if (request.kind === 'edited') return { snapshot: request.routine, templateId: undefined, origin: 'assigned' as const };
  if (request.kind === 'main' && resumable) return { snapshot: resumable, templateId: undefined, origin: 'assigned' as const };
  const item = request.kind === 'catalog' ? request.item : recommendation;
  return {
    snapshot: item?.routineSnapshot,
    templateId: item?.templateId ?? item?.id,
    origin: request.kind === 'catalog' ? 'selected' as const : 'recommended' as const,
  };
}

/** 고른 추천 조합. 목록이 새로 바뀌어 고른 항목이 없으면 첫 번째로 돌아간다. */
export function pickRecommendation(items: RecommendedRoutineItem[], selectedId: string | null) {
  return items.find(item => item.id === selectedId) ?? items[0];
}

export function nextRecommendation(items: RecommendedRoutineItem[], currentId?: string) {
  const index = items.findIndex(item => item.id === currentId);
  return items.slice(index + 1).find(item => item.id !== currentId)
    ?? items.find(item => item.id !== currentId);
}

export function recommendationNotice(
  progress: { completedCount: number; weeklyGoal: number } | null,
  category?: string,
  previousCategory?: string,
) {
  if (!category) return '가볍게 시작할 수 있는 루틴으로 준비했어요.';
  if (progress && progress.weeklyGoal > 0) {
    const remaining = progress.weeklyGoal - progress.completedCount;
    if (remaining === 1) return '한 번 더 운동하면 이번 주 목표 달성이에요!';
    if (remaining <= 0) return '이번 주 목표는 달성! 추가 운동 어때요?';
  }
  if (previousCategory) {
    return previousCategory === category
      ? `지난번에 이어 오늘도 ${category} 운동 어때요?`
      : `지난번엔 ${previousCategory}, 오늘은 ${category} 운동 어때요?`;
  }
  return `오늘은 ${category} 운동으로 시작해 볼까요?`;
}

/** 추천 조합의 종목 구성 요약. */
export function exerciseSummary(item: RecommendedRoutineItem | undefined) {
  const names = item?.exercises?.map(exercise => exercise.name).filter(Boolean) ?? [];
  return names.length ? names.join(' · ') : null;
}
