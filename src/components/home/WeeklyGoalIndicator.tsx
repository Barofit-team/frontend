import { ReportCompletionCount } from '@/components/workout-result/ReportCompletionCount';
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DesignFonts, WeeklyGoalColors as Colors } from '@/constants/designTokens';
import type { WeeklyGoalProgress } from '@/types/routine';

const icons = {
  progress: require('@/assets/images/home/weekly-goal/progress-flame.svg'),
  pending: require('@/assets/images/home/weekly-goal/pending-dot.svg'),
  streakIdle: require('@/assets/images/home/weekly-goal/streak-idle.svg'),
  streakAchieved: require('@/assets/images/home/weekly-goal/streak-achieved.svg'),
};

/** Display only: the server owns counts, qualifying days and consecutive weeks. */
export function WeeklyGoalIndicator({ progress, variant = 'home' }: { progress: WeeklyGoalProgress | null; variant?: 'home' | 'report' }) {
  const [fontsLoaded] = useFonts({
    [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'),
  });
  const font = fontsLoaded ? styles.font : styles.fallbackFont;
  // Keep home's original per-goal activation predicate, independent of completedCount.
  const milestones = progress
    ? Array.from({ length: progress.weeklyGoal }, (_, i) => i < progress.goalProgress)
    : [];
  const filledSlots = milestones.filter(Boolean).length;
  // Same achievement predicate as WeeklyGoalNotice; changes badge appearance only.
  const achieved = !!progress && progress.weeklyGoal > 0 && progress.goalProgress >= progress.weeklyGoal;
  // Figma has a 45px leading fill even at zero, ending at 140px in a 144px track.
  const fillWidth = milestones.length ? (45 + 95 * filledSlots / milestones.length) / 144 * 100 : 0;

  return (
    <View style={styles.row}>
      <View style={[styles.goalGroup, variant === 'report' && styles.reportGroup]}>
        {variant === 'report' ? (
          <View style={styles.reportLabel}>
            <Text style={[styles.label, font]}>이번 주 </Text>
            <ReportCompletionCount count={progress?.completedCount ?? null} />
          </View>
        ) : (
          <Text style={[styles.label, font]}>
            완료{' '}<Text style={styles.completedCount}>{progress ? `${progress.completedCount}회` : '—'}</Text>
          </Text>
        )}
        <View
          style={styles.track}
          accessible
          accessibilityLabel={progress
            ? `주간 목표 ${progress.weeklyGoal}회 중 ${progress.goalProgress}회 달성`
            : '주간 진행률 확인 중'}
        >
          {progress ? (
            milestones.length > 0 && (
              <>
                <View style={[styles.fill, { width: `${fillWidth}%` }, variant === 'report' && {width: undefined, right: 128 - 116 * filledSlots / milestones.length}]} />
                <View style={[styles.markers, variant === 'report' && {width:140}]}>
                  {milestones.slice(0, filledSlots).map((_, i) => <View key={`filled-${i}`} style={styles.slot} />)}
                  <Image source={icons.progress} style={styles.progressFlame} contentFit="contain" accessible={false} />
                  {milestones.slice(filledSlots).map((_, i) => (
                    <View key={`pending-${i}`} style={styles.slot}>
                      <Image source={icons.pending} style={styles.dot} contentFit="contain" accessible={false} />
                    </View>
                  ))}
                </View>
              </>
            )
          ) : <View style={styles.placeholder} />}
        </View>
      </View>
      {variant === 'home' && <Pressable accessibilityRole="button" accessibilityLabel="주간 달성 내역 보기" onPress={() => router.push('/weekly-achievements')} style={[styles.streak, achieved && styles.streakAchieved]}>
        <Image
          source={achieved ? icons.streakAchieved : icons.streakIdle}
          style={styles.streakIcon}
          contentFit="contain"
          accessible={false}
        />
        <Text style={[styles.streakText, font, achieved && styles.streakTextAchieved]}>
          {progress?.streakWeeks == null ? '—주 연속' : `${progress.streakWeeks}주 연속`}
        </Text>
      </Pressable>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  font: { fontFamily: DesignFonts.semibold },
  fallbackFont: { fontWeight: '600' },
  goalGroup: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 4, paddingVertical: 12, width: 223, flexShrink: 1 },
  reportLabel: {flexDirection:'row',alignItems:'center'},
  reportGroup: {width: 'auto', flex: 1, paddingHorizontal: 0, paddingVertical: 0},
  label: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Colors.text, includeFontPadding: false, flexShrink: 0 },
  completedCount: { color: Colors.completedCount },
  track: { flex: 1, height: 28 },
  fill: { position: 'absolute', top: 9, left: 0, height: 10, borderRadius: 999, backgroundImage: Colors.fill },
  markers: { position: 'absolute', right: 0, top: 0, width: 116, maxWidth: '100%', height: 28, flexDirection: 'row', alignItems: 'center' },
  slot: { flex: 1, height: 28, alignItems: 'center', justifyContent: 'center' },
  progressFlame: { width: 24, height: 28, flexShrink: 0 },
  dot: { width: 6, height: 6 },
  placeholder: { height: 5, width: 64, maxWidth: '100%', backgroundColor: Colors.placeholder, borderRadius: 3, position: 'absolute', top: 11.5 },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 42, paddingLeft: 8, paddingRight: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: Colors.streakIdleBackground },
  streakAchieved: { backgroundColor: Colors.streakAchievedBackground },
  streakIcon: { width: 24.0001, height: 24 },
  streakText: { color: Colors.streakIdle, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false },
  streakTextAchieved: { color: Colors.streakAchieved },
});
