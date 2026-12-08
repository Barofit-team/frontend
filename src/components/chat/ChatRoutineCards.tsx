import { StyleSheet, Text, View } from 'react-native';
import { DesignFonts, Palette } from '@/constants/designTokens';
import { CATEGORY_LABELS } from '@/components/home/routineEditing';
import type { RoutineCard } from '@/types/chat';

// The coach contract supplies display summaries, not an executable workout plan.
export function ChatRoutineCards({ cards }: { cards: RoutineCard[] }) {
  return <View style={styles.list}>{cards.map((card, index) => <View key={`${card.routine_id}-${index}`} style={styles.card}>
    <Text style={styles.category}>{CATEGORY_LABELS[card.category] ?? card.category}</Text>
    <Text style={styles.title}>{card.name}</Text>
    <Text style={styles.metrics}>{[
      `${card.exercise_count}종목`,
      ...(card.estimated_minutes == null ? [] : [`약 ${card.estimated_minutes}분`]),
      ...(card.estimated_kcal == null ? [] : [`약 ${Math.round(card.estimated_kcal)} kcal`]),
    ].join('  ·  ')}</Text>
    <Text style={styles.body}>{card.exercises.join(' · ')}</Text>
  </View>)}</View>;
}
const styles = StyleSheet.create({
  list: { gap: 8, marginTop: 16 },
  card: { borderRadius: 8, borderWidth: 1, borderColor: Palette.blue100, backgroundColor: Palette.blue50, padding: 16, gap: 8 },
  category: { fontFamily: DesignFonts.semibold, fontSize: 13, lineHeight: 18, color: Palette.blue600 },
  title: { fontFamily: DesignFonts.semibold, fontSize: 20, lineHeight: 28, letterSpacing: -0.4, color: Palette.gray900 },
  metrics: { fontFamily: DesignFonts.regular, fontSize: 14, lineHeight: 22, color: Palette.gray600 },
  body: { fontFamily: DesignFonts.regular, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray700 },
});
