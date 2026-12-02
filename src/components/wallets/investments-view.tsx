import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { InfoRow } from '@/components/ui/info-row';
import { Reveal } from '@/components/ui/reveal';
import { TabScroll } from '@/components/wallets/tab-scroll';
import { expectedProfit } from '@/features/investments/investment-math';
import { loadInvestments } from '@/features/investments/investments-api';
import { currencyDecimals, formatAmount } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, spacing, themedStyles } from '@/theme';

const openInvestment = (id: string) =>
  router.navigate({ pathname: '/investment-detail', params: { id, at: String(Date.now()) } } as unknown as Href);

export function InvestmentsView({ header }: { header?: ReactNode }) {
  const { data, error, retry, refresh, refreshing } = useApiData(loadInvestments);

  return (
    <TabScroll
      header={header}
      loading={!data}
      error={error}
      empty={data && data.length === 0 ? 'No tienes inversiones abiertas' : undefined}
      refreshing={refreshing}
      onRefresh={refresh}
      onRetry={retry}>
      <View style={styles.list}>
        {data?.map((investment, index) => {
          const code = investment.currency.code;
          const decimals = currencyDecimals(code, investment.currency.type);
          const profit = formatAmount(expectedProfit(investment.amount, investment.profit, decimals), code);
          const detail = `Ganancia esperada: ${profit}`;
          const amount = formatAmount(investment.amount, code);
          return (
            <Reveal key={investment._id} index={index}>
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
    </TabScroll>
  );
}

const styles = themedStyles(() => ({
  list: { gap: spacing.sm },
}));
