import { memo, useRef } from 'react';
import { useFonts } from 'expo-font';
import { DesignFonts } from '@/constants/designTokens';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

import type { MonthlyWorkoutStatusMap, WorkoutDayStatus } from '@/types/workoutRecord';

import { buildMonthGrid, toDateKey, WEEKDAY_LABELS, type YearMonth } from './calendar';
import { RecordColors } from './palette';
import { DAY_STATUS_LABEL } from './status';

interface MonthlyCalendarProps {
  yearMonth: YearMonth;
  statuses: MonthlyWorkoutStatusMap;
  selectedDate: string;
  /** 'YYYY-MM-DD' — 이후 날짜는 흐린 글자로 표시 */
  todayKey: string;
  onSelectDate: (dateKey: string) => void;
  /** 좌우 스와이프로 월 이동. -1: 이전 달(오른쪽 스와이프), 1: 다음 달(왼쪽 스와이프) */
  onSwipeMonth?: (direction: 1 | -1) => void;
}

const SWIPE_DISTANCE_THRESHOLD = 40;
/** 세로 스크롤(FlatList)과 구분하기 위한 최소 가로 이동량·가로/세로 비율 */
const SWIPE_ACTIVATION_DISTANCE = 16;
const SWIPE_ACTIVATION_RATIO = 1.5;

const DAY_SIZE = 44;

function dayCircleStyle(status: WorkoutDayStatus | undefined, selected: boolean) {
  if (selected) return styles.selected;
  switch (status) {
    case 'completed':
      return styles.completed;
    case 'partial':
      return styles.partial;
    case 'missed':
      return styles.missed;
    case 'planned':
      return styles.planned;
    default:
      return null;
  }
}

function dayTextStyle(status: WorkoutDayStatus | undefined, selected: boolean, isFuture: boolean) {
  if (selected) return styles.dayTextOnSelected;
  if (status === 'completed' || status === 'partial') return styles.dayTextPerformed;
  if (status === 'missed') return styles.dayTextMissed;
  if (status === 'planned') return styles.dayTextPlanned;
  return isFuture ? styles.dayTextFuture : null;
}

export const MonthlyCalendar = memo(function MonthlyCalendar({
  yearMonth,
  statuses,
  selectedDate,
  todayKey,
  onSelectDate,
  onSwipeMonth,
}: MonthlyCalendarProps) {
  const [fontsLoaded] = useFonts({ [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf') });
  const semi = fontsLoaded ? styles.semibold : undefined;
  const weeks = buildMonthGrid(yearMonth);

  const panResponder = useRef(
    PanResponder.create({
      // 가로로 충분히 움직였을 때만 가져가, 목록의 세로 스크롤을 막지 않는다
      onMoveShouldSetPanResponder: (_, gesture) =>
        Math.abs(gesture.dx) > SWIPE_ACTIVATION_DISTANCE &&
        Math.abs(gesture.dx) > Math.abs(gesture.dy) * SWIPE_ACTIVATION_RATIO,
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dx <= -SWIPE_DISTANCE_THRESHOLD) onSwipeMonth?.(1);
        else if (gesture.dx >= SWIPE_DISTANCE_THRESHOLD) onSwipeMonth?.(-1);
      },
    })
  ).current;

  return (
    <View {...(onSwipeMonth ? panResponder.panHandlers : null)}>
      <View style={styles.row}>
        {WEEKDAY_LABELS.map((label) => (
          <View key={label} style={styles.cell}>
            <Text style={[styles.weekday, semi]}>{label}</Text>
          </View>
        ))}
      </View>

      {weeks.map((week, weekIndex) => (
        <View key={weekIndex} style={styles.row}>
          {week.map((day, dayIndex) => {
            if (day === null) return <View key={`empty-${dayIndex}`} style={styles.cell} />;

            const dateKey = toDateKey(yearMonth, day);
            const status = statuses[dateKey];
            const selected = dateKey === selectedDate;
            const isFuture = dateKey > todayKey;

            return (
              <View key={dateKey} style={styles.cell}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${yearMonth.month}월 ${day}일${status ? `, ${DAY_STATUS_LABEL[status]}` : ''}`}
                  accessibilityState={{ selected }}
                  hitSlop={6}
                  onPress={() => onSelectDate(dateKey)}
                  style={({ pressed }) => [
                    styles.day,
                    dayCircleStyle(status, selected),
                    pressed && styles.pressed,
                  ]}>
                  <Text style={[styles.dayText, semi, dayTextStyle(status, selected, isFuture)]}>{day}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  row: { flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 52 },
  weekday: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, includeFontPadding: false, fontWeight: '600', color: RecordColors.textSecondary },
  day: {
    width: DAY_SIZE,
    height: DAY_SIZE,
    borderRadius: DAY_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: { backgroundColor: RecordColors.selected },
  completed: { backgroundColor: RecordColors.completed },
  partial: { backgroundColor: RecordColors.partial },
  missed: { backgroundColor: RecordColors.missed },
  planned: { borderWidth: 1, borderColor: RecordColors.plannedBorder },
  pressed: { opacity: 0.6 },
  dayText: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false, fontWeight: '600', color: RecordColors.dayText },
  dayTextOnSelected: { color: RecordColors.white },
  dayTextPerformed: { color: RecordColors.completedText },
  dayTextMissed: { color: RecordColors.missedText },
  dayTextPlanned: { color: RecordColors.textSecondary },
  dayTextFuture: { color: RecordColors.dayTextFuture },
});
