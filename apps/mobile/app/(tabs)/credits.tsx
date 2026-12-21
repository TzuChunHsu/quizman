/**
 * Play credits (靈感): free slots that refill on the server's schedule, the reserve from exchanges or
 * compensation, the countdown to the next free one, and the exchange offers. Every number comes from
 * GET /v1/credits; an exchange is quoted first and confirmed with an idempotency key.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useGameplayReduceMotion } from '../../src/components/play-feedback';
import { CorgiArt, EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../../src/components/campus';
import { CostLine, Sheet } from '../../src/components/game';
import { Icon, ResourceIcon } from '../../src/components/icons';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { api, ApiError, errorText, newKey, serverClock } from '../../src/lib/api';
import { PURCHASE_OUTCOME_UNKNOWN_TEXT, purchaseOutcomeUnknown } from '../../src/lib/errors.logic';
import { formatDuration } from '../../src/lib/clock.logic';
import type { Credits } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../../src/theme';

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
    // the countdown runs locally; ask the server again only around the next refill (at most every 10 minutes)
    refetchInterval: (query) => {
      if (lowData) return false;
      const at = query.state.data?.nextCreditAt ? Date.parse(query.state.data.nextCreditAt) : NaN;
      const wait = Number.isFinite(at) ? at - serverClock.now() + 1500 : 600_000;
      return Math.max(30_000, Math.min(600_000, wait));
    },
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
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['credits'] }),
        qc.invalidateQueries({ queryKey: ['me'], exact: true }),
      ]);
    } catch (e) {
      if (e instanceof ApiError && purchaseOutcomeUnknown(e.code, e.status, e.details)) {
        // keep the quote and its Idempotency-Key: confirming again replays the same exchange, never a second charge
        setConfirm((c) => (c ? { ...c, unsure: true } : c));
        return;
      }
      setMsg({ kind: 'error', text: errorText(e) });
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

  const next = c.nextCreditAt ? Date.parse(c.nextCreditAt) - serverClock.now() : null;
  const balance = confirm && me?.wallet ? me.wallet[confirm.currency] : undefined;

  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      <BrainCharge
        free={c.free}
        cap={c.freeCap}
        name={pc}
        nextText={next !== null && next > 0 ? formatDuration(next) : null}
        fullAt={c.fullAt}
      />

      <View style={styles.stats}>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>免費{pc}</Text>
          <Text style={styles.statValue}>
            {c.free}
            <Text style={styles.statCap}> / {c.freeCap}</Text>
          </Text>
          <Text style={styles.note}>思考中會自己恢復</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>備用{pc}</Text>
          <Text style={styles.statValue}>
            {c.reserve}
            <Text style={styles.statCap}> / {c.reserveCap}</Text>
          </Text>
          <Text style={styles.note}>兌換所得，不會過期</Text>
        </View>
      </View>
      <Text style={styles.note}>開局時先用免費的，用完才用備用。</Text>

      <SectionTitle>兌換</SectionTitle>
      {!c.exchangeOffers || c.exchangeOffers.length === 0 ? (
        <EmptyView text={me?.isGuest ? '目前沒有開放用柯基幣兌換。' : '目前沒有開放兌換。'} />
      ) : (
        <View style={styles.offers}>
          {c.exchangeOffers.map((o) => (
            <Pressable
              key={o.id}
              onPress={() => void quote(o.id)}
              disabled={busy === o.id}
              accessibilityRole="button"
              accessibilityLabel={`用 ${o.price} 個${names[o.currency]}換 ${o.credits} 個${pc}，每天最多 ${o.perDay} 次`}
              style={({ pressed }) => [styles.offer, pressed && styles.offerPressed]}
            >
              <View style={styles.offerSide}>
                <ResourceIcon kind={o.currency} size={26} />
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.offerNum}>
                  {o.price}
                </Text>
              </View>
              <Icon name="chevron" size={18} color={palette.inkSoft} />
              <View style={styles.offerSide}>
                <ResourceIcon kind="play_credit" size={26} />
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.offerNum}>
                  {o.credits}
                </Text>
              </View>
              <Text style={styles.offerNote}>每天 {o.perDay} 次</Text>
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

/**
 * 靈感 hero: the corgi thinking, with thought bubbles rising while ideas come back, and a ring that fills toward the
 * cap. A balance above the cap (from an older, larger cap or a finished bonus) shows as full with the extra noted.
 */
function BrainCharge({
  free,
  cap,
  name,
  nextText,
  fullAt,
}: {
  free: number;
  cap: number;
  name: string;
  nextText: string | null;
  fullAt: string | null;
}) {
  const styles = useStyles();
  const reduce = useGameplayReduceMotion();
  const full = free >= cap;
  const ratio = Math.min(1, free / Math.max(1, cap));
  const bubbles = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
  useEffect(() => {
    if (full || reduce) return;
    const loops = bubbles.map((v, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 600),
          Animated.timing(v, { toValue: 1, duration: 1800, useNativeDriver: true, isInteraction: false }),
          Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: true, isInteraction: false }),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [full, reduce, bubbles]);
  const R = 62;
  const C = 2 * Math.PI * R;
  return (
    <View
      style={styles.brain}
      accessible
      accessibilityLabel={`${name} ${free}，上限 ${cap}${nextText ? `，${nextText}後恢復 1 點` : ''}`}
    >
      <View style={styles.ringWrap}>
        <Svg width={150} height={150} viewBox="0 0 150 150">
          <Circle cx={75} cy={75} r={R} stroke="rgba(255,255,255,0.12)" strokeWidth={12} fill="none" />
          <Circle
            cx={75}
            cy={75}
            r={R}
            stroke={full ? '#F5C451' : '#7FC8FF'}
            strokeWidth={12}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${C * ratio} ${C}`}
            transform="rotate(-90 75 75)"
          />
        </Svg>
        <View style={styles.ringCenter}>
          <CorgiArt pose={full ? 'classicReady' : 'thinking'} size={92} />
        </View>
        {!full &&
          !reduce &&
          bubbles.map((v, i) => (
            <Animated.View
              key={i}
              pointerEvents="none"
              style={[
                styles.bubble,
                {
                  width: 10 + i * 5,
                  height: 10 + i * 5,
                  right: 14 - i * 6,
                  opacity: v.interpolate({ inputRange: [0, 0.2, 0.8, 1], outputRange: [0, 0.9, 0.9, 0] }),
                  transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -46] }) }],
                },
              ]}
            />
          ))}
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={styles.brainTitle}>{full ? `${name}滿格` : '大腦充電中'}</Text>
        <Text style={styles.brainBig}>
          {free}
          <Text style={styles.brainCap}> / {cap}</Text>
        </Text>
        {free > cap ? (
          <Text style={styles.brainNote}>
            多出 {free - cap} 點，用到 {cap} 點以下才會再恢復。
          </Text>
        ) : nextText ? (
          <Text style={styles.brainNote}>
            動動腦，{nextText} 後再冒出 1 點{name}
          </Text>
        ) : (
          <Text style={styles.brainNote}>點子都準備好了，上場挑戰吧！</Text>
        )}
        {fullAt && !full ? (
          <Text style={styles.brainSub}>
            {new Date(fullAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })} 全部回滿
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    brain: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      backgroundColor: '#0E1C3A',
      borderRadius: radius.lg,
      padding: space.md,
      borderTopWidth: 2,
      borderTopColor: 'rgba(127,200,255,0.55)',
      borderBottomWidth: 5,
      borderBottomColor: '#050B1C',
      shadowColor: '#000',
      shadowOpacity: 0.35,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 5 },
      elevation: 6,
    },
    ringWrap: { width: 150, height: 150, alignItems: 'center', justifyContent: 'center' },
    ringCenter: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
    bubble: {
      position: 'absolute',
      top: 22,
      borderRadius: 20,
      backgroundColor: '#DFF1FF',
      borderWidth: 1.5,
      borderColor: '#7FC8FF',
    },
    brainTitle: { color: '#BFE3FF', fontWeight: '900', fontSize: font.body },
    brainBig: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 40, fontVariant: ['tabular-nums'] },
    brainCap: { color: '#8EA3C6', fontSize: font.lead },
    brainNote: { color: '#E8F1FF', fontSize: font.small, fontWeight: '700', fontVariant: ['tabular-nums'] },
    brainSub: { color: '#8EA3C6', fontSize: font.caption },
    stats: { flexDirection: 'row', gap: space.sm },
    stat: {
      flex: 1,
      gap: 2,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.md,
      padding: space.md,
    },
    statLabel: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '800' },
    statValue: { color: palette.ink, fontFamily: DISPLAY_FONT, fontSize: font.title, fontVariant: ['tabular-nums'] },
    statCap: { color: palette.inkSoft, fontSize: font.body },
    card: {
      backgroundColor: palette.corgiSoft,
      borderRadius: radius.lg,
      borderWidth: 2,
      borderColor: palette.corgi,
      borderBottomWidth: 2 + lip.md,
      padding: space.md,
      gap: space.sm,
      alignItems: 'center',
    },
    cardTitle: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.corgiDeep },
    count: { color: palette.corgiDeep, fontSize: font.body, fontWeight: '800' },
    big: { fontFamily: DISPLAY_FONT, fontSize: font.display - 4, color: palette.ink },
    timer: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    timerText: {
      flexShrink: 1,
      textAlign: 'center',
      color: palette.navy,
      fontSize: font.body,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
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
    offerSide: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.xs },
    offerNum: {
      flexShrink: 1,
      fontVariant: ['tabular-nums'],
      includeFontPadding: false,
      fontSize: font.lead,
      color: palette.ink,
    },
    offerNote: { flexShrink: 1, textAlign: 'right', color: palette.inkSoft, fontSize: font.small, fontWeight: '700' },
  }),
);
