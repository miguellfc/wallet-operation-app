import type { PropsWithChildren, ReactNode } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonRows } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { colors, layout, spacing, themedStyles, typography } from '@/theme';

type TabScrollProps = PropsWithChildren<{
  header?: ReactNode;
  skeleton?: ReactNode;
  loading: boolean;
  error: unknown;
  empty?: string;
  refreshing: boolean;
  onRefresh: () => void;
  onRetry: () => void;
}>;

function loadErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';
  return 'El servidor no pudo cargar estos datos. Vuelve a intentarlo en un momento.';
}

/** The message of a list with nothing in it, shown under the list's summary card, which stays. */
export function ListEmpty({ children }: { children: string }) {
  return <Text style={[styles.stateText, styles.listEmpty]}>{children}</Text>;
}

export function TabScroll({ header, skeleton, loading, error, empty, refreshing, onRefresh, onRetry, children }: TabScrollProps) {
  const insets = useSafeAreaInsets();
  let body = children;
  if (error && loading) {
    body = (
      <View style={styles.state}>
        <Text style={styles.stateText} accessibilityLiveRegion="polite">
          {loadErrorMessage(error)}
        </Text>
        <Button label="Reintentar" onPress={onRetry} />
      </View>
    );
  } else if (loading) {
    body = <Skeleton>{skeleton ?? <SkeletonRows count={5} />}</Skeleton>;
  } else if (empty) {
    body = <Text style={[styles.stateText, styles.empty]}>{empty}</Text>;
  }

  return (
    <RevealScrollView
      contentContainerStyle={[styles.content, { paddingTop: header ? insets.top + 18 : spacing.xl }]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={colors.brand}
          colors={[colors.brand]}
          progressBackgroundColor={colors.bgApp}
        />
      }>
      {header}
      {body}
    </RevealScrollView>
  );
}

const styles = themedStyles(() => ({
  content: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
  },
  state: { paddingVertical: spacing.xxl, gap: spacing.lg },
  stateText: { ...typography.bodyMedium, color: colors.textSecondary, textAlign: 'center' },
  empty: { paddingVertical: spacing.xxl },
  listEmpty: { paddingVertical: spacing.xl },
}));
