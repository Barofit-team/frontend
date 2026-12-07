import { Alert } from 'react-native';
import { visitEngagement } from '@/services/engagementService';
import { useAuthStore } from '@/stores/useAuthStore';

export function showWeeklyGoalChanged() {
  Alert.alert('변경완료!', '변경된 주간 목표는 다음주부터 적용됩니다.', [{ text: '확인' }]);
}

/** 저장된 주간 목표를 이번 주 안에 운동 서버로 전달하고 결과를 안내합니다. 실패하면 false */
export async function syncWeeklyGoal(): Promise<boolean> {
  const owner = useAuthStore.getState().user?.id;
  const guard = () => useAuthStore.getState().user?.id === owner;
  try {
    await visitEngagement(guard).catch(() => visitEngagement(guard));
  } catch {
    if (guard()) {
      Alert.alert(
        '동기화 실패',
        '주간 목표는 저장됐지만 아직 적용되지 않았어요. 인터넷 연결을 확인한 뒤 같은 목표로 다시 저장해 주세요.',
        [{ text: '확인' }],
      );
    }
    return false;
  }
  if (guard()) showWeeklyGoalChanged();
  return true;
}
