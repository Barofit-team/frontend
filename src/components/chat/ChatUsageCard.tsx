import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { DesignFonts, Palette } from '@/constants/designTokens';
import type { ChatUsage } from '@/types/chat';

export function ChatUsageCard({ usage, loading, error, onRetry }: { usage: ChatUsage | null; loading: boolean; error: string | null; onRetry: () => void }) {
  const ratio = usage ? Math.max(0, Math.min(1, usage.remaining / usage.limit)) : 0;
  const reset = usage ? new Date(usage.resets_at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', timeZone: 'Asia/Seoul' }) : '';
  return <View style={styles.card}>
    <View style={styles.row}><Text style={styles.label}>남은 사용량</Text>
      {usage ? <Text style={styles.remaining}>{usage.remaining}회</Text> : loading ? <ActivityIndicator size="small" color={Palette.blue600} /> : <Text style={styles.caption}>확인 필요</Text>}
    </View>
    {usage && <>
      <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: usage.limit, now: usage.remaining }} accessibilityLabel="이번 주 남은 사용량">
        <View style={[styles.fill, { width: `${ratio * 100}%` }]} />
      </View>
      <View style={styles.details}><Text style={styles.caption}>무료 요금제 · 주 {usage.limit}회</Text><Text style={styles.caption}>{reset} 초기화</Text></View>
    </>}
    {error && <Pressable accessibilityRole="button" onPress={onRetry}><Text style={styles.caption}>{error} 다시 확인하기</Text></Pressable>}
  </View>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: Palette.white, borderWidth: 2, borderColor: Palette.blue100, borderRadius: 8, padding: 16, gap: 8, marginTop: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { fontFamily: DesignFonts.regular, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray700 },
  remaining: { fontFamily: DesignFonts.semibold, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.blue600 },
  track: { height: 14, borderRadius: 999, backgroundColor: Palette.blue100, overflow: 'hidden' },
  fill: { height: 14, borderRadius: 999, backgroundColor: '#3677F8' },
  details: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingHorizontal: 4 },
  caption: { fontFamily: DesignFonts.regular, fontSize: 12, lineHeight: 18, letterSpacing: -0.24, color: Palette.gray600 },
});
