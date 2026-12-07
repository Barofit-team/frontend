import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DesignFonts, Palette } from '@/constants/designTokens';
import { poseBodyView } from '@/services/poseExerciseIds';
import type { RoutineDetail } from '@/types/routine';
import { ExerciseThumbnail } from './ExerciseThumbnail';

type Props = { routine: RoutineDetail; onClose: () => void; onConfirm: () => void };
export function ExerciseGuideSheet({ routine, onClose, onConfirm }: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const sheetWidth = Math.min(width, 600);
  const cardWidth = sheetWidth - 32;
  const pageWidth = cardWidth + 8;
  const [page, setPage] = useState(0);
  const equipmentNames = [...new Set(routine.exercises.filter(e => ['incline-push-up', 'bulgarian-split-squat'].includes(e.exerciseId)).map(e => e.name))];
  return (
    <Modal transparent visible animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="자세 안내 닫기" onPress={onClose} />
        <View style={[styles.sheet, { height: height - insets.top - 24 }]} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>운동 전 꼭 확인하세요</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={({ pressed }) => [styles.close, pressed && styles.closePressed]}>
              <Image source={require('@/assets/images/home/navigation/picker-close.svg')} style={styles.closeIcon} contentFit="contain" accessible={false} />
            </Pressable>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[{ paddingBottom: insets.bottom + 108 }]}>
            {equipmentNames.length > 0 && <View style={styles.equipment}>
              <Text accessibilityRole="header" style={[styles.equipmentTitle, styles.blue]}>필요한 준비물이 있어요</Text>
              <Text style={styles.body}>{equipmentNames.join(', ')}에서 무릎 높이의 튼튼한 고정 지지대가 필요해요. 흔들거리거나 미끄러지는 지지대는 사용하지 마세요.</Text>
            </View>}
            <ScrollView key={pageWidth} horizontal snapToInterval={pageWidth} snapToAlignment="start" decelerationRate="fast" disableIntervalMomentum directionalLockEnabled
              contentContainerStyle={{ paddingLeft: 16, paddingRight: sheetWidth - cardWidth - 16, gap: 8 }} showsHorizontalScrollIndicator={false}
              contentOffset={{ x: page * pageWidth, y: 0 }}
              onMomentumScrollEnd={event => setPage(Math.max(0, Math.min(routine.exercises.length - 1, Math.round(event.nativeEvent.contentOffset.x / pageWidth))))}>
              {routine.exercises.map(e => <View key={e.id} style={{ width: cardWidth }}>
                <View style={styles.card}>
                  <View style={styles.thumbnail}><ExerciseThumbnail exerciseId={e.exerciseId} size={160} /></View>
                  <View style={styles.copy}>
                    <Text accessibilityRole="header" style={styles.heading}>{e.name}</Text>
                    {[
                      ['시작 자세', e.preparation || '종목 안내를 확인한 후 준비해 주세요.'],
                      ['촬영 방향', poseBodyView(e.exerciseId) === 'side' ? '측면에서 전신이 보이게 촬영해 주세요.' : poseBodyView(e.exerciseId) === 'front' ? '정면에서 전신이 보이게 촬영해 주세요.' : '아직 촬영 방향이 등록되지 않았어요.'],
                      ['핵심 동작', e.instructions || '상세 안내 준비 중이에요.'],
                      ['주의사항', e.precautions || '무리하지 말고 통증이 생기면 중단해 주세요.'],
                    ].map(([label, value]) => <View key={label} style={styles.field}>
                      <Text style={[styles.body, styles.semibold, styles.fieldLabel]}>{label}</Text>
                      <Text style={[styles.body, styles.secondary]}>{value}</Text>
                    </View>)}
                  </View>
                </View>
              </View>)}
            </ScrollView>
            <View style={styles.pagination} accessible accessibilityLabel={`종목 안내 ${page + 1} / ${routine.exercises.length}`}>
              {routine.exercises.map((e, index) => <View key={e.id} style={[styles.dot, index === page && styles.activeDot]} />)}
            </View>
          </ScrollView>
          <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
            <Pressable accessibilityRole="button" disabled={!routine.exercises.length} onPress={onConfirm} style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}>
              <Text style={[styles.body, styles.semibold, styles.buttonText]}>확인했어요</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
const styles = StyleSheet.create({
  semibold: { fontFamily: DesignFonts.semibold },
  backdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { width: '100%', maxWidth: 600, backgroundColor: Palette.white, borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: 'hidden' },
  header: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 24, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontFamily: DesignFonts.semibold, fontSize: 24, lineHeight: 32, letterSpacing: -0.48, color: Palette.gray900, includeFontPadding: false },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  closePressed: { backgroundColor: Palette.gray100 },
  closeIcon: { width: 44, height: 44 },
  equipment: { marginHorizontal: 16, padding: 16, borderRadius: 12, backgroundColor: Palette.blue100, gap: 8, marginBottom: 24 },
  heading: { fontFamily: DesignFonts.semibold, fontSize: 20, lineHeight: 28, letterSpacing: -0.4, color: Palette.gray900, includeFontPadding: false },
  equipmentTitle: { fontFamily: DesignFonts.semibold, fontSize: 18, lineHeight: 26, letterSpacing: -0.36, includeFontPadding: false },
  blue: { color: Palette.blue600 },
  body: { fontFamily: DesignFonts.regular, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray900, includeFontPadding: false },
  card: { flex: 1, borderRadius: 12, borderWidth: 1, borderColor: Palette.gray200, overflow: 'hidden' },
  thumbnail: { backgroundColor: Palette.blue50, alignItems: 'center', justifyContent: 'center', padding: 16 },
  copy: { padding: 16, gap: 16 },
  field: { gap: 4 },
  fieldLabel: { color: Palette.gray700 },
  secondary: { color: Palette.gray600 },
  pagination: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 24 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: Palette.gray200 },
  activeDot: { backgroundColor: Palette.blue600 },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 16, backgroundImage: 'linear-gradient(to bottom, #FFFFFF00 0px, #FFFFFF 16px)' },
  button: { minHeight: 52, borderRadius: 8, backgroundColor: Palette.blue600, alignItems: 'center', justifyContent: 'center', padding: 12 },
  buttonPressed: { backgroundColor: Palette.blue700 },
  buttonText: { color: Palette.white },
});
