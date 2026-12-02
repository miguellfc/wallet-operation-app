import { router, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StickyHeader } from '@/components/home/sticky-header';
import { BackHeader } from '@/components/settings/back-header';
import { PeriodNavigator } from '@/components/statistics/stat-blocks';
import { Button } from '@/components/ui/button';
import { Reveal } from '@/components/ui/reveal';
import { ScreenBackground } from '@/components/ui/screen-background';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonBars, SkeletonSummaryPair } from '@/components/ui/skeleton';
import { SummaryCard } from '@/components/ui/summary-card';
import type { CashFlowPeriod } from '@/features/home/home-api';
import { loadCalendarMonth } from '@/features/operations/calendar-api';
import { periodRange } from '@/features/statistics/statistics-api';
import { useThemeName } from '@/features/theme/theme-store';
import { ApiError } from '@/lib/api';
import { formatAmount, formatNumber } from '@/lib/format';
import { useApiData } from '@/lib/use-api-data';
import { colors, layout, radius, spacing, themedStyles, typography } from '@/theme';

const GLOWS = [
  { left: '20%', top: '14%' },
  { left: '80%', top: '34%' },
  { left: '24%', top: '70%' },
] as const;

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

const pad = (value: number) => String(value).padStart(2, '0');

const dayParam = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;

/** The day in the Operations tab; dismissTo closes the calendar instead of stacking the tabs on top of it. */
const openDay = (day: string) =>
  router.dismissTo({ pathname: '/operations', params: { day, at: String(Date.now()) } } as Href);

const signed = (value: number) => (value > 0 ? `+${formatNumber(value, true)}` : formatNumber(value, true));

function loadErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';
  return 'El servidor no pudo cargar el calendario. Vuelve a intentarlo en un momento.';
}

type DayCellProps = { day: number; period?: CashFlowPeriod; today: boolean; future: boolean; onPress: () => void };

function Figure({ value, color }: { value: string; color: string }) {
  return (
    <Text style={[styles.figure, { color }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
      {value}
    </Text>
  );
}

/** Income, expense and the day's close (net), compact, as in the month total above. */
function DayCell({ day, period, today, future, onPress }: DayCellProps) {
  const income = period?.income ?? 0;
  const expense = period?.expense ?? 0;
  const net = period?.net ?? 0;
  const moved = income !== 0 || expense !== 0;
  return (
    <View style={styles.slot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          moved
            ? `Día ${day}: ingresos ${formatNumber(income)}, gastos ${formatNumber(expense)}, cierre ${formatNumber(net)}`
            : `Día ${day}: sin movimientos`
        }
        accessibilityState={{ disabled: future }}
        disabled={future}
        onPress={onPress}
        style={({ pressed }) => [styles.cell, today && styles.today, future && styles.future, pressed && styles.pressed]}>
        <Text style={[styles.day, today && styles.dayToday]}>{day}</Text>
        {moved && (
          <View>
            <Figure value={formatNumber(income, true)} color={colors.income} />
            <Figure value={`-${formatNumber(expense, true)}`} color={colors.expense} />
            <Figure value={signed(net)} color={colors.textPrimary} />
          </View>
        )}
      </Pressable>
    </View>
  );
}

export default function CalendarScreen() {
  useThemeName();
  const insets = useSafeAreaInsets();
  const [offset, setOffset] = useState(0);
  const range = periodRange('MONTH', offset);
  const year = range.start.getFullYear();
  const month = range.start.getMonth();

  const load = useCallback(() => loadCalendarMonth(year, month), [year, month]);
  const { data, error, retry } = useApiData(load);
  const shown = data && data.totals.period.slice(0, 7) === `${year}-${pad(month + 1)}` ? data : null;

  const now = new Date();
  const todayKey = dayParam(now.getFullYear(), now.getMonth(), now.getDate());
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leading = (new Date(year, month, 1).getDay() + 6) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: leading }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7));
  const byDay = new Map((shown?.days ?? []).map(period => [Number(period.period.slice(8, 10)), period]));
  const code = shown?.currency.code ?? '';
  const net = shown?.totals.net ?? 0;

  return (
    <ScreenBackground glows={[...GLOWS]}>
      <StickyHeader />
      <RevealScrollView
        contentContainerStyle={[styles.content, { paddingTop: spacing.sm, paddingBottom: insets.bottom + spacing.xxl }]}>
        <BackHeader title="Calendario" />
        <PeriodNavigator
          label={range.label}
          canNext={offset < 0}
          onPrevious={() => setOffset(current => current - 1)}
          onNext={() => setOffset(current => Math.min(0, current + 1))}
        />
        {!shown ? (
          error ? (
            <View style={styles.state}>
              <Text style={styles.stateText} accessibilityLiveRegion="polite">
                {loadErrorMessage(error)}
              </Text>
              <Button label="Reintentar" onPress={retry} />
            </View>
          ) : (
            <Skeleton>
              <SkeletonSummaryPair />
              <SkeletonBars height={320} />
            </Skeleton>
          )
        ) : (
          <>
            <Reveal index={0} style={styles.totals}>
              <SummaryCard
                kind="INCOME"
                label="Ingresos"
                amount={{ value: shown.totals.income, format: value => formatAmount(value, code) }}
              />
              <SummaryCard
                kind="EXPENSE"
                label="Gastos"
                amount={{ value: shown.totals.expense, format: value => formatAmount(value, code) }}
              />
            </Reveal>
            <Reveal index={1}>
              <Text style={styles.netLine} accessibilityLabel={`Neto del mes ${formatAmount(net, code)}`}>
                Neto del mes{' '}
                <Text style={{ color: net < 0 ? colors.expense : colors.income }}>
                  {formatAmount(Math.abs(net), code, net < 0 ? '−' : '+')}
                </Text>
              </Text>
            </Reveal>
            <Reveal index={2} style={styles.grid}>
              <View style={styles.week} importantForAccessibility="no-hide-descendants">
                {WEEKDAYS.map((label, index) => (
                  <View key={index} style={styles.slot}>
                    <Text style={styles.weekday}>{label}</Text>
                  </View>
                ))}
              </View>
              {weeks.map((week, row) => (
                <View key={row} style={styles.week}>
                  {week.map((day, column) => {
                    if (day === null) return <View key={column} style={[styles.slot, styles.blank]} />;
                    const key = dayParam(year, month, day);
                    return (
                      <DayCell
                        key={column}
                        day={day}
                        period={byDay.get(day)}
                        today={key === todayKey}
                        future={key > todayKey}
                        onPress={() => openDay(key)}
                      />
                    );
                  })}
                </View>
              ))}
            </Reveal>
            <Text style={styles.hint}>Toca un día para ver sus operaciones.</Text>
          </>
        )}
      </RevealScrollView>
    </ScreenBackground>
  );
}

const styles = themedStyles(() => ({
  content: {
    paddingHorizontal: spacing.xl,
    gap: 15,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
  },
  totals: { flexDirection: 'row', gap: 21 },
  netLine: { ...typography.bodyMedium, fontSize: 13, color: colors.textSecondary, textAlign: 'center' },
  grid: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    padding: spacing.md,
    gap: 6,
  },
  week: { flexDirection: 'row', gap: 4 },
  weekday: { ...typography.labelLegend, textAlign: 'center', color: colors.textMuted },
  // Every column (weekday, day or empty slot) is the same bare box: Yoga adds padding and borders on top of a flex
  // share, so the day's padding and border live on the cell inside it, never on the column itself.
  slot: { flex: 1, flexBasis: 0, minWidth: 0 },
  blank: { height: 72 },
  cell: {
    height: 72,
    overflow: 'hidden',
    borderRadius: radius.sm,
    backgroundColor: colors.row,
    paddingHorizontal: 3,
    paddingVertical: 4,
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  today: { borderColor: colors.brand },
  future: { opacity: 0.4 },
  pressed: { opacity: 0.8 },
  day: { ...typography.labelLegend, color: colors.textSecondary },
  dayToday: { color: colors.brand },
  figure: { ...typography.labelLegend, fontSize: 10, lineHeight: 13, textAlign: 'right' },
  hint: { ...typography.bodyMedium, fontSize: 13, color: colors.textMuted, textAlign: 'center' },
  state: { paddingVertical: spacing.xxl, justifyContent: 'center', gap: spacing.lg },
  stateText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
}));
