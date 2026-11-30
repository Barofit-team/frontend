import React, { useMemo, useRef } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { DesignFonts, Palette } from '@/constants/designTokens';
import type { RoutineExerciseDetail } from '@/types/routine';
import { ExerciseThumbnail } from './ExerciseThumbnail';
import { CATEGORY_LABELS, summarizeExercise } from './routineEditing';

type Props = {
  exercise: RoutineExerciseDetail;
  fontsLoaded?: boolean;
  reorder: boolean;
  disabled: boolean;
  onPress: () => void;
  onMove: (id: string, direction: number) => void;
  onDragging: (value: boolean) => void;
};
export function RoutineExerciseRow({
  exercise,
  fontsLoaded = false,
  reorder,
  disabled,
  onPress,
  onMove,
  onDragging,
}: Props) {
  const semibold = fontsLoaded ? styles.semibold : styles.fallbackSemibold;
  const regular = fontsLoaded ? styles.regular : undefined;
  const latest = useRef({ onMove, onDragging });
  latest.current = { onMove, onDragging };
  const offset = useRef(0);
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 5,
        onPanResponderGrant: () => {
          offset.current = 0;
          latest.current.onDragging(true);
        },
        onPanResponderMove: (_, g) => {
          const delta = g.dy - offset.current;
          if (Math.abs(delta) > 42) {
            const direction = delta > 0 ? 1 : -1;
            latest.current.onMove(exercise.id, direction);
            offset.current += direction * 85;
          }
        },
        onPanResponderRelease: () => latest.current.onDragging(false),
        onPanResponderTerminate: () => latest.current.onDragging(false),
      }),
    [exercise.id],
  );
  return (
    // 드래그로 순서를 바꿀 때 위/아래 카드가 자리를 밀어내는 애니메이션(Reanimated layout
    // transition)을 위한 래퍼. PanResponder 자체는 그대로 두고, 순서가 바뀌어 이 아이템이
    // 리스트의 다른 위치로 이동할 때만 레이아웃 변화가 애니메이션된다.
    <Animated.View layout={reorder ? LinearTransition.duration(220) : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${exercise.name}, ${summarizeExercise(exercise)}, 설정 편집`}
        disabled={disabled}
        onPress={reorder ? undefined : onPress}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <View style={styles.thumbnail} accessible={false}>
          <ExerciseThumbnail exerciseId={exercise.exerciseId} size={48} />
        </View>
        <View style={styles.info}>
          <Text style={[styles.name, semibold]}>{exercise.name}</Text>
          <View style={styles.tag}>
            <Text style={[styles.tagText, semibold]}>
              {CATEGORY_LABELS[exercise.category ?? ''] ??
                (exercise.measurementType === 'DURATION'
                  ? '시간 운동'
                  : '횟수 운동')}
            </Text>
          </View>
        </View>
        {reorder ? (
          <View
            {...responder.panHandlers}
            accessible
            accessibilityLabel={`${exercise.name} 순서 변경`}
            accessibilityActions={[
              { name: 'increment', label: '아래로 이동' },
              { name: 'decrement', label: '위로 이동' },
            ]}
            onAccessibilityAction={(e) =>
              onMove(
                exercise.id,
                e.nativeEvent.actionName === 'increment' ? 1 : -1,
              )
            }
            style={styles.handle}
          >
            <Image source={require('@/assets/images/routine-detail/menu.svg')} style={styles.handleIcon} contentFit="contain" accessible={false} />
          </View>
        ) : (
          <Text style={[styles.volume, regular]}>{summarizeExercise(exercise)}</Text>
        )}
      </Pressable>
    </Animated.View>
  );
}
const styles = StyleSheet.create({
  regular: { fontFamily: DesignFonts.regular, fontWeight: 'normal' },
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  fallbackSemibold: { fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: Palette.white, borderRadius: 8, minHeight: 78, paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  thumbnail: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1, gap: 4 },
  name: { color: Palette.gray900, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false },
  tag: { backgroundColor: Palette.blue100, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, alignSelf: 'flex-start' },
  tagText: { color: Palette.blue600, fontSize: 13, lineHeight: 18, letterSpacing: -0.26, includeFontPadding: false },
  volume: { color: Palette.gray700, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, maxWidth: 103, textAlign: 'right', includeFontPadding: false },
  handle: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  handleIcon: { width: 18, height: 18 },
  pressed: { opacity: 0.7 },
});
