/**
 * The one-row answer box of every typed question: the text field, the microphone and 送出. One row, so an open
 * keyboard leaves the picture as much room as possible.
 */
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { returnShouldSubmit } from '../lib/ime.logic';
import { DISPLAY_FONT } from '../theme';
import { Button } from './ui';
import { useVoiceMode, VoiceAnswerButton } from './VoiceAnswerButton';

export function AnswerBar({
  turn,
  disabled = false,
  placeholder,
  maxLength,
  canSend,
  onSend,
  onText,
  onSkip,
  notice,
  autoFocus = true,
  clearOnSend = false,
}: {
  /** changes with every question, turn or wrong answer: the box empties and is ready again */
  turn: string | number;
  disabled?: boolean;
  placeholder: string;
  maxLength: number;
  canSend(text: string): boolean;
  onSend(text: string): void;
  onText?(text: string): void;
  /** the question can be given up: saying 「pass」 or 「跳過」 does it */
  onSkip?(): void;
  notice?: string | null;
  autoFocus?: boolean;
  /** empty the box right away, for turns that go on after an answer (逛三園) */
  clearOnSend?: boolean;
}) {
  const [text, setText] = useState('');
  const [voice, setVoice] = useState<string | null>(null);
  const changed = useRef(0);
  const speaking = useVoiceMode((v) => v.on);
  const live = useRef(onText);
  live.current = onText;
  const write = (value: string) => {
    changed.current = Date.now();
    setText(value);
    live.current?.(value);
  };
  useEffect(() => {
    setText('');
    setVoice(null);
    live.current?.('');
  }, [turn]);
  const ready = !disabled && canSend(text);
  const send = () => {
    if (!ready) return;
    onSend(text.trim());
    if (!clearOnSend) return;
    setText('');
    live.current?.('');
  };
  const note = voice ?? notice;
  return (
    <View>
      {note ? (
        <Text style={s.note} accessibilityLiveRegion="assertive" numberOfLines={2}>
          {note}
        </Text>
      ) : null}
      <View style={s.row}>
        <TextInput
          value={text}
          onChangeText={write}
          editable={!disabled}
          placeholder={speaking ? (onSkip ? '說答案或說跳過' : '直接說出答案') : placeholder}
          placeholderTextColor="#7E8FAD"
          maxLength={maxLength}
          autoFocus={autoFocus && !speaking}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="send"
          submitBehavior="submit"
          accessibilityLabel="你的答案"
          onFocus={() => useVoiceMode.getState().set(false)}
          onSubmitEditing={() => {
            if (returnShouldSubmit(text, changed.current, Date.now())) send();
          }}
          // a long answer gets smaller letters, so all of it stays in sight above the keyboard
          style={[s.input, Array.from(text).length > 7 && { fontSize: 16, paddingHorizontal: 10 }]}
        />
        <VoiceAnswerButton
          disabled={disabled}
          turn={turn}
          onText={(v) => write(Array.from(v).slice(0, maxLength).join(''))}
          onSkip={onSkip}
          onNotice={setVoice}
        />
        <Button label="送出" compact style={s.send} onPress={send} disabled={!ready} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    minWidth: 0,
    height: 52,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#8FB6F0',
    paddingHorizontal: 14,
    fontSize: 20,
    fontFamily: DISPLAY_FONT,
    color: '#14233D',
  },
  send: { alignSelf: 'center', minWidth: 78 },
  // over whatever is above the row, so a message never moves the box
  note: {
    position: 'absolute',
    bottom: '100%',
    marginBottom: 5,
    alignSelf: 'center',
    zIndex: 5,
    color: '#FFFFFF',
    backgroundColor: '#8E2C1B',
    borderRadius: 12,
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 5,
    fontWeight: '800',
    fontSize: 14,
    textAlign: 'center',
  },
});
