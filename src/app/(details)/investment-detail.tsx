import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { onColor } from '@/lib/color';
import { StickyHeader } from '@/components/home/sticky-header';
import { BackHeader } from '@/components/settings/back-header';
import { Button } from '@/components/ui/button';
import { CategoryIcon } from '@/components/ui/category-icon';
import { showConfirm } from '@/components/ui/confirm-dialog';
import { ScreenBackground } from '@/components/ui/screen-background';
import { Stagger } from '@/components/ui/stagger';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonDetails, SkeletonSummary } from '@/components/ui/skeleton';
import { resultTone } from '@/features/investments/completion-form';
import { expectedProfit, investmentTotals } from '@/features/investments/investment-math';
import type { InvestmentDocument, InvestmentValue } from '@/features/investments/investment-types';
import { deleteInvestment, investmentErrorMessage, loadInvestment } from '@/features/investments/investments-api';
import { loadWallets } from '@/features/wallets/wallets-api';
import { ApiError } from '@/lib/api';
import { currencyDecimals, formatAmount } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, layout, radius, spacing, themedStyles, typography } from '@/theme';
import { useThemeName } from '@/features/theme/theme-store';

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const GLOWS = [
  { left: '20%', top: '14%' },
  { left: '80%', top: '30%' },
  { left: '30%', top: '62%' },
] as const;

const pad = (value: number) => String(value).padStart(2, '0');

function dateLabel(iso: string) {
  const date = new Date(iso);
  const hours = date.getUTCHours();
  const time = `${pad(hours % 12 || 12)}:${pad(date.getUTCMinutes())} ${hours < 12 ? 'AM' : 'PM'}`;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} ${time}`;
}

const stamp = () => String(Date.now());

const completeInvestment = (id: string) =>
  router.navigate({ pathname: '/complete-investment', params: { id, at: stamp() } } as unknown as Href);

const editInvestment = (id: string) =>
  router.navigate({ pathname: '/add-investment', params: { edit: id, at: stamp() } } as unknown as Href);

const openInvestments = () =>
  router.dismissTo({ pathname: '/wallets', params: { section: 'INVESTMENTS', at: stamp() } } as Href);

const valueLabel = (value: InvestmentValue, amount: number, code: string) =>
  value.type === 'PERCENT' ? `${value.value}% · ${formatAmount(amount, code)}` : formatAmount(amount, code);

const signed = (amount: number, code: string) => formatAmount(amount, code, amount > 0 ? '+' : '');

const resultColor = (amount: number) => {
  const tone = resultTone(amount);
  return tone === 'income' ? colors.income : tone === 'expense' ? colors.expense : undefined;
};

const CONNECTION_ERROR = 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';

function loadErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return CONNECTION_ERROR;
  if (error.status === 404) return 'Esta inversión ya no existe.';
  return 'El servidor no pudo cargar la inversión. Vuelve a intentarlo en un momento.';
}

type Row = { label: string; value: string; color?: string; strong?: boolean };

function DetailRow({ label, value, color, strong }: Row) {
  return (
    <View style={styles.detailRow} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, strong && styles.strong, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

function ReturnRow({ name, value }: { name: string; value: string }) {
  return (
    <View style={styles.detailRow} accessible accessibilityLabel={`${name}: ${value}`}>
      <Text style={styles.returnName} numberOfLines={2}>
        {name}
      </Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function detailRows(investment: InvestmentDocument, walletName: string): Row[] {
  const code = investment.currency.code;
  const decimals = currencyDecimals(code, investment.currency.type);
  const { completion } = investment;
  const invested = { label: 'Invertido', value: formatAmount(investment.amount, code) };
  const start = { label: 'Fecha de inicio', value: dateLabel(investment.date) };
  if (!completion) {
    const profit = expectedProfit(investment.amount, investment.profit, decimals);
    return [
      invested,
      { label: 'Ganancia esperada', value: valueLabel(investment.profit, profit, code) },
      start,
      { label: 'Billetera', value: walletName },
    ];
  }
  const totals = investmentTotals(investment.amount, investment.profit, completion.variation, decimals);
  return [
    invested,
    { label: 'Ganancia esperada', value: valueLabel(investment.profit, completion.expectedProfit, code) },
    ...(completion.variation
      ? [{ label: 'Variación', value: valueLabel(completion.variation, totals.variation, code) }]
      : []),
    {
      label: 'Resultado',
      value: signed(completion.result, code),
      color: resultColor(completion.result),
      strong: true,
    },
    { label: 'Total recuperado', value: formatAmount(completion.total, code), strong: true },
    start,
    { label: 'Fecha de cierre', value: dateLabel(completion.date) },
  ];
}

export default function InvestmentDetailScreen() {
  useThemeName();
  const insets = useSafeAreaInsets();
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openedId, setOpenedId] = useState(id);
  const removing = useRef(false);

  if (openedId !== id) {
    setOpenedId(id);
    setError(null);
  }

  const load = useCallback(() => loadInvestment(id), [id]);
  const { data, error: loadError, retry } = useApiData(load);
  const { data: walletsData } = useApiData(loadWallets);
  const investment = data && data._id === id ? data : null;
  const open = investment?.status === 'OPEN';
  const code = investment?.currency.code ?? '';
  const walletsKnown = !!walletsData && !!investment;
  const walletGone = walletsKnown && !walletsData.wallets.some(wallet => wallet.id === investment.wallet.id);
  const walletName = investment ? (walletGone ? `${investment.wallet.name} (eliminada)` : investment.wallet.name) : '';
  const mainAmount = investment?.completion ? investment.completion.result : (investment?.amount ?? 0);
  const mainLabel = investment?.completion ? signed(mainAmount, code) : formatAmount(mainAmount, code);
  const mainColor = investment?.completion ? (resultColor(mainAmount) ?? colors.textPrimary) : colors.income;
  const canDelete = open && walletsKnown && !walletGone;

  const remove = () => {
    if (!investment) return;
    showConfirm({
      title: 'Eliminar inversión',
      message:
        `Se eliminará la inversión y el dinero volverá a ${investment.wallet.name}. ` +
        'Esta acción no se puede deshacer.',
      confirmLabel: 'Eliminar',
      onConfirm: async () => {
        if (removing.current) return;
        removing.current = true;
        setDeleting(true);
        setError(null);
        try {
          await deleteInvestment(investment._id);
          openInvestments();
        } catch (reason) {
          removing.current = false;
          setError(investmentErrorMessage(reason, 'delete'));
        } finally {
          setDeleting(false);
        }
      },
    });
  };

  return (
    <ScreenBackground glows={[...GLOWS]}>
      <StickyHeader />
      <RevealScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: spacing.sm, paddingBottom: insets.bottom + spacing.xxl },
        ]}>
        <Stagger>
          <BackHeader title="Inversión" />
          {!investment ? (
            loadError ? (
              <View style={styles.state}>
                <Text style={styles.stateText} accessibilityLiveRegion="polite">
                  {loadErrorMessage(loadError)}
                </Text>
                <Button label="Reintentar" onPress={retry} />
              </View>
            ) : (
              <Skeleton>
                <SkeletonSummary />
                <SkeletonDetails rows={4} actions={2} />
              </Skeleton>
            )
          ) : (
            <>
              <View style={styles.summary}>
                <View style={[styles.iconCircle, { backgroundColor: colors.income }]}>
                  <CategoryIcon name="inversiones" color={onColor(colors.income)} size={33} />
                </View>
                <Text style={styles.description} numberOfLines={2}>
                  {investment.description}
                </Text>
                <View style={styles.chip}>
                  <Text style={styles.chipLabel}>{open ? 'Abierta' : 'Completada'}</Text>
                </View>
                <Text
                  style={[styles.amount, { color: mainColor }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.4}>
                  {mainLabel}
                </Text>
              </View>
              <View style={styles.details}>
                <Text style={styles.sectionTitle} accessibilityRole="header">
                  Detalles
                </Text>
                <View style={styles.rows}>
                  {detailRows(investment, walletName).map(row => (
                    <DetailRow key={row.label} {...row} />
                  ))}
                </View>
                {open && walletGone && (
                  <Text style={styles.hint}>
                    {`La billetera ${investment.wallet.name} ya no existe, así que no puedes eliminar la inversión. ` +
                      'Puedes completarla y repartir el dinero entre otras billeteras.'}
                  </Text>
                )}
                {error && (
                  <Text style={styles.error} accessibilityLiveRegion="polite">
                    {error}
                  </Text>
                )}
                {open && (
                  <View style={styles.buttons}>
                    <Button label="Completar" onPress={() => completeInvestment(investment._id)} disabled={deleting} />
                    <View style={styles.actions}>
                      <View style={styles.action}>
                        <Button label="Editar" onPress={() => editInvestment(investment._id)} disabled={deleting} />
                      </View>
                      {canDelete && (
                        <View style={styles.action}>
                          <Button label="Eliminar" variant="danger" onPress={remove} loading={deleting} />
                        </View>
                      )}
                    </View>
                  </View>
                )}
              </View>
              {investment.completion && investment.completion.returns.length > 0 && (
                <View style={styles.details}>
                  <Text style={styles.sectionTitle} accessibilityRole="header">
                    Reparto
                  </Text>
                  <View style={styles.rows}>
                    {investment.completion.returns.map(item => (
                      <ReturnRow key={item.wallet.id} name={item.wallet.name} value={formatAmount(item.amount, code)} />
                    ))}
                  </View>
                </View>
              )}
            </>
          )}
        </Stagger>
      </RevealScrollView>
    </ScreenBackground>
  );
}

const styles = themedStyles(() => ({
  content: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xxl,
    gap: 15,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
  },
  summary: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    paddingVertical: spacing.xxl,
    paddingHorizontal: 22,
    alignItems: 'center',
    gap: spacing.md,
  },
  iconCircle: { width: 62, height: 62, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  description: { ...typography.titleSection, color: colors.textPrimary, textAlign: 'center' },
  amount: { ...typography.displayAmount },
  chip: {
    borderRadius: radius.full,
    backgroundColor: colors.segment,
    paddingHorizontal: spacing.xl,
    paddingVertical: 6,
  },
  chipLabel: { ...typography.bodyRegular, lineHeight: 20, color: colors.textSecondary },
  details: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.xxl,
    gap: spacing.lg,
  },
  sectionTitle: {
    ...typography.bodyMedium,
    fontFamily: typography.titleSection.fontFamily,
    fontSize: 16,
    color: colors.textPrimary,
  },
  rows: { gap: spacing.lg },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  detailLabel: { ...typography.labelOverline, width: 120, maxWidth: '45%', flexShrink: 0, color: colors.textSecondary },
  detailValue: { ...typography.bodyMedium, fontSize: 13, flex: 1, textAlign: 'right', color: colors.textPrimary },
  strong: { fontFamily: typography.titleSection.fontFamily },
  returnName: { ...typography.bodyMedium, fontSize: 13, flexShrink: 1, color: colors.textPrimary },
  hint: { ...typography.bodyMedium, fontSize: 13, color: colors.textSecondary },
  buttons: { gap: 14, marginTop: spacing.sm },
  actions: { flexDirection: 'row', gap: 18 },
  action: { flex: 1 },
  error: { ...typography.bodyMedium, color: colors.error, textAlign: 'center' },
  state: { paddingVertical: spacing.xxl, justifyContent: 'center', gap: spacing.lg },
  stateText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
}));
