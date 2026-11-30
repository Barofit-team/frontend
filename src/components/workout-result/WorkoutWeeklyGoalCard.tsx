import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WeeklyGoalIndicator } from '@/components/home/WeeklyGoalIndicator';
import { getWeeklyGoalProgress } from '@/services/routineService';
import { useAuthStore } from '@/stores/useAuthStore';
import type { WeeklyGoalProgress } from '@/types/routine';
import { reportTheme } from './reportTheme';

import { reportWeekStart } from '@/services/workoutReportDate';

export function WorkoutWeeklyGoalCard({ reportDate }: { reportDate: string | null }) {
  const owner = useAuthStore(state => state.user?.id);
  const [progress, setProgress] = useState<WeeklyGoalProgress | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const weekStart = reportWeekStart(reportDate);
  useEffect(() => {
    let active = true;
    setProgress(null);
    setFailed(false);
    if (owner && weekStart) void getWeeklyGoalProgress(weekStart)
      .then(value => { if (active) setProgress(value); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [owner, weekStart, attempt]);
  return (
    <View style={reportTheme.card}>
      <WeeklyGoalIndicator progress={progress} variant="report" />
      {failed && <Pressable accessibilityRole="button" onPress={() => setAttempt(value => value + 1)} style={({pressed}) => pressed && {opacity: 0.6}}>
        <Text style={styles.retry}>주간 목표를 불러오지 못했어요 · 다시 시도</Text>
      </Pressable>}
    </View>
  );
}
const styles = StyleSheet.create({ retry: { marginTop: 8, fontSize: 13, color: '#727272' } });
