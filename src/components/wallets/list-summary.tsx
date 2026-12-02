import { Text } from 'react-native';

import { BalanceCard } from '@/components/home/balance-card';
import { Reveal } from '@/components/ui/reveal';
import { SummaryCard } from '@/components/ui/summary-card';
import { formatAmount } from '@/lib/format';
import { colors, spacing, themedStyles, typography } from '@/theme';

type SummaryItem = { kind: 'INCOME' | 'EXPENSE' | 'NEUTRAL'; label: string; value: number; caption?: string };

type ListSummaryProps = {
  currencyCode: string;
  label: string;
  value: number;
  note?: string;
  missingRates: string[];
  cards: [SummaryItem, SummaryItem];
  title: string;
};

export const LIST_SUMMARY_ITEMS = 3;

export function ListSummary({ currencyCode, label, value, note, missingRates, cards, title }: ListSummaryProps) {
  const format = (amount: number) => formatAmount(amount, currencyCode);
  const notice = missingRates.length > 0 ? `Sin tasa: ${missingRates.join(', ')}` : note;
  return (
    <>
      <Reveal index={0}>
        <BalanceCard label={label} note={notice} amount={{ value, format }} />
      </Reveal>
      <Reveal index={1} style={styles.cards}>
        {cards.map(card => (
          <SummaryCard
            key={card.label}
            kind={card.kind}
            label={card.label}
            caption={card.caption}
            amount={{ value: card.value, format }}
          />
        ))}
      </Reveal>
      <Reveal index={2}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
      </Reveal>
    </>
  );
}

const styles = themedStyles(() => ({
  cards: { flexDirection: 'row', gap: 15 },
  title: {
    ...typography.titleSection,
    fontFamily: typography.bodyMedium.fontFamily,
    color: colors.textPrimary,
    marginBottom: -spacing.xs,
  },
}));
