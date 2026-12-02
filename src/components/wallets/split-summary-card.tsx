import { Image } from 'expo-image';
import { Text, View } from 'react-native';

import { AmountText, amountText } from '@/components/ui/count-up';
import { formatAmount } from '@/lib/format';
import { colors, radius, spacing, themedStyles, typography } from '@/theme';

type Tone = 'INCOME' | 'EXPENSE' | 'PENDING';

/** A side of the card; `tone` sets its colour and icon (left defaults to INCOME, right to EXPENSE). */
export type SplitSide = { label: string; value: number; caption: string; tone?: Tone };

const TONES = {
  INCOME: { color: () => colors.income, background: () => colors.incomeSoft },
  EXPENSE: { color: () => colors.expense, background: () => colors.expenseSoft },
  PENDING: { color: () => colors.pending, background: () => colors.pendingSoft },
};

type SplitSummaryCardProps = {
  currencyCode: string;
  label: string;
  value: number;
  note?: string;
  missingRates: string[];
  left: SplitSide;
  right: SplitSide;
};

/**
 * One summary card for a list: the main amount, a bar with the share of each side, and both sides' totals. It is
 * always shown, also with nothing to sum, so the list keeps its header when it is empty.
 */
export function SplitSummaryCard({ currencyCode, label, value, note, missingRates, left, right }: SplitSummaryCardProps) {
  const format = (amount: number) => formatAmount(amount, currencyCode);
  const notice = missingRates.length > 0 ? `Sin tasa: ${missingRates.join(', ')}` : note;
  const total = Math.abs(left.value) + Math.abs(right.value);
  const description = [
    `${label} ${amountText({ value, format })}`,
    `${left.label} ${format(left.value)}, ${left.caption}`,
    `${right.label} ${format(right.value)}, ${right.caption}`,
    notice,
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <View style={styles.card} accessible accessibilityRole="summary" accessibilityLabel={description}>
      <Image contentFit="contain" source={require('@/assets/icons/logo.svg')} style={styles.badge} />
      <Text style={styles.label} maxFontSizeMultiplier={1.4}>
        {label}
      </Text>
      <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.4}>
        <AmountText amount={{ value, format }} />
      </Text>
      <View style={styles.bar}>
        {total > 0 && (
          <>
            <View style={{ flex: Math.abs(left.value), backgroundColor: TONES[left.tone ?? 'INCOME'].color() }} />
            <View style={{ flex: Math.abs(right.value), backgroundColor: TONES[right.tone ?? 'EXPENSE'].color() }} />
          </>
        )}
      </View>
      <View style={styles.sides}>
        <Side side={left} format={format} tone={left.tone ?? 'INCOME'} />
        <Side side={right} format={format} tone={right.tone ?? 'EXPENSE'} end />
      </View>
      {notice && (
        <Text style={styles.note} maxFontSizeMultiplier={1.4}>
          {notice}
        </Text>
      )}
    </View>
  );
}

type SideProps = { side: SplitSide; format: (value: number) => string; tone: Tone; end?: boolean };

function Side({ side, format, tone, end }: SideProps) {
  const color = TONES[tone].color();
  return (
    <View style={[styles.side, end && styles.sideEnd]}>
      <View style={[styles.sideHead, end && styles.sideHeadEnd]}>
        <View style={[styles.dot, { backgroundColor: TONES[tone].background() }]}>
          {tone === 'PENDING' ? (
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
              style={[styles.arrow, tone === 'EXPENSE' && styles.arrowUp]}
            />
          )}
        </View>
        <Text style={styles.sideLabel}>{side.label}</Text>
      </View>
      <Text style={[styles.sideAmount, { color }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
        <AmountText amount={{ value: side.value, format }} />
      </Text>
      <Text style={styles.caption}>{side.caption}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    borderRadius: 32,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.divider,
    paddingHorizontal: 23,
    paddingTop: 21,
    paddingBottom: 19,
  },
  // The same logo as the operations card (DayBalanceCard), in the same corner.
  badge: { position: 'absolute', top: 19, right: 15, width: 78, height: 49.74 },
  label: { ...typography.labelOverline, color: colors.textSecondary, marginRight: 70 },
  amount: { ...typography.displayAmount, color: colors.textStrong, marginTop: 4, marginRight: 70 },
  bar: {
    flexDirection: 'row',
    height: 8,
    borderRadius: radius.full,
    overflow: 'hidden',
    backgroundColor: colors.track,
    gap: 3,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
  sides: { flexDirection: 'row', gap: spacing.lg },
  side: { flex: 1, gap: 2 },
  sideEnd: { alignItems: 'flex-end' },
  sideHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sideHeadEnd: { flexDirection: 'row-reverse' },
  dot: { width: 22, height: 22, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  arrow: { width: 8, height: 8 },
  arrowUp: { transform: [{ rotate: '180deg' }] },
  icon: { width: 12, height: 12 },
  sideLabel: { ...typography.labelOverline, color: colors.textSecondary },
  sideAmount: typography.titleSection,
  caption: { ...typography.caption, color: colors.textMuted },
  note: { ...typography.caption, color: colors.textMuted, marginTop: spacing.md },
}));
