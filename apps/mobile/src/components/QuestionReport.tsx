import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, ScrollView } from 'react-native';
import { api, errorText } from '../lib/api';
import type { PublicQuestion } from '../lib/types';
import { stageChrome as ink } from '../lib/stage-chrome';
import { Body, Button } from './ui';
import { Sheet } from './game';

type Seen = Pick<PublicQuestion, 'questionId' | 'questionIndex' | 'promptText'>;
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
export function QuestionReport({ seen, context }: { seen: Seen[]; context: string }) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  const [id, select] = useState(''),
    [note, write] = useState(''),
    [error, fail] = useState('');
  const [sent, mark] = useState<string[]>([]);
  if (!seen.length) return null;
  const send = async () => {
    if (!id || busy || !note.trim() || sent.includes(id)) return;
    setBusy(true);
    fail('');
    try {
      await api('/v1/reports', {
        method: 'POST',
        body: { targetType: 'QUESTION', targetId: id, reason: 'OTHER', note: note.trim(), contextId: context },
      });
      mark((s) => [...s, id]);
      write('');
      select('');
      setOpen(false);
    } catch (e) {
      fail(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        style={{ minHeight: 44, justifyContent: 'center' }}
        onPress={() => setOpen(true)}
      >
        <Text style={{ color: ink.soft, textAlign: 'center', fontSize: 13 }}>
          {sent.length ? '已收到回報 · 回報其他題目' : '題目有問題？回報'}
        </Text>
      </Pressable>
      <Sheet
        visible={open}
        title="回報題目"
        onClose={() => {
          if (!busy) setOpen(false);
        }}
      >
        <Body small>請選擇題目並說明問題。綁定帳號後，經查證屬實且為首位有效回報者，將由官方信箱發送 15 汪鑽。</Body>
        <ScrollView nestedScrollEnabled style={{ maxHeight: 160 }} keyboardShouldPersistTaps="handled">
          {seen.map((q) => (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: id === q.questionId }}
              disabled={busy || sent.includes(q.questionId)}
              key={q.questionId}
              onPress={() => select(q.questionId)}
              style={{ padding: 12, borderRadius: 10, backgroundColor: q.questionId === id ? ink.selected : ink.shell }}
            >
              <Text numberOfLines={2} style={{ color: q.questionId === id ? ink.gold : ink.ink }}>
                {sent.includes(q.questionId) ? '已送出 · ' : ''}第 {q.questionIndex + 1} 題　{q.promptText || '圖片題'}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        <TextInput
          accessibilityLabel="問題說明"
          multiline
          editable={!busy}
          maxLength={500}
          placeholder="例如正解有誤、選項重複，請附上理由或來源"
          placeholderTextColor={ink.soft}
          value={note}
          onChangeText={write}
          style={{
            backgroundColor: ink.shell,
            color: ink.ink,
            padding: 12,
            minHeight: 88,
            borderRadius: 12,
            textAlignVertical: 'top',
          }}
        />
        {!!error && <Body>{error}</Body>}
        <Button label="送出回報" busy={busy} disabled={!id || !note.trim()} onPress={() => void send()} />
      </Sheet>
    </>
  );
}
