import { BlurTargetView } from 'expo-blur';
import { useId, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';

import { valuesKey } from '@/lib/motion';
import { smoothAreaPath, smoothPath, type ChartPoint } from '@/components/statistics/smooth-path';
import { ChartTooltip } from '@/components/ui/chart-tooltip';
import { FilterChips } from '@/components/ui/filter-chips';
import { Grow } from '@/components/ui/grow';
import { Skeleton, SkeletonBars } from '@/components/ui/skeleton';
import type { CashFlowData, CashFlowInterval, CashFlowPeriod } from '@/features/home/home-api';
import { formatAmount, periodLabel, periodTitle } from '@/lib/format';
import { colors, radius, spacing, themedStyles, typography } from '@/theme';

type Point = ChartPoint;

const CHART_HEIGHT = 211;
const TOP = 56;
const BOTTOM = CHART_HEIGHT - 10;
const SIDE = 11;
const TOOLTIP_WIDTH = 150;

const linePath = (points: Point[]) => smoothPath(points, TOP, BOTTOM);

const areaPath = (points: Point[]) => smoothAreaPath(points, TOP, BOTTOM, CHART_HEIGHT);

const INTERVALS: { value: CashFlowInterval; label: string }[] = [
  { value: 'DAY', label: 'Día' },
  { value: 'WEEK', label: 'Semana' },
  { value: 'MONTH', label: 'Mes' },
  { value: 'YEAR', label: 'Año' },
];

type CashFlowChartProps = {
  data: CashFlowData | undefined;
  interval: CashFlowInterval;
  currencyCode: string;
  onIntervalChange: (interval: CashFlowInterval) => void;
};

export function CashFlowChart({ data, interval, currencyCode, onIntervalChange }: CashFlowChartProps) {
  return (
    <View style={styles.card}>
      <Text style={styles.title}>Flujo Financiero</Text>
      <View style={styles.intervals}>
        <FilterChips options={INTERVALS} value={interval} onChange={onIntervalChange} />
      </View>
      <View style={styles.legend}>
        <LegendItem color={colors.income} label="Ingresos" />
        <LegendItem color={colors.expense} label="Gastos" />
      </View>
      {data ? (
        <Chart key={data.interval} data={data} currencyCode={currencyCode} />
      ) : (
        <Skeleton style={styles.loading}>
          <SkeletonBars height={CHART_HEIGHT} />
        </Skeleton>
      )}
    </View>
  );
}

type ChartProps = { data: CashFlowData; currencyCode: string };

function Chart({ data, currencyCode }: ChartProps) {
  const { periods, grouping } = data;
  const id = useId();
  // What the tooltip blurs behind it (Android only blurs the content of a BlurTargetView).
  const blurTarget = useRef<ComponentRef<typeof View>>(null);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const selected = picked ?? periods.length - 1;

  const max = Math.max(1, ...periods.flatMap(period => [period.income, period.expense]));
  const step = periods.length > 1 ? (width - SIDE * 2) / (periods.length - 1) : 0;
  const xAt = (index: number) => (periods.length > 1 ? SIDE + index * step : width / 2);
  const yAt = (value: number) => BOTTOM - (value / max) * (BOTTOM - TOP);
  const income = periods.map((period, index) => ({ x: xAt(index), y: yAt(period.income) }));
  const expense = periods.map((period, index) => ({ x: xAt(index), y: yAt(period.expense) }));

  const current = periods[selected];
  const markerX = xAt(selected);
  const tooltipTop = current ? Math.max(0, Math.min(yAt(current.income), yAt(current.expense)) - 56) : 0;
  const tooltipLeft = Math.min(Math.max(markerX - TOOLTIP_WIDTH / 2, 0), Math.max(width - TOOLTIP_WIDTH, 0));

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  return (
    <>
      <View style={styles.chart} onLayout={onLayout}>
        {width > 0 && periods.length > 0 && (
          <>
            <BlurTargetView ref={blurTarget} style={StyleSheet.absoluteFill}>
              <Grow key={`${data.interval}:${valuesKey(periods.flatMap(period => [period.income, period.expense]))}`}>
                <Svg width={width} height={CHART_HEIGHT}>
                  <Defs>
                    <LinearGradient id={`${id}-income`} x1={0} y1={0} x2={0} y2={1}>
                      <Stop offset={0} stopColor={colors.income} stopOpacity={0.25} />
                      <Stop offset={1} stopColor={colors.income} stopOpacity={0} />
                    </LinearGradient>
                    <LinearGradient id={`${id}-expense`} x1={0} y1={0} x2={0} y2={1}>
                      <Stop offset={0} stopColor={colors.expense} stopOpacity={0.35} />
                      <Stop offset={1} stopColor={colors.expense} stopOpacity={0} />
                    </LinearGradient>
                  </Defs>
                  <Path d={areaPath(expense)} fill={`url(#${id}-expense)`} />
                  <Path d={areaPath(income)} fill={`url(#${id}-income)`} />
                  <Path d={linePath(expense)} stroke={colors.expense} strokeWidth={3} fill="none" />
                  <Path d={linePath(income)} stroke={colors.income} strokeWidth={3} fill="none" />
                  <Line
                    x1={markerX}
                    x2={markerX}
                    y1={Math.min(income[selected].y, expense[selected].y)}
                    y2={CHART_HEIGHT}
                    stroke={colors.textMuted}
                    strokeDasharray="4 4"
                  />
                  <Marker point={expense[selected]} color={colors.expense} />
                  <Marker point={income[selected]} color={colors.income} />
                </Svg>
              </Grow>
            </BlurTargetView>
            {current && (
              <ChartTooltip target={blurTarget} style={[styles.tooltip, { top: tooltipTop, left: tooltipLeft }]}>
                <TooltipRow label="Ingreso:" value={formatAmount(current.income, currencyCode, '', true)} accent />
                <TooltipRow label="Gasto:" value={formatAmount(current.expense, currencyCode, '', true)} />
              </ChartTooltip>
            )}
            <View style={StyleSheet.absoluteFill}>
              <View style={styles.hitRow}>
                {periods.map((period, index) => (
                  <Pressable
                    key={period.period}
                    style={styles.hit}
                    accessibilityRole="button"
                    accessibilityLabel={`${periodTitle(period.period, grouping)}: ingresos ${formatAmount(period.income, currencyCode)}, gastos ${formatAmount(period.expense, currencyCode)}`}
                    onPress={() => setPicked(index)}
                  />
                ))}
              </View>
            </View>
          </>
        )}
      </View>
      <View style={styles.axis}>
        {width > 0 &&
          periods.map((period, index) => (
            <Text
              key={period.period}
              style={[styles.axisLabel, { left: Math.min(Math.max(xAt(index) - 16, 0), width - 32) }]}>
              {periodLabel(period.period, grouping)}
            </Text>
          ))}
      </View>
    </>
  );
}

function Marker({ point, color }: { point: Point; color: string }) {
  return <Circle cx={point.x} cy={point.y} r={8} fill={colors.bgApp} stroke={color} strokeWidth={3} />;
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendSwatch, { backgroundColor: color }]} />
      <Text style={styles.legendLabel}>{label}</Text>
    </View>
  );
}

function TooltipRow({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <View style={styles.tooltipRow}>
      <Text style={[styles.tooltipText, { color: accent ? colors.textAccent : colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.tooltipText, { color: accent ? colors.iconAccent : colors.textPrimary }]}>{value}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingTop: 22,
    paddingBottom: 21,
  },
  title: { ...typography.titleSection, color: colors.textPrimary },
  intervals: { marginTop: 12 },
  loading: { height: CHART_HEIGHT + 30, justifyContent: 'flex-end', paddingTop: spacing.lg },
  legend: { flexDirection: 'row', gap: spacing.lg, marginTop: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendSwatch: { width: 10, height: 10, borderRadius: 2 },
  legendLabel: { ...typography.labelLegend, color: colors.textSecondary },
  chart: { height: CHART_HEIGHT, marginTop: 4, marginHorizontal: 5 },
  hitRow: { flex: 1, flexDirection: 'row' },
  hit: { flex: 1 },
  tooltip: { width: TOOLTIP_WIDTH, paddingHorizontal: spacing.md, paddingVertical: 6, gap: 2 },
  tooltipRow: { flexDirection: 'row', justifyContent: 'space-between' },
  tooltipText: typography.labelLegend,
  axis: { minHeight: 14, marginTop: 13, marginHorizontal: 5 },
  axisLabel: { ...typography.labelAxis, position: 'absolute', width: 32, textAlign: 'center', color: colors.textMuted },
}));
