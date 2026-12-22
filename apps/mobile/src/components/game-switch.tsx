/** The game's own on/off switch, the same on iOS, Android and web: a gold key that slides under the word 開 or 關. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { cue } from '../lib/feedback';
import { DISPLAY_FONT } from '../theme';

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
      style={[s.track, value && s.trackOn, disabled && { opacity: 0.5 }]}
    >
      {value ? <Text style={[s.word, { color: '#5A3300' }]}>開</Text> : null}
      <View style={[s.key, value && s.keyOn]} />
      {value ? null : <Text style={[s.word, { color: '#A9B8CE' }]}>關</Text>}
    </Pressable>
  );
}

const s = StyleSheet.create({
  track: {
    width: 66,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 4,
    borderRadius: 17,
    backgroundColor: '#0A1322',
    borderWidth: 1.5,
    borderColor: '#48628C',
  },
  trackOn: { backgroundColor: '#FFC93C', borderColor: '#FFE9A8' },
  key: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#7F93B5' },
  keyOn: { backgroundColor: '#FFFFFF' },
  word: { fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 20, paddingHorizontal: 7 },
});
