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

/** 홈 카드의 조합 선택지 라벨(분류). 같은 분류가 겹치면 순번을 붙인다. */
export function recommendationChoices(items: RecommendedRoutineItem[]) {
  return items.map((item, index) => ({
    id: item.id,
    label: items.filter(other => other.category === item.category).length > 1
      ? `${item.category} ${index + 1}`
      : item.category,
  }));
}

/** 추천 조합의 종목 구성 요약. */
export function exerciseSummary(item: RecommendedRoutineItem | undefined) {
  const names = item?.exercises?.map(exercise => exercise.name).filter(Boolean) ?? [];
  return names.length ? names.join(' · ') : null;
}
