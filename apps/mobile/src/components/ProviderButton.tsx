/** A sign-in or link button in the provider's own colours with its mark; every place that names a provider uses it. */
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Provider } from '../lib/account-link.logic';
import { tapFeedback } from '../lib/tap';
import { PROVIDER_COLORS, PROVIDER_MARKS } from '../lib/provider-marks';

export const PROVIDER_BUTTON = { height: 50, radius: 14 } as const;

export function ProviderButton({
  provider,
  label,
  onPress,
  disabled,
  busy,
}: {
  provider: Provider;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const color = PROVIDER_COLORS[provider];
  const mark = PROVIDER_MARKS[provider];
  const off = !!disabled || !!busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: !!busy }}
      disabled={off}
      onPressIn={() => tapFeedback()}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        { backgroundColor: pressed ? color.pressed : color.face, borderColor: color.edge },
        disabled && !busy && { opacity: 0.5 },
      ]}
    >
      <View style={s.mark}>
        {busy ? (
          <ActivityIndicator color={color.text} />
        ) : (
          <Svg width={22} height={22} viewBox={mark.viewBox}>
            {mark.paths.map((p) => (
              <Path key={p.fill} fill={p.fill} d={p.d} />
            ))}
          </Svg>
        )}
      </View>
      <Text style={[s.label, { color: color.text }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {label}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  button: {
    minHeight: PROVIDER_BUTTON.height,
    borderRadius: PROVIDER_BUTTON.radius,
    borderWidth: 1,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 52,
  },
  // the mark keeps one column, so it lines up down a stack of buttons
  mark: {
    position: 'absolute',
    left: 18,
    top: 0,
    bottom: 0,
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontSize: 17, fontWeight: '600' },
});
