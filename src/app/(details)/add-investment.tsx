import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StickyHeader } from '@/components/home/sticky-header';
import { BackHeader } from '@/components/settings/back-header';
import { AmountField } from '@/components/ui/amount-field';
import { Button } from '@/components/ui/button';
import { DateTimeField } from '@/components/ui/date-time-field';
import { OptionSheet } from '@/components/ui/option-sheet';
import { ScreenBackground } from '@/components/ui/screen-background';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { Stagger } from '@/components/ui/stagger';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonForm } from '@/components/ui/skeleton';
import {
  amountTooLarge,
  exceedsDecimals,
  expectedProfit,
  valueTooLarge,
} from '@/features/investments/investment-math';
import type { InvestmentChanges, InvestmentValueType } from '@/features/investments/investment-types';
import {
  createInvestment,
  investmentErrorMessage,
  loadInvestment,
  updateInvestment,
} from '@/features/investments/investments-api';
import { loadWallets, type WalletSummary } from '@/features/wallets/wallets-api';
import { ApiError } from '@/lib/api';
import { currencyDecimals, formatAmount, roundTo, toPlainNumber } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, layout, spacing, themedStyles, typography } from '@/theme';
import { useThemeName } from '@/features/theme/theme-store';

const PROFIT_TYPES: { value: InvestmentValueType; label: string }[] = [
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

const toUtcInstant = (date: Date) =>
  new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()),
  ).toISOString();

const fromUtcWallTime = (iso: string) => {
  const date = new Date(iso);
  return new Date(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
  );
};

const openInvestments = () =>
  router.dismissTo({ pathname: '/wallets', params: { section: 'INVESTMENTS', at: String(Date.now()) } } as Href);

const openInvestment = (id: string) =>
  router.dismissTo({ pathname: '/investment-detail', params: { id, at: String(Date.now()) } } as unknown as Href);

const walletBalance = (wallet: WalletSummary) => formatAmount(wallet.balance, wallet.currencyCode);

const CONNECTION_ERROR = 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';

const AMOUNT_TOO_LARGE = 'El importe es demasiado grande.';

const PERCENT_TOO_LARGE = 'El porcentaje es demasiado grande.';

function loadErrorMessage(walletsError: unknown, investmentError: unknown) {
  const error = walletsError ?? investmentError;
  if (!(error instanceof ApiError)) return CONNECTION_ERROR;
  if (error.status === 404) return 'Esta inversión ya no existe.';
  return walletsError
    ? 'El servidor no pudo cargar tus billeteras. Vuelve a intentarlo en un momento.'
    : 'El servidor no pudo cargar la inversión. Vuelve a intentarlo en un momento.';
}

export default function AddInvestmentScreen() {
  useThemeName();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ edit?: string; at?: string }>();
  const editId = params.edit;
  const { data, error: loadError, retry } = useApiData(loadWallets);
  const loadEditing = useCallback(() => (editId ? loadInvestment(editId) : Promise.resolve(null)), [editId]);
  const { data: editingData, error: editError, retry: retryEditing } = useApiData(loadEditing);
  const editing = editId && editingData?._id === editId ? editingData : null;

  const [amount, setAmount] = useState('');
  const [wallet, setWallet] = useState<string>();
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(() => new Date());
  const [profitType, setProfitType] = useState<InvestmentValueType>('PERCENT');
  const [profitValue, setProfitValue] = useState('');
  const [walletSheet, setWalletSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string>();
  const submitting = useRef(false);

  const request = `${editId ?? ''}:${params.at ?? ''}`;
  if (request !== opened && (!editId || editing)) {
    setOpened(request);
    if (editing) {
      const editingDecimals = currencyDecimals(editing.currency.code, editing.currency.type);
      const profitDecimals = editing.profit.type === 'PERCENT' ? PERCENT_DECIMALS : editingDecimals;
      setAmount(toPlainNumber(editing.amount, editingDecimals));
      setWallet(editing.wallet.id);
      setDescription(editing.description);
      setDate(fromUtcWallTime(editing.date));
      setProfitType(editing.profit.type);
      setProfitValue(toPlainNumber(editing.profit.value, profitDecimals));
      setError(null);
    } else if (opened !== undefined) {
      setAmount('');
      setWallet(undefined);
      setDescription('');
      setDate(new Date());
      setProfitType('PERCENT');
      setProfitValue('');
      setError(null);
    }
  }

  const wallets = data?.wallets ?? [];
  const walletGone = !!editing && !!data && !wallets.some(item => item.id === editing.wallet.id);
  const hasPayouts = !!editing?.payouts?.length;
  const locked = walletGone || hasPayouts;
  const selectedWallet = walletGone ? undefined : wallets.find(item => item.id === wallet);
  const currencyCode = editing && walletGone ? editing.currency.code : selectedWallet?.currencyCode;
  const decimals =
    editing && walletGone ? currencyDecimals(editing.currency.code, editing.currency.type) : selectedWallet?.decimals;
  const parsedAmount = Number(amount);
  const validAmount = amount !== '' && Number.isFinite(parsedAmount) && parsedAmount > 0;
  const parsedProfit = Number(profitValue);
  const validProfit = profitValue !== '' && Number.isFinite(parsedProfit) && parsedProfit >= 0;
  const amountChanged = !editing || parsedAmount !== editing.amount;
  const walletChanged = !editing || wallet !== editing.wallet.id;
  const available =
    selectedWallet && editing && selectedWallet.id === editing.wallet.id
      ? selectedWallet.balance + editing.amount
      : (selectedWallet?.balance ?? 0);
  const insufficient =
    !locked &&
    (amountChanged || walletChanged) &&
    validAmount &&
    !!selectedWallet &&
    roundTo(parsedAmount - available, selectedWallet.decimals) > 0;
  const percent = profitType === 'PERCENT';
  const amountTooBig = validAmount && amountTooLarge(parsedAmount);
  const profitTooBig = validProfit && valueTooLarge({ type: profitType, value: parsedProfit });
  const amountTooPrecise = decimals !== undefined && validAmount && exceedsDecimals(parsedAmount, decimals);
  const profitTooPrecise = decimals !== undefined && !percent && validProfit && exceedsDecimals(parsedProfit, decimals);
  const complete =
    description.trim() !== '' &&
    validAmount &&
    validProfit &&
    (!!selectedWallet || walletGone) &&
    !insufficient &&
    !amountTooBig &&
    !profitTooBig &&
    !amountTooPrecise &&
    !profitTooPrecise;
  const warning = amountTooBig
    ? AMOUNT_TOO_LARGE
    : amountTooPrecise
      ? `El importe tiene más decimales de los que admite ${currencyCode}.`
      : profitTooBig
        ? percent
          ? PERCENT_TOO_LARGE
          : AMOUNT_TOO_LARGE
        : profitTooPrecise
          ? `La ganancia tiene más decimales de los que admite ${currencyCode}.`
          : insufficient && selectedWallet
            ? `No hay saldo suficiente en ${selectedWallet.name}: tiene ${walletBalance(selectedWallet)}.`
            : null;
  const currencyNotice =
    editing && selectedWallet && selectedWallet.currencyCode !== editing.currency.code
      ? `La inversión pasará a ${selectedWallet.currencyCode}, pero los importes no se convertirán.`
      : null;
  const profitHint =
    percent && validAmount && validProfit && currencyCode && decimals !== undefined
      ? `Ganancia esperada: ${formatAmount(
          expectedProfit(parsedAmount, { type: profitType, value: parsedProfit }, decimals),
          currencyCode,
        )}`
      : null;

  const clearError = () => setError(null);

  const reset = () => {
    setAmount('');
    setDescription('');
    setDate(new Date());
    setProfitType('PERCENT');
    setProfitValue('');
    setError(null);
  };

  const save = async () => {
    if (!complete || saving || submitting.current) return;
    if (!editing && !selectedWallet) return;
    submitting.current = true;
    setSaving(true);
    setError(null);
    const profit = { type: profitType, value: parsedProfit };
    try {
      if (editing) {
        const changes: InvestmentChanges = { description: description.trim(), date: toUtcInstant(date), profit };
        if (!locked && amountChanged) changes.amount = parsedAmount;
        if (!locked && walletChanged && selectedWallet) changes.wallet = selectedWallet.id;
        await updateInvestment(editing._id, changes);
        openInvestment(editing._id);
        return;
      }
      if (!selectedWallet) return;
      await createInvestment({
        description: description.trim(),
        amount: parsedAmount,
        wallet: selectedWallet.id,
        date: toUtcInstant(date),
        profit,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => null);
      reset();
      openInvestments();
    } catch (reason) {
      submitting.current = false;
      setError(investmentErrorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenBackground glows={[...GLOWS]}>
      <StickyHeader />
      <RevealScrollView
        keyboardShouldPersistTaps="handled"
        keyboardAware
        contentContainerStyle={[styles.content, { paddingTop: spacing.sm, paddingBottom: insets.bottom + spacing.xxl }]}>
        <Stagger>
          <BackHeader title={editId ? 'Editar inversión' : 'Añadir inversión'} />
          {!data || (editId && !editing) ? (
            loadError || (editId && editError) ? (
              <View style={styles.state}>
                <Text style={styles.stateText} accessibilityLiveRegion="polite">
                  {loadErrorMessage(loadError, editError)}
                </Text>
                <Button label="Reintentar" onPress={loadError ? retry : retryEditing} />
              </View>
            ) : (
              <Skeleton>
                <SkeletonForm fields={6} />
              </Skeleton>
            )
          ) : (
            <View style={styles.form}>
              <AmountField
                label="Importe"
                value={amount}
                currencyCode={currencyCode}
                decimals={decimals}
                disabled={locked}
                onChange={value => {
                  setAmount(value);
                  clearError();
                }}
              />
              <SelectField
                label="Billetera"
                value={
                  editing && walletGone
                    ? editing.wallet.name
                    : selectedWallet && `${selectedWallet.name} · ${walletBalance(selectedWallet)}`
                }
                placeholder="Selecciona una billetera"
                disabled={locked}
                onPress={() => setWalletSheet(true)}
              />
              {editing && walletGone && (
                <Text style={styles.hint}>
                  {`La billetera ${editing.wallet.name} ya no existe, ` +
                    'así que no puedes cambiar el importe ni la billetera.'}
                </Text>
              )}
              {editing && !walletGone && hasPayouts && (
                <Text style={styles.hint}>
                  Esta inversión ya tiene cobros, así que no puedes cambiar el importe ni la billetera.
                </Text>
              )}
              {currencyNotice && (
                <Text style={styles.hint} accessibilityLiveRegion="polite">
                  {currencyNotice}
                </Text>
              )}
              <TextField
                label="Descripción"
                value={description}
                onChangeText={value => {
                  setDescription(value);
                  clearError();
                }}
                maxLength={120}
              />
              <View style={styles.row}>
                <DateTimeField
                  label="Fecha de inicio"
                  mode="date"
                  value={date}
                  style={styles.dateField}
                  onChange={setDate}
                />
                <DateTimeField label="Hora" mode="time" value={date} style={styles.dateField} onChange={setDate} />
              </View>
              <View style={styles.group}>
                <Text style={styles.label}>Ganancia esperada</Text>
                <SegmentedControl
                  options={PROFIT_TYPES}
                  value={profitType}
                  onChange={next => {
                    setProfitType(next);
                    setProfitValue('');
                    clearError();
                  }}
                  activeColor={colors.brand}
                  compact
                />
              </View>
              <AmountField
                label={percent ? 'Porcentaje' : 'Importe de la ganancia'}
                value={profitValue}
                currencyCode={percent ? '%' : currencyCode}
                decimals={percent ? PERCENT_DECIMALS : decimals}
                allowZero
                onChange={value => {
                  setProfitValue(value);
                  clearError();
                }}
              />
              {profitHint && <Text style={[styles.hint, styles.center]}>{profitHint}</Text>}
              {(error || warning) && (
                <Text style={styles.error} accessibilityLiveRegion="polite">
                  {error ?? warning}
                </Text>
              )}
              <View style={styles.action}>
                <Button label="Guardar" onPress={save} loading={saving} disabled={!complete} />
              </View>
            </View>
          )}
        </Stagger>
      </RevealScrollView>
      <OptionSheet
        visible={walletSheet}
        title="Billetera"
        options={wallets.map(item => ({ value: item.id, label: item.name, detail: walletBalance(item) }))}
        selected={wallet}
        emptyText="No tienes billeteras"
        iconFor={() => 'billetera'}
        onSelect={value => {
          setWallet(value);
          clearError();
        }}
        onClose={() => setWalletSheet(false)}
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
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 20 },
  dateField: { flex: 1 },
  group: { gap: 10 },
  label: { ...typography.labelOverline, color: colors.textSecondary },
  hint: { ...typography.bodyMedium, color: colors.textSecondary },
  center: { textAlign: 'center' },
  error: { ...typography.bodyMedium, color: colors.error, textAlign: 'center' },
  action: { marginTop: 19 },
  state: { paddingVertical: spacing.xxl, justifyContent: 'center', gap: spacing.lg },
  stateText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
}));
