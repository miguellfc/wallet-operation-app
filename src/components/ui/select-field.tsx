import { Image } from 'expo-image';
import { Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/pressable-scale';
import { colors, radius, spacing, themedStyles, typography } from '@/theme';

type SelectFieldProps = {
  label: string;
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  hideLabel?: boolean;
  onPress: () => void;
};

export function SelectField({
  label,
  value,
  placeholder,
  disabled = false,
  hideLabel = false,
  onPress,
}: SelectFieldProps) {
  return (
    <View style={styles.container}>
      {!hideLabel && <Text style={styles.label}>{label}</Text>}
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: value ?? placeholder }}
        accessibilityState={disabled ? { disabled } : undefined}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [styles.field, pressed && styles.pressed, disabled && styles.disabled]}>
        <Text style={[styles.value, !value && styles.placeholder]} numberOfLines={1}>
          {value ?? placeholder}
        </Text>
        {!disabled && (
          <Image contentFit="contain" source={require('@/assets/icons/chevron-down.svg')} tintColor={colors.brand} style={styles.chevron} />
        )}
      </PressableScale>
    </View>
  );
}

const styles = themedStyles(() => ({
  container: { gap: 10 },
  label: { ...typography.labelOverline, color: colors.textSecondary },
  field: {
    minHeight: 50,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.input,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.5 },
  value: { ...typography.bodyMedium, flex: 1, color: colors.textPrimary },
  placeholder: { color: colors.textMuted },
  chevron: { width: 11.5, height: 5.5, marginRight: 4 },
}));
