import { Text, View } from 'react-native';

import { CategoryIcon } from '@/components/ui/category-icon';
import { PressableScale } from '@/components/ui/pressable-scale';
import { colors, radius, spacing, themedStyles, typography } from '@/theme';

type CategoryRowProps = {
  name: string;
  icon?: string;
  amount: string;
  percent: string;
  color: string;
  iconBackground: string;
  /** Makes the row a button (it opens the category's operations on the home screen). */
  onPress?: () => void;
};

export function CategoryRow({ name, icon, amount, percent, color, iconBackground, onPress }: CategoryRowProps) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${name}, ${amount}, ${percent}`}
      accessibilityHint={onPress ? 'Muestra las operaciones de esta categoría' : undefined}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={[styles.iconBox, { backgroundColor: iconBackground }]}>
        <CategoryIcon name={icon || name} color={color} />
      </View>
      <View style={styles.content}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {amount}
        </Text>
      </View>
      <Text style={styles.percent}>{percent}</Text>
    </PressableScale>
  );
}

const styles = themedStyles(() => ({
  row: {
    minHeight: 80,
    paddingVertical: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: colors.row,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  iconBox: { width: 36, height: 36, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  content: { flex: 1 },
  name: { ...typography.bodyMedium, color: colors.textPrimary },
  amount: { ...typography.bodyRegular, color: colors.textPrimary, opacity: 0.8 },
  percent: { ...typography.titleStat, color: colors.textPrimary, marginLeft: spacing.sm },
  pressed: { opacity: 0.85 },
}));
