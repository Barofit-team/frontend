import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DesignFonts, Palette } from '@/constants/designTokens';
import { DumbbellIcon, FlameIcon, StopwatchIcon } from './HomeIcons';

type Props = {
  count: number;
  minutes: number;
  calories: number | null;
  compact?: boolean;
  appearance?: 'default' | 'detail' | 'picker';
  fontsLoaded?: boolean;
};

export function RoutineMetrics({
  count,
  minutes,
  calories,
  compact = false,
  appearance = 'default',
  fontsLoaded = false,
}: Props) {
  const items = [
    { label: `${count}종목`, Icon: DumbbellIcon },
    { label: `약 ${minutes}분`, Icon: StopwatchIcon },
    ...(calories == null
      ? []
      : [{ label: `약 ${calories} kcal`, Icon: FlameIcon }]),
  ];
  if (appearance === 'detail' || appearance === 'picker') {
    const details = [
      { value: count, unit: '종목' },
      { value: minutes, unit: '분' },
      ...(calories == null ? [] : [{ value: calories, unit: 'kcal' }]),
    ];
    return (
      <View style={styles.detailRow} accessible accessibilityLabel={details.map(item => `${item.value} ${item.unit}`).join(', ')}>
        {details.map(({ value, unit }, i) => (
          <React.Fragment key={unit}>
            {i > 0 && <View style={styles.detailDivider} />}
            <View style={styles.detailItem}>
              <Text style={[styles.detailText, appearance === 'picker' ? (fontsLoaded ? styles.regular : undefined) : (fontsLoaded ? styles.semibold : styles.fallbackSemibold)]}>{value}</Text>
              <Text style={[styles.detailText, appearance === 'picker' ? (fontsLoaded ? styles.regular : undefined) : (fontsLoaded ? styles.semibold : styles.fallbackSemibold)]}>{unit}</Text>
            </View>
          </React.Fragment>
        ))}
      </View>
    );
  }
  return (
    <View
      style={[styles.row, !compact && styles.box]}
      accessibilityLabel={items.map((x) => x.label).join(', ')}
    >
      {items.map(({ label, Icon }, i) => (
        <React.Fragment key={label}>
          {i > 0 && <View style={styles.divider} />}
          <View style={styles.item}>
            {!compact && <Icon size={15} color="#A0A0A0" />}
            <Text style={[styles.text, compact && styles.compactText]}>
              {label}
            </Text>
          </View>
        </React.Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  regular: { fontFamily: DesignFonts.regular, fontWeight: 'normal' },
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  fallbackSemibold: { fontWeight: '600' },
  detailItem: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  detailDivider: { height: 12, width: 1, backgroundColor: Palette.gray200 },
  detailText: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray600, includeFontPadding: false },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  box: {
    backgroundColor: '#F8F8F8',
    borderWidth: 1,
    borderColor: '#EFEFEF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 11,
    justifyContent: 'center',
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  divider: { height: 15, width: 1, backgroundColor: '#E5E5E5' },
  text: { fontSize: 12, fontWeight: '500', color: '#777777' },
  compactText: { fontSize: 12, color: '#888888' },
});
