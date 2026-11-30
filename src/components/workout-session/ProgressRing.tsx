/** 12시에서 시계 방향으로 차오르는 진행도 링. 수치는 부모가 전달합니다. */
import type { ReactNode } from 'react';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

type ProgressRingProps = {
  size: number;
  stroke: number;
  progress: number;
  color: string;
  trackColor: string;
  children?: ReactNode;
};

export function ProgressRing({ size, stroke, progress, color, trackColor, children }: ProgressRingProps) {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const center = size / 2;
  const radius = (size - stroke) / 2;
  const angle = p * Math.PI * 2;
  const x = center + radius * Math.sin(angle);
  const y = center - radius * Math.cos(angle);
  const circle = (strokeColor: string) => `<circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="${strokeColor}" stroke-width="${stroke}"/>`;
  const arc = p >= 1 ? circle(color) : p <= 0 ? '' : `<path d="M ${center} ${stroke / 2} A ${radius} ${radius} 0 ${p > 0.5 ? 1 : 0} 1 ${x} ${y}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${circle(trackColor)}${arc}</svg>`;
  return (
    <View style={{ width: size, height: size }}>
      <Image source={{ uri: `data:image/svg+xml;base64,${btoa(svg)}` }} style={StyleSheet.absoluteFill} transition={0} />
      <View style={[StyleSheet.absoluteFill, styles.center]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
});
