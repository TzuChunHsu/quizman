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
  const [confirming, setConfirming] = useState(false);
  const changed = useRef(0);
  const speaking = useVoiceMode((v) => v.on);
  const live = useRef(onText);
  live.current = onText;
  const write = (value: string) => {
    setConfirming(false);
    changed.current = Date.now();
    setText(value);
    live.current?.(value);
  };
  useEffect(() => {
    setText('');
    setVoice(null);
    setConfirming(false);
    live.current?.('');
  }, [turn]);
  const ready = !disabled && canSend(text);
  const send = () => {
    if (!ready) return;
    setConfirming(false);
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
          placeholderTextColor="#7C8DBE"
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
            else if (ready) setConfirming(true);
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
        <Button label={confirming ? '確認送出' : '送出'} compact style={s.send} onPress={send} disabled={!ready} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    minWidth: 0,
    height: 54,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 3,
    borderColor: '#FFD24A',
    borderBottomWidth: 6,
    borderBottomColor: '#9C5600',
    paddingHorizontal: 14,
    fontSize: 21,
    fontFamily: DISPLAY_FONT,
    color: '#13225E',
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
    backgroundColor: '#C4243A',
    borderRadius: 6,
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 5,
    fontFamily: DISPLAY_FONT,
    fontSize: 16,
    textAlign: 'center',
  },
});
