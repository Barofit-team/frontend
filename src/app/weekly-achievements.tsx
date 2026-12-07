import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { getEngagement, type EngagementState } from '@/services/engagementService';
import { useAuthStore } from '@/stores/useAuthStore';
export default function WeeklyAchievements() {
  const owner = useAuthStore(s => s.user?.id);
  const [state, setState] = useState<EngagementState | null>(null);
  const [error, setError] = useState(false);
  useFocusEffect(useCallback(() => { let active = true; setState(null); setError(false);
    void getEngagement().then(s => { if (active && useAuthStore.getState().user?.id === owner) setState(s); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [owner]));
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#fff', padding: 20 }}>
    <Pressable onPress={() => router.back()} accessibilityRole="button"><Text>‹ 돌아가기</Text></Pressable>
    <Text style={{ fontSize: 24, fontWeight: '700', marginVertical: 24 }}>주간 달성 내역</Text>
    {!state && !error && <ActivityIndicator />}
    {error && <Text>기록을 불러오지 못했어요. 다시 들어와 주세요.</Text>}
    {state && <ScrollView><Text style={{ fontSize: 18 }}>🔥 {state.streakWeeks}주 연속 · 방어권 {state.shields}개</Text>
      <Text style={{ color: '#666', marginVertical: 12 }}>보너스와 방어권은 실제 운동일·경험치에 더해지지 않아요.</Text>
      {state.weeks.map(week => <View key={week.weekStart} style={{ backgroundColor: '#f3f6ff', padding: 18, marginBottom: 12, borderRadius: 12 }}>
        <Text style={{ fontWeight: '700' }}>{week.weekStart} 주</Text>
        <Text>목표 {week.weeklyGoal}일 · 실제 운동 {week.actualDays}일 · 보너스 {week.bonusDays}회</Text>
        <Text>{week.protectedByShield ? '🛡 방어권으로 연속 기록 유지' : week.achieved ? '✓ 목표 달성' : week.settled ? '목표 미달성' : '진행 중'}</Text>
      </View>)}
      <Text style={{ fontSize: 18, fontWeight: '700', marginVertical: 12 }}>방어권 지급·사용 내역</Text>
      {state.ledger.map((entry, i) => <Text key={`${entry.eventKey}-${i}`} style={{ marginBottom: 10 }}>{entry.eventKey.startsWith('FIRST_WEEK_DAY') ? '첫 주 운동 완료' : entry.eventKey.startsWith('WEEK_GOAL') ? '주간 목표 달성' : entry.delta < 0 ? '주간 기록 보호' : '시연용 지급'} · {entry.delta > 0 ? '+' : ''}{entry.delta}개</Text>)}
    </ScrollView>}
    {__DEV__ && process.env.EXPO_PUBLIC_ENGAGEMENT_DEMO === '1' && <Pressable onPress={() => router.push('/engagement-demo')}><Text>시연 계정 설정</Text></Pressable>}
  </SafeAreaView>;
}
