import { StyleSheet, View } from 'react-native';
import { GradientFill } from '@/components/workout-preparation/GradientFill';

/** Figma BG gradient: blue 50 to gray 100. */
export function ScreenBackground({ fullHeight = false }: { fullHeight?: boolean }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#F2F2F4' }]}>
      <GradientFill from="#F0F5FF" to="#F2F2F4" style={fullHeight ? undefined : { bottom: '26.97%' }} />
    </View>
  );
}
