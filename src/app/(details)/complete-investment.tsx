import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';

import { StickyHeader } from '@/components/home/sticky-header';
import { BackHeader } from '@/components/settings/back-header';
import { AmountField } from '@/components/ui/amount-field';
import { Button } from '@/components/ui/button';
import { showConfirm } from '@/components/ui/confirm-dialog';
import { DateTimeField } from '@/components/ui/date-time-field';
import { OptionSheet } from '@/components/ui/option-sheet';
import { ScreenBackground } from '@/components/ui/screen-background';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SelectField } from '@/components/ui/select-field';
import { Stagger } from '@/components/ui/stagger';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonForm } from '@/components/ui/skeleton';
import {
  canAddReturn,
  closesBeforeStart,
  completionConfirmMessage,
  completionReturns,
  initialReturns,
  splitStatus,
  variationValue,
  walletChoices,
  type ReturnRow,
} from '@/features/investments/completion-form';
import {
  exceedsDecimals,
  investmentTotals,
  payoutSums,
  roundInvestment,
  valueTooLarge,
} from '@/features/investments/investment-math';
import type { InvestmentValueType } from '@/features/investments/investment-types';
import { completeInvestment, investmentErrorMessage, loadInvestment } from '@/features/investments/investments-api';
import { convertAmount } from '@/features/operations/operation-form-api';
import { loadWallets, type WalletSummary } from '@/features/wallets/wallets-api';
import { ApiError } from '@/lib/api';
import { currencyDecimals, formatAmount } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, layout, radius, spacing, themedStyles, typography } from '@/theme';
import { useThemeName } from '@/features/theme/theme-store';

const VARIATION_TYPES: { value: InvestmentValueType; label: string }[] = [
  { value: 'PERCENT', label: 'Porcentaje' },
  { value: 'FIXED', label: 'Fija' },
];

const PERCENT_DECIMALS = 2;

const GLOWS = [
  { left: '84%', top: '16%' },
  { left: '47%', top: '27%' },
  { left: '72%', top: '36%' },
  { left: '19%', top: '54%' },
] as const;

const REMOVE_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8" d="M6 6l12 12M18 6L6 18"/></svg>';

const toUtcInstant = (date: Date) =>
  new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()),
  ).toISOString();

const openInvestment = (id: string) =>
  router.dismissTo({ pathname: '/investment-detail', params: { id, at: String(Date.now()) } } as unknown as Href);

const signed = (amount: number, code: string) => formatAmount(amount, code, amount > 0 ? '+' : '');

const CONNECTION_ERROR = 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';

const LOSS_ERROR = investmentErrorMessage(new ApiError(400, 'INVESTMENT_LOSS_EXCEEDS_AMOUNT'));

const DATE_ERROR = 'La fecha de cierre no puede ser anterior al día de inicio.';

const AMOUNT_TOO_LARGE = 'El importe es demasiado grande.';

const PERCENT_TOO_LARGE = 'El porcentaje es demasiado grande.';

function loadErrorMessage(investmentError: unknown, walletsError: unknown) {
  const error = investmentError ?? walletsError;
  if (!(error instanceof ApiError)) return CONNECTION_ERROR;
  if (investmentError && error.status === 404) return 'Esta inversión ya no existe.';
  return investmentError
    ? 'El servidor no pudo cargar la inversión. Vuelve a intentarlo en un momento.'
    : 'El servidor no pudo cargar tus billeteras. Vuelve a intentarlo en un momento.';
}

type Conversion = { key: string; amount: number };

function useConvertedHint(amount: number, from: string, wallet?: WalletSummary) {
  const [conversion, setConversion] = useState<Conversion>();
  const to = wallet?.currencyCode ?? '';
  const needed = !!wallet && amount > 0 && to !== from;
  const key = needed ? `${amount}|${from}|${to}` : '';

  useEffect(() => {
    if (!needed) return;
    let active = true;
    const timer = setTimeout(() => {
      convertAmount(amount, from, to)
        .then(result => active && setConversion({ key, amount: result.amount }))
        .catch(() => null);
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [needed, key, amount, from, to]);

  if (!needed || !wallet || conversion?.key !== key) return null;
  return `${wallet.name} recibirá unos ${formatAmount(conversion.amount, to)}`;
}

type SplitRowProps = {
  row: ReturnRow;
  wallet?: WalletSummary;
  currencyCode: string;
  decimals: number;
  first: boolean;
  onChoose: () => void;
  onAmount: (value: string) => void;
  onRemove: () => void;
};

function SplitRow({ row, wallet, currencyCode, decimals, first, onChoose, onAmount, onRemove }: SplitRowProps) {
  const amount = row.amount === '' ? 0 : Number(row.amount);
  const hint = useConvertedHint(amount, currencyCode, wallet);

  return (
    <View style={styles.split}>
      <View style={styles.splitRow}>
        <View style={styles.splitWallet}>
          <SelectField
            label="Billetera"
            value={wallet?.name}
            placeholder="Selecciona una billetera"
            hideLabel={!first}
            onPress={onChoose}
          />
        </View>
        <View style={styles.splitAmount}>
          <AmountField
            label="Importe"
            accessibilityLabel={wallet ? `Importe para ${wallet.name}` : 'Importe'}
            value={row.amount}
            currencyCode={currencyCode}
            decimals={decimals}
            hideLabel={!first}
            onChange={onAmount}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Quitar ${wallet?.name ?? 'billetera'}`}
          onPress={onRemove}
          style={({ pressed }) => [styles.remove, pressed && styles.pressed]}>
          <SvgXml xml={REMOVE_ICON} color={colors.textMuted} width={18} height={18} />
        </Pressable>
      </View>
      {hint && (
        <Text style={styles.hint} accessibilityLiveRegion="polite">
          {hint}
        </Text>
      )}
    </View>
  );
}

type DetailRowProps = { label: string; value: string; color?: string; strong?: boolean };

function DetailRow({ label, value, color, strong }: DetailRowProps) {
  return (
    <View style={styles.detailRow} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, strong && styles.strong, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

export default function CompleteInvestmentScreen() {
  useThemeName();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string; at?: string }>();
  const id = params.id ?? '';
  const load = useCallback(() => loadInvestment(id), [id]);
  const { data, error: loadError, retry } = useApiData(load);
  const { data: walletsData, error: walletsError, retry: retryWallets } = useApiData(loadWallets);
  const investment = data && data._id === id ? data : null;

  const [variationType, setVariationType] = useState<InvestmentValueType>('PERCENT');
  const [variationText, setVariationText] = useState('');
  const [edited, setEdited] = useState<ReturnRow[] | null>(null);
  const [date, setDate] = useState(() => new Date());
  const [choosing, setChoosing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string>();
  const submitting = useRef(false);
  const nextKey = useRef(0);

  const request = `${id}:${params.at ?? ''}`;
  if (request !== opened) {
    setOpened(request);
    setVariationType('PERCENT');
    setVariationText('');
    setEdited(null);
    setDate(new Date());
    setChoosing(null);
    setError(null);
  }

  const wallets = walletsData?.wallets ?? [];
  const code = investment?.currency.code ?? '';
  const decimals = investment ? currencyDecimals(code, investment.currency.type) : 0;
  const percent = variationType === 'PERCENT';
  const variation = variationValue(variationType, variationText);
  const totals = investment ? investmentTotals(investment.amount, investment.profit, variation, decimals) : null;
  const total = totals?.total ?? 0;
  const received = investment ? payoutSums(investment.payouts, decimals).received : 0;
  const toReturn = roundInvestment(total - received, decimals);
  const sourceWallet =
    investment && wallets.some(item => item.id === investment.wallet.id) ? investment.wallet.id : undefined;
  const rows = edited ?? initialReturns(toReturn, decimals, sourceWallet);
  const split = splitStatus(toReturn, rows, decimals);
  const loss = total < 0;
  const belowReceived = !loss && toReturn < 0;
  const variationTooLarge = !!variation && valueTooLarge(variation);
  const variationTooPrecise = !percent && !!variation && exceedsDecimals(variation.value, decimals);
  const closing = toUtcInstant(date);
  const beforeStart = !!investment && closesBeforeStart(closing, investment.date);
  const complete =
    !!investment &&
    !variationTooLarge &&
    !loss &&
    !belowReceived &&
    !variationTooPrecise &&
    !beforeStart &&
    split.ready;
  const warning = variationTooLarge
    ? percent
      ? PERCENT_TOO_LARGE
      : AMOUNT_TOO_LARGE
    : loss
      ? LOSS_ERROR
      : belowReceived
        ? `El total no puede ser menor que lo que ya has cobrado: ${formatAmount(received, code)}.`
        : variationTooPrecise || (toReturn > 0 && split.tooPrecise)
          ? `El importe tiene más decimales de los que admite ${code}.`
          : toReturn > 0 && split.tooLarge
            ? AMOUNT_TOO_LARGE
            : beforeStart
              ? DATE_ERROR
              : null;
  const chosenRow = rows.find(row => row.key === choosing);

  const changeRows = (change: (current: ReturnRow[]) => ReturnRow[]) => {
    setEdited(change(rows));
    setError(null);
  };

  const addRow = () => {
    nextKey.current += 1;
    const key = `row-${nextKey.current}`;
    changeRows(current => [...current, { key, amount: '' }]);
  };

  const submit = async () => {
    if (!investment || !complete || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError(null);
    try {
      await completeInvestment(investment._id, {
        ...(variation ? { variation } : {}),
        date: closing,
        returns: completionReturns(toReturn, rows),
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => null);
      openInvestment(investment._id);
    } catch (reason) {
      submitting.current = false;
      setSaving(false);
      setError(investmentErrorMessage(reason, 'complete'));
    }
  };

  const confirm = () => {
    if (!complete || saving || submitting.current) return;
    showConfirm({
      title: 'Completar inversión',
      message: completionConfirmMessage(toReturn, code),
      confirmLabel: 'Completar',
      onConfirm: submit,
    });
  };

  return (
    <ScreenBackground glows={[...GLOWS]}>
      <StickyHeader />
      <RevealScrollView
        keyboardShouldPersistTaps="handled"
        keyboardAware
        contentContainerStyle={[styles.content, { paddingTop: spacing.sm, paddingBottom: insets.bottom + spacing.xxl }]}>
        <Stagger>
          <BackHeader title="Completar inversión" />
          {!investment || !totals || !walletsData ? (
            loadError || walletsError ? (
              <View style={styles.state}>
                <Text style={styles.stateText} accessibilityLiveRegion="polite">
                  {loadErrorMessage(loadError, walletsError)}
                </Text>
                <Button label="Reintentar" onPress={loadError ? retry : retryWallets} />
              </View>
            ) : (
              <Skeleton>
                <SkeletonForm fields={6} />
              </Skeleton>
            )
          ) : (
            <View style={styles.form}>
              <View style={styles.card}>
                <DetailRow label="Invertido" value={formatAmount(investment.amount, code)} />
                <DetailRow label="Ganancia esperada" value={formatAmount(totals.expectedProfit, code)} />
              </View>
              <View style={styles.group}>
                <Text style={styles.label}>Variación de la ganancia</Text>
                <SegmentedControl
                  options={VARIATION_TYPES}
                  value={variationType}
                  onChange={next => {
                    setVariationType(next);
                    setVariationText('');
                    setError(null);
                  }}
                  activeColor={colors.brand}
                  compact
                />
              </View>
              <AmountField
                label={percent ? 'Porcentaje' : 'Importe de la variación'}
                value={variationText}
                currencyCode={percent ? '%' : code}
                decimals={percent ? PERCENT_DECIMALS : decimals}
                allowNegative
                onChange={value => {
                  setVariationText(value);
                  setError(null);
                }}
              />
              <View style={styles.card}>
                <DetailRow
                  label="Resultado"
                  value={signed(totals.result, code)}
                  color={totals.result > 0 ? colors.income : totals.result < 0 ? colors.expense : undefined}
                  strong
                />
                <DetailRow label="Total que vuelve" value={formatAmount(total, code)} strong />
                {received > 0 && (
                  <>
                    <DetailRow label="Ya cobrado" value={formatAmount(received, code)} />
                    <DetailRow label="Falta por volver" value={formatAmount(Math.max(0, toReturn), code)} strong />
                  </>
                )}
              </View>
              {!loss && !belowReceived && (
                <Text style={styles.sectionTitle} accessibilityRole="header">
                  Reparto
                </Text>
              )}
              {toReturn === 0 ? (
                <Text style={styles.hint}>
                  {received > 0 ? 'Ya has cobrado todo el total.' : 'No hay dinero que repartir.'}
                </Text>
              ) : (
                !loss &&
                !belowReceived && (
                  <>
                    {rows.map((row, index) => (
                      <SplitRow
                        key={row.key}
                        first={index === 0}
                        row={row}
                        wallet={wallets.find(item => item.id === row.wallet)}
                        currencyCode={code}
                        decimals={decimals}
                        onChoose={() => setChoosing(row.key)}
                        onAmount={value =>
                          changeRows(current =>
                            current.map(item => (item.key === row.key ? { ...item, amount: value } : item)),
                          )
                        }
                        onRemove={() => changeRows(current => current.filter(item => item.key !== row.key))}
                      />
                    ))}
                    {canAddReturn(wallets, rows) && (
                      <Button label="Añadir billetera" variant="outline" onPress={addRow} />
                    )}
                    <DetailRow
                      label="Falta por repartir"
                      value={formatAmount(split.remaining, code)}
                      color={split.remaining !== 0 ? colors.error : undefined}
                      strong
                    />
                  </>
                )
              )}
              <View style={styles.row}>
                <DateTimeField
                  label="Fecha de cierre"
                  mode="date"
                  value={date}
                  style={styles.dateField}
                  onChange={next => {
                    setDate(next);
                    setError(null);
                  }}
                />
                <DateTimeField
                  label="Hora"
                  mode="time"
                  value={date}
                  style={styles.dateField}
                  onChange={next => {
                    setDate(next);
                    setError(null);
                  }}
                />
              </View>
              {(error || warning) && (
                <Text style={styles.error} accessibilityLiveRegion="polite">
                  {error ?? warning}
                </Text>
              )}
              <View style={styles.action}>
                <Button label="Completar" onPress={confirm} loading={saving} disabled={!complete} />
              </View>
            </View>
          )}
        </Stagger>
      </RevealScrollView>
      <OptionSheet
        visible={!!chosenRow}
        title="Billetera"
        options={walletChoices(wallets, rows, chosenRow?.key).map(item => ({
          value: item.id,
          label: item.name,
          detail: formatAmount(item.balance, item.currencyCode),
        }))}
        selected={chosenRow?.wallet}
        emptyText="No tienes billeteras"
        iconFor={() => 'billetera'}
        onSelect={value => {
          const key = chosenRow?.key;
          changeRows(current => current.map(item => (item.key === key ? { ...item, wallet: value } : item)));
        }}
        onClose={() => setChoosing(null)}
      />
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
  form: { gap: 12 },
  card: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  detailLabel: { ...typography.labelOverline, width: 120, maxWidth: '45%', flexShrink: 0, color: colors.textSecondary },
  detailValue: { ...typography.bodyMedium, fontSize: 13, flex: 1, textAlign: 'right', color: colors.textPrimary },
  strong: { fontFamily: typography.titleSection.fontFamily },
  sectionTitle: {
    ...typography.bodyMedium,
    fontFamily: typography.titleSection.fontFamily,
    fontSize: 16,
    color: colors.textPrimary,
    marginTop: spacing.sm,
  },
  split: { gap: spacing.sm },
  splitRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  splitWallet: { flex: 2, minWidth: 0 },
  splitAmount: { flex: 3, minWidth: 0 },
  remove: { width: 44, height: 50, marginLeft: -4, marginRight: -8, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.85 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 20 },
  dateField: { flex: 1 },
  group: { gap: 10 },
  label: { ...typography.labelOverline, color: colors.textSecondary },
  hint: { ...typography.bodyMedium, fontSize: 13, color: colors.textSecondary },
  error: { ...typography.bodyMedium, color: colors.error, textAlign: 'center' },
  action: { marginTop: 19 },
  state: { paddingVertical: spacing.xxl, justifyContent: 'center', gap: spacing.lg },
  stateText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
}));
