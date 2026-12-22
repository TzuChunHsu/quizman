/**
 * 回報錯題 (Owner 2026-12-22): a player picks what kind of mistake it is and says in words what is wrong. Matches offer
 * it on every card of 復盤; solo runs keep a list of the questions seen. The Owner's page in the CMS decides, and the
 * first valid report of a question pays 汪鑽.
 */
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, errorText } from '../lib/api';
import type { PublicQuestion } from '../lib/types';
import { stageChrome as ink } from '../lib/stage-chrome';
import { DISPLAY_FONT } from '../theme';
import { Body, Button } from './ui';
import { Sheet } from './game';

type Seen = Pick<PublicQuestion, 'questionId' | 'questionIndex' | 'promptText'>;
export type ReportTarget = { questionId: string; questionIndex: number; promptText?: string | null };

const REASONS = [
  ['WRONG_ANSWER', '答案錯了', '例如：正確答案應該是哪一個，為什麼'],
  ['AMBIGUOUS', '題目有問題', '例如：不只一個答案、看不懂、有錯字'],
  ['OUTDATED', '資料過時', '例如：現在的紀錄是多少，從哪裡看到的'],
  ['OTHER', '其他', '哪裡不對，請寫下來'],
] as const;
export const REPORT_MIN = 5;

export function useReportQuestions(context: string, question: PublicQuestion | null) {
  const [seen, setSeen] = useState<Seen[]>([]);
  useEffect(() => setSeen([]), [context]);
  useEffect(() => {
    if (!question) return;
    const { questionId, questionIndex, promptText } = question;
    setSeen((s) =>
      s.some((x) => x.questionId === questionId) ? s : [...s, { questionId, questionIndex, promptText }],
    );
  }, [question]);
  return seen;
}

export function ReportSheet({
  target,
  context,
  onClose,
  onSent,
}: {
  target: ReportTarget | null;
  /** the match or run the question was seen in */
  context: string;
  onClose: () => void;
  onSent: (questionId: string) => void;
}) {
  const [reason, setReason] = useState<(typeof REASONS)[number][0]>('WRONG_ANSWER');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = target?.questionId;
  useEffect(() => {
    setNote('');
    setError('');
    setReason('WRONG_ANSWER');
  }, [id]);
  const ready = note.trim().length >= REPORT_MIN;
  const send = async () => {
    if (!id || busy || !ready) return;
    setBusy(true);
    setError('');
    try {
      await api('/v1/reports', {
        method: 'POST',
        body: { targetType: 'QUESTION', targetId: id, reason, note: note.trim(), contextId: context },
      });
      onSent(id);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      visible={!!target}
      title={target ? `回報第 ${target.questionIndex + 1} 題` : '回報題目'}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {target?.promptText ? (
        <Text numberOfLines={2} style={s.prompt}>
          {target.promptText}
        </Text>
      ) : null}
      <View style={s.reasons} accessibilityRole="radiogroup">
        {REASONS.map(([key, label]) => (
          <Pressable
            key={key}
            accessibilityRole="radio"
            accessibilityState={{ checked: reason === key }}
            disabled={busy}
            onPress={() => setReason(key)}
            style={[s.reason, reason === key && s.reasonOn]}
          >
            <Text style={[s.reasonText, reason === key && { color: '#3E2100' }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        accessibilityLabel="哪裡錯了"
        multiline
        editable={!busy}
        maxLength={500}
        placeholder={REASONS.find((r) => r[0] === reason)![2]}
        placeholderTextColor="#8093B3"
        value={note}
        onChangeText={setNote}
        style={s.input}
      />
      <Body small>查證屬實會寄信通知你。綁定帳號的玩家，如果是這題第一個回報的人，會收到汪鑽。</Body>
      {error ? <Body>{error}</Body> : null}
      <Button label={ready ? '送出回報' : '請寫下哪裡錯了'} busy={busy} disabled={!ready} onPress={() => void send()} />
    </Sheet>
  );
}

/** Solo runs: the questions of this run, then the same sheet. */
export function QuestionReport({ seen, context }: { seen: Seen[]; context: string }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Seen | null>(null);
  const [sent, setSent] = useState<string[]>([]);
  if (!seen.length) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        style={{ minHeight: 44, justifyContent: 'center' }}
        onPress={() => setOpen(true)}
      >
        <Text style={s.link}>{sent.length ? '已收到回報，再回報其他題' : '題目有問題？回報'}</Text>
      </Pressable>
      <Sheet visible={open} title="哪一題有問題？" onClose={() => setOpen(false)}>
        <ScrollView nestedScrollEnabled style={{ maxHeight: 340 }}>
          <View style={{ gap: 7 }}>
            {seen.map((q) => {
              const done = sent.includes(q.questionId);
              return (
                <Pressable
                  accessibilityRole="button"
                  disabled={done}
                  key={q.questionId}
                  onPress={() => {
                    setOpen(false);
                    setTarget(q);
                  }}
                  style={[s.row, done && { opacity: 0.5 }]}
                >
                  <Text numberOfLines={2} style={{ color: ink.ink, fontWeight: '700' }}>
                    第 {q.questionIndex + 1} 題　{done ? '已送出' : q.promptText || '圖片題'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </Sheet>
      <ReportSheet
        target={target}
        context={context}
        onClose={() => setTarget(null)}
        onSent={(id) => setSent((all) => [...all, id])}
      />
    </>
  );
}

const s = StyleSheet.create({
  prompt: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 24 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reason: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 15,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#5F7DAE',
    backgroundColor: '#1B2D4E',
  },
  reasonOn: { backgroundColor: '#FFC93C', borderColor: '#FFF1C2' },
  reasonText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15 },
  input: {
    minHeight: 104,
    padding: 13,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#4A6EB0',
    backgroundColor: '#0D182B',
    color: '#FFFFFF',
    fontSize: 16,
    lineHeight: 23,
    textAlignVertical: 'top',
  },
  link: { color: ink.soft, textAlign: 'center', fontSize: 13 },
  row: { padding: 12, borderRadius: 14, backgroundColor: ink.shell },
});
