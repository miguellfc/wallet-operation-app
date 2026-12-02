import { Image } from 'expo-image';
import { Text, View } from 'react-native';

import { AmountText, amountText, type Amount } from '@/components/ui/count-up';
import { colors, radius, spacing, themedStyles, typography } from '@/theme';

type SummaryCardProps = { kind: 'INCOME' | 'EXPENSE' | 'NEUTRAL'; label: string; amount: Amount; caption?: string };

const KINDS = {
  INCOME: { color: () => colors.income, background: () => colors.incomeSoft },
  EXPENSE: { color: () => colors.expense, background: () => colors.expenseSoft },
  NEUTRAL: { color: () => colors.brand, background: () => colors.incomeSoft },
};

export function SummaryCard({ kind, label, amount, caption }: SummaryCardProps) {
  const color = KINDS[kind].color();
  const text = amountText(amount);
  const description = caption ? `${label}: ${text}, ${caption}` : `${label}: ${text}`;
  return (
    <View style={styles.card} accessible accessibilityLabel={description}>
      <View style={styles.row}>
        <View style={[styles.badge, { backgroundColor: KINDS[kind].background() }]}>
          {kind === 'NEUTRAL' ? (
            <Image
              contentFit="contain"
              source={require('@/assets/icons/add-investment.svg')}
              tintColor={color}
              style={styles.icon}
            />
          ) : (
            <Image
              contentFit="contain"
              source={require('@/assets/icons/arrow-down.svg')}
              tintColor={color}
              style={[styles.arrow, kind === 'EXPENSE' && styles.arrowUp]}
            />
          )}
        </View>
        <View style={styles.content}>
          <Text style={styles.label}>{label}</Text>
          <Text
            style={[styles.amount, { color }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.5}>
            <AmountText amount={amount} />
          </Text>
        </View>
      </View>
      {caption && <Text style={styles.caption}>{caption}</Text>}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    flex: 1,
    minHeight: 70,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: spacing.sm,
    justifyContent: 'center',
    gap: spacing.sm,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: { width: 33, height: 33, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  arrow: { width: 10, height: 10 },
  icon: { width: 16, height: 16 },
  arrowUp: { transform: [{ rotate: '180deg' }] },
  content: { flex: 1 },
  label: { ...typography.labelOverline, color: colors.textSecondary },
  amount: typography.titleSection,
  caption: { ...typography.caption, color: colors.textMuted, paddingHorizontal: 6 },
}));
