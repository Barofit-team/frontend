import { useEffect, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GradientFill } from '@/components/workout-preparation/GradientFill';
import { confettiDocument } from '@/components/workout-session/confettiDocument';
import { limeConfettiDocument } from '@/components/workout-session/limeConfettiDocument';
import { claimCelebration } from '@/services/engagementService';
import { markCelebrationDay } from '@/services/celebrationDay';
import { useAuthStore } from '@/stores/useAuthStore';

export default function EngagementCelebration() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind: string }>();
  const localPreview = process.env.EXPO_PUBLIC_STREAK_PREVIEW === 'true';
  const [previewKind, setPreviewKind] = useState(kind === 'STREAK_4' ? 'STREAK_4' : 'STREAK_1');
  const isFour = (localPreview ? previewKind : kind) === 'STREAK_4';
  const owner = useAuthStore(s => s.user?.id);
  const [show, setShow] = useState(false);
  const [animated, setAnimated] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(true);
  const insets = useSafeAreaInsets();
  const [fontsLoaded] = useFonts({
    'Pretendard-SemiBold': require('../../assets/fonts/Pretendard-SemiBold.otf'),
    'Pretendard-Regular': require('../../assets/fonts/Pretendard-Regular.otf'),
    'Pretendard-Bold': require('../../assets/fonts/Pretendard-Bold.otf'),
  });
  useEffect(() => { void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion); }, []);
  useEffect(() => { setAnimated(false); }, [isFour]);
  useEffect(() => {
    let active = true;
    if (localPreview) { setShow(true); return; }
    if (!id) { router.back(); return; }
    const guard = () => active && useAuthStore.getState().user?.id === owner;
    void claimCelebration(id, guard).then(result => {
      if (!guard()) return;
      if (result.show) { if (owner) void markCelebrationDay(owner); setShow(true); }
      else router.back();
    }).catch(() => { if (guard()) router.back(); });
    return () => { active = false; };
  }, [id, owner, localPreview]);
  return <View style={styles.screen}>
    <StatusBar style={isFour ? 'light' : 'dark'} />
    <GradientFill from={isFour ? '#06235E' : '#DCE9FF'} to={isFour ? '#2060DF' : '#FFFFFF'} />
    {!show || !fontsLoaded ? <ActivityIndicator style={styles.center} /> : <>
      <View style={styles.center}>
        <View style={styles.badge} accessible={false}>
          <Image source={isFour ? require('../../assets/images/engagement/week4-flame.svg') : require('../../assets/images/engagement/week1-flame.svg')}
            style={isFour ? styles.glowingFlame : styles.flame} />
          <Text style={[styles.number, { color: isFour ? '#06235E' : '#FFFFFF' }]}>{isFour ? '4' : '1'}</Text>
        </View>
        <View style={styles.copy}>
          <Text accessibilityRole="header" style={[styles.title, isFour && styles.white]}>{isFour ? '4주 연속 기록을 달성했어요!' : '첫 주간 목표를 달성했어요!'}</Text>
          <Text style={[styles.body, isFour && styles.white]}>{isFour ? '4주 동안 운동 주간 목표를\n놓치지 않고 완료했어요.' : '이번 주 운동 목표를 모두 채웠어요.\n다음 주도 채워 연속 기록을 유지하세요!'}</Text>
        </View>
      </View>
      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={({ pressed }) => [styles.button, isFour && styles.whiteButton, pressed && { opacity: 0.75 }]}>
          <Text style={[styles.buttonText, isFour && { color: '#2060DF' }]}>계속하기</Text>
        </Pressable>
      </View>
      {!reduceMotion && !animated && <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <WebView key={isFour ? 'four' : 'one'} source={{ html: isFour ? limeConfettiDocument : confettiDocument }} style={styles.webview}
          scrollEnabled={false} originWhitelist={['about:blank']} onShouldStartLoadWithRequest={request => request.url === 'about:blank'}
          onMessage={() => setAnimated(true)} onError={() => setAnimated(true)} onRenderProcessGone={() => setAnimated(true)} setSupportMultipleWindows={false} />
      </View>}
    </>}
    {localPreview && <View style={[styles.preview, { top: insets.top + 8 }]}>
      {(['STREAK_1', 'STREAK_4'] as const).map((value, index) => <Pressable key={value} onPress={() => setPreviewKind(value)} style={styles.previewButton}><Text>{index === 0 ? '1주 달성 미리보기' : '4주 달성 미리보기'}</Text></Pressable>)}
    </View>}
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#FFFFFF' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 24 },
  badge: { width: 160, height: 160 },
  flame: { width: 160, height: 160 },
  glowingFlame: { position: 'absolute', left: -5.33, top: -20.33, width: 170.66, height: 190.67 },
  number: { position: 'absolute', top: 57, width: 160, textAlign: 'center', fontFamily: 'Pretendard-Bold', fontSize: 64, lineHeight: 72, letterSpacing: -1.28 },
  copy: { width: '100%', paddingHorizontal: 20, paddingVertical: 12, gap: 8, alignItems: 'center' },
  title: { width: '100%', fontFamily: 'Pretendard-SemiBold', fontSize: 24, lineHeight: 32, letterSpacing: -0.48, color: '#1F1F1F', textAlign: 'center' },
  body: { width: '100%', fontFamily: 'Pretendard-Regular', fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: '#535353', textAlign: 'center' },
  white: { color: '#FFFFFF' },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 16 },
  button: { height: 52, borderRadius: 8, backgroundColor: '#2060DF', justifyContent: 'center', alignItems: 'center' },
  whiteButton: { backgroundColor: '#FFFFFF' },
  buttonText: { fontFamily: 'Pretendard-SemiBold', fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: '#FFFFFF' },
  webview: { flex: 1, backgroundColor: 'transparent' },
  preview: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', gap: 8 },
  previewButton: { flex: 1, backgroundColor: '#DCE9FF', padding: 10, borderRadius: 8, alignItems: 'center' },
});
