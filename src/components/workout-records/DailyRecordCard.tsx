import { Image } from 'expo-image';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DesignFonts } from '@/constants/designTokens';
import type { DailyWorkoutRecord } from '@/types/workoutRecord';
import { formatMonthDay } from './calendar';
import { RecordColors } from './palette';

interface DailyRecordCardProps {
  record: DailyWorkoutRecord;
  onPressReport: (record: DailyWorkoutRecord) => void;
}

const statusLabels = { completed: '운동 완료', partial: '부분 완료', missed: '미실행' };

export function RecordDateHeading({ date }: { date: string }) {
  return (
    <View style={styles.dateRow}>
      <Image source={require('@/assets/images/records/calendar-dot.svg')} style={styles.icon} accessible={false} />
      <Text style={styles.date}>{formatMonthDay(date)} 운동 기록</Text>
    </View>
  );
}

export const DailyRecordCard = memo(function DailyRecordCard({ record, onPressReport }: DailyRecordCardProps) {
  const minutes = record.durationSeconds && record.durationSeconds > 0
    ? Math.max(1, Math.round(record.durationSeconds / 60)) : 0;
  const metrics = [`${record.exerciseCount ?? 0} 종목`, `${minutes} 분`, `${record.estimatedKcal ?? '–'} kcal`];

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <RecordDateHeading date={record.date} />
        <Text style={styles.badge}>{statusLabels[record.status]}</Text>
      </View>
      <View style={styles.details}>
        <Text style={styles.routineName}>{record.routineName}</Text>
        <View style={styles.metrics}>
          {metrics.map((metric, index) => (
            <View key={index} style={styles.metric}>
              {index > 0 && <View style={styles.divider} />}
              <Text style={styles.metricText}>{metric}</Text>
            </View>
          ))}
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${formatMonthDay(record.date)} ${record.routineName} 리포트 보기`}
        onPress={() => onPressReport(record)}
        style={({ pressed }) => [styles.reportButton, pressed && styles.pressed]}>
        <Text style={styles.reportText}>리포트 보기</Text>
      </Pressable>
    </View>
  );
});

const semibold = { fontFamily: DesignFonts.semibold, includeFontPadding: false } as const;
const styles = StyleSheet.create({
  card: { padding: 15, gap: 24, borderRadius: 8, borderWidth: 1, borderColor: '#FFFFFF', backgroundColor: '#FFFFFFE6' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  icon: { width: 20, height: 20 },
  date: { ...semibold, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: RecordColors.textSecondary },
  badge: { ...semibold, backgroundColor: '#F2F2F4', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, fontSize: 13, lineHeight: 18, letterSpacing: -0.26, color: RecordColors.dayText },
  details: { gap: 8 },
  routineName: { ...semibold, fontSize: 20, lineHeight: 28, letterSpacing: -0.4, color: RecordColors.text },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  divider: { width: 1, height: 12, backgroundColor: '#E5E5E5' },
  metricText: { fontFamily: DesignFonts.regular, includeFontPadding: false, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: RecordColors.dayText },
  reportButton: { height: 44, borderRadius: 6, backgroundColor: RecordColors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  reportText: { ...semibold, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: RecordColors.accent },
  pressed: { opacity: 0.65 },
});
