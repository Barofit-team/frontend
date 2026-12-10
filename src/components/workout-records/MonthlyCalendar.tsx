import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFonts } from 'expo-font';
import { DesignFonts } from '@/constants/designTokens';
import { AccessibilityInfo, Animated, Easing, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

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
const WEEKDAY_HEIGHT = 22;
const GRID_TOP_PADDING = 4;
const GRID_GAP = 8;
const MAX_WEEKS = 6;
const GRID_HEIGHT = GRID_TOP_PADDING + WEEKDAY_HEIGHT + MAX_WEEKS * (DAY_SIZE + GRID_GAP);

function dayCircleStyle(status: WorkoutDayStatus | undefined) {
  switch (status) {
    case 'completed':
      return styles.completed;
    case 'partial':
      return styles.partial;
    case 'planned':
      return styles.planned;
    default:
      return null;
  }
}

function dayTextStyle(status: WorkoutDayStatus | undefined, isFuture: boolean) {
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
  const firstWeekday = new Date(yearMonth.year, yearMonth.month - 1, 1).getDay();

  const offset = useRef(new Animated.Value(0)).current;
  const width = useRef(0);
  const transition = useRef<1 | -1 | null>(null);
  const reduceMotion = useRef(false);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (active) reduceMotion.current = value;
    }).catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', value => {
      reduceMotion.current = value;
    });
    return () => { active = false; listener.remove(); offset.stopAnimation(); };
  }, [offset]);

  useLayoutEffect(() => {
    if (!transition.current) return;
    offset.setValue(transition.current * width.current);
    Animated.timing(offset, {
      toValue: 0, duration: 210, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    }).start(() => { transition.current = null; });
  }, [yearMonth.year, yearMonth.month, offset]);

  const panResponder = useMemo(() => {
    const reset = () => Animated.spring(offset, {
      toValue: 0, speed: 24, bounciness: 0, useNativeDriver: true,
    }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        transition.current === null &&
        Math.abs(gesture.dx) > SWIPE_ACTIVATION_DISTANCE &&
        Math.abs(gesture.dx) > Math.abs(gesture.dy) * SWIPE_ACTIVATION_RATIO,
      onPanResponderMove: (_, gesture) => {
        if (!reduceMotion.current) offset.setValue(Math.max(-width.current, Math.min(width.current, gesture.dx)));
      },
      onPanResponderTerminate: reset,
      onPanResponderRelease: (_, gesture) => {
        if (Math.abs(gesture.dx) < SWIPE_DISTANCE_THRESHOLD || !onSwipeMonth) {
          reset();
          return;
        }
        const direction = gesture.dx < 0 ? 1 : -1;
        if (reduceMotion.current || !width.current) {
          offset.setValue(0);
          onSwipeMonth(direction);
          return;
        }
        transition.current = direction;
        Animated.timing(offset, {
          toValue: -direction * width.current, duration: 150,
          easing: Easing.in(Easing.quad), useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished) onSwipeMonth(direction);
          else transition.current = null;
        });
      },
    });
  }, [offset, onSwipeMonth]);

  return (
    <View
      {...(onSwipeMonth ? panResponder.panHandlers : null)}
      onLayout={event => { width.current = event.nativeEvent.layout.width; }}
      style={styles.viewport}>
      <Animated.View style={[styles.grid, { transform: [{ translateX: offset }] }]}>
      <View style={styles.row}>
        {WEEKDAY_LABELS.map((label) => (
          <View key={label} style={styles.weekdayCell}>
            <Text style={[styles.weekday, semi]}>{label}</Text>
          </View>
        ))}
      </View>

      {weeks.map((week, weekIndex) => (
        <View key={weekIndex} style={styles.row}>
          {week.map((day, dayIndex) => {
            if (day === null) {
              const adjacentDay = new Date(yearMonth.year, yearMonth.month - 1, weekIndex * 7 + dayIndex - firstWeekday + 1).getDate();
              return <View key={`adjacent-${dayIndex}`} style={styles.cell}>
                <Text style={[styles.dayText, semi, styles.dayTextFuture]}>{adjacentDay}</Text>
              </View>;
            }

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
                  hitSlop={2}
                  onPress={() => onSelectDate(dateKey)}
                  style={({ pressed }) => [
                    styles.day,
                    selected && styles.selected,
                    pressed && styles.pressed,
                  ]}>
                  <View style={[styles.dayFill, dayCircleStyle(status)]}>
                    <Text style={[styles.dayText, semi, dayTextStyle(status, isFuture)]}>{day}</Text>
                  </View>
                </Pressable>
              </View>
            );
          })}
        </View>
      ))}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  viewport: { height: GRID_HEIGHT, overflow: 'hidden' },
  grid: { paddingTop: GRID_TOP_PADDING, gap: GRID_GAP },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  cell: { width: DAY_SIZE, maxWidth: '14.2857%', height: DAY_SIZE, alignItems: 'center', justifyContent: 'center' },
  weekdayCell: { width: DAY_SIZE, maxWidth: '14.2857%', alignItems: 'center', height: WEEKDAY_HEIGHT },
  weekday: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, includeFontPadding: false, fontWeight: '600', color: RecordColors.textSecondary },
  day: {
    width: '100%',
    height: DAY_SIZE,
    borderRadius: DAY_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: { borderRadius: 16, backgroundColor: '#F2F2F4', borderWidth: 1, borderColor: '#E5E5E5' },
  dayFill: { width: 36, maxWidth: '100%', height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  completed: { backgroundColor: RecordColors.completed },
  partial: { backgroundColor: RecordColors.partial },
  planned: { borderWidth: 1, borderColor: RecordColors.plannedBorder },
  pressed: { opacity: 0.6 },
  dayText: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false, fontWeight: '600', color: RecordColors.dayText },
  dayTextPerformed: { color: RecordColors.completedText },
  dayTextMissed: { color: RecordColors.missedText },
  dayTextPlanned: { color: RecordColors.textSecondary },
  dayTextFuture: { color: RecordColors.dayTextFuture },
});
