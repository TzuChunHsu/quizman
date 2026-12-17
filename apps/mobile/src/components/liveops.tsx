import { rewardUnit } from '../lib/rewarded';
/**
 * 2026Q4 live-ops pieces shared by the lobby, 造型館, the result screen and the low-靈感 sheet: the rewarded-ad
 * button, the 每週補給 card, the daily-plays card and the club status line. Quiet by design: no red dots, no popups.
 */
import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card } from './ui';
import { Icon } from './icons';
import { Dialog, Sheet } from './game';
import { errorText } from '../lib/api';
import { cue } from '../lib/feedback';
import { Pop } from './play-feedback';
import {
  adButton,
  canPlayAd,
  nextPlaysTier,
  placement,
  supplyDayText,
  type AdPlacement,
  type LiveOps,
} from '../lib/liveops.logic';
import {
  claimDailyPlays,
  claimSupply,
  claimClubDaily,
  usePendingAd,
  useRefreshRewards,
  watchAndClaim,
} from '../lib/liveops';
import { useDisplay } from '../state/display';
import { shouldShowSupplyPopup, supplyPopupKey } from '../lib/experience';
import { useExperience } from '../lib/experience-query';
import { font, usePalette, makeThemedStyles, radius, space } from '../theme';

function useNames() {
  const n = useDisplay((x) => x.display.resources.displayNames);
  return { coins: n.coins, gems: n.gems, credits: n.play_credit };
}

/** One rewarded placement as a button with a caption under it; off states say why instead of hiding. */
export function AdRewardButton({
  liveops,
  which,
  context,
  onDone,
  onMessage,
}: {
  liveops: LiveOps | undefined;
  which: Exclude<AdPlacement, 'reviveClassic'>;
  context?: Record<string, string | number>;
  onDone?: () => void;
  onMessage?: (m: { kind: 'error' | 'success'; text: string }) => void;
}) {
  const s = useStyles();
  const names = useNames();
  const refresh = useRefreshRewards();
  const [busy, setBusy] = useState(false);
  const pending = usePendingAd(which, context);
  const p = placement(liveops, which);
  const b = adButton(p, names, {
    canPlay: canPlayAd(liveops?.ads.provider ?? 'none', __DEV__, rewardUnit(which)),
    now: Date.now(),
  });
  const go = async () => {
    setBusy(true);
    try {
      await watchAndClaim(which, {
        useTicket: !pending.data && b.kind === 'ticket',
        recoverOnly: !!pending.data,
        context,
      });
      onMessage?.({
        kind: 'success',
        text: pending.data ? '廣告獎勵已入帳。' : `領到了 ${b.label.replace(/^(看廣告|用免廣告券) /, '')}`,
      });
      await refresh();
      onDone?.();
    } catch (e) {
      onMessage?.({ kind: 'error', text: errorText(e) });
      await refresh();
    } finally {
      setBusy(false);
      void pending.refetch();
    }
  };
  return (
    <View style={{ gap: 4 }}>
      <Button
        label={pending.data ? '確認上次獎勵' : b.label}
        kind="secondary"
        icon={b.kind === 'ticket' ? 'star' : 'play'}
        disabled={!pending.data && b.kind === 'off'}
        busy={busy}
        onPress={() => void go()}
      />
      <Text style={s.caption}>{pending.data ? '等伺服器驗證後，就可以領取這次的獎勵。' : b.caption}</Text>
    </View>
  );
}

/** 每週補給: seven days in a row of small cells; missed days don't reset. */
export function SupplyCard({
  liveops,
  onMessage,
}: {
  liveops: LiveOps | undefined;
  onMessage?: (m: { kind: 'error' | 'success'; text: string }) => void;
}) {
  const palette = usePalette();
  const s = useStyles();
  const names = useNames();
  const refresh = useRefreshRewards();
  const [busy, setBusy] = useState(false);
  const [claimVersion, markClaim] = useState(0);
  const w = liveops?.weeklySupply;
  if (!w) return null;
  const today = w.nextDay ? w.days[w.nextDay - 1] : null;
  return (
    <Card style={s.bento}>
      <Text style={s.kicker}>每週補給</Text>
      <View style={s.week} accessible accessibilityLabel={`本週已領 ${w.claimedDays} 天，共 7 天`}>
        {w.days.map((_, i) => (
          <View key={i} style={[s.cell, i < w.claimedDays && s.cellDone]}>
            {i < w.claimedDays ? (
              <Icon name="check" size={12} color={palette.white} strokeWidth={3.5} />
            ) : (
              <Text style={s.cellText}>{i + 1}</Text>
            )}
          </View>
        ))}
      </View>
      <Pop event={claimVersion || undefined}>
        {today ? (
          <Button
            label={`領第 ${w.nextDay} 天：${supplyDayText(today, names)}`}
            kind="secondary"
            compact
            busy={busy}
            onPress={() => {
              setBusy(true);
              claimSupply()
                .then(() => {
                  markClaim((n) => n + 1);
                  cue('gift_open');
                  onMessage?.({ kind: 'success', text: '今天的補給領好了。' });
                })
                .catch((e: unknown) => onMessage?.({ kind: 'error', text: errorText(e) }))
                .finally(() => {
                  setBusy(false);
                  void refresh();
                });
            }}
          />
        ) : (
          <Body muted small>
            今天領過了，明天再來。
          </Body>
        )}
      </Pop>
    </Card>
  );
}

/**
 * 每日補給 popup (V7 §7): at most `supplyPopup.maxPerDay` times per Taipei day, only while today's stamp is
 * unclaimed, never over an announcement, never for guests. The day comes from the server; the phone clock can't add
 * a claim, and a dismissal counts as a showing.
 */
export function SupplyPopup({
  liveops,
  userId,
  isGuest,
  announcementOpen,
  onMessage,
}: {
  liveops: LiveOps | undefined;
  userId: string | undefined;
  isGuest: boolean;
  announcementOpen: boolean;
  onMessage?: (m: { kind: 'error' | 'success'; text: string }) => void;
}) {
  const palette = usePalette();
  const s = useStyles();
  const names = useNames();
  const refresh = useRefreshRewards();
  const settings = useExperience();
  const [shown, setShown] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = userId && settings.today ? supplyPopupKey(userId, settings.today) : null;
  useEffect(() => {
    setOpen(false);
    setShown(null);
    if (!key) return;
    let live = true;
    void AsyncStorage.getItem(key).then((v) => live && setShown(Number(v ?? 0) || 0));
    return () => {
      live = false;
    };
  }, [key]);
  const w = liveops?.weeklySupply;
  const eligible =
    shown !== null && shouldShowSupplyPopup({ settings, supply: w, shownToday: shown, announcementOpen, isGuest });
  useEffect(() => {
    if (!eligible || open || !key) return;
    setOpen(true);
    const next = (shown ?? 0) + 1;
    setShown(next);
    void AsyncStorage.setItem(key, String(next));
  }, [eligible, open, key, shown]);
  if (!w || !open) return null;
  const today = w.nextDay ? w.days[w.nextDay - 1] : null;
  const close = () => setOpen(false);
  return (
    <Dialog visible={open} title="今日補給" onClose={close}>
      <View style={s.week} accessible accessibilityLabel={`本週已領 ${w.claimedDays} 天，共 7 天`}>
        {w.days.map((_, i) => (
          <View
            key={i}
            style={[
              s.cell,
              i === 6 && s.cellSeven,
              i === w.claimedDays && !w.claimedToday && s.cellToday,
              i < w.claimedDays && s.cellDone,
            ]}
          >
            {i < w.claimedDays ? (
              <Icon name="check" size={12} color={palette.white} strokeWidth={3.5} />
            ) : (
              <Text style={s.cellText}>{i + 1}</Text>
            )}
          </View>
        ))}
      </View>
      <Body small muted>
        {`第 7 天大獎：${supplyDayText(w.days[6] ?? {}, names)}。漏掉的日子不會歸零。`}
      </Body>
      {today ? (
        <Button
          label={`領第 ${w.nextDay} 天：${supplyDayText(today, names)}`}
          busy={busy}
          onPress={() => {
            setBusy(true);
            claimSupply()
              .then(() => {
                cue('gift_open');
                onMessage?.({ kind: 'success', text: '今天的補給領好了。' });
                close();
              })
              .catch((e: unknown) => onMessage?.({ kind: 'error', text: errorText(e) }))
              .finally(() => {
                setBusy(false);
                void refresh();
              });
          }}
        />
      ) : null}
      <Button label="之後再說" kind="quiet" onPress={close} />
    </Dialog>
  );
}

/** 今日進度: 1 / 3 / 5 plays. */
export function DailyPlaysCard({
  liveops,
  onMessage,
}: {
  liveops: LiveOps | undefined;
  onMessage?: (m: { kind: 'error' | 'success'; text: string }) => void;
}) {
  const s = useStyles();
  const names = useNames();
  const refresh = useRefreshRewards();
  const [busy, setBusy] = useState(false);
  const [claimVersion, markClaim] = useState(0);
  const d = liveops?.dailyPlays;
  if (!d) return null;
  const next = nextPlaysTier(d);
  const max = d.tiers[d.tiers.length - 1]?.plays ?? 1;
  const reward = next ? supplyDayText({ coins: next.coins, credits: next.credits }, names) : '';
  return (
    <Card style={s.bento}>
      <Text style={s.kicker}>今日進度</Text>
      <Text style={s.big}>
        {Math.min(d.plays, max)}
        <Text style={s.of}> / {max} 局</Text>
      </Text>
      <View style={s.track} accessibilityElementsHidden>
        <View style={[s.fill, { width: `${Math.min(100, (d.plays / max) * 100)}%` }]} />
      </View>
      <Pop event={claimVersion || undefined}>
        {next && next.reached ? (
          <Button
            label={`領 ${reward}`}
            kind="secondary"
            compact
            busy={busy}
            onPress={() => {
              setBusy(true);
              claimDailyPlays(next.plays)
                .then(() => {
                  markClaim((n) => n + 1);
                  cue(next.coins ? 'coin_claim' : 'spark_gain');
                  onMessage?.({ kind: 'success', text: `領到了 ${reward}` });
                })
                .catch((e: unknown) => onMessage?.({ kind: 'error', text: errorText(e) }))
                .finally(() => {
                  setBusy(false);
                  void refresh();
                });
            }}
          />
        ) : next ? (
          <Body muted small>
            再玩 {next.plays - d.plays} 局拿 {reward}
          </Body>
        ) : (
          <Body muted small>
            今天的進度獎勵都領完了。
          </Body>
        )}
      </Pop>
    </Card>
  );
}

/** 俱樂部月卡 status with today's gems. Renders nothing when the pass feature is off. */
export function ClubCard({
  liveops,
  onOpenStore,
  onMessage,
}: {
  liveops: LiveOps | undefined;
  onOpenStore: () => void;
  onMessage?: (m: { kind: 'error' | 'success'; text: string }) => void;
}) {
  const s = useStyles();
  const names = useNames();
  const refresh = useRefreshRewards();
  const [busy, setBusy] = useState(false);
  const [claimVersion, markClaim] = useState(0);
  const c = liveops?.clubPass;
  if (!c) return null;
  if (!c.active)
    return (
      <Card style={s.bento} onPress={onOpenStore} label="看看俱樂部月卡">
        <Text style={s.kicker}>俱樂部月卡</Text>
        <Body small muted>
          每天 {names.gems}、{names.credits}上限提高、免廣告券。
        </Body>
      </Card>
    );
  return (
    <Card style={s.bento}>
      <Text style={s.kicker}>俱樂部月卡 · 剩 {c.daysLeft} 天</Text>
      <Pop event={claimVersion || undefined}>
        {c.dailyClaimed ? (
          <Body muted small>
            今天的 {c.dailyGems} {names.gems}領過了。
          </Body>
        ) : (
          <Button
            label={`領今天的 ${c.dailyGems} ${names.gems}`}
            kind="secondary"
            compact
            busy={busy}
            onPress={() => {
              setBusy(true);
              claimClubDaily()
                .then(() => {
                  markClaim((n) => n + 1);
                  cue('gem_claim');
                  onMessage?.({ kind: 'success', text: `領到了 ${c.dailyGems} ${names.gems}` });
                })
                .catch((e: unknown) => onMessage?.({ kind: 'error', text: errorText(e) }))
                .finally(() => {
                  setBusy(false);
                  void refresh();
                });
            }}
          />
        )}
      </Pop>
      <Text style={s.caption}>免廣告券今天剩 {Math.max(0, c.adFreeTickets.perDay - c.adFreeTickets.usedToday)} 張</Text>
    </Card>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    caption: { color: palette.inkSoft, fontSize: font.caption, textAlign: 'center' },
    bento: { flexGrow: 1, flexBasis: 150, gap: space.sm, borderRadius: radius.lg },
    kicker: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700', letterSpacing: 1 },
    big: { color: palette.ink, fontSize: font.display, fontWeight: '800' },
    of: { color: palette.inkSoft, fontSize: font.body, fontWeight: '600' },
    week: { flexDirection: 'row', gap: 4 },
    cell: {
      flex: 1,
      aspectRatio: 1,
      maxWidth: 32,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: palette.line,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cellDone: { backgroundColor: palette.navyFill, borderColor: palette.navyFill },
    cellToday: { borderWidth: 2, borderColor: palette.buzzer },
    cellSeven: { borderColor: palette.chalk, borderWidth: 2 },
    cellText: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    track: { height: 6, borderRadius: 3, backgroundColor: palette.line, overflow: 'hidden' },
    fill: { height: 6, backgroundColor: palette.buzzer },
  }),
);

/**
 * 靈感不足: never a dead end. A quiet sheet (only when the player tries to start) with every way forward: watch an
 * ad for +2 (when ads are live), play the free modes (ranked and friend rooms cost nothing), exchange 柯基幣 or 汪鑽,
 * or see 月卡 and packs. No countdown pressure, no red dot.
 */
export function LowSparksSheet({
  visible,
  onClose,
  liveops,
  nextCreditText,
  onNavigate,
  freeModes,
}: {
  visible: boolean;
  onClose: () => void;
  liveops: LiveOps | undefined;
  /** e.g. 「下一個靈感 12 分鐘後送達」 */
  nextCreditText?: string | null;
  onNavigate: (href: '/ranked' | '/room' | '/credits' | '/store') => void;
  /** which entry modes cost 0 靈感 in the published config */
  freeModes: { ranked: boolean; room: boolean };
}) {
  const palette = usePalette();
  const names = useNames();
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const go = (href: Parameters<typeof onNavigate>[0]) => {
    onClose();
    onNavigate(href);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={`${names.credits}不夠了`}>
      <Body muted small>
        {nextCreditText ?? `${names.credits}會自己慢慢回來。`}這段時間還有這些可以做：
      </Body>
      {msg ? (
        <Body small style={{ color: msg.kind === 'error' ? palette.wrong : palette.correct }}>
          {msg.text}
        </Body>
      ) : null}
      <AdRewardButton liveops={liveops} which="sparksRecharge" onMessage={setMsg} onDone={onClose} />
      {freeModes.ranked ? (
        <Button label="打一場排位（不用靈感）" kind="secondary" icon="trophy" onPress={() => go('/ranked')} />
      ) : null}
      {freeModes.room ? (
        <Button label="開好友房（不用靈感）" kind="secondary" icon="door" onPress={() => go('/room')} />
      ) : null}
      <Button
        label={`用${names.coins}或${names.gems}兌換`}
        kind="secondary"
        icon="refresh"
        onPress={() => go('/credits')}
      />
      <Button label="看看月卡與禮包" kind="quiet" onPress={() => go('/store')} />
    </Sheet>
  );
}
