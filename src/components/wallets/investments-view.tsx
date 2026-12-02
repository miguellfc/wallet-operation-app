import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { InfoRow } from '@/components/ui/info-row';
import { Reveal } from '@/components/ui/reveal';
import { SkeletonHero, SkeletonRows, SkeletonSummaryPair } from '@/components/ui/skeleton';
import { LIST_SUMMARY_ITEMS, ListSummary } from '@/components/wallets/list-summary';
import { TabScroll } from '@/components/wallets/tab-scroll';
import { expectedProfit, expectedTotal, payoutSums } from '@/features/investments/investment-math';
import { loadInvestmentSummary, loadInvestments } from '@/features/investments/investments-api';
import { currencyDecimals, formatAmount } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, spacing, themedStyles } from '@/theme';

const openInvestment = (id: string) =>
  router.navigate({ pathname: '/investment-detail', params: { id, at: String(Date.now()) } } as unknown as Href);

const loadInvestmentsWithSummary = async () => {
  const [investments, summary] = await Promise.all([loadInvestments(), loadInvestmentSummary()]);
  return { investments, summary };
};

const openCount = (count: number) => (count === 1 ? 'En 1 inversión abierta' : `En ${count} inversiones abiertas`);

const profitShare = (profit: number, invested: number) =>
  invested > 0 ? `${((profit / invested) * 100).toFixed(1)} % del capital` : undefined;

export function InvestmentsView({ header }: { header?: ReactNode }) {
  const { data, error, retry, refresh, refreshing } = useApiData(loadInvestmentsWithSummary);

  return (
    <TabScroll
      header={header}
      skeleton={
        <>
          <SkeletonHero />
          <SkeletonSummaryPair captions />
          <SkeletonRows count={4} title />
        </>
      }
      loading={!data}
      error={error}
      empty={data && data.investments.length === 0 ? 'No tienes inversiones abiertas' : undefined}
      refreshing={refreshing}
      onRefresh={refresh}
      onRetry={retry}>
      {data && (
        <View style={styles.section}>
          <ListSummary
            currencyCode={data.summary.currency.code}
            label="Invertido"
            value={data.summary.invested}
            note={openCount(data.summary.count)}
            missingRates={data.summary.missingRates}
            cards={[
              {
                kind: 'INCOME',
                label: 'Ganancia esp.',
                value: data.summary.expectedProfit,
                caption: profitShare(data.summary.expectedProfit, data.summary.invested),
              },
              {
                kind: 'NEUTRAL',
                label: 'Por cobrar',
                value: data.summary.pending,
                caption:
                  data.summary.received > 0
                    ? `Cobrado: ${formatAmount(data.summary.received, data.summary.currency.code)}`
                    : 'Capital + ganancia',
              },
            ]}
            title="Abiertas"
          />
          <View style={styles.list}>
            {data.investments.map((investment, index) => {
              const code = investment.currency.code;
              const decimals = currencyDecimals(code, investment.currency.type);
              const profit = formatAmount(expectedProfit(investment.amount, investment.profit, decimals), code);
              const { received } = payoutSums(investment.payouts, decimals);
              const detail =
                received > 0
                  ? `Cobrado ${formatAmount(received, code)} de ${formatAmount(
                      expectedTotal(investment.amount, investment.profit, decimals),
                      code,
                    )}`
                  : `Ganancia esperada: ${profit}`;
              const amount = formatAmount(investment.amount, code);
              return (
                <Reveal key={investment._id} index={index + LIST_SUMMARY_ITEMS}>
                  <InfoRow
                    icon="inversiones"
                    iconColor={colors.income}
                    iconBackground={colors.categoryIconIncome}
                    title={investment.description}
                    detail={detail}
                    amount={amount}
                    accessibilityLabel={`${investment.description}, ${detail}, invertido ${amount}`}
                    onPress={() => openInvestment(investment._id)}
                  />
                </Reveal>
              );
            })}
          </View>
        </View>
      )}
    </TabScroll>
  );
}

const styles = themedStyles(() => ({
  section: { gap: 15 },
  list: { gap: spacing.sm },
}));
