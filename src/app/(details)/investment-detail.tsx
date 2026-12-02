import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { onColor, textOn } from '@/lib/color';
import { StickyHeader } from '@/components/home/sticky-header';
import { BackHeader } from '@/components/settings/back-header';
import { AmountField } from '@/components/ui/amount-field';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { CategoryIcon } from '@/components/ui/category-icon';
import { showConfirm } from '@/components/ui/confirm-dialog';
import { Grow } from '@/components/ui/grow';
import { ScreenBackground } from '@/components/ui/screen-background';
import { SelectField } from '@/components/ui/select-field';
import { Stagger } from '@/components/ui/stagger';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonDetails, SkeletonList, SkeletonSummary } from '@/components/ui/skeleton';
import { resultTone } from '@/features/investments/completion-form';
import {
  exceedsDecimals,
  expectedProfit,
  expectedTotal,
  investmentTotals,
  payoutSums,
  roundInvestment,
} from '@/features/investments/investment-math';
import type { InvestmentDocument, InvestmentPayout, InvestmentValue } from '@/features/investments/investment-types';
import {
  addInvestmentPayout,
  deleteInvestment,
  deleteInvestmentPayout,
  investmentErrorMessage,
  loadInvestment,
} from '@/features/investments/investments-api';
import { loadWallets, type WalletSummary } from '@/features/wallets/wallets-api';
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

const nowAsUtcWallTime = () => {
  const now = new Date();
  return new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes()),
  ).toISOString();
};

const walletBalance = (wallet: WalletSummary) => formatAmount(wallet.balance, wallet.currencyCode);

function payoutProgress(investment: InvestmentDocument) {
  const decimals = currencyDecimals(investment.currency.code, investment.currency.type);
  const expected = expectedTotal(investment.amount, investment.profit, decimals);
  const { received } = payoutSums(investment.payouts, decimals);
  return { decimals, expected, received, pending: roundInvestment(expected - received, decimals) };
}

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

type PayoutSheetProps = {
  visible: boolean;
  investment: InvestmentDocument;
  wallets: WalletSummary[] | undefined;
  onClose: () => void;
  onDone: () => void;
};

function PayoutSheet({ visible, investment, wallets, onClose, onDone }: PayoutSheetProps) {
  const code = investment.currency.code;
  const { decimals, pending } = payoutProgress(investment);
  const [amount, setAmount] = useState('');
  const [wallet, setWallet] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const submitting = useRef(false);

  if (visible !== shown) {
    setShown(visible);
    if (visible) {
      setAmount('');
      setWallet(investment.wallet.id);
      setChoosing(false);
      setError(null);
    }
  }

  const selected = wallets?.find(item => item.id === wallet);
  const parsed = Number(amount);
  const valid = amount !== '' && Number.isFinite(parsed) && parsed > 0;
  const exceeds = valid && roundInvestment(parsed - pending, decimals) > 0;
  const tooPrecise = valid && exceedsDecimals(parsed, decimals);
  const complete = valid && !!selected && !exceeds && !tooPrecise;
  const converted = selected && selected.currencyCode !== code;

  const hint = exceeds
    ? `El cobro no puede superar lo pendiente del total esperado: ${formatAmount(pending, code)}.`
    : tooPrecise
      ? `El importe tiene más decimales de los que admite ${code}.`
      : `Pendiente del total esperado: ${formatAmount(pending, code)}.` +
        (converted ? ` Se convertirá a ${selected.currencyCode} con la tasa de hoy.` : '');

  const save = async () => {
    if (!complete || !selected || saving || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError(null);
    try {
      await addInvestmentPayout(investment._id, { wallet: selected.id, amount: parsed, date: nowAsUtcWallTime() });
      onClose();
      onDone();
    } catch (reason) {
      setError(investmentErrorMessage(reason, 'payout'));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <BottomSheet visible={visible} title={choosing ? 'Billetera' : 'Registrar cobro'} onClose={onClose}>
      {choosing ? (
        <ScrollView style={styles.walletList} contentContainerStyle={styles.walletListContent}>
          {!wallets ? (
            <Skeleton>
              <SkeletonList count={4} />
            </Skeleton>
          ) : (
            wallets.map(item => {
              const active = item.id === wallet;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setWallet(item.id);
                    setChoosing(false);
                    setError(null);
                  }}
                  style={({ pressed }) => [styles.walletOption, active && styles.walletActive, pressed && styles.pressed]}>
                  <Text style={[styles.walletName, active && styles.walletNameActive]} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.walletBalance}>{walletBalance(item)}</Text>
                </Pressable>
              );
            })
          )}
        </ScrollView>
      ) : (
        <>
          <AmountField
            label="Importe"
            value={amount}
            currencyCode={code}
            decimals={decimals}
            onChange={next => {
              setAmount(next);
              setError(null);
            }}
          />
          <SelectField
            label="Billetera"
            value={selected && `${selected.name} · ${walletBalance(selected)}`}
            placeholder={wallets ? 'Selecciona una billetera' : 'Cargando billeteras…'}
            onPress={() => setChoosing(true)}
          />
          <Text
            style={[styles.hint, (error || exceeds || tooPrecise) && styles.hintError]}
            accessibilityLiveRegion="polite">
            {error ?? hint}
          </Text>
          <Button label="Guardar" onPress={save} loading={saving} disabled={!complete} />
        </>
      )}
    </BottomSheet>
  );
}

type PayoutRowProps = {
  payout: InvestmentPayout;
  code: string;
  onRemove?: () => void;
  removing: boolean;
};

function PayoutRow({ payout, code, onRemove, removing }: PayoutRowProps) {
  const amount = formatAmount(payout.amount, code);
  return (
    <View style={styles.payoutRow}>
      <View
        style={styles.payoutInfo}
        accessible
        accessibilityLabel={`${dateLabel(payout.date)}, ${payout.wallet.name}: ${amount}`}>
        <Text style={styles.returnName} numberOfLines={1}>
          {payout.wallet.name}
        </Text>
        <Text style={styles.payoutDate}>{dateLabel(payout.date)}</Text>
      </View>
      <View style={styles.payoutSide}>
        <Text style={styles.payoutAmount}>{amount}</Text>
        {onRemove && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Eliminar el cobro de ${amount}`}
            disabled={removing}
            hitSlop={8}
            onPress={onRemove}
            style={({ pressed }) => [pressed && styles.pressed, removing && styles.disabled]}>
            <Text style={styles.payoutRemove}>Eliminar</Text>
          </Pressable>
        )}
      </View>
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
      { label: 'Total esperado', value: formatAmount(payoutProgress(investment).expected, code) },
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
    ...(completion.received
      ? [{ label: 'Cobrado antes', value: formatAmount(completion.received, code) }]
      : []),
    start,
    { label: 'Fecha de cierre', value: dateLabel(completion.date) },
  ];
}

export default function InvestmentDetailScreen() {
  useThemeName();
  const insets = useSafeAreaInsets();
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const [deleting, setDeleting] = useState(false);
  const [paying, setPaying] = useState(false);
  const [removingPayout, setRemovingPayout] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openedId, setOpenedId] = useState(id);
  const removing = useRef(false);

  if (openedId !== id) {
    setOpenedId(id);
    setError(null);
  }

  const load = useCallback(() => loadInvestment(id), [id]);
  const { data, error: loadError, retry, refresh } = useApiData(load);
  const { data: walletsData, refresh: refreshWallets } = useApiData(loadWallets);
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
  const payouts = investment?.payouts ?? [];
  const progress = investment ? payoutProgress(investment) : null;
  const ratio = progress && progress.expected > 0 ? Math.min(1, Math.max(0, progress.received / progress.expected)) : 0;
  const percent = Math.round(ratio * 100);
  const percentInside = ratio >= 0.2;
  const busy = deleting || removingPayout;

  const refreshAll = () => {
    refresh();
    refreshWallets();
  };

  const removePayout = (payout: InvestmentPayout) => {
    if (!investment) return;
    showConfirm({
      title: 'Eliminar cobro',
      message:
        `Se eliminará el cobro de ${formatAmount(payout.amount, code)} y el dinero saldrá de ${payout.wallet.name}. ` +
        'Esta acción no se puede deshacer.',
      confirmLabel: 'Eliminar',
      onConfirm: async () => {
        if (removing.current) return;
        removing.current = true;
        setRemovingPayout(true);
        setError(null);
        try {
          await deleteInvestmentPayout(investment._id, payout._id);
          refreshAll();
        } catch (reason) {
          setError(investmentErrorMessage(reason, 'deletePayout'));
        } finally {
          removing.current = false;
          setRemovingPayout(false);
        }
      },
    });
  };

  const remove = () => {
    if (!investment) return;
    showConfirm({
      title: 'Eliminar inversión',
      message:
        `Se eliminará la inversión y el dinero volverá a ${investment.wallet.name}. ` +
        (payouts.length ? 'También se eliminarán sus cobros y su dinero saldrá de esas billeteras. ' : '') +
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
                {open && progress && (
                  <View style={styles.progressBlock}>
                    <View style={styles.progressLabels}>
                      <View
                        style={styles.progressSide}
                        accessible
                        accessibilityLabel={`Cobrado: ${formatAmount(progress.received, code)}`}>
                        <Text style={styles.progressLabel}>Cobrado</Text>
                        <Text style={styles.progressValue}>{formatAmount(progress.received, code)}</Text>
                      </View>
                      <View
                        style={[styles.progressSide, styles.progressRight]}
                        accessible
                        accessibilityLabel={`Pendiente: ${formatAmount(progress.pending, code)}`}>
                        <Text style={styles.progressLabel}>Pendiente</Text>
                        <Text style={styles.progressValue}>{formatAmount(progress.pending, code)}</Text>
                      </View>
                    </View>
                    <View
                      style={styles.track}
                      accessibilityRole="progressbar"
                      accessibilityValue={{ min: 0, max: 100, now: percent }}>
                      {ratio > 0 && (
                        <Grow axis="x" style={[styles.fill, { width: `${ratio * 100}%` }]}>
                          {percentInside && <Text style={[styles.percent, styles.percentInside]}>{percent}%</Text>}
                        </Grow>
                      )}
                      {!percentInside && <Text style={styles.percent}>{percent}%</Text>}
                    </View>
                  </View>
                )}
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
                    <Button
                      label="Registrar cobro"
                      onPress={() => setPaying(true)}
                      disabled={busy || !progress || progress.pending <= 0}
                    />
                    <Button
                      label="Completar"
                      variant="outline"
                      onPress={() => completeInvestment(investment._id)}
                      disabled={busy}
                    />
                    <View style={styles.actions}>
                      <View style={styles.action}>
                        <Button label="Editar" onPress={() => editInvestment(investment._id)} disabled={busy} />
                      </View>
                      {canDelete && (
                        <View style={styles.action}>
                          <Button
                            label="Eliminar"
                            variant="danger"
                            onPress={remove}
                            loading={deleting}
                            disabled={removingPayout}
                          />
                        </View>
                      )}
                    </View>
                  </View>
                )}
              </View>
              {payouts.length > 0 && (
                <View style={styles.details}>
                  <Text style={styles.sectionTitle} accessibilityRole="header">
                    Cobros
                  </Text>
                  <View style={styles.rows}>
                    {payouts.map((payout, index) => (
                      <PayoutRow
                        key={payout._id}
                        payout={payout}
                        code={code}
                        removing={busy}
                        onRemove={open && index === payouts.length - 1 ? () => removePayout(payout) : undefined}
                      />
                    ))}
                  </View>
                  {open && payouts.length > 1 && (
                    <Text style={styles.hint}>Solo se puede eliminar el último cobro.</Text>
                  )}
                </View>
              )}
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
      {investment && open && (
        <PayoutSheet
          visible={paying}
          investment={investment}
          wallets={walletsData?.wallets}
          onClose={() => setPaying(false)}
          onDone={refreshAll}
        />
      )}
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
  hintError: { color: colors.error },
  progressBlock: { alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.xs },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  progressSide: { gap: 2, flexShrink: 1 },
  progressRight: { alignItems: 'flex-end' },
  progressLabel: { ...typography.labelOverline, color: colors.textSecondary },
  progressValue: { ...typography.bodyMedium, fontSize: 13, color: colors.textPrimary },
  track: {
    minHeight: 30,
    padding: 4,
    borderRadius: 11,
    backgroundColor: colors.divider,
    flexDirection: 'row',
    alignItems: 'center',
  },
  fill: {
    alignSelf: 'stretch',
    minWidth: 10,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'flex-end',
    backgroundColor: colors.income,
  },
  percent: { ...typography.labelLegend, color: colors.textSecondary, paddingHorizontal: spacing.sm },
  percentInside: { color: textOn(colors.income) },
  payoutRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  payoutInfo: { flex: 1, minWidth: 0, gap: 2 },
  payoutDate: { ...typography.labelOverline, color: colors.textSecondary },
  payoutSide: { alignItems: 'flex-end', gap: 2 },
  payoutAmount: { ...typography.bodyMedium, fontSize: 13, color: colors.textPrimary },
  payoutRemove: { ...typography.labelOverline, color: colors.error },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
  walletList: { maxHeight: 360 },
  walletListContent: { gap: spacing.sm, paddingBottom: spacing.lg },
  walletOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: colors.input,
  },
  walletActive: { backgroundColor: colors.surface, borderColor: colors.brand },
  walletName: { ...typography.bodyMedium, flex: 1, color: colors.textPrimary },
  walletNameActive: { color: colors.brand },
  walletBalance: { ...typography.bodyMedium, fontSize: 13, color: colors.textSecondary },
  buttons: { gap: 14, marginTop: spacing.sm },
  actions: { flexDirection: 'row', gap: 18 },
  action: { flex: 1 },
  error: { ...typography.bodyMedium, color: colors.error, textAlign: 'center' },
  state: { paddingVertical: spacing.xxl, justifyContent: 'center', gap: spacing.lg },
  stateText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
}));
