/**
 * Play credits (靈感): free slots that refill on the server's schedule, the reserve from exchanges or
 * compensation, the countdown to the next free one, and the exchange offers. Every number comes from
 * GET /v1/credits; an exchange is quoted first and confirmed with an idempotency key.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CorgiArt, EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../src/components/campus';
import { CostLine, Sheet } from '../src/components/game';
import { Icon, ResourceIcon } from '../src/components/icons';
import { Banner, Body, Button, Screen } from '../src/components/ui';
import { api, ApiError, errorText, newKey, serverClock } from '../src/lib/api';
import { PURCHASE_OUTCOME_UNKNOWN_TEXT, purchaseOutcomeUnknown } from '../src/lib/errors.logic';
import { inspirationState } from '../src/lib/inspiration.logic';
import { formatDuration } from '../src/lib/clock.logic';
import type { Credits } from '../src/lib/types';
import { pollInterval } from '../src/lib/settings.logic';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../src/theme';

/** a 1 s clock for the countdown; the numbers themselves still come from the server */
function useTick(active: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
}

export default function CreditsScreen() {
  const palette = usePalette();
  const styles = useStyles();
  const qc = useQueryClient();
  const d = useDisplay((x) => x.display);
  const names = d.resources.displayNames;
  const pc = names.play_credit;
  const me = useSession((x) => x.me);
  const lowData = useSession((x) => !!x.settings.lowDataMode);
  const q = useQuery({
    queryKey: ['credits'],
    queryFn: () => api<Credits>('/v1/credits'),
    refetchInterval: pollInterval(lowData, 30_000),
  });
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{
    quoteId: string;
    price: number;
    currency: 'coins' | 'gems';
    credits: number;
    remainingToday: number;
    key: string;
    /** the last confirm got no definite answer; confirming again reuses `key` */
    unsure?: boolean;
  } | null>(null);
  const c = q.data;
  useTick(!!c?.nextCreditAt);
  const { refetch } = q;
  const nextAt = c?.nextCreditAt;
  useEffect(() => {
    if (!nextAt) return;
    const until = Date.parse(nextAt) - serverClock.now();
    if (!Number.isFinite(until) || until < -1000) return;
    const timer = setTimeout(() => void refetch(), Math.min(2_147_483_647, Math.max(0, until) + 100));
    return () => clearTimeout(timer);
  }, [nextAt, refetch]);

  const quote = async (offerId: string) => {
    setBusy(offerId);
    setMsg(null);
    try {
      const r = await api<{
        quoteId: string;
        price: number;
        currency: 'coins' | 'gems';
        credits: number;
        remainingToday: number;
      }>('/v1/credits/exchange-quotes', { method: 'POST', body: { offerId } });
      setConfirm({ ...r, key: newKey() });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const exchange = async () => {
    if (!confirm) return;
    setBusy('confirm');
    try {
      await api('/v1/credits/exchanges', {
        method: 'POST',
        body: { quoteId: confirm.quoteId },
        idempotencyKey: confirm.key,
      });
      setConfirm(null);
      setMsg({ kind: 'success', text: `換到 ${confirm.credits} 個${pc}，放進備用。` });
      await qc.invalidateQueries();
    } catch (e) {
      if (e instanceof ApiError && purchaseOutcomeUnknown(e.code, e.status, e.details)) {
        // keep the quote and its Idempotency-Key: confirming again replays the same exchange, never a second charge
        setConfirm((c) => (c ? { ...c, unsure: true } : c));
        return;
      }
      setMsg({
        kind: 'error',
        text:
          e instanceof ApiError && e.code === 'INSUFFICIENT_FUNDS' ? `${names[confirm.currency]}不足` : errorText(e),
      });
      setConfirm(null);
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={4} />
      </Screen>
    );
  if (q.error || !c)
    return (
      <Screen>
        <ErrorView text={errorText(q.error)} onRetry={() => void q.refetch()} />
      </Screen>
    );

  const recovery = inspirationState(c.free, c.freeCap, c.nextCreditAt, serverClock.now());
  const status =
    recovery.status === 'surplus'
      ? '超出自然回復上限'
      : recovery.status === 'full'
        ? '靈感充足'
        : recovery.status === 'recovering'
          ? '構思中'
          : '等待回復';
  const balance = confirm && me?.wallet ? me.wallet[confirm.currency] : undefined;

  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      <View style={styles.card}>
        <View style={styles.stageTop}>
          <View style={styles.readout}>
            <Text style={styles.cardTitle}>{status}</Text>
            <Text accessibilityLabel={`免費${pc} ${c.free} 點`} style={styles.count}>
              <Text style={styles.big}>{c.free}</Text> 點免費{pc}
            </Text>
          </View>
          <View style={styles.thoughtArt} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <CorgiArt pose={recovery.status === 'recovering' ? 'thinking' : 'classicReady'} size={96} />
            <View style={styles.idea}>
              <ResourceIcon kind="play_credit" size={38} />
            </View>
          </View>
        </View>
        <View style={styles.meter} accessible accessibilityLabel={`自然回復上限 ${c.freeCap} 點`}>
          <View style={[styles.meterFill, { width: `${recovery.fill}%` }]} />
        </View>
        <Text style={styles.cap}>自然回復上限：{c.freeCap} 點</Text>
        {recovery.nextMs !== null ? (
          <View style={styles.timer}>
            <Icon name="clock" size={16} color={palette.chalk} />
            <Text style={styles.timerText}>
              {formatDuration(recovery.nextMs)} 後回復{pc}
            </Text>
          </View>
        ) : recovery.status === 'surplus' ? (
          <Text style={styles.timerText}>額外點數會保留，低於上限才會自然回復。</Text>
        ) : recovery.status === 'full' ? (
          <Text style={styles.timerText}>已回滿，消耗後會隨時間回復。</Text>
        ) : null}
      </View>

      <View style={styles.reserve}>
        <ResourceIcon kind="play_credit" size={28} />
        <View style={styles.reserveText}>
          <Text style={styles.reserveTitle}>備用{pc}</Text>
          <Text style={styles.note}>免費{pc}用完後才會消耗備用點數。</Text>
        </View>
        <Text style={styles.reserveValue}>
          {c.reserve} / {c.reserveCap}
        </Text>
      </View>

      <SectionTitle>兌換</SectionTitle>
      {!c.exchangeOffers || c.exchangeOffers.length === 0 ? (
        <EmptyView text={me?.isGuest ? '目前沒有開放用柯基幣兌換。' : '目前沒有開放兌換。'} />
      ) : (
        <View style={styles.offers}>
          {c.exchangeOffers.map((o) => (
            <Pressable
              key={o.id}
              onPress={() => void quote(o.id)}
              disabled={busy !== null}
              accessibilityRole="button"
              accessibilityLabel={`用 ${o.price} 個${names[o.currency]}換 ${o.credits} 個${pc}，每天最多 ${o.perDay} 次`}
              style={({ pressed }) => [styles.offer, pressed && styles.offerPressed]}
            >
              <View style={styles.offerSide}>
                <Text style={styles.offerNum}>
                  {o.credits} 點{pc}
                </Text>
                <Text style={styles.offerNote}>每日最多 {o.perDay} 次</Text>
              </View>
              <View style={styles.offerPrice}>
                <ResourceIcon kind={o.currency} size={20} />
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.price}>
                  {o.price.toLocaleString('zh-TW')}
                </Text>
                <Icon name="chevron" size={16} color={palette.inkSoft} />
              </View>
            </Pressable>
          ))}
        </View>
      )}

      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} title={`換${pc}`}>
        {confirm && (
          <>
            <Body>
              換到 {confirm.credits} 個{pc}，今天還能換 {confirm.remainingToday} 次。
            </Body>
            <CostLine kind={confirm.currency} label={names[confirm.currency]} cost={confirm.price} />
            {confirm.unsure ? <Banner kind="error" text={PURCHASE_OUTCOME_UNKNOWN_TEXT} /> : null}
            {balance !== undefined && balance < confirm.price && !confirm.unsure ? (
              <Banner kind="error" text={names[confirm.currency] + '不足'} />
            ) : (
              <Button
                label={confirm.unsure ? '確認兌換狀態' : '確認兌換'}
                busy={busy === 'confirm'}
                onPress={() => void exchange()}
              />
            )}
            <Button label="先不要" kind="quiet" onPress={() => setConfirm(null)} />
          </>
        )}
      </Sheet>
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    card: {
      backgroundColor: palette.board,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: palette.boardDeep,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.sm,
    },
    stageTop: { flexDirection: 'row', alignItems: 'center', minHeight: 104 },
    readout: { flex: 1, gap: space.xs },
    thoughtArt: { width: 100, alignItems: 'center', justifyContent: 'center' },
    idea: { position: 'absolute', right: -3, top: -1 },
    cardTitle: { color: palette.chalk, fontSize: font.body, fontWeight: '800' },
    count: { color: palette.white, fontSize: font.body, fontWeight: '800' },
    big: { fontFamily: DISPLAY_FONT, fontSize: font.display, color: palette.white, fontVariant: ['tabular-nums'] },
    meter: { width: '100%', height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.24)', overflow: 'hidden' },
    meterFill: { height: '100%', backgroundColor: palette.chalk },
    cap: { color: palette.white, fontSize: font.small },
    timer: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    timerText: { flexShrink: 1, color: palette.white, fontSize: font.small, fontVariant: ['tabular-nums'] },
    note: { color: palette.inkSoft, fontSize: font.small },
    reserve: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
    },
    reserveTitle: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    offers: { gap: space.sm },
    offer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      minHeight: 72,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.md,
      paddingHorizontal: space.md,
    },
    offerPressed: { borderBottomWidth: 1, marginTop: lip.md },
    reserveText: { flex: 1, minWidth: 0, gap: 3 },
    reserveValue: { color: palette.ink, fontWeight: '800', fontSize: font.lead, fontVariant: ['tabular-nums'] },
    offerSide: { flex: 1, minWidth: 0, gap: 3 },
    offerPrice: { flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: '43%' },
    offerNum: { fontSize: font.lead, fontWeight: '800', color: palette.ink },
    price: { flexShrink: 1, fontVariant: ['tabular-nums'], fontSize: font.body, fontWeight: '800', color: palette.ink },
    offerNote: { color: palette.inkSoft, fontSize: font.small },
  }),
);
