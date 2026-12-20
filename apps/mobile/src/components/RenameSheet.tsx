/**
 * Rename sheet (V7 §9): opens from the pencil beside the nickname. It asks the server what this change costs first, so
 * the first change reads as free and later ones show the price, the balance before and after, and a way to buy 汪鑽
 * when there is not enough. Paying sends back exactly the price shown; the server refuses anything else.
 * No rename tickets exist anywhere.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, api, errorText, newKey, serverClock } from '../lib/api';
import {
  currencyName,
  localNameProblem,
  parseRenameQuote,
  renameRequest,
  renameState,
  shouldRetryRenameIntent,
} from '../lib/rename.logic';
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
  const [retrying, setRetrying] = useState(false);
  const [clockRevision, advanceClock] = useState(0);
  // Hold both key and immutable body across uncertain responses, even if the quote later refreshes.
  const intent = useRef<{ key: string; userId: string; body: ReturnType<typeof renameRequest> } | null>(null);
  const inFlight = useRef(false);
  const userId = me?.userId;
  const quote = useQuery({
    queryKey: ['rename-quote', me?.userId],
    queryFn: async () => {
      const value = parseRenameQuote(await api<unknown>('/v1/me/nickname/quote'));
      if (!value) throw new Error('無法確認改名費用，請重新載入。');
      return value;
    },
    enabled: visible && !!userId,
    staleTime: 0,
    gcTime: 0,
  });
  useEffect(() => {
    if (visible) {
      setName(me?.nickname ?? '');
      setErr(null);
      if (intent.current?.userId !== userId) intent.current = null;
      setRetrying(!!intent.current);
    }
  }, [visible, me?.nickname, userId]);
  const q = quote.isFetching || quote.isError ? null : (quote.data ?? null);
  useEffect(() => {
    if (!q) return;
    const current = serverClock.now();
    const nextBoundary = [Date.parse(q.expiresAt), q.cooldownUntil ? Date.parse(q.cooldownUntil) : NaN]
      .filter((boundary) => Number.isFinite(boundary) && boundary > current)
      .sort((a, b) => a - b)[0];
    if (nextBoundary === undefined) return;
    const timer = setTimeout(
      () => advanceClock((revision) => revision + 1),
      Math.min(nextBoundary - current + 20, 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [q, clockRevision]);
  const state = q ? renameState(q, serverClock.now()) : null;
  const problem = q ? localNameProblem(name, me?.nickname, q) : null;

  const submit = async () => {
    if (inFlight.current || !userId) return;
    let request = intent.current;
    if (request?.userId !== userId) request = null;
    if (!request) {
      if (!q) return;
      const currentState = renameState(q, serverClock.now());
      if (currentState.kind === 'expired') return void quote.refetch();
      if (currentState.kind === 'cooldown' || currentState.kind === 'unavailable') return onClose();
      if (currentState.kind === 'link') return (onClose(), router.push('/settings'));
      if (currentState.kind === 'short') return (onClose(), q.currency === 'gems' ? router.push('/store') : undefined);
      if (problem) return setErr(problem);
      request = { key: newKey(), userId, body: renameRequest(name, q) };
      intent.current = request;
    }
    inFlight.current = true;
    setBusy(true);
    setErr(null);
    try {
      const { nickname } = await api<{ nickname: string }>('/v1/me/nickname', {
        method: 'POST',
        body: request.body,
        idempotencyKey: request.key,
      });
      intent.current = null;
      setRetrying(false);
      const active = useSession.getState().me;
      if (active && active.userId === request.userId) {
        setMe({ ...active, nickname });
        qc.setQueryData<Me>(['me'], (v) => (v?.userId === active.userId ? { ...v, nickname } : v));
        void qc.invalidateQueries({ queryKey: ['me'], exact: true });
        onClose();
      }
    } catch (e) {
      // A definitive rejection needs a fresh quote and consent; a lost response needs the identical replay.
      if (
        shouldRetryRenameIntent(
          e instanceof ApiError ? e.code : undefined,
          e instanceof ApiError ? e.status : undefined,
        )
      ) {
        setRetrying(true);
        setErr('暫時無法確認改名結果。重試同一筆不會再扣一次。');
      } else {
        intent.current = null;
        setRetrying(false);
        setErr(errorText(e));
        void quote.refetch();
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const close = () => {
    if (!inFlight.current) onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title="修改暱稱">
      <View style={styles.body}>
        {err ? <Banner kind="error" text={err} /> : null}
        {!retrying && (state?.kind === 'free' || state?.kind === 'paid') && (
          <TextInput
            value={name}
            onChangeText={(t) => (setName(t), setErr(null))}
            maxLength={q?.nicknameMax ? q.nicknameMax + 4 : 20}
            accessibilityLabel="新暱稱"
            autoCorrect={false}
            autoFocus
            editable={!busy}
            style={styles.input}
          />
        )}
        {problem && name !== me?.nickname ? <Text style={styles.hint}>{problem}</Text> : null}
        {quote.isFetching ? <Text style={styles.hint}>正在確認改名費用…</Text> : null}
        {quote.isError && !retrying ? (
          <>
            <Text style={styles.hint}>{errorText(quote.error)}</Text>
            <Button label="重新整理" onPress={() => void quote.refetch()} />
          </>
        ) : null}
        {retrying ? (
          <Button label="重試同一筆改名" busy={busy} onPress={() => void submit()} />
        ) : q && state ? (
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
        <Button label="取消" kind="quiet" disabled={busy} onPress={close} />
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
