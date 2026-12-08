/** Completion remains visible until the user explicitly opens their report. */
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GradientFill } from '@/components/workout-preparation/GradientFill';
import { confettiDocument } from './confettiDocument';

const confettiSource = { html: confettiDocument };

type Props = {
  onPressReport?: () => void;
  busy?: boolean;
  confettiMode?: 'pending' | 'play' | 'skip';
  message?: string | null;
  actionLabel?: string;
};

export function WorkoutCompleteView({ onPressReport, busy = false, message, actionLabel = '리포트 보기', confettiMode = 'play' }: Props) {
  const insets = useSafeAreaInsets();
  useFonts({ 'Pretendard-SemiBold': require('../../../assets/fonts/Pretendard-SemiBold.otf') });
  const [animationFinished, setAnimationFinished] = useState(false);
  const finish = useCallback(() => setAnimationFinished(true), []);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(reduce => { if (active && reduce) finish(); });
    if (confettiMode !== 'play') return () => { active = false; };
    // Keep the action reachable even if the decorative WebView fails to load.
    const fallback = setTimeout(finish, 6500);
    return () => { active = false; clearTimeout(fallback); };
  }, [finish, confettiMode]);

  return (
    <View style={styles.screen}>
      <GradientFill from="#DCE9FF" to="#FFFFFF" />
      {confettiMode === 'play' && !animationFinished && (
        <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <WebView
            source={confettiSource}
            style={styles.confetti}
            scrollEnabled={false}
            originWhitelist={['about:blank']}
            onShouldStartLoadWithRequest={request => request.url === 'about:blank'}
            onMessage={event => { if (event.nativeEvent.data === 'finished') finish(); }}
            onError={finish}
            onContentProcessDidTerminate={finish}
            onRenderProcessGone={finish}
            setSupportMultipleWindows={false}
          />
        </View>
      )}
      <View style={styles.center} accessibilityLiveRegion="polite">
        <View style={styles.iconSlot} accessible={false}>
          <Image source={require('../../../assets/images/workout-complete/flame.svg')} style={styles.icon} />
        </View>
        <Text style={styles.title} accessibilityRole="header">오늘의 운동을 완료했어요!</Text>
      </View>
      {(animationFinished || confettiMode !== 'play') && (
        <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
          <GradientFill from="rgba(240,245,255,0)" to="#F0F5FF" />
          {!!message && <Text style={styles.message} accessibilityLiveRegion="polite">{message}</Text>}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onPressReport}
            style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.busy]}>
            {busy && <ActivityIndicator size="small" color="#FFFFFF" />}
            <Text style={styles.buttonText}>{actionLabel}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#FFFFFF' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 24 },
  iconSlot: { width: 130, height: 130, borderRadius:65, backgroundColor:'#3677F8', shadowColor:'#000000', shadowOpacity:0.15, shadowRadius:8, shadowOffset:{width:0,height:8}, elevation:8 },
  icon: { position: 'absolute', left: -16, top: -8, width: 162, height: 162 },
  title: { paddingHorizontal: 20, paddingVertical: 12, fontFamily: 'Pretendard-SemiBold', fontSize: 24, lineHeight: 32, letterSpacing: -0.48, color: '#1F1F1F', textAlign: 'center' },
  confetti: { flex: 1, backgroundColor: 'transparent' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 16, gap: 12 },
  button: { height: 52, borderRadius: 8, backgroundColor: '#2060DF', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  buttonText: { fontFamily: 'Pretendard-SemiBold', fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: '#FFFFFF' },
  pressed: { backgroundColor: '#1D4BA7' },
  busy: { opacity: 0.65 },
  message: { fontSize: 14, lineHeight: 22, color: '#535353', textAlign: 'center' },
});
