import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SheetModal } from '@/components/ui/sheet-modal';
import { Button } from '@/components/ui/button';
import { appendKey, evaluate } from '@/lib/calculator';
import { formatAmount, roundTo, toPlainNumber } from '@/lib/format';
import { colors, layout, radius, spacing, themedStyles, typography } from '@/theme';

type Key = { value: string; label: string; spoken: string; operator?: boolean };

const digit = (value: string): Key => ({ value, label: value, spoken: value });

const ROWS: Key[][] = [
  [digit('7'), digit('8'), digit('9'), { value: '÷', label: '÷', spoken: 'entre', operator: true }],
  [digit('4'), digit('5'), digit('6'), { value: '×', label: '×', spoken: 'por', operator: true }],
  [digit('1'), digit('2'), digit('3'), { value: '−', label: '−', spoken: 'menos', operator: true }],
  [
    { value: '.', label: '.', spoken: 'punto' },
    digit('0'),
    { value: 'back', label: '⌫', spoken: 'borrar' },
    { value: '+', label: '+', spoken: 'más', operator: true },
  ],
];

type AmountFieldProps = {
  label: string;
  value: string;
  currencyCode?: string;
  decimals?: number;
  destination?: { text: string; muted?: boolean };
  placeholder?: string;
  allowZero?: boolean;
  allowNegative?: boolean;
  disabled?: boolean;
  hideLabel?: boolean;
  accessibilityLabel?: string;
  onChange: (value: string) => void;
};

const toExpression = (value: string) => value.replace(/^-/, '−');

const MAX_DECIMALS = 8;

export function AmountField({
  label,
  value,
  currencyCode,
  decimals,
  destination,
  placeholder,
  allowZero = false,
  allowNegative = false,
  disabled = false,
  hideLabel = false,
  accessibilityLabel,
  onChange,
}: AmountFieldProps) {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [expression, setExpression] = useState('');
  const raw = evaluate(expression, allowNegative);
  const result = raw === null || decimals === undefined ? raw : roundTo(raw, decimals);
  const tooSmall = (value: number) => !allowNegative && (allowZero ? value < 0 : value <= 0);
  const invalid = expression !== '' && (result === null || tooSmall(result));
  const money = (amount: number) => (currencyCode ? formatAmount(amount, currencyCode) : String(amount));
  const plain = (amount: number) => toPlainNumber(amount, decimals ?? MAX_DECIMALS);
  const shown = value === '' ? null : money(Number(value));

  const start = () => {
    setExpression(allowNegative ? toExpression(value) : value);
    setOpen(true);
  };

  const press = (key: string) => {
    setExpression(current => (key === 'back' ? current.slice(0, -1) : appendKey(current, key, allowNegative)));
  };

  const equals = () => {
    if (result === null || tooSmall(result)) return;
    setExpression(allowNegative ? toExpression(plain(result)) : plain(result));
  };

  const done = () => {
    onChange(result === null ? '' : plain(result));
    setOpen(false);
  };

  const resultText = invalid
    ? result === null
      ? 'Operación no válida'
      : allowZero
        ? 'El importe no puede ser negativo'
        : 'El importe debe ser mayor que 0'
    : `= ${money(result ?? 0)}`;

  return (
    <View style={styles.container}>
      {!hideLabel && <Text style={styles.label}>{label}</Text>}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityValue={{
          text: shown ? (destination ? `Origen ${shown}, destino ${destination.text}` : shown) : (placeholder ?? 'Sin importe'),
        }}
        accessibilityState={disabled ? { disabled } : undefined}
        disabled={disabled}
        onPress={start}
        style={({ pressed }) => [styles.field, pressed && styles.pressed, disabled && styles.disabled]}>
        {shown && destination ? (
          <View style={styles.lines}>
            <View style={styles.line}>
              <Text style={styles.lineLabel}>Origen</Text>
              <Text style={styles.value} numberOfLines={1}>
                {shown}
              </Text>
            </View>
            <View style={styles.line}>
              <Text style={styles.lineLabel}>Destino</Text>
              <Text style={[styles.value, destination.muted && styles.placeholder]} numberOfLines={1}>
                {destination.text}
              </Text>
            </View>
          </View>
        ) : (
          <Text style={[styles.value, !shown && styles.placeholder]} numberOfLines={1}>
            {shown ?? placeholder ?? (currencyCode ? `0.00 ${currencyCode}` : '0.00')}
          </Text>
        )}
      </Pressable>
      <SheetModal visible={open} onClose={() => setOpen(false)} style={[styles.sheet, { paddingBottom: insets.bottom + spacing.xl }]}>
            <View style={styles.display}>
              <Text style={styles.expression} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
                {expression || '0'}
              </Text>
              <Text style={[styles.result, invalid && styles.resultInvalid]} accessibilityLiveRegion="polite">
                {resultText}
              </Text>
            </View>
            <View style={styles.keypad}>
              {ROWS.map(row => (
                <View key={row.map(key => key.value).join('')} style={styles.row}>
                  {row.map(key => (
                    <Pressable
                      key={key.value}
                      accessibilityRole="button"
                      accessibilityLabel={key.spoken}
                      onPress={() => press(key.value)}
                      style={({ pressed }) => [styles.key, key.operator && styles.operator, pressed && styles.keyPressed]}>
                      <Text style={[styles.keyLabel, key.operator && styles.operatorLabel]}>{key.label}</Text>
                    </Pressable>
                  ))}
                </View>
              ))}
              <View style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Limpiar"
                  onPress={() => setExpression('')}
                  style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}>
                  <Text style={styles.clearLabel}>C</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Igual"
                  onPress={equals}
                  style={({ pressed }) => [styles.key, styles.operator, pressed && styles.keyPressed]}>
                  <Text style={[styles.keyLabel, styles.operatorLabel]}>=</Text>
                </Pressable>
                <View style={styles.done}>
                  <Button label="Listo" onPress={done} disabled={invalid} />
                </View>
              </View>
            </View>
      </SheetModal>
    </View>
  );
}

const styles = themedStyles(() => ({
  container: { gap: 10 },
  label: { ...typography.labelOverline, color: colors.textSecondary },
  field: {
    minHeight: 50,
    borderRadius: radius.md,
    backgroundColor: colors.input,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
  },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.5 },
  value: { ...typography.bodyMedium, flexShrink: 1, color: colors.textPrimary },
  lines: { paddingVertical: spacing.md, gap: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  lineLabel: { ...typography.labelOverline, color: colors.textMuted },
  placeholder: { color: colors.textMuted },
  sheet: {
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    backgroundColor: colors.bgApp,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: 1,
    borderColor: colors.surface,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    gap: spacing.lg,
  },
  display: {
    borderRadius: radius.md,
    backgroundColor: colors.input,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    alignItems: 'flex-end',
    gap: 2,
  },
  expression: { ...typography.displayAmount, fontSize: 28, lineHeight: 36, color: colors.textPrimary },
  result: { ...typography.bodyMedium, color: colors.textSecondary },
  resultInvalid: { color: colors.error },
  keypad: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  key: {
    flex: 1,
    minHeight: 56,
    borderRadius: radius.md,
    backgroundColor: colors.input,
    alignItems: 'center',
    justifyContent: 'center',
  },
  operator: { backgroundColor: colors.incomeSoft },
  keyPressed: { opacity: 0.7 },
  keyLabel: { ...typography.titleSection, fontSize: 22, lineHeight: 28, color: colors.textPrimary },
  operatorLabel: { color: colors.brand },
  clearLabel: { ...typography.titleSection, fontSize: 20, color: colors.textSecondary },
  done: { flexGrow: 2, flexShrink: 1, flexBasis: spacing.sm },
}));
