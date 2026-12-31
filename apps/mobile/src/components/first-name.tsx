/**
 * 取名字 (Owner request 2026-12-30): asked once on the lobby after the first sign-in, before any other welcome window.
 * It uses the player's free nickname change; the server checks the name and the allowance again. Skipping keeps the
 * made-up name and the free change, and the pencil on the player page stays the way to change it later.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { api, ApiError, errorText, newKey } from '../lib/api';
import { changesLeftText, hasMadeUpName } from '../lib/first-name.logic';
import { localNameProblem, parseRenameQuote, shouldRetryRenameIntent } from '../lib/rename.logic';
import type { Me } from '../lib/types';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font, radius, space } from '../theme';
import { CorgiArt } from './campus';
import { Dialog } from './game';
import { Banner, Body, Button } from './ui';

export function FirstNamePrompt({
  me,
  allowed,
  onSettled,
}: {
  me: Me;
  allowed: boolean;
  /** nothing to ask, or the question is answered: the other windows may open now */
  onSettled: () => void;
}) {
  const qc = useQueryClient();
  const storageKey = `quizman:name-asked:${me.userId}`;
  const [step, setStep] = useState<'checking' | 'ask' | 'done'>(hasMadeUpName(me) ? 'checking' : 'done');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const attempt = useRef<{ name: string; key: string } | null>(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;

  useEffect(() => {
    if (step !== 'checking') return;
    let live = true;
    void AsyncStorage.getItem(storageKey).then(
      (seen) => live && setStep(seen === null ? 'ask' : 'done'),
      () => live && setStep('done'),
    );
    return () => {
      live = false;
    };
  }, [step, storageKey]);
  const quote = useQuery({
    queryKey: ['rename-quote', me.userId, 'first'],
    queryFn: async () => parseRenameQuote(await api<unknown>('/v1/me/nickname/quote')),
    enabled: step === 'ask',
    staleTime: Infinity,
    gcTime: 0,
  });
  const q = quote.data;
  // no free change or no answer: never hold up the lobby for it
  const pointless = step === 'ask' && (quote.isError || (quote.isSuccess && !q?.free));
  useEffect(() => {
    if (pointless) setStep('done');
  }, [pointless]);
  useEffect(() => {
    if (step !== 'done') return;
    // a native dialog has to be gone before the next one opens
    const timer = setTimeout(() => settled.current(), 400);
    return () => clearTimeout(timer);
  }, [step]);

  const finish = () => {
    void AsyncStorage.setItem(storageKey, '1').catch(() => undefined);
    setStep('done');
  };
  const save = async () => {
    if (busy || !q) return;
    const problem = localNameProblem(name, me.nickname, q);
    if (problem) return setErr(problem);
    // the same name keeps its key, so a lost answer never uses two changes
    if (attempt.current?.name !== name) attempt.current = { name, key: newKey() };
    setBusy(true);
    setErr(null);
    try {
      const { nickname } = await api<{ nickname: string }>('/v1/me/nickname', {
        method: 'POST',
        body: { nickname: name },
        idempotencyKey: attempt.current.key,
      });
      const active = useSession.getState();
      if (active.me?.userId === me.userId) active.setMe({ ...active.me, nickname, nicknameFreeChange: false });
      qc.setQueryData<Me>(['me'], (v) => (v?.userId === me.userId ? { ...v, nickname, nicknameFreeChange: false } : v));
      void qc.invalidateQueries({ queryKey: ['me'], exact: true });
      finish();
    } catch (e) {
      const api = e instanceof ApiError ? e : undefined;
      if (!shouldRetryRenameIntent(api?.code, api?.status)) attempt.current = null;
      setErr(api?.code === 'VALIDATION_FAILED' ? '這個名字不能用，換一個試試。' : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      visible={allowed && step === 'ask' && !!q?.free}
      title="你想叫什麼名字？"
      onClose={busy ? undefined : finish}
    >
      <CorgiArt pose="tutorialWelcome" size={132} style={{ alignSelf: 'center' }} />
      {err ? <Banner kind="error" text={err} /> : null}
      <TextInput
        value={name}
        onChangeText={(t) => {
          setName(t);
          setErr(null);
        }}
        placeholder={me.nickname}
        placeholderTextColor="#8FA6E8"
        maxLength={(q?.nicknameMax ?? 16) + 4}
        accessibilityLabel="你的名字"
        autoCorrect={false}
        editable={!busy}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        style={s.input}
      />
      <Body muted small style={{ textAlign: 'center' }}>
        {`${q?.nicknameMin ?? 2} 到 ${q?.nicknameMax ?? 16} 個字，對戰時大家都看得到。${changesLeftText(q?.freeLeft ?? 1)}`}
      </Body>
      <Button label="就叫這個" busy={busy} disabled={!name.trim()} onPress={() => void save()} />
      <Button label="以後再取" kind="quiet" disabled={busy} onPress={finish} />
    </Dialog>
  );
}

const s = StyleSheet.create({
  input: {
    minHeight: 58,
    borderRadius: radius.md,
    borderBottomWidth: 4,
    borderBottomColor: '#4A78EC',
    backgroundColor: '#0B1B5E',
    paddingHorizontal: space.md,
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: font.title,
    textAlign: 'center',
  },
});
