import { createContext, useContext, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { stageChrome as ink } from '../lib/stage-chrome';

const ActionRow = createContext(false);

export function ResultAction({
  label,
  onPress,
  primary = false,
  busy = false,
  detail,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
  detail?: ReactNode;
  accessibilityHint?: string;
}) {
  const inRow = useContext(ActionRow);
  const foreground = primary ? '#1B2635' : ink.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [s.action, inRow && s.rowAction, primary && s.primary, pressed && s.pressed]}
    >
      {busy ? <ActivityIndicator color={foreground} size="small" /> : null}
      <Text style={[s.label, { color: foreground }, detail ? s.detailLabel : null]}>{label}</Text>
      {detail}
    </Pressable>
  );
}

export function ResultActionDeck({ children }: { children: ReactNode }) {
  return <View style={s.deck}>{children}</View>;
}

export function ResultActionRow({ children }: { children: ReactNode }) {
  return (
    <ActionRow.Provider value={true}>
      <View style={s.row}>{children}</View>
    </ActionRow.Provider>
  );
}

const s = StyleSheet.create({
  deck: { gap: 7, backgroundColor: ink.shell, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: ink.seam },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  action: {
    flexGrow: 0,
    flexShrink: 0,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 6,
    paddingHorizontal: 7,
    backgroundColor: ink.panel,
    borderColor: ink.seam,
    borderWidth: 1,
    borderBottomWidth: 3,
    borderRadius: 8,
  },
  rowAction: { flexGrow: 1, minWidth: 104 },
  primary: { backgroundColor: '#E5C891', borderColor: '#A58452', borderBottomWidth: 2, minHeight: 52 },
  pressed: { transform: [{ translateY: 2 }], opacity: 0.86 },
  label: { minWidth: 0, flexShrink: 1, textAlign: 'center', fontSize: 15, lineHeight: 21, fontWeight: '800' },
  detailLabel: { flex: 1, textAlign: 'left' },
});
