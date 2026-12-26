/**
 * Play credits (靈感): free slots that refill on the server's schedule, the reserve from exchanges or
 * compensation, the countdown to the next free one, and the exchange offers. Every number comes from
 * GET /v1/credits; an exchange takes several at once: it is quoted first and confirmed with an idempotency key.
 */
import { CutPanel, LeanBar, LeanFace, LeanTabs } from '../src/components/block';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CorgiArt, EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../src/components/campus';
import { Sheet } from '../src/components/game';
import { Icon, ResourceIcon } from '../src/components/icons';
import { Banner, TransientNotice, Button, Screen } from '../src/components/ui';
import { api, ApiError, errorText, newKey, serverClock } from '../src/lib/api';
import { PURCHASE_OUTCOME_UNKNOWN_TEXT, purchaseOutcomeUnknown } from '../src/lib/errors.logic';
import { exchangeRoom, inspirationState, quickPicks } from '../src/lib/inspiration.logic';
import { cue } from '../src/lib/feedback';
import { tapFeedback } from '../src/lib/tap';
import { formatDuration } from '../src/lib/clock.logic';
import type { Credits } from '../src/lib/types';
import { pollInterval } from '../src/lib/settings.logic';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, space } from '../src/theme';

type Offer = NonNullable<Credits['exchangeOffers']>[number];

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
  const [busy, setBusy] = useState(false);
  /** the offer being taken, how many times, and the request it was sent with */
  const [pick, setPick] = useState<{
    offer: Offer;
    quantity: number;
    quoteId?: string;
    key: string;
    /** the last confirm got no definite answer; confirming again reuses `quoteId` and `key` */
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

  const exchange = async () => {
    if (!pick || busy) return;
    const { offer, quantity } = pick;
    setBusy(true);
    setMsg(null);
    try {
      let quoteId = pick.quoteId;
      if (!quoteId) {
        const quote = await api<{ quoteId: string; price: number }>('/v1/credits/exchange-quotes', {
          method: 'POST',
          body: { offerId: offer.id, quantity },
        });
        if (quote.price !== offer.price * quantity) {
          setMsg({ kind: 'error', text: '價格剛剛更新了，請再看一次。' });
          setPick(null);
          await q.refetch();
          return;
        }
        quoteId = quote.quoteId;
        setPick({ ...pick, quoteId });
      }
      await api('/v1/credits/exchanges', { method: 'POST', body: { quoteId }, idempotencyKey: pick.key });
      setPick(null);
      cue('coin');
      setMsg({ kind: 'success', text: `換到 ${offer.credits * quantity} 點${pc}，放進備用。` });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['me'], exact: true }),
        qc.invalidateQueries({ queryKey: ['credits'] }),
      ]);
    } catch (e) {
      if (e instanceof ApiError && purchaseOutcomeUnknown(e.code, e.status, e.details)) {
        // keep the quote and its Idempotency-Key: confirming again replays the same exchange, never a second charge
        setPick((x) => (x ? { ...x, unsure: true } : x));
        return;
      }
      setMsg({
        kind: 'error',
        text: e instanceof ApiError && e.code === 'INSUFFICIENT_FUNDS' ? `${names[offer.currency]}不足` : errorText(e),
      });
      setPick(null);
    } finally {
      setBusy(false);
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
  const most = pick ? exchangeRoom(pick.offer, c, me?.wallet?.[pick.offer.currency]) : 0;

  return (
    <Screen>
      <TransientNotice notice={msg} />
      <CutPanel cut={14} lip={5} style={styles.card}>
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
        <LeanBar fraction={recovery.fill / 100} height={16} label={`自然回復上限 ${c.freeCap} 點`} />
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
      </CutPanel>

      <CutPanel cut={14} lip={5} style={styles.reserve}>
        <ResourceIcon kind="play_credit" size={42} />
        <View style={styles.reserveText}>
          <Text style={styles.reserveTitle}>備用{pc}</Text>
          <Text style={styles.note}>免費{pc}用完後才會消耗備用點數。</Text>
        </View>
        <Text style={styles.reserveValue}>
          {c.reserve} / {c.reserveCap}
        </Text>
      </CutPanel>

      <SectionTitle>兌換</SectionTitle>
      {!c.exchangeOffers || c.exchangeOffers.length === 0 ? (
        <EmptyView text={me?.isGuest ? '目前沒有開放用柯基幣兌換。' : '目前沒有開放兌換。'} />
      ) : (
        <View style={styles.offers}>
          {c.exchangeOffers.map((o) => (
            <CutPanel
              cut={14}
              lip={5}
              key={o.id}
              onPress={() => setPick({ offer: o, quantity: 1, key: newKey() })}
              disabled={busy}
              label={`用 ${o.price} 個${names[o.currency]}換 ${o.credits} 個${pc}，今天還能換 ${o.leftToday ?? o.perDay} 次`}
              style={styles.offer}
            >
              <View style={styles.offerSide}>
                <Text style={styles.offerNum}>
                  {o.credits} 點{pc}
                </Text>
                <Text style={styles.offerNote}>今天還能換 {o.leftToday ?? o.perDay} 次</Text>
              </View>
              <View style={styles.offerPrice}>
                <ResourceIcon kind={o.currency} size={32} />
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.price}>
                  {o.price.toLocaleString('zh-TW')}
                </Text>
                <Icon name="chevron" size={16} color={palette.inkSoft} />
              </View>
            </CutPanel>
          ))}
        </View>
      )}

      <Sheet visible={!!pick} onClose={() => (busy ? undefined : setPick(null))} title={`換${pc}`}>
        {pick && (
          <>
            <View style={styles.pickRow}>
              <Step
                label="－"
                hint="少換一次"
                disabled={busy || !!pick.quoteId || pick.quantity <= 1}
                onPress={() => setPick({ ...pick, quantity: pick.quantity - 1 })}
              />
              <View style={styles.pickCount}>
                <ResourceIcon kind="play_credit" size={44} />
                <Text style={styles.pickNumber}>×{pick.quantity * pick.offer.credits}</Text>
              </View>
              <Step
                label="＋"
                hint="多換一次"
                disabled={busy || !!pick.quoteId || pick.quantity >= most}
                onPress={() => setPick({ ...pick, quantity: pick.quantity + 1 })}
              />
            </View>
            <LeanTabs
              label="次數"
              options={quickPicks(most).map((n) => ({ value: n, label: n === most ? `最多 ${n}` : String(n) }))}
              value={pick.quantity}
              disabled={busy || !!pick.quoteId}
              onChange={(n) => setPick({ ...pick, quantity: n })}
            />
            {pick.unsure ? <Banner kind="error" text={PURCHASE_OUTCOME_UNKNOWN_TEXT} /> : null}
            {most > 0 || pick.unsure ? (
              <Button
                label={pick.unsure ? '確認兌換狀態' : '換'}
                busy={busy}
                onPress={() => void exchange()}
                accessibilityHint={`用 ${pick.offer.price * pick.quantity} ${names[pick.offer.currency]}`}
                detail={
                  <View style={styles.offerPrice}>
                    <ResourceIcon kind={pick.offer.currency} size={24} />
                    <Text style={styles.payText}>{(pick.offer.price * pick.quantity).toLocaleString('zh-TW')}</Text>
                  </View>
                }
              />
            ) : (
              <Banner
                kind="warn"
                text={
                  (pick.offer.leftToday ?? pick.offer.perDay) < 1
                    ? '今天換完了，明天再來。'
                    : c.reserve + pick.offer.credits > c.reserveCap
                      ? `備用${pc}滿了，先玩幾局。`
                      : `${names[pick.offer.currency]}不足`
                }
              />
            )}
            <Text style={styles.offerNote}>
              備用 {c.reserve} / {c.reserveCap}，今天還能換 {pick.offer.leftToday ?? pick.offer.perDay} 次
            </Text>
          </>
        )}
      </Sheet>
    </Screen>
  );
}

function Step({ label, hint, disabled, onPress }: { label: string; hint: string; disabled: boolean; onPress(): void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint}
      disabled={disabled}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={[styles.step, disabled && { opacity: 0.35 }]}
    >
      {({ pressed }) => (
        <>
          <LeanFace tone="gold" pressed={pressed} />
          <Text style={styles.stepText}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    card: { padding: space.md, gap: space.sm },
    stageTop: { flexDirection: 'row', alignItems: 'center', minHeight: 104 },
    readout: { flex: 1, gap: space.xs },
    thoughtArt: { width: 100, alignItems: 'center', justifyContent: 'center' },
    idea: { position: 'absolute', right: -3, top: -1 },
    cardTitle: { color: '#FFE27A', fontSize: 20, fontFamily: DISPLAY_FONT },
    count: { color: palette.white, fontSize: 19, fontFamily: DISPLAY_FONT },
    big: { fontFamily: DISPLAY_FONT, fontSize: 48, color: palette.white, fontVariant: ['tabular-nums'] },
    cap: { fontFamily: DISPLAY_FONT, color: palette.white, fontSize: font.small },
    timer: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    timerText: {
      fontFamily: DISPLAY_FONT,
      flexShrink: 1,
      color: palette.white,
      fontSize: font.small,
      fontVariant: ['tabular-nums'],
    },
    note: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small },
    reserve: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
    reserveTitle: { color: palette.ink, fontSize: 21, lineHeight: 29, fontFamily: DISPLAY_FONT },
    pickRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    pickCount: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
    pickNumber: {
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      fontSize: 40,
      lineHeight: 50,
      fontVariant: ['tabular-nums'],
    },
    step: { width: 68, height: 62, paddingBottom: 6, alignItems: 'center', justifyContent: 'center' },
    stepText: { color: '#3E2100', fontFamily: DISPLAY_FONT, fontSize: 28, lineHeight: 36 },
    payText: { color: '#3E2100', fontFamily: DISPLAY_FONT, fontSize: 22, fontVariant: ['tabular-nums'] },
    offers: { gap: space.sm },
    offer: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 72, paddingHorizontal: space.md },
    reserveText: { flex: 1, minWidth: 0, gap: 3 },
    reserveValue: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 23, fontVariant: ['tabular-nums'] },
    offerSide: { flex: 1, minWidth: 0, gap: 3 },
    offerPrice: { flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: '43%' },
    offerNum: { fontSize: 21, lineHeight: 29, fontFamily: DISPLAY_FONT, color: palette.ink },
    price: {
      flexShrink: 1,
      fontVariant: ['tabular-nums'],
      fontSize: 25,
      fontFamily: DISPLAY_FONT,
      color: '#FFE27A',
    },
    offerNote: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small },
  }),
);
