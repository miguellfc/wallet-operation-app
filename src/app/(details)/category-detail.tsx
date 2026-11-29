import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StickyHeader } from '@/components/home/sticky-header';
import { OperationDayList } from '@/components/operations/operation-day-list';
import { BackHeader } from '@/components/settings/back-header';
import { Button } from '@/components/ui/button';
import { CategoryIcon } from '@/components/ui/category-icon';
import { AmountText } from '@/components/ui/count-up';
import { Grow } from '@/components/ui/grow';
import { ScreenBackground } from '@/components/ui/screen-background';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonDetails, SkeletonHero, SkeletonRows } from '@/components/ui/skeleton';
import { Stagger } from '@/components/ui/stagger';
import { useCategoryColor } from '@/features/categories/category-colors';
import { loadCategoryDetail } from '@/features/categories/category-detail-api';
import type { OperationKind } from '@/features/home/home-api';
import { useThemeName } from '@/features/theme/theme-store';
import { softColor } from '@/features/wallets/wallet-options';
import { ApiError } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { ReplayOnFocus } from '@/lib/motion';
import { useApiData } from '@/lib/use-api-data';
import { colors, fonts, layout, radius, spacing, themedStyles, typography } from '@/theme';

const DETAIL_REPLAY = { counts: false, charts: false };

const GLOWS = [
  { left: '20%', top: '14%' },
  { left: '80%', top: '30%' },
  { left: '30%', top: '62%' },
] as const;

const PAGE = 20;

const openOperation = (operationId: string) =>
  router.navigate({ pathname: '/operation-detail', params: { id: operationId, at: String(Date.now()) } } as Href);

const countLabel = (count: number) => `${count} ${count === 1 ? 'operación' : 'operaciones'}`;

function loadErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';
  return 'El servidor no pudo cargar esta categoría. Vuelve a intentarlo en un momento.';
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

export default function CategoryDetailScreen() {
  useThemeName();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string; type?: OperationKind; name?: string; at?: string }>();
  const id = params.id ?? '';
  const type: OperationKind = params.type === 'INCOME' ? 'INCOME' : 'EXPENSE';
  const [size, setSize] = useState(PAGE);
  const [opened, setOpened] = useState(params.at);
  const categoryColor = useCategoryColor();

  if (opened !== params.at) {
    setOpened(params.at);
    setSize(PAGE);
  }

  const load = useCallback(() => loadCategoryDetail(id, type, size), [id, type, size]);
  const { data, error: loadError, retry } = useApiData(load);
  const loadingMore = !!data && data.operations.length < size && data.hasMore;

  const income = type === 'INCOME';
  const fallback = income ? colors.income : colors.expense;
  const category = data?.summary?.category;
  const name = category?.name ?? params.name ?? 'Categoría';
  const color = category ? categoryColor(category, fallback) : fallback;
  const code = data?.currency.code ?? '';

  return (
    <ScreenBackground glows={[...GLOWS]}>
      <ReplayOnFocus value={DETAIL_REPLAY}>
        <StickyHeader />
        <RevealScrollView
          contentContainerStyle={[styles.content, { paddingTop: spacing.sm, paddingBottom: insets.bottom + spacing.xxl }]}>
          <Stagger>
            <BackHeader title="Categoría" />
            {!data ? (
              loadError ? (
                <View style={styles.state}>
                  <Text style={styles.stateText} accessibilityLiveRegion="polite">
                    {loadErrorMessage(loadError)}
                  </Text>
                  <Button label="Reintentar" onPress={retry} />
                </View>
              ) : (
                <Skeleton>
                  <SkeletonHero />
                  <SkeletonDetails rows={2} />
                  <SkeletonRows count={3} title />
                </Skeleton>
              )
            ) : (
              <>
                <View
                  style={styles.card}
                  accessible
                  accessibilityLabel={`${name}, ${income ? 'ingresos' : 'gastos'} ${formatNumber(data.summary?.total ?? 0)} ${code}`}>
                  <View style={styles.badge} importantForAccessibility="no-hide-descendants">
                    <Grow axis="pop" delay={180} once={`category-badge:${id}`}>
                      <View style={[styles.badgeCircle, { backgroundColor: softColor(color, 0.16) }]}>
                        <CategoryIcon name={category?.icon || name} color={color} size={26} />
                      </View>
                    </Grow>
                  </View>
                  <Text style={styles.name} numberOfLines={1}>
                    {name}
                  </Text>
                  <View style={styles.amountRow}>
                    <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
                      <AmountText
                        amount={{
                          value: data.summary?.total ?? 0,
                          format: value => formatNumber(value),
                          memory: `category-detail:${type}:${id}`,
                        }}
                      />
                    </Text>
                    <Text style={styles.code}>{code}</Text>
                  </View>
                </View>
                <View style={styles.details}>
                  <Text style={styles.sectionTitle} accessibilityRole="header">
                    Detalles
                  </Text>
                  <View style={styles.rows}>
                    <DetailRow label="Tipo" value={income ? 'Ingreso' : 'Gasto'} />
                    <DetailRow label="Operaciones" value={countLabel(data.summary?.count ?? 0)} />
                  </View>
                </View>
                <Text style={styles.listTitle} accessibilityRole="header">
                  Operaciones
                </Text>
                {data.operations.length === 0 ? (
                  <Text style={styles.stateText}>Esta categoría aún no tiene operaciones.</Text>
                ) : (
                  <>
                    <OperationDayList operations={data.operations} onPress={operation => openOperation(operation._id)} />
                    {data.hasMore && (
                      <Button label="Ver más" onPress={() => setSize(current => current + PAGE)} loading={loadingMore} />
                    )}
                  </>
                )}
              </>
            )}
          </Stagger>
        </RevealScrollView>
      </ReplayOnFocus>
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
  card: {
    minHeight: 161,
    borderRadius: 32,
    backgroundColor: colors.heroCard,
    paddingHorizontal: 23,
    paddingTop: 70,
    paddingBottom: 21,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  badge: { position: 'absolute', top: 19, right: 21, width: 50, height: 50 },
  badgeCircle: {
    width: 50,
    height: 50,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontFamily: fonts.semiBold, fontSize: 18, lineHeight: 24, color: colors.textPrimary, maxWidth: '70%' },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, marginTop: 4 },
  amount: { ...typography.displayAmount, color: colors.textPrimary, flexShrink: 1 },
  code: { fontFamily: fonts.light, fontSize: 14, color: colors.textPrimary },
  details: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.xxl,
    gap: spacing.lg,
  },
  sectionTitle: { ...typography.bodyMedium, fontFamily: typography.titleSection.fontFamily, fontSize: 16, color: colors.textPrimary },
  rows: { gap: spacing.lg },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  detailLabel: { ...typography.labelOverline, width: 120, maxWidth: '45%', flexShrink: 0, color: colors.textSecondary },
  detailValue: { ...typography.bodyMedium, fontSize: 13, flex: 1, textAlign: 'right', color: colors.textPrimary },
  listTitle: {
    ...typography.bodyMedium,
    fontFamily: typography.titleSection.fontFamily,
    fontSize: 16,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  state: { paddingVertical: spacing.xxl, justifyContent: 'center', gap: spacing.lg },
  stateText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
}));
