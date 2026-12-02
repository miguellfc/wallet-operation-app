import { BlurView } from 'expo-blur';
import type { ComponentRef, ReactNode, RefObject } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useThemeName } from '@/features/theme/theme-store';
import { colors, radius, themedStyles } from '@/theme';

type ChartTooltipProps = {
  /** The chart's `BlurTargetView`: Android only blurs what is inside it. */
  target: RefObject<ComponentRef<typeof View> | null>;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

/** The floating box of a chart, with the lines behind it blurred so they don't cut through the text. */
export function ChartTooltip({ target, style, children }: ChartTooltipProps) {
  const theme = useThemeName();
  return (
    <View style={[styles.tooltip, style]} pointerEvents="none">
      <BlurView
        blurTarget={target}
        blurMethod="dimezisBlurViewSdk31Plus"
        intensity={8}
        tint={theme}
        style={[StyleSheet.absoluteFill, styles.layer]}
      />
      {/* Its own layer: on Android the BlurView ignores its background colour and comes out light grey. */}
      <View style={[StyleSheet.absoluteFill, styles.layer, styles.tint]} />
      {children}
    </View>
  );
}

const styles = themedStyles(() => ({
  tooltip: {
    position: 'absolute',
    borderRadius: radius.sm,
    boxShadow: `0px 6px 20px 0px ${colors.shadowTooltip}`,
  },
  // The shadow stays on the outer view, since clipping the blur to the corners would also clip it.
  layer: { borderRadius: radius.sm, overflow: 'hidden' },
  tint: { backgroundColor: colors.tooltip },
}));
