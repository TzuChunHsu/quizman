import { type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { useFont } from '../state/text-scale';
import { colors, font, radius, space } from '../theme';

/**
 * Page container. Safe-area edges default to the bottom only, because stack screens have a header. Tab screens pass
 * `edges={[]}` (header and tab bar own the insets); headerless screens such as welcome pass top and bottom.
 */
export function Screen({
  children,
  scroll = true,
  edges = ['bottom'],
}: {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
}) {
  return (
    <SafeAreaView style={styles.screen} edges={edges}>
      {scroll ? (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const f = useFont(font.title);
  return (
    <Text style={[styles.title, f]} accessibilityRole="header">
      {children}
    </Text>
  );
}

export function Body({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: object }) {
  const f = useFont(font.body, 24);
  return <Text style={[styles.body, f, muted && { color: colors.inkMuted }, style]}>{children}</Text>;
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
  busy,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  busy?: boolean;
  accessibilityHint?: string;
}) {
  const bg = kind === 'primary' ? colors.ink : kind === 'danger' ? colors.red : 'transparent';
  const fg = kind === 'secondary' ? colors.ink : colors.white;
  const f = useFont(font.body);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: colors.ink, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 },
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, f, { color: fg }]}>{label}</Text>}
    </Pressable>
  );
}

export function Card({
  children,
  style,
  onPress,
  label,
}: {
  children: ReactNode;
  style?: ViewStyle;
  onPress?: () => void;
  label?: string;
}) {
  if (onPress)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => [styles.card, style, pressed && { opacity: 0.85 }]}
      >
        {children}
      </Pressable>
    );
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Banner({ text, kind = 'info' }: { text: string; kind?: 'info' | 'error' | 'success' }) {
  const c = kind === 'error' ? colors.red : kind === 'success' ? colors.green : colors.blue;
  return (
    <View style={[styles.banner, { borderColor: c }]} accessibilityLiveRegion="polite">
      <Text style={{ color: c, fontSize: font.body }}>{text}</Text>
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space.sm }, style]}>{children}</View>;
}

/** Red-ink grading stamp; text always accompanies the colour. */
export function Stamp({ ok, label }: { ok: boolean; label?: string }) {
  return (
    <View
      style={[styles.stamp, { borderColor: ok ? colors.green : colors.red }]}
      accessibilityLabel={label ?? (ok ? '答對' : '答錯')}
    >
      <Text style={{ color: ok ? colors.green : colors.red, fontWeight: '800', fontSize: font.title }}>
        {ok ? '◯ 正確' : '✕ 錯誤'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: space.lg, gap: space.md },
  title: { fontSize: font.title, fontWeight: '800', color: colors.ink },
  body: { fontSize: font.body, color: colors.ink, lineHeight: 24 },
  button: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  buttonText: { fontSize: font.body, fontWeight: '700' },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.rule,
    gap: space.sm,
  },
  banner: { borderWidth: 2, borderRadius: radius.md, padding: space.md, backgroundColor: colors.white },
  stamp: {
    borderWidth: 3,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    alignSelf: 'center',
    transform: [{ rotate: '-6deg' }],
  },
});
