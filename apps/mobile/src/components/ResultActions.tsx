import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DISPLAY_FONT } from '../theme';
import { Button } from './ui';

const ActionRow = createContext(false);

/** What to do after a game: one gold key to go again, smaller blue keys side by side for everything else. */
export function ResultAction({
  label,
  onPress,
  primary = false,
  busy = false,
  disabled = false,
  detail,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
  disabled?: boolean;
  detail?: ReactNode;
  accessibilityHint?: string;
}) {
  const inRow = useContext(ActionRow);
  return (
    <Button
      label={label}
      onPress={onPress}
      kind={primary ? 'primary' : 'secondary'}
      compact={!primary}
      busy={busy}
      disabled={disabled}
      detail={detail}
      accessibilityHint={accessibilityHint}
      style={inRow ? s.rowAction : undefined}
    />
  );
}

/** Why another game is worth it, right over the key that starts it. */
export function OneMore({ text }: { text: string | null }) {
  return text ? <Text style={s.reason}>{text}</Text> : null;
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
  deck: { gap: 10 },
  reason: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 20, lineHeight: 28, textAlign: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 },
  rowAction: { flexGrow: 1, minWidth: 96 },
});
