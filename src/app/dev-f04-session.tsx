/**
 * [개발 전용] F04 운동 코칭 화면 미리보기 라우트. 딥링크: barofit://dev-f04-session
 * 운영 빌드(__DEV__ === false)에서는 아무것도 렌더하지 않고 시작 화면으로 돌려보냅니다.
 * 저장·API·WebSocket을 사용하지 않습니다(DevSessionPreview 참고).
 */
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { WorkoutCompleteView } from '@/components/workout-session/WorkoutCompleteView';
import { createMockWorkoutResult } from '@/mocks/workoutResult';
import { useWorkoutResultStore } from '@/stores/useWorkoutResultStore';
import { kstDateOf } from '@/services/kstDate';

import { DevSessionPreview } from '@/components/workout-session/DevSessionPreview';

export default function DevF04SessionRoute() {
  const { complete } = useLocalSearchParams<{complete?: string}>();
  if (!__DEV__) return <Redirect href="/" />;
  if (complete === '1') return <><StatusBar style="dark" /><WorkoutCompleteView onPressReport={() => {
    const mock = createMockWorkoutResult();
    useWorkoutResultStore.getState().setResult({...mock, openedFrom:'workout', reportDate:kstDateOf(Date.now()), routineScore:84});
    router.replace('/workout-result');
  }}/></>;
  return <DevSessionPreview />;
}
