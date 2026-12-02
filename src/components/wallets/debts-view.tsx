import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { InfoRow } from '@/components/ui/info-row';
import { Reveal } from '@/components/ui/reveal';
import { SkeletonHero, SkeletonRows, SkeletonSummaryPair } from '@/components/ui/skeleton';
import { LIST_SUMMARY_ITEMS, ListSummary } from '@/components/wallets/list-summary';
import { TabScroll } from '@/components/wallets/tab-scroll';
import { loadDebtSummary, loadDebts, type Debt } from '@/features/wallets/wallets-api';
import { formatAmount } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, spacing, themedStyles } from '@/theme';

const openDebt = (id: string) =>
  router.navigate({ pathname: '/debt-detail', params: { id, at: String(Date.now()) } } as Href);

const loadDebtsWithSummary = async () => {
  const [debts, summary] = await Promise.all([loadDebts(), loadDebtSummary()]);
  return { debts, summary };
};

const pending = (count: number) => (count === 1 ? '1 pendiente' : `${count} pendientes`);

function describe(debt: Debt) {
  const lent = debt.type === 'LENT';
  return {
    title: lent ? `${debt.person} me debe` : `Le debo a ${debt.person}`,
    detail: debt.description || (lent ? 'Préstamo' : 'Deuda'),
    icon: lent ? 'me debe' : 'le debo',
    color: lent ? colors.income : colors.expense,
    background: lent ? colors.categoryIconIncome : colors.categoryIcon,
  };
}

export function DebtsView({ header }: { header?: ReactNode }) {
  const { data, error, retry, refresh, refreshing } = useApiData(loadDebtsWithSummary);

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
      empty={data && data.debts.length === 0 ? 'No tienes deudas pendientes' : undefined}
      refreshing={refreshing}
      onRefresh={refresh}
      onRetry={retry}>
      {data && (
        <View style={styles.section}>
          <ListSummary
            currencyCode={data.summary.currency.code}
            label="Balance de deudas"
            value={data.summary.balance}
            note="Lo que te deben menos lo que debes"
            missingRates={data.summary.missingRates}
            cards={[
              {
                kind: 'INCOME',
                label: 'Me deben',
                value: data.summary.lent.total,
                caption: pending(data.summary.lent.count),
              },
              {
                kind: 'EXPENSE',
                label: 'Debo',
                value: data.summary.borrowed.total,
                caption: pending(data.summary.borrowed.count),
              },
            ]}
            title="Pendientes"
          />
          <View style={styles.list}>
            {data.debts.map((debt, index) => {
              const row = describe(debt);
              const amount = formatAmount(debt.pending, debt.currency.code);
              return (
                <Reveal key={debt._id} index={index + LIST_SUMMARY_ITEMS}>
                  <InfoRow
                    icon={row.icon}
                    iconColor={row.color}
                    iconBackground={row.background}
                    title={row.title}
                    detail={row.detail}
                    amount={amount}
                    accessibilityLabel={`${row.title}, ${row.detail}, pendiente ${amount}`}
                    onPress={() => openDebt(debt._id)}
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
