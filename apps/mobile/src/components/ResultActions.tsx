import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { stageChrome as ink } from '../lib/stage-chrome';
import { Icon, type IconName } from './icons';

export function ResultAction({
  label,
  icon,
  onPress,
  primary = false,
  busy = false,
  detail,
  accessibilityHint,
}: {
  label: string;
  icon: IconName;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
  detail?: ReactNode;
  accessibilityHint?: string;
}) {
  const foreground = primary ? ink.shell : ink.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [s.action, primary && s.primary, pressed && s.pressed]}
    >
      <View style={[s.icon, primary && s.iconPrimary]}>
        {busy ? (
          <ActivityIndicator color={foreground} size="small" />
        ) : (
          <Icon name={icon} size={19} color={primary ? ink.shell : ink.gold} />
        )}
      </View>
      <Text style={[s.label, { color: foreground }]}>{label}</Text>
      {detail}
      {primary && <Icon name="chevron" size={18} color={ink.shell} />}
    </Pressable>
  );
}

export function ResultActionDeck({ children }: { children: ReactNode }) {
  return <View style={s.deck}>{children}</View>;
}

export function ResultActionRow({ children }: { children: ReactNode }) {
  return <View style={s.row}>{children}</View>;
}

const s = StyleSheet.create({
  deck: { gap: 7, backgroundColor: ink.shell, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: ink.seam },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  action: {
    flexGrow: 1,
    minWidth: 116,
    minHeight: 49,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 7,
    backgroundColor: ink.panel,
    borderColor: ink.seam,
    borderWidth: 1,
    borderBottomWidth: 3,
    borderRadius: 8,
  },
  primary: { backgroundColor: ink.gold, borderColor: '#B78034', borderBottomWidth: 5, minHeight: 56 },
  pressed: { transform: [{ translateY: 2 }], opacity: 0.86 },
  icon: {
    width: 29,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.panelInset,
    borderRadius: 5,
  },
  iconPrimary: { backgroundColor: '#EEB658' },
  label: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '900' },
});
