import { Image } from 'expo-image';
import { memo } from 'react';
import { useFonts } from 'expo-font';
import { DesignFonts } from '@/constants/designTokens';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { DailyWorkoutRecord } from '@/types/workoutRecord';

import { formatMonthDay } from './calendar';
import { RecordColors } from './palette';

const ICON_EXERCISE_TYPE = require('@/assets/images/home/recommendation/exercise-count.svg');
const ICON_DURATION = require('@/assets/images/home/recommendation/timer.svg');
const ICON_KCAL = require('@/assets/images/home/recommendation/calories.svg');

interface DailyRecordCardProps {
  record: DailyWorkoutRecord;
  onPressReport: (record: DailyWorkoutRecord) => void;
}

function formatMinutes(durationSeconds?: number): string {
  if (durationSeconds === undefined || durationSeconds <= 0) return '0 분';
  const minutes = Math.max(1, Math.round(durationSeconds / 60));
  return `${minutes} 분`;
}

export const DailyRecordCard = memo(function DailyRecordCard({ record, onPressReport }: DailyRecordCardProps) {
  const [fontsLoaded] = useFonts({ [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf') });
  const semi = fontsLoaded ? styles.semibold : undefined;
  const isMissed = record.status === 'missed';
  const exerciseLabel = `${record.exerciseCount ?? 0} 종목`;
  const durationLabel = formatMinutes(record.durationSeconds);
  const kcalLabel = record.estimatedKcal != null ? `${record.estimatedKcal} Kcal` : '- Kcal';

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${formatMonthDay(record.date)} ${record.routineName} 리포트 보기`}
        onPress={() => onPressReport(record)}
        style={({ pressed }) => [styles.headerRow, pressed && styles.pressed]}>
        <Text style={[styles.routineName, semi]} numberOfLines={2}>
          {record.routineName}
        </Text>
        <View style={styles.headerRight}>
          {isMissed && <Text style={[styles.missedBadge, semi]}>미실행</Text>}
          <Image source={require('@/assets/images/records/month-chevron.svg')} style={styles.chevronIcon} contentFit="contain" accessible={false} />
        </View>
      </Pressable>

      <View style={styles.metaBar}>
        <View style={styles.metaItemRow}>
          <Image source={ICON_EXERCISE_TYPE} style={styles.metaIcon} contentFit="contain" />
          <Text style={[styles.metaItem, semi]}>{exerciseLabel}</Text>
        </View>
        <View style={styles.metaDivider} />
        <View style={styles.metaItemRow}>
          <Image source={ICON_DURATION} style={styles.metaIcon} contentFit="contain" />
          <Text style={[styles.metaItem, semi]}>{durationLabel}</Text>
        </View>
        <View style={styles.metaDivider} />
        <View style={styles.metaItemRow}>
          <Image source={ICON_KCAL} style={styles.metaIcon} contentFit="contain" />
          <Text style={[styles.metaItem, semi]}>{kcalLabel}</Text>
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${formatMonthDay(record.date)} ${record.routineName} 리포트 보기`}
        onPress={() => onPressReport(record)}
        style={({ pressed }) => [styles.reportButton, pressed && styles.pressed]}>
        <Text style={[styles.reportText, semi]}>리포트 보기</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  chevronIcon: { width: 24, height: 24 },
  card: {
    backgroundColor: RecordColors.card,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#F2F2F2',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  routineName: { flex: 1, fontSize: 18, lineHeight: 26, letterSpacing: -0.36, fontWeight: '600', color: RecordColors.text },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  missedBadge: { fontSize: 11, fontWeight: '600', color: RecordColors.missedText },
  chevron: { fontSize: 20, fontWeight: '600', color: '#4B5563', lineHeight: 22 },
  metaBar: {
    marginTop: 12,
    backgroundColor: RecordColors.control,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#F2F2F2',
    paddingVertical: 8,
    paddingHorizontal: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaItemRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  metaIcon: { width: 16, height: 16 },
  metaItem: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, fontWeight: '600', color: RecordColors.textSecondary },
  metaDivider: { width: 1, height: 22, backgroundColor: '#E5E5E5' },
  reportButton: {
    marginTop: 20,
    height: 44,
    borderRadius: 6,
    backgroundColor: RecordColors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reportText: { fontSize: 14, fontWeight: '600', color: RecordColors.accent },
  pressed: { opacity: 0.65 },
});
