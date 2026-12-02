import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Pressable, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { textOn } from '@/lib/color';
import { colors, radius, themedStyles, typography } from '@/theme';

const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);

const TRACK_PADDING = 4;

const SEGMENT_PADDING = 4;

type Option<T extends string> = { value: T; label: string; shortLabel?: string };

type SegmentedControlProps<T extends string> = {
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  activeColor: string;
  compact?: boolean;
  fit?: boolean;
};

type Layout = { x: number; width: number };

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  activeColor,
  compact = false,
  fit = false,
}: SegmentedControlProps<T>) {
  const reduced = useReducedMotion();
  const [layouts, setLayouts] = useState<Record<string, Layout>>({});
  const [trackWidth, setTrackWidth] = useState(0);
  const [labelWidths, setLabelWidths] = useState<Record<string, number>>({});
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const placed = useSharedValue(false);
  const active = layouts[value];

  useEffect(() => {
    if (!active) return;
    if (!placed.get() || reduced) {
      x.set(active.x);
      width.set(active.width);
      placed.set(true);
      return;
    }
    x.set(withTiming(active.x, { duration: 250, easing: EASE_IN_OUT }));
    width.set(withTiming(active.width, { duration: 250, easing: EASE_IN_OUT }));
  }, [active, reduced, x, width, placed]);

  const pillStyle = useAnimatedStyle(() => ({
    opacity: placed.get() ? 1 : 0,
    width: width.get(),
    transform: [{ translateX: x.get() }],
  }));

  const measure = (key: string) => (event: LayoutChangeEvent) => {
    const { x: left, width: size } = event.nativeEvent.layout;
    setLayouts(current =>
      current[key]?.x === left && current[key]?.width === size ? current : { ...current, [key]: { x: left, width: size } },
    );
  };

  const measureTrack = (event: LayoutChangeEvent) => {
    const size = event.nativeEvent.layout.width;
    setTrackWidth(current => (current === size ? current : size));
  };

  const measureLabel = (key: string) => (event: LayoutChangeEvent) => {
    const size = event.nativeEvent.layout.width;
    setLabelWidths(current => (current[key] === size ? current : { ...current, [key]: size }));
  };

  const measured = trackWidth > 0 && options.every(option => labelWidths[option.value] !== undefined);
  const needed = options.reduce((sum, option) => sum + (labelWidths[option.value] ?? 0) + SEGMENT_PADDING * 2, 0);
  const short = fit && measured && needed > trackWidth - TRACK_PADDING * 2;

  const select = (next: T) => {
    if (next === value) return;
    Haptics.selectionAsync().catch(() => null);
    onChange(next);
  };

  return (
    <View style={styles.track} accessibilityRole="tablist" onLayout={fit ? measureTrack : undefined}>
      <Animated.View pointerEvents="none" style={[styles.pill, { backgroundColor: activeColor }, pillStyle]} />
      {fit &&
        options.map(option => (
          <Text
            key={`measure-${option.value}`}
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            onLayout={measureLabel(option.value)}
            style={[styles.label, compact && styles.labelCompact, styles.measure]}
            numberOfLines={1}>
            {option.label}
          </Text>
        ))}
      {options.map(option => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={fit ? option.label : undefined}
            accessibilityState={{ selected }}
            onLayout={measure(option.value)}
            onPress={() => select(option.value)}
            style={[fit ? styles.segmentFit : styles.segment, selected && !active && { backgroundColor: activeColor }]}>
            <Text style={[styles.label, compact && styles.labelCompact, selected && { color: textOn(activeColor) }]} numberOfLines={1}>
              {short ? (option.shortLabel ?? option.label) : option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = themedStyles(() => {
  const segment = {
    minHeight: 34,
    paddingVertical: 4,
    paddingHorizontal: SEGMENT_PADDING,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  } as const;
  return {
    track: {
      minHeight: 42,
      borderRadius: radius.full,
      backgroundColor: colors.segment,
      padding: TRACK_PADDING,
      flexDirection: 'row',
    },
    pill: { position: 'absolute', top: 4, bottom: 4, left: 0, borderRadius: radius.full },
    segment: { flex: 1, ...segment },
    segmentFit: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', ...segment },
    label: { ...typography.segmentLabel, color: colors.textSecondary },
    labelCompact: { fontSize: 13, letterSpacing: 0.3 },
    measure: { position: 'absolute', top: 0, left: 0, opacity: 0 },
  };
});
