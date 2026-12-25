/** The game's own on/off switch, the same on iOS, Android and web: a gold key that slides under the word 開 or 關. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { cue } from '../lib/feedback';
import { DISPLAY_FONT } from '../theme';
import { LEAN } from './block';

export function GameSwitch({
  value,
  onValueChange,
  disabled,
  accessibilityLabel,
  accessibilityHint,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel: string;
  accessibilityHint?: string;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      disabled={disabled}
      hitSlop={8}
      onPress={() => {
        cue('equip');
        onValueChange(!value);
      }}
      style={[s.track, disabled && { opacity: 0.5 }]}
    >
      <View style={[StyleSheet.absoluteFill, LEAN, s.plate, value && s.plateOn]} />
      {value ? <Text style={[s.word, { color: '#4A2300' }]}>開</Text> : null}
      <View style={[s.key, LEAN]} />
      {value ? null : <Text style={[s.word, { color: '#DCE6FF' }]}>關</Text>}
    </Pressable>
  );
}

const s = StyleSheet.create({
  track: {
    width: 74,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    paddingBottom: 5,
  },
  plate: { borderRadius: 7, backgroundColor: '#0B1B5E', borderBottomWidth: 5, borderBottomColor: '#06103F' },
  plateOn: { backgroundColor: '#FFC93A', borderBottomColor: '#9C5600' },
  key: { width: 27, height: 26, borderRadius: 5, backgroundColor: '#FFFFFF' },
  word: { fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 24, paddingHorizontal: 6 },
});
