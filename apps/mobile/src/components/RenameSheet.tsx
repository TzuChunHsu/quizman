/**
 * Rename sheet (V7 §9): opens from the pencil beside the nickname. It asks the server what this change costs first, so
 * the first change reads as free and later ones show the price, the balance before and after, and a way to buy 汪鑽
 * when there is not enough. Paying sends back exactly the price shown; the server refuses anything else.
 * No rename tickets exist anywhere.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { api, errorText, newKey } from '../lib/api';
import { currencyName, localNameProblem, parseRenameQuote, renameRequest, renameState } from '../lib/rename.logic';
import type { Me } from '../lib/types';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font, makeThemedStyles, radius, space } from '../theme';
import { CostLine, Sheet } from './game';
import { Banner, Button } from './ui';

export function RenameSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const styles = useStyles();
  const router = useRouter();
  const qc = useQueryClient();
  const { me, setMe } = useSession();
  const [name, setName] = useState(me?.nickname ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // one key per opened sheet: a double tap or a network retry charges once
  const [key, setKey] = useState(newKey);
  const quote = useQuery({
    queryKey: ['rename-quote', me?.userId],
    queryFn: async () => parseRenameQuote(await api<unknown>('/v1/me/nickname/quote')),
    enabled: visible,
    staleTime: 0,
    gcTime: 0,
  });
  useEffect(() => {
    if (visible) {
      setName(me?.nickname ?? '');
      setErr(null);
      setKey(newKey());
    }
  }, [visible, me?.nickname]);
  const q = quote.isFetching || quote.isError ? null : (quote.data ?? null);
  const state = useMemo(() => (q ? renameState(q, Date.now()) : null), [q]);
  const problem = q ? localNameProblem(name, me?.nickname, q) : null;

  const submit = async () => {
    if (!q || !state) return;
    if (state.kind === 'cooldown' || state.kind === 'unavailable') return onClose();
    if (state.kind === 'link') return (onClose(), router.push('/settings'));
    if (state.kind === 'short') return (onClose(), q.currency === 'gems' ? router.push('/store') : undefined);
    if (problem) return setErr(problem);
    setBusy(true);
    setErr(null);
    try {
      const { nickname } = await api<{ nickname: string }>('/v1/me/nickname', {
        method: 'POST',
        body: renameRequest(name, q),
        idempotencyKey: key,
      });
      const active = useSession.getState().me;
      if (active && active.userId === me?.userId) {
        setMe({ ...active, nickname });
        qc.setQueryData<Me>(['me'], (v) => (v?.userId === active.userId ? { ...v, nickname } : v));
        void qc.invalidateQueries({ queryKey: ['me'], exact: true });
      }
      onClose();
    } catch (e) {
      setErr(errorText(e));
      // the price may have changed or the quote expired: show the current one, with a fresh key
      setKey(newKey());
      void quote.refetch();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="修改暱稱">
      <View style={styles.body}>
        {err ? <Banner kind="error" text={err} /> : null}
        {(!state || state.kind === 'free' || state.kind === 'paid') && (
          <TextInput
            value={name}
            onChangeText={(t) => (setName(t), setErr(null))}
            maxLength={q?.nicknameMax ? q.nicknameMax + 4 : 20}
            accessibilityLabel="新暱稱"
            autoCorrect={false}
            autoFocus
            style={styles.input}
          />
        )}
        {problem && name !== me?.nickname ? <Text style={styles.hint}>{problem}</Text> : null}
        {quote.isFetching ? <Text style={styles.hint}>正在確認改名費用…</Text> : null}
        {quote.isError ? <Text style={styles.hint}>{errorText(quote.error)}</Text> : null}
        {q && state ? (
          <>
            <Text style={styles.note} accessibilityLiveRegion="polite">
              {state.text}
            </Text>
            {state.kind === 'paid' || state.kind === 'short' ? (
              <CostLine kind={q.currency} label={currencyName(q.currency)} cost={q.price} />
            ) : null}
            <Button
              label={state.button}
              icon={state.kind === 'paid' || state.kind === 'free' ? 'check' : undefined}
              busy={busy}
              disabled={(state.kind === 'free' || state.kind === 'paid') && !!problem}
              onPress={() => void submit()}
            />
          </>
        ) : null}
        <Button label="取消" kind="quiet" onPress={onClose} />
      </View>
    </Sheet>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    body: { gap: space.md, marginTop: space.md },
    input: {
      fontFamily: DISPLAY_FONT,
      fontSize: font.title,
      color: palette.ink,
      backgroundColor: palette.plaster,
      borderRadius: radius.md,
      borderWidth: 2,
      borderColor: palette.navy,
      paddingHorizontal: space.md,
      minHeight: 56,
    },
    hint: { color: palette.inkSoft, fontSize: font.small },
    note: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
  }),
);
