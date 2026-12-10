import { ScreenBackground } from '@/components/ScreenBackground';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { DesignFonts, Palette, WeeklyGoalColors } from '@/constants/designTokens';
import { getEngagement, type EngagementState, type EngagementWeek } from '@/services/engagementService';
import { useAuthStore } from '@/stores/useAuthStore';

const icons = {
  back: require('@/assets/images/routine-detail/arrow-forward.svg'),
  idle: require('@/assets/images/home/weekly-goal/streak-idle.svg'),
  streak: require('@/assets/images/home/weekly-goal/streak-achieved.svg'),
  progress: require('@/assets/images/home/weekly-goal/progress-flame.svg'),
  dot: require('@/assets/images/home/weekly-goal/pending-dot.svg'),
};
function dateOf(value: string) { return new Date(`${value.slice(0, 10)}T00:00:00Z`); }
function monday(value: string) {
  const date = dateOf(value);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}
function weekTitle(start: string) {
  const date = dateOf(start);
  // Week numbering follows Mondays within the month, as in the design.
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const firstMonday = 1 + (8 - first.getUTCDay()) % 7;
  const number = Math.floor((date.getUTCDate() - firstMonday) / 7) + 1;
  return `${date.getUTCFullYear()}년 ${date.getUTCMonth() + 1}월 ${number}주차`;
}
function dateRange(start: string) {
  const end = dateOf(start); end.setUTCDate(end.getUTCDate() + 6);
  const format = (date: Date) => `${String(date.getUTCMonth() + 1).padStart(2, '0')}.${String(date.getUTCDate()).padStart(2, '0')}`;
  return `${format(dateOf(start))} - ${format(end)}`;
}
function WeekCard({ week, current }: { week: EngagementWeek; current: boolean }) {
  const count = week.actualDays;
  const goal = Math.max(0, week.weeklyGoal);
  const filled = Math.min(goal, Math.max(0, count));
  const achieved = week.achieved;
  const status = achieved ? `${week.streakWeeks}주 연속` : current ? '진행 중' : '미달성';
  return <View style={[styles.card, achieved && styles.achievedCard]}>
    <View style={styles.weekCopy}><Text style={styles.weekTitle}>{weekTitle(week.weekStart)}</Text><Text style={styles.range}>{dateRange(week.weekStart)}</Text></View>
    <View style={styles.cardBottom}>
      <View style={styles.progressGroup}>
        <Text style={styles.count}>완료 <Text style={styles.blue}>{count}회</Text></Text>
        <View style={styles.track} accessible accessibilityLabel={`주간 목표 ${goal}회 중 ${count}회 완료`}>
          <View style={[styles.fill, { width: goal ? 56 + 84 * filled / goal : 56 }]} />
          <View style={styles.markers}>
            {Array.from({ length: filled }, (_, i) => <View key={`filled-${i}`} style={styles.slot} />)}
            <Image source={icons.progress} style={styles.flame} contentFit="contain" accessible={false} />
            {Array.from({ length: goal - filled }, (_, i) => <View key={`pending-${i}`} style={styles.slot}><Image source={icons.dot} style={styles.dot} accessible={false} /></View>)}
          </View>
        </View>
      </View>
      <View style={[styles.status, achieved && styles.achievedStatus]}><Text style={[styles.statusText, achieved && styles.blue]}>{status}</Text></View>
    </View>
  </View>;
}
export default function WeeklyAchievements() {
  const { preview } = useLocalSearchParams<{ preview?: string }>();
  const localPreview = process.env.EXPO_PUBLIC_STREAK_PREVIEW === 'true';
  const [scenario, setScenario] = useState(Number(preview) || 0);
  const owner = useAuthStore(s => s.user?.id);
  useFonts({ [DesignFonts.regular]: require('@/assets/fonts/Pretendard-Regular.otf'), [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf') });
  const [state, setState] = useState<EngagementState | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useFocusEffect(useCallback(() => {
    let active = true; setState(null); setError(false);
    if (localPreview) {
      const done = scenario === 2;
      const makeWeek = (weekStart: string, actualDays: number, streakWeeks: number) => ({ weekStart, weeklyGoal: 4, actualDays, bonusDays: 0, achieved: actualDays >= 4, protectedByShield: false, settled: weekStart !== '2026-12-07', streakWeeks, completedDates: [] });
      setState({ asOf: '2026-12-07', streakWeeks: scenario === 0 ? 0 : done ? 3 : 2, shields: 0, ledger: [], celebrations: [], weeks: [makeWeek('2026-12-07', done ? 4 : 0, done ? 3 : 0), ...(scenario === 0 ? [] : [makeWeek('2026-11-30', 4, 2), makeWeek('2026-11-23', 4, 1)])] });
      return () => { active = false; };
    }
    void getEngagement().then(result => { if (active && useAuthStore.getState().user?.id === owner) setState(result); }).catch(() => { if (active && useAuthStore.getState().user?.id === owner) setError(true); });
    return () => { active = false; };
  }, [owner, reload, localPreview, scenario]));
  const currentStart = state ? monday(state.asOf) : null;
  const current = state?.weeks.find(week => week.weekStart === currentStart);
  const complete = Boolean(current?.achieved);
  const streak = state?.streakWeeks ?? 0;
  const weeks = [...(state?.weeks ?? [])].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  return <SafeAreaView style={styles.screen} edges={['top']}>
    {localPreview && <View style={{ flexDirection: 'row', backgroundColor: Palette.blue50 }}>{['연속 없음', '이번 주 미완료', '이번 주 완료'].map((label, index) => <Pressable key={label} onPress={() => setScenario(index)} style={{ flex: 1, paddingVertical: 8 }}><Text style={{ textAlign: 'center', color: scenario === index ? Palette.blue600 : Palette.gray600 }}>{label}</Text></Pressable>)}</View>}
    <View style={styles.header}><Pressable accessibilityRole="button" accessibilityLabel="뒤로 가기" onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/home')} style={({ pressed }) => [styles.back, pressed && styles.pressed]}><Image source={icons.back} style={styles.backIcon} contentFit="contain" accessible={false} /></Pressable></View>
    <View style={styles.summary}>
      <Text accessibilityRole="header" style={styles.title}>주간 달성 내역</Text>
      {state && <View style={[styles.summaryPill, complete && styles.completePill]}>
        <View style={[styles.streakBadge, streak > 0 && styles.streakActive, complete && styles.streakComplete]}>
          <Image source={streak > 0 ? icons.streak : icons.idle} style={styles.streakIcon} tintColor={complete ? Palette.white : undefined} contentFit="contain" accessible={false} />
          <Text style={[styles.streakText, streak > 0 && styles.blue, complete && styles.white]}>{streak === 0 ? '연속 없음' : `${streak}주 연속`}</Text>
        </View>
        <Text style={[styles.statusText, complete && styles.blue]}>{complete ? '이번 주 달성 완료!' : '이번 주 진행 중'}</Text>
      </View>}
    </View>
    <View style={styles.list}>
      <ScreenBackground />
      <ScrollView style={styles.list} contentContainerStyle={styles.cards}>
        {!state && !error && <ActivityIndicator color={Palette.blue600} accessibilityLabel="주간 달성 내역 불러오는 중" />}
        {error && <View style={styles.error}><Text style={styles.range}>기록을 불러오지 못했어요.</Text><Pressable accessibilityRole="button" onPress={() => setReload(value => value + 1)}><Text style={[styles.statusText, styles.blue]}>다시 시도하기</Text></Pressable></View>}
        {weeks.map(week => <WeekCard key={week.weekStart} week={week} current={week.weekStart === currentStart} />)}
        {state && !weeks.length && <Text style={styles.range}>아직 주간 달성 내역이 없어요.</Text>}
      </ScrollView>
    </View>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Palette.white },
  header: { padding: 16, height: 78, justifyContent: 'center' },
  back: { width: 44, height: 44, borderRadius: 999, backgroundColor: Palette.blue50, alignItems: 'center', justifyContent: 'center' },
  backIcon: { width: 24, height: 24, transform: [{ scaleX: -1 }] }, pressed: { backgroundColor: Palette.blue100 },
  summary: { paddingHorizontal: 16, paddingBottom: 24, gap: 16, minHeight: 102 },
  title: { fontFamily: DesignFonts.semibold, fontSize: 24, lineHeight: 32, letterSpacing: -0.48, color: Palette.gray900, includeFontPadding: false },
  summaryPill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 16, height: 38, borderRadius: 999, borderWidth: 1, borderColor: Palette.gray100, backgroundColor: Palette.gray50, marginVertical: 2 },
  completePill: { borderColor: Palette.blue200, backgroundColor: Palette.blue50 },
  streakBadge: { height: 42, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 8, paddingRight: 12, backgroundColor: Palette.blue50 },
  streakActive: { backgroundColor: Palette.blue100 },
  streakComplete: { backgroundColor: Palette.blue600, boxShadow: '0px 2px 12px rgba(32,96,223,0.2)' },
  streakIcon: { width: 24.0001, height: 24 },
  streakText: { fontFamily: DesignFonts.semibold, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.blue400 },
  list: { flex: 1, backgroundColor: 'transparent' }, cards: { padding: 16, paddingBottom: 48, gap: 8 },
  card: { padding: 16, borderRadius: 8, backgroundColor: Palette.white, gap: 8 },
  achievedCard: { borderWidth: 1, borderColor: Palette.blue200, backgroundImage: 'linear-gradient(110.848deg, #F0F5FF 0%, #FFFFFF 99.674%)' },
  weekCopy: { gap: 2 }, weekTitle: { fontFamily: DesignFonts.semibold, fontSize: 18, lineHeight: 26, letterSpacing: -0.36, color: Palette.gray900 },
  range: { fontFamily: DesignFonts.regular, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray700 },
  cardBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  progressGroup: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  count: { fontFamily: DesignFonts.semibold, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray700 },
  track: { width: 160, height: 28 }, fill: { position: 'absolute', left: 0, top: 9, height: 10, borderRadius: 999, backgroundImage: WeeklyGoalColors.fill },
  markers: { position: 'absolute', right: 0, top: 0, width: 116, height: 28, flexDirection: 'row', alignItems: 'center' },
  slot: { flex: 1, height: 28, alignItems: 'center', justifyContent: 'center' }, flame: { width: 24, height: 28 }, dot: { width: 6, height: 6 },
  status: { borderRadius: 8, borderWidth: 1, borderColor: Palette.gray200, backgroundColor: Palette.gray50, paddingHorizontal: 12, paddingVertical: 3 },
  achievedStatus: { borderColor: Palette.blue100, backgroundColor: Palette.blue100 },
  statusText: { fontFamily: DesignFonts.semibold, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray600 },
  blue: { color: Palette.blue600 }, white: { color: Palette.white }, error: { gap: 12 },
});
