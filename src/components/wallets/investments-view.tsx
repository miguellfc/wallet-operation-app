import { router, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { FilterChips } from '@/components/ui/filter-chips';
import { InfoRow } from '@/components/ui/info-row';
import { Reveal } from '@/components/ui/reveal';
import { SkeletonHero, SkeletonRows } from '@/components/ui/skeleton';
import { SplitSummaryCard } from '@/components/wallets/split-summary-card';
import { TabScroll } from '@/components/wallets/tab-scroll';
import { expectedProfit, expectedTotal, payoutSums } from '@/features/investments/investment-math';
import type { InvestmentDocument, InvestmentSummary } from '@/features/investments/investment-types';
import { loadInvestmentSummary, loadInvestments } from '@/features/investments/investments-api';
import { currencyDecimals, formatAmount } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, spacing, themedStyles, typography } from '@/theme';

type Filter = 'OPEN' | 'COMPLETED';

/** Items above the list in the reveal order: the card and the chips. */
const HEADER_ITEMS = 2;

const openInvestment = (id: string) =>
  router.navigate({ pathname: '/investment-detail', params: { id, at: String(Date.now()) } } as unknown as Href);

const addInvestment = () =>
  router.navigate({ pathname: '/add-investment', params: { at: String(Date.now()) } } as unknown as Href);

const loadInvestmentsWithSummary = async () => {
  const [investments, summary] = await Promise.all([loadInvestments(), loadInvestmentSummary()]);
  return { investments, summary };
};

const openCount = (count: number) => (count === 1 ? '1 abierta' : `${count} abiertas`);

const percent = (part: number, whole: number) => `${whole > 0 ? Math.round((part / whole) * 100) : 0} %`;

function summaryNote(summary: InvestmentSummary) {
  const profit = formatAmount(summary.expectedProfit, summary.currency.code, summary.expectedProfit > 0 ? '+' : '');
  return `Ganancia esperada ${profit} (${percent(summary.expectedProfit, summary.invested)}) · ${openCount(summary.count)}`;
}

function describe(investment: InvestmentDocument) {
  const code = investment.currency.code;
  const amount = formatAmount(investment.amount, code);
  if (investment.completion) {
    const result = investment.completion.result;
    const detail = `Completada · ${formatAmount(result, code, result > 0 ? '+' : '')}`;
    return { detail, amount, label: `${investment.description}, completada, resultado ${formatAmount(result, code)}` };
  }
  const decimals = currencyDecimals(code, investment.currency.type);
  const { received } = payoutSums(investment.payouts, decimals);
  const detail =
    received > 0
      ? `Cobrado ${formatAmount(received, code)} de ${formatAmount(
          expectedTotal(investment.amount, investment.profit, decimals),
          code,
        )}`
      : `Ganancia esperada: ${formatAmount(expectedProfit(investment.amount, investment.profit, decimals), code)}`;
  return { detail, amount, label: `${investment.description}, ${detail}, invertido ${amount}` };
}

export function InvestmentsView({ header }: { header?: ReactNode }) {
  const { data, error, retry, refresh, refreshing } = useApiData(loadInvestmentsWithSummary);
  const [filter, setFilter] = useState<Filter>('OPEN');

  const open = data?.investments.filter(investment => investment.status === 'OPEN') ?? [];
  const completed = data?.investments.filter(investment => investment.status !== 'OPEN') ?? [];
  const shown = filter === 'OPEN' ? open : completed;

  return (
    <TabScroll
      header={header}
      skeleton={
        <>
          <SkeletonHero />
          <SkeletonRows count={4} title />
        </>
      }
      loading={!data}
      error={error}
      refreshing={refreshing}
      onRefresh={refresh}
      onRetry={retry}>
      {data && (
        <View style={styles.section}>
          <Reveal index={0}>
            <SplitSummaryCard
              currencyCode={data.summary.currency.code}
              label="Invertido"
              value={data.summary.invested}
              note={summaryNote(data.summary)}
              missingRates={data.summary.missingRates}
              left={{
                label: 'Cobrado',
                value: data.summary.received,
                caption: `${percent(data.summary.received, data.summary.received + data.summary.pending)} del total`,
              }}
              right={{ label: 'Por cobrar', value: data.summary.pending, caption: 'Capital + ganancia', tone: 'PENDING' }}
            />
          </Reveal>
          <Reveal index={1}>
            <FilterChips<Filter>
              options={[
                { value: 'OPEN', label: `Abiertas ${open.length}` },
                { value: 'COMPLETED', label: `Completadas ${completed.length}` },
              ]}
              value={filter}
              onChange={setFilter}
            />
          </Reveal>
          <View style={styles.list}>
            {shown.length === 0 ? (
              <Reveal index={HEADER_ITEMS} style={styles.empty}>
                <Text style={styles.emptyText}>
                  {filter === 'OPEN' ? 'No tienes inversiones abiertas' : 'Aún no has completado ninguna inversión'}
                </Text>
                {filter === 'OPEN' && <Button label="Registrar inversión" variant="outline" onPress={addInvestment} />}
              </Reveal>
            ) : (
              shown.map((investment, index) => {
                const row = describe(investment);
                return (
                  <Reveal key={investment._id} index={index + HEADER_ITEMS}>
                    <InfoRow
                      icon="inversiones"
                      iconColor={colors.income}
                      iconBackground={colors.categoryIconIncome}
                      title={investment.description}
                      detail={row.detail}
                      amount={row.amount}
                      muted={investment.status !== 'OPEN'}
                      accessibilityLabel={row.label}
                      onPress={() => openInvestment(investment._id)}
                    />
                  </Reveal>
                );
              })
            )}
          </View>
        </View>
      )}
    </TabScroll>
  );
}

const styles = themedStyles(() => ({
  section: { gap: 15 },
  list: { gap: spacing.sm },
  empty: { paddingVertical: spacing.xl, gap: spacing.lg, alignItems: 'stretch' },
  emptyText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
}));
