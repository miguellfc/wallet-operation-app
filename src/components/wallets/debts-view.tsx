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
import { loadDebtSummary, loadDebts, type Debt } from '@/features/wallets/wallets-api';
import { formatAmount } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, spacing, themedStyles, typography } from '@/theme';

type Filter = 'ACTIVE' | 'DONE';

/** Items above the list in the reveal order: the card and the chips. */
const HEADER_ITEMS = 2;

const openDebt = (id: string) =>
  router.navigate({ pathname: '/debt-detail', params: { id, at: String(Date.now()) } } as Href);

const addDebt = () => router.navigate({ pathname: '/add-debt', params: { at: String(Date.now()) } } as Href);

const loadDebtsWithSummary = async () => {
  const [debts, summary] = await Promise.all([loadDebts(), loadDebtSummary()]);
  return { debts, summary };
};

const pending = (count: number) =>
  count === 0 ? 'Nada pendiente' : count === 1 ? '1 pendiente' : `${count} pendientes`;

function describe(debt: Debt) {
  const lent = debt.type === 'LENT';
  const paid = debt.status === 'PAID';
  const title = lent
    ? `${debt.person} ${paid ? 'me debía' : 'me debe'}`
    : `${paid ? 'Le debía' : 'Le debo'} a ${debt.person}`;
  const detail = debt.description || (lent ? 'Préstamo' : 'Deuda');
  return {
    title,
    detail: paid ? `Saldada · ${detail}` : detail,
    icon: lent ? 'me debe' : 'le debo',
    color: lent ? colors.income : colors.expense,
    background: lent ? colors.categoryIconIncome : colors.categoryIcon,
    amount: formatAmount(paid ? debt.amount : debt.pending, debt.currency.code),
  };
}

export function DebtsView({ header }: { header?: ReactNode }) {
  const { data, error, retry, refresh, refreshing } = useApiData(loadDebtsWithSummary);
  const [filter, setFilter] = useState<Filter>('ACTIVE');

  const active = data?.debts.filter(debt => debt.status !== 'PAID') ?? [];
  const done = data?.debts.filter(debt => debt.status === 'PAID') ?? [];
  const shown = filter === 'ACTIVE' ? active : done;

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
              label="Balance de deudas"
              value={data.summary.balance}
              note="Lo que te deben menos lo que debes"
              missingRates={data.summary.missingRates}
              left={{ label: 'Me deben', value: data.summary.lent.total, caption: pending(data.summary.lent.count) }}
              right={{ label: 'Debo', value: data.summary.borrowed.total, caption: pending(data.summary.borrowed.count) }}
            />
          </Reveal>
          <Reveal index={1}>
            <FilterChips<Filter>
              options={[
                { value: 'ACTIVE', label: `Activas ${active.length}` },
                { value: 'DONE', label: `Saldadas ${done.length}` },
              ]}
              value={filter}
              onChange={setFilter}
            />
          </Reveal>
          <View style={styles.list}>
            {shown.length === 0 ? (
              <Reveal index={HEADER_ITEMS} style={styles.empty}>
                <Text style={styles.emptyText}>
                  {filter === 'ACTIVE' ? 'No tienes deudas activas' : 'Aún no has saldado ninguna deuda'}
                </Text>
                {filter === 'ACTIVE' && <Button label="Registrar deuda" variant="outline" onPress={addDebt} />}
              </Reveal>
            ) : (
              shown.map((debt, index) => {
                const row = describe(debt);
                return (
                  <Reveal key={debt._id} index={index + HEADER_ITEMS}>
                    <InfoRow
                      icon={row.icon}
                      iconColor={row.color}
                      iconBackground={row.background}
                      title={row.title}
                      detail={row.detail}
                      amount={row.amount}
                      muted={debt.status === 'PAID'}
                      accessibilityLabel={
                        debt.status === 'PAID'
                          ? `${row.title}, saldada, ${row.amount}`
                          : `${row.title}, ${row.detail}, pendiente ${row.amount}`
                      }
                      onPress={() => openDebt(debt._id)}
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
