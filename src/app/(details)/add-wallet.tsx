import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { readable } from '@/lib/color';
import { StickyHeader } from '@/components/home/sticky-header';
import { BackHeader } from '@/components/settings/back-header';
import { AmountField } from '@/components/ui/amount-field';
import { Button } from '@/components/ui/button';
import { ColorField } from '@/components/ui/color-field';
import { GridSheet } from '@/components/ui/grid-sheet';
import { OptionSheet } from '@/components/ui/option-sheet';
import { ScreenBackground } from '@/components/ui/screen-background';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { WalletIcon } from '@/components/wallets/wallet-icon';
import { Stagger } from '@/components/ui/stagger';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonForm } from '@/components/ui/skeleton';
import type { Currency } from '@/features/currencies/currency-api';
import { CurrencySheet } from '@/features/currencies/currency-sheet';
import type { RateMode } from '@/features/currencies/exchange-api';
import { rateSourceErrorMessage, sourceLabel } from '@/features/currencies/rate-labels';
import { useRateSources } from '@/features/currencies/use-rate-sources';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { createWallet, loadWalletForm } from '@/features/wallets/wallet-form-api';
import { loadWallet, updateWallet } from '@/features/wallets/wallets-api';
import {
  DEFAULT_WALLET_COLOR,
  DEFAULT_WALLET_ICON,
  softColor,
  WALLET_ICON_OPTIONS,
  WALLET_TYPES,
  type WalletType,
} from '@/features/wallets/wallet-options';
import { ApiError } from '@/lib/api';
import { currencyDecimals, roundTo } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, layout, radius, spacing, themedStyles, typography } from '@/theme';
import { useThemeName } from '@/features/theme/theme-store';

type Sheet = 'type' | 'currency' | 'icon';

const GLOWS = [
  { left: '47%', top: '19%' },
  { left: '72%', top: '28%' },
  { left: '29%', top: '39%' },
  { left: '72%', top: '56%' },
] as const;

const RATE_MODE_OPTIONS: { value: RateMode; label: string }[] = [
  { value: 'MANUAL', label: 'Manual' },
  { value: 'AUTO', label: 'Automática' },
];

function saveErrorMessage(error: unknown, currency: string) {
  const sourceError = rateSourceErrorMessage(error);
  if (sourceError) return sourceError;
  if (!(error instanceof ApiError)) return 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';
  if (error.reference === 'EXCHANGE_RATE_REQUIRED') return `Falta la tasa de cambio de ${currency}.`;
  if (error.reference === 'LOCAL_DATA_CHANGED')
    return 'Los datos han cambiado mientras se guardaba. Vuelve a intentarlo.';
  if (error.reference === 'WALLET_HAS_OPERATIONS')
    return 'No puedes cambiar la moneda: la billetera ya tiene operaciones.';
  if (error.reference === 'AMOUNT_DECIMALS_EXCEEDED')
    return `El saldo inicial tiene más decimales de los que admite ${currency}.`;
  return 'No se pudo guardar la billetera. Vuelve a intentarlo.';
}

function loadErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';
  return 'El servidor no pudo cargar tu moneda y tus tasas de cambio. Vuelve a intentarlo en un momento.';
}

type PickerBoxProps = { label: string; value: string; onPress: () => void; children: ReactNode };

function PickerBox({ label, value, onPress, children }: PickerBoxProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: value }}
      onPress={onPress}
      style={({ pressed }) => [styles.picker, pressed && styles.pressed]}>
      {children}
      <Image contentFit="contain" source={require('@/assets/icons/chevron-down.svg')} tintColor={colors.brand} style={styles.chevron} />
    </Pressable>
  );
}

export default function AddWalletScreen() {
  useThemeName();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ edit?: string; at?: string; setup?: string }>();
  const editId = params.edit;
  const { data, error: loadError, retry } = useApiData(loadWalletForm);
  const loadEditing = useCallback(() => (editId ? loadWallet(editId) : Promise.resolve(null)), [editId]);
  const { data: editingData, error: editError, retry: retryEditing } = useApiData(loadEditing);
  const editing = editId && editingData?._id === editId ? editingData : null;

  const [name, setName] = useState('');
  const [type, setType] = useState<WalletType>('GENERAL');
  const [currency, setCurrency] = useState<Currency>();
  const [initAmount, setInitAmount] = useState('');
  const [rate, setRate] = useState('');
  const [rateMode, setRateMode] = useState<RateMode>('MANUAL');
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  const [color, setColor] = useState(DEFAULT_WALLET_COLOR);
  const [icon, setIcon] = useState(DEFAULT_WALLET_ICON);
  const [excluded, setExcluded] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string>();

  const request = `${editId ?? ''}:${params.at ?? ''}`;
  if (request !== opened && (!editId || editing)) {
    setOpened(request);
    if (editing) {
      setName(editing.name);
      setType(editing.type);
      setCurrency(editing.currency);
      setInitAmount(editing.initAmount ? String(editing.initAmount) : '');
      setRate('');
      setRateMode('MANUAL');
      setPrefilledFor(null);
      setColor(editing.color);
      setIcon(editing.icon);
      setExcluded(editing.excluded);
      setError(null);
    } else if (opened !== undefined) {
      setName('');
      setType('GENERAL');
      setCurrency(undefined);
      setInitAmount('');
      setRate('');
      setRateMode('MANUAL');
      setPrefilledFor(null);
      setColor(DEFAULT_WALLET_COLOR);
      setIcon(DEFAULT_WALLET_ICON);
      setExcluded(false);
      setError(null);
    }
  }

  const userCode = data?.userCurrency.code ?? '';
  const selectedCurrency = currency ?? data?.userCurrency;
  const code = selectedCurrency?.code ?? '';
  const decimals = selectedCurrency ? currencyDecimals(selectedCurrency.code, selectedCurrency.type) : undefined;
  const sameCurrency = code === userCode;
  const existingRate = sameCurrency ? undefined : data?.rates[code];
  const rateNeeded = !!selectedCurrency && !sameCurrency && existingRate === undefined;
  const parsedRate = Number(rate);
  const validRate = rate !== '' && Number.isFinite(parsedRate) && parsedRate > 0;
  // The new rate starts with the value of the default source and can be automatic.
  const sources = useRateSources(rateNeeded ? code : null);
  const autoSource = sources?.[0] ?? null;
  const autoRate = rateNeeded && rateMode === 'AUTO';
  if (rateNeeded && sources && prefilledFor !== code) {
    setPrefilledFor(code);
    if (rate === '' && autoSource?.rate) setRate(String(autoSource.rate));
  }
  const rateReady = autoRate ? autoSource?.rate != null : validRate;
  const complete = name.trim() !== '' && !!selectedCurrency && (!rateNeeded || rateReady);

  const rateHint = sameCurrency
    ? null
    : existingRate !== undefined
      ? `Se usará tu tasa actual: 1 ${userCode} = ${existingRate} ${code}.`
      : autoRate
        ? autoSource?.rate != null
          ? `Tasa automática: 1 ${userCode} = ${autoSource.rate} ${code} · Fuente: ${sourceLabel(autoSource.source)}.`
          : 'La fuente no respondió. Vuelve a intentarlo o usa una tasa manual.'
        : `Cuántos ${code} equivalen a 1 ${userCode}.`;

  const typeLabel = WALLET_TYPES.find(item => item.value === type)?.label;
  const iconLabel = WALLET_ICON_OPTIONS.find(item => item.value === icon)?.label ?? icon;

  const chooseCurrency = (next: Currency) => {
    setCurrency(next);
    setRate('');
    setRateMode('MANUAL');
    setError(null);
    if (initAmount !== '') setInitAmount(String(roundTo(Number(initAmount), currencyDecimals(next.code, next.type))));
  };

  const reset = () => {
    setName('');
    setType('GENERAL');
    setCurrency(undefined);
    setInitAmount('');
    setRate('');
    setRateMode('MANUAL');
    setPrefilledFor(null);
    setColor(DEFAULT_WALLET_COLOR);
    setIcon(DEFAULT_WALLET_ICON);
    setExcluded(false);
    setError(null);
  };

  const rateFields = !rateNeeded
    ? {}
    : autoRate
      ? { exchangeRateMode: 'AUTO' as const, exchangeRateSource: autoSource?.source }
      : { exchangeRateMode: 'MANUAL' as const, exchangeRate: parsedRate };

  const save = async () => {
    if (!complete || !selectedCurrency || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        const currencyChanged = selectedCurrency.code !== editing.currency.code;
        await updateWallet(editing._id, {
          name: name.trim(),
          type,
          initAmount: initAmount === '' ? 0 : Number(initAmount),
          color,
          icon,
          excluded,
          ...(currencyChanged && {
            currency: selectedCurrency.code,
            currencyType: selectedCurrency.type,
            ...rateFields,
          }),
        });
        router.dismissTo({ pathname: '/wallet-detail', params: { id: editing._id, at: String(Date.now()) } } as Href);
        return;
      }
      await createWallet({
        name: name.trim(),
        type,
        currency: selectedCurrency.code,
        currencyType: selectedCurrency.type,
        initAmount: initAmount === '' ? 0 : Number(initAmount),
        ...rateFields,
        color,
        icon,
        excluded,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => null);
      reset();
      if (params.setup && router.canGoBack()) router.back();
      else router.dismissTo('/wallets' as Href);
    } catch (reason) {
      setError(saveErrorMessage(reason, code));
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
          <BackHeader title={editId ? 'Editar billetera' : 'Añadir billetera'} />
          {!data || (editId && !editing) ? (
            loadError || (editId && editError) ? (
              <View style={styles.state}>
                <Text style={styles.stateText} accessibilityLiveRegion="polite">
                  {loadError ? loadErrorMessage(loadError) : 'No se pudo cargar la billetera. Vuelve a intentarlo.'}
                </Text>
                <Button label="Reintentar" onPress={loadError ? retry : retryEditing} />
              </View>
            ) : (
              <Skeleton>
                <SkeletonForm fields={5} />
              </Skeleton>
            )
          ) : (
            <View style={styles.form}>
              <TextField
                label="Nombre"
                value={name}
                onChangeText={value => {
                  setName(value);
                  setError(null);
                }}
                placeholder="Ej. Banco, Ahorros"
                maxLength={40}
              />
              <SelectField label="Tipo" value={typeLabel} onPress={() => setSheet('type')} />
              <SelectField
                label="Moneda"
                value={selectedCurrency && `${selectedCurrency.code} · ${selectedCurrency.currency}`}
                onPress={() => setSheet('currency')}
              />
              <View style={styles.row}>
                <View style={styles.half}>
                  <AmountField
                    label="Saldo inicial"
                    value={initAmount}
                    currencyCode={code}
                    decimals={decimals}
                    onChange={value => {
                      setInitAmount(value);
                      setError(null);
                    }}
                  />
                </View>
                {rateNeeded && !autoRate && (
                  <View style={styles.half}>
                    <AmountField
                      label="Tasa de cambio"
                      value={rate}
                      placeholder="Obligatoria"
                      onChange={value => {
                        setRate(value);
                        setError(null);
                      }}
                    />
                  </View>
                )}
              </View>
              {rateNeeded && !!sources?.length && (
                <View style={styles.rateMode}>
                  <Text style={styles.label}>Tasa de cambio</Text>
                  <SegmentedControl
                    options={RATE_MODE_OPTIONS}
                    value={rateMode}
                    activeColor={colors.brand}
                    compact
                    onChange={next => {
                      setRateMode(next);
                      setError(null);
                    }}
                  />
                </View>
              )}
              {rateHint && <Text style={styles.hint}>{rateHint}</Text>}
              <View style={styles.row}>
                <View style={styles.colorColumn}>
                  <ColorField label="Color" value={color} onChange={setColor} />
                </View>
                <View style={styles.iconColumn}>
                  <Text style={styles.label}>Ícono</Text>
                  <PickerBox label="Ícono" value={iconLabel} onPress={() => setSheet('icon')}>
                    <View style={[styles.iconBox, { backgroundColor: softColor(color, 0.1) }]}>
                      <WalletIcon name={icon} color={readable(color)} size={24} />
                    </View>
                  </PickerBox>
                </View>
              </View>
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="Excluir del saldo"
                accessibilityHint="Ignora el saldo de esta billetera en modo total"
                accessibilityState={{ checked: excluded }}
                onPress={() => setExcluded(value => !value)}
                style={styles.toggleRow}>
                <View style={[styles.track, excluded && styles.trackOn]}>
                  <View style={[styles.knob, excluded && styles.knobOn]} />
                </View>
                <View style={styles.toggleText}>
                  <Text style={styles.toggleTitle}>Excluir del saldo</Text>
                  <Text style={styles.toggleDetail}>Ignora el saldo de esta billetera en modo total</Text>
                </View>
              </Pressable>
              {error && (
                <Text style={styles.error} accessibilityLiveRegion="polite">
                  {error}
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
        visible={sheet === 'type'}
        title="Tipo"
        options={WALLET_TYPES}
        selected={type}
        emptyText=""
        iconFor={() => 'billetera'}
        onSelect={value => setType(value as WalletType)}
        onClose={() => setSheet(null)}
      />
      <CurrencySheet
        visible={sheet === 'currency'}
        title="Moneda"
        selected={selectedCurrency ?? null}
        onSelect={chooseCurrency}
        onClose={() => setSheet(null)}
      />
      <GridSheet
        visible={sheet === 'icon'}
        title="Ícono"
        items={WALLET_ICON_OPTIONS}
        selected={icon}
        renderItem={item => <WalletIcon name={item.value} color={readable(color)} size={28} />}
        onSelect={setIcon}
        onClose={() => setSheet(null)}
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
  row: { flexDirection: 'row', gap: 20 },
  half: { flex: 1 },
  rateMode: { gap: 10 },
  label: { ...typography.labelOverline, color: colors.textSecondary },
  hint: { ...typography.caption, fontSize: 12, color: colors.textMuted, marginTop: -4 },
  colorColumn: { flex: 227, gap: 10 },
  iconColumn: { flex: 103, gap: 10 },
  picker: {
    minHeight: 50,
    borderRadius: radius.md,
    backgroundColor: colors.input,
    paddingLeft: 14,
    paddingRight: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  pressed: { opacity: 0.85 },
  chevron: { width: 11.5, height: 5.5, marginRight: 4 },
  iconBox: { width: 36, height: 36, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 20, marginTop: 10, minHeight: layout.minTouchTarget },
  track: { width: 42, height: 15, borderRadius: radius.md, backgroundColor: colors.track, justifyContent: 'center' },
  trackOn: { backgroundColor: colors.trackOn },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.textMuted, marginLeft: -2 },
  knobOn: { backgroundColor: colors.brand, marginLeft: 22 },
  toggleText: { flex: 1, gap: 4 },
  toggleTitle: { ...typography.bodyMedium, fontFamily: typography.titleSection.fontFamily, fontSize: 13, lineHeight: 18, color: colors.textPrimary },
  toggleDetail: { ...typography.caption, fontSize: 12, lineHeight: 14, color: colors.textMuted },
  error: { ...typography.bodyMedium, color: colors.error, textAlign: 'center' },
  action: { marginTop: 19 },
  state: { paddingVertical: spacing.xxl, justifyContent: 'center', gap: spacing.lg },
  stateText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
}));
