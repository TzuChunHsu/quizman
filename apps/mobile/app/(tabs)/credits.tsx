/**
 * Play credits (靈感): free slots that refill on the server's schedule, the reserve from exchanges or
 * compensation, the countdown to the next free one, and the exchange offers. Every number comes from
 * GET /v1/credits; an exchange is quoted first and confirmed with an idempotency key.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CorgiArt, EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../../src/components/campus';
import { CostLine, Sheet } from '../../src/components/game';
import { Icon, ResourceIcon } from '../../src/components/icons';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { api, ApiError, errorText, newKey, serverClock } from '../../src/lib/api';
import { PURCHASE_OUTCOME_UNKNOWN_TEXT, purchaseOutcomeUnknown } from '../../src/lib/errors.logic';
import { formatDuration } from '../../src/lib/clock.logic';
import type { Credits } from '../../src/lib/types';
import { pollInterval } from '../../src/lib/settings.logic';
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
      <View
        style={styles.card}
        accessible
        accessibilityLabel={`免費${pc} ${c.free} 個，上限 ${c.freeCap}；備用 ${c.reserve} 個`}
      >
        <View style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'row' }}>
          <CorgiArt pose={c.free >= c.freeCap ? 'classicReady' : 'thinking'} size={96} />
          <ResourceIcon kind="play_credit" size={44} />
        </View>
        <Text style={styles.cardTitle}>
          {pc}
          {c.free >= c.freeCap ? '已回滿' : '構思中'}
        </Text>
        <View style={{ width: '100%', height: 12, borderRadius: 8, backgroundColor: palette.line, overflow: 'hidden' }}>
          <View
            style={{
              width: `${100 * Math.min(1, c.free / Math.max(1, c.freeCap))}%`,
              height: 12,
              backgroundColor: palette.chalk,
            }}
          />
        </View>
        <Text style={styles.count}>
          免費 <Text style={styles.big}>{c.free}</Text> / {c.freeCap}
        </Text>
        {next !== null && next > 0 ? (
          <View style={styles.timer}>
            <Icon name="clock" size={16} color={palette.navy} />
            <Text style={styles.timerText}>
              讓想法慢慢成形，再過 {formatDuration(next)} 恢復 1 點{pc}
            </Text>
          </View>
        ) : c.free >= c.freeCap ? (
          <Text style={styles.timerText}>靈感滿了，來挑戰一局吧！</Text>
        ) : null}
        {c.fullAt ? (
          <Text style={styles.note}>
            全部回滿：{new Date(c.fullAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}
          </Text>
        ) : null}
      </View>

      <View style={styles.reserve}>
        <ResourceIcon kind="play_credit" size={28} />
        <View style={{ flex: 1 }}>
          <Text style={styles.reserveTitle}>
            備用 {c.reserve} / {c.reserveCap}
          </Text>
          <Text style={styles.note}>兌換拿到的放這裡，不會過期。開局時先用免費的，用完才用備用。</Text>
        </View>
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

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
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
