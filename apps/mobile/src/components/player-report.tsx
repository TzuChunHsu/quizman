/**
 * 檢舉玩家: what a player did, in one tap, with room for a few words. It takes the place of the player's page inside the
 * same sheet, and ends by offering to never meet that player again.
 */
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { api, errorText } from '../lib/api';
import { stageChrome as ink } from '../lib/stage-chrome';
import { DISPLAY_FONT, font } from '../theme';
import { LeanChip } from './block';
import { Button } from './ui';

export const PLAYER_REPORT_REASONS = [
  { key: 'NAME', label: '暱稱不當', targetType: 'NICKNAME', reason: 'OFFENSIVE' },
  { key: 'HARASSMENT', label: '騷擾或洗表情', targetType: 'PLAYER_BEHAVIOR', reason: 'HARASSMENT' },
  { key: 'CHEATING', label: '作弊', targetType: 'PLAYER_BEHAVIOR', reason: 'CHEATING' },
  { key: 'OTHER', label: '其他', targetType: 'PLAYER_BEHAVIOR', reason: 'OTHER' },
] as const;

export function PlayerReport({
  userId,
  nickname,
  context,
  blocked,
  onBlock,
  onDone,
}: {
  userId: string;
  nickname: string;
  /** the match both were in, when there is one */
  context?: string;
  blocked: boolean;
  onBlock: () => Promise<boolean>;
  onDone: () => void;
}) {
  const [reason, setReason] = useState<(typeof PLAYER_REPORT_REASONS)[number] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const send = async () => {
    if (!reason || busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/v1/reports', {
        method: 'POST',
        body: {
          targetType: reason.targetType,
          targetId: userId,
          reason: reason.reason,
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(context ? { contextId: context } : {}),
        },
      });
      setSent(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (sent)
    return (
      <>
        <Text style={s.lead} accessibilityLiveRegion="polite">
          收到檢舉了
        </Text>
        <Text style={s.text}>我們會盡快查看，處理完會寄信到你的官方信箱。對方不會知道是誰檢舉的。</Text>
        {blocked ? (
          <Text style={s.text}>你已經封鎖 {nickname}。</Text>
        ) : (
          <Button label={`封鎖 ${nickname}`} kind="danger" onPress={() => void onBlock()} />
        )}
        <Button label="完成" onPress={onDone} />
      </>
    );
  return (
    <>
      <Text style={s.lead}>{nickname} 做了什麼？</Text>
      <View style={s.reasons} accessibilityRole="radiogroup" accessibilityLabel="檢舉原因">
        {PLAYER_REPORT_REASONS.map((r) => (
          <LeanChip
            key={r.key}
            label={r.label}
            selected={reason?.key === r.key}
            onPress={() => {
              if (!busy) setReason(r);
            }}
          />
        ))}
      </View>
      <TextInput
        accessibilityLabel="補充說明，選填"
        multiline
        editable={!busy}
        maxLength={300}
        placeholder="補充說明（選填）"
        placeholderTextColor="#B3C5FF"
        value={note}
        onChangeText={setNote}
        style={s.input}
      />
      {error ? (
        <Text style={s.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      <Button
        label={reason ? '送出檢舉' : '請先選一個原因'}
        busy={busy}
        disabled={!reason}
        onPress={() => void send()}
      />
      <Button label="返回" kind="quiet" onPress={onDone} />
    </>
  );
}

const s = StyleSheet.create({
  lead: { color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
  text: { color: ink.soft, fontFamily: DISPLAY_FONT, fontSize: font.body, lineHeight: 24, textAlign: 'center' },
  error: { color: '#FFD04F', fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  input: {
    fontFamily: DISPLAY_FONT,
    borderBottomWidth: 4,
    borderBottomColor: '#4A78EC',
    minHeight: 84,
    padding: 13,
    borderRadius: 8,
    backgroundColor: '#0B1B5E',
    color: '#FFFFFF',
    fontSize: 16,
    lineHeight: 23,
    textAlignVertical: 'top',
  },
});
