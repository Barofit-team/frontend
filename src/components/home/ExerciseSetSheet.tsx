import React, { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RoutineExerciseDetail } from '@/types/routine';
import { confirmAction } from './confirmAction';
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { DesignFonts, Palette } from '@/constants/designTokens';
import {
  formatDuration,
  MAX_PREVIEW_SETS,
  parseDuration,
} from './routineEditing';

type Props = {
  exercise: RoutineExerciseDetail;
  canDelete: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (exercise: RoutineExerciseDetail) => Promise<void>;
  onDelete: () => Promise<void>;
};
export function ExerciseSetSheet({
  exercise,
  canDelete,
  busy,
  onClose,
  onSave,
  onDelete,
}: Props) {
  const insets = useSafeAreaInsets();
  const [fontsLoaded] = useFonts({ [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf') });
  const semi = fontsLoaded ? styles.semibold : styles.fallbackSemibold;
  const timed = exercise.measurementType === 'DURATION';
  const [rows, setRows] = useState(() =>
    exercise.sets.map((s) => ({
      ...s,
      reps: String(s.targetReps ?? 20),
      duration: formatDuration(s.targetDurationSeconds ?? 60),
      limit: formatDuration(s.timeLimitSeconds ?? 60),
    })),
  );
  const [rest, setRest] = useState(Math.max(40, exercise.sets[0]?.restSeconds ?? 60));
  const [restChanged, setRestChanged] = useState(false);
  const save = async () => {
    const sets = rows.map((row, i) => ({
      id: row.id,
      order: i + 1,
      weightKg: row.weightKg,
      restSeconds: restChanged ? rest : row.restSeconds,
      targetReps: timed
        ? null
        : /^\d+$/.test(row.reps)
          ? Number(row.reps)
          : null,
      targetDurationSeconds: timed ? parseDuration(row.duration) : null,
      timeLimitSeconds: timed ? null : parseDuration(row.limit),
    }));
    if (
      sets.some((s) =>
        timed
          ? s.targetDurationSeconds == null
          : s.targetReps == null ||
            s.targetReps < 1 ||
            s.targetReps > 1000 ||
            s.timeLimitSeconds == null,
      )
    ) {
      Alert.alert(
        '입력값을 확인해 주세요',
        '횟수는 1~1000회, 시간은 분:초로 최소 00:10~최대 60:00까지 입력해 주세요. 초는 00~59예요.',
      );
      return;
    }
    await onSave({ ...exercise, sets });
  };
  return (
    <Modal
      visible
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          accessibilityLabel="편집 닫기"
          style={StyleSheet.absoluteFill}
          disabled={busy}
          onPress={onClose}
        />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}
          accessibilityViewIsModal
        >
          <View style={styles.header}>
            <Text style={[styles.title, semi]}>{exercise.name}</Text>
            <Pressable
              accessibilityRole="button"
              disabled={busy || !canDelete}
              onPress={async () => {
                if (
                  await confirmAction(
                    '종목 삭제',
                    `${exercise.name}을 선택한 날짜의 루틴에서 제외할까요?`,
                    '삭제',
                  )
                )
                  await onDelete();
              }}
              style={({ pressed }) => [styles.delete, pressed && styles.deletePressed, (!canDelete || busy) && styles.disabled]}
            >
              <Image source={require('@/assets/images/routine-detail/trash.svg')} style={styles.trashIcon} contentFit="contain" accessible={false} />
              <Text style={[styles.deleteText, semi]}>종목 삭제</Text>
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scroll}
          >
            <View style={styles.setCard}>
              {rows.map((row, i) => (
                <View key={row.id} style={styles.setRow}>
                  <Text style={[styles.setLabel, semi]}>{i + 1}세트</Text>
                  {!timed && (
                    <>
                      <TextInput
                        accessibilityLabel={`${exercise.name} ${i + 1}세트 횟수`}
                        value={row.reps}
                        keyboardType="number-pad"
                        editable={!busy}
                        maxLength={4}
                        onChangeText={(text) =>
                          setRows((prev) =>
                            prev.map((r, n) =>
                              n === i ? { ...r, reps: text } : r,
                            ),
                          )
                        }
                        style={[styles.input, styles.repsInput, semi]}
                      />
                      <Text style={[styles.unit, semi]}>회</Text>
                    </>
                  )}
                  <View style={styles.timeInput}>
                    {(['분', '초'] as const).map((unit, part) => (
                      <React.Fragment key={unit}>
                        {part === 1 && <Text style={[styles.timeColon, semi]}>:</Text>}
                        <TextInput
                          accessibilityLabel={`${exercise.name} ${i + 1}세트 ${timed ? '운동 시간' : '제한 시간'} (${unit})`}
                          value={(timed ? row.duration : row.limit).split(':')[part]}
                          placeholder="00"
                          editable={!busy}
                          keyboardType="number-pad"
                          maxLength={2}
                          selectTextOnFocus
                          onChangeText={(text) => {
                            if (!/^\d{0,2}$/.test(text)) return;
                            setRows((prev) => prev.map((r, n) => {
                              if (n !== i) return r;
                              const key = timed ? 'duration' : 'limit';
                              const parts = r[key].split(':');
                              parts[part] = text;
                              return { ...r, [key]: parts.join(':') };
                            }));
                          }}
                          onBlur={() => setRows((prev) => prev.map((r, n) => {
                            if (n !== i) return r;
                            const key = timed ? 'duration' : 'limit';
                            return { ...r, [key]: r[key].split(':').map((p) => p.padStart(2, '0')).join(':') };
                          }))}
                          style={[styles.timePart, semi]}
                        />
                      </React.Fragment>
                    ))}
                  </View>
                  <Text style={[styles.unit, semi]}>분</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${i + 1}세트 삭제`}
                    disabled={rows.length <= 1 || busy}
                    onPress={() =>
                      setRows((prev) => prev.filter((_, n) => n !== i))
                    }
                    style={({ pressed }) => [styles.remove, pressed && styles.neutralPressed, (rows.length <= 1 || busy) && styles.disabled]}
                  >
                    <Image source={require('@/assets/images/routine-detail/remove-set.svg')} style={styles.removeIcon} contentFit="contain" accessible={false} />
                  </Pressable>
                </View>
              ))}
              <Pressable
                accessibilityRole="button"
                disabled={busy || rows.length >= MAX_PREVIEW_SETS}
                onPress={() =>
                  setRows((prev) => [
                    ...prev,
                    { ...prev[prev.length - 1], id: `draft-${Date.now()}` },
                  ])
                }
                style={({ pressed }) => [
                  styles.add, pressed && styles.lightPressed,
                  (busy || rows.length >= MAX_PREVIEW_SETS) && styles.addDisabled,
                ]}
              >
                <Text
                  style={[
                    styles.addText,
                    semi,
                    rows.length >= MAX_PREVIEW_SETS && styles.muted,
                  ]}
                >
                  세트 추가
                </Text>
              </Pressable>
            </View>
            <View style={styles.restRow}>
              <Text style={[styles.restLabel, semi]}>세트 간 휴식</Text>
              <View style={styles.restControls}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="세트 간 휴식 줄이기"
                  disabled={busy || rest <= 40}
                  onPress={() => {
                    setRestChanged(true);
                    setRest((x) => Math.max(40, x - 10));
                  }}
                  style={({ pressed }) => [styles.step, pressed && styles.lightPressed, busy && styles.disabled]}
                >
                  <Image source={require('@/assets/images/routine-detail/minus.svg')} style={styles.stepIcon} contentFit="contain" accessible={false} />
                </Pressable>
                <Text style={[styles.restValue, semi]}>{formatDuration(rest)}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="세트 간 휴식 늘리기"
                  disabled={busy || rest >= 600}
                  onPress={() => {
                    setRestChanged(true);
                    setRest((x) => Math.min(600, x + 10));
                  }}
                  style={({ pressed }) => [styles.step, pressed && styles.lightPressed, busy && styles.disabled]}
                >
                  <Image source={require('@/assets/images/routine-detail/plus.svg')} style={styles.stepIcon} contentFit="contain" accessible={false} />
                </Pressable>
              </View>
            </View>
          </ScrollView>
          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void save()}
              style={({ pressed }) => [styles.save, pressed && styles.savePressed, busy && styles.disabled]}
            >
              <Text style={[styles.saveText, semi]}>
                {busy ? '저장 중…' : '저장하기'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onClose}
              style={({ pressed }) => [styles.back, pressed && styles.neutralPressed, busy && styles.disabled]}
            >
              <Text style={[styles.backText, semi]}>돌아가기</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
const styles = StyleSheet.create({
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  fallbackSemibold: { fontWeight: '600' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { height: '92%', borderTopLeftRadius: 16, borderTopRightRadius: 16, backgroundColor: Palette.gray50, paddingTop: 24, paddingHorizontal: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, gap: 24, minHeight: 44 },
  title: { fontSize: 24, lineHeight: 32, letterSpacing: -0.48, color: Palette.gray900, flex: 1, includeFontPadding: false },
  delete: { flexDirection: 'row', gap: 4, height: 44, paddingLeft: 8, paddingRight: 12, borderRadius: 6, backgroundColor: '#FFedef', alignItems: 'center', justifyContent: 'center' },
  deleteText: { color: '#BA0527', fontSize: 14, lineHeight: 22, letterSpacing: -0.28, includeFontPadding: false },
  trashIcon: { width: 20, height: 20 },
  scroll: { paddingBottom: 20 },
  setCard: { backgroundColor: Palette.white, borderWidth: 1, borderColor: Palette.gray100, padding: 12, borderRadius: 8, gap: 16 },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
  setLabel: { width: 40, flexShrink: 0, textAlign: 'center', fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray600, includeFontPadding: false },
  input: { backgroundColor: Palette.blue50, height: 44, paddingHorizontal: 4, paddingVertical: 0, borderRadius: 8, textAlign: 'center', color: Palette.gray900, fontSize: 20, letterSpacing: -0.4, includeFontPadding: false },
  repsInput: { width: 50, marginLeft: 12 },
  timeInput: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: Palette.blue50, borderRadius: 8, width: 80, height: 44, marginLeft: 12 },
  timePart: { width: 26, height: 44, padding: 0, textAlign: 'center', fontSize: 20, letterSpacing: -0.4, color: Palette.gray900, includeFontPadding: false },
  timeColon: { fontSize: 20, color: Palette.gray900, includeFontPadding: false },
  unit: { flexShrink: 0, color: Palette.gray600, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, includeFontPadding: false },
  remove: { marginLeft: 'auto', width: 44, height: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  removeIcon: { width: 44, height: 44 },
  add: { borderWidth: 1.5, borderColor: Palette.blue600, borderRadius: 6, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  addText: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.blue600, includeFontPadding: false },
  addDisabled: { borderColor: Palette.gray200, backgroundColor: Palette.white },
  muted: { color: '#B8B8B8' },
  restRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: Palette.white, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: Palette.blue200, marginTop: 16, gap: 4 },
  restLabel: { color: Palette.gray600, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, flexShrink: 1, includeFontPadding: false },
  restControls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  restValue: { width: 80, textAlign: 'center', fontSize: 20, lineHeight: 28, letterSpacing: -0.4, color: Palette.gray900, includeFontPadding: false },
  step: { width: 44, height: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  stepIcon: { width: 44, height: 44 },
  footer: { marginTop: 'auto', paddingTop: 12, gap: 8 },
  save: { minHeight: 52, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: Palette.blue600 },
  saveText: { color: Palette.white, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false },
  back: { minHeight: 52, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: Palette.gray50 },
  backText: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray700, includeFontPadding: false },
  savePressed: { backgroundColor: Palette.blue700 },
  neutralPressed: { backgroundColor: Palette.gray200, opacity: 0.7 },
  lightPressed: { backgroundColor: Palette.blue100, opacity: 0.7 },
  deletePressed: { backgroundColor: '#FFD5DC' },
  disabled: { opacity: 0.4 },
});
