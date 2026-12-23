import { showPrize } from './RewardChest';
import { CLUB_BADGE } from '../lib/badge-art';
import { rewardUnit } from '../lib/rewarded';
/**
 * 2026Q4 live-ops pieces shared by the lobby, 造型館, the result screen and the low-靈感 sheet: the rewarded-ad
 * button, the 每週補給 card, the daily-plays card and the club status line. Quiet by design: no red dots, no popups.
 */
import { useSession } from '../state/session';
import { useRouter, usePathname } from 'expo-router';
import { Image } from 'expo-image';
import { loginSupply } from '../lib/lobby.logic';
import { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card } from './ui';
import { Icon, ResourceIcon } from './icons';
import { stageChrome as ink } from '../lib/stage-chrome';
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
  dark = false,
}: {
  liveops: LiveOps | undefined;
  dark?: boolean;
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
      const receipt = await watchAndClaim(which, {
        useTicket: !pending.data && b.kind === 'ticket',
        recoverOnly: !!pending.data,
        context,
      });
      const amount = (n: unknown) => (typeof n === 'number' && n > 0 ? n : 0);
      const paid = {
        coins: amount(receipt.reward.coins),
        credits: amount(receipt.reward.credits),
        gems: amount(receipt.reward.gems),
      };
      // close the sheet this button sits in before the reward opens over it
      onDone?.();
      showPrize(supplyDayText(paid, names) || '廣告獎勵已入帳。', paid);
      await refresh();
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
        disabled={!pending.data && b.kind === 'off'}
        busy={busy}
        onPress={() => void go()}
      />
      <Text style={[s.caption, dark && s.stageCaption]}>
        {pending.data ? '等伺服器驗證後，就可以領取這次的獎勵。' : b.caption}
      </Text>
    </View>
  );
}

/** Manual recovery after dismissing the login card. */
export function SupplyCard({
  liveops,
  onMessage,
}: {
  liveops: LiveOps | undefined;
  onMessage?: (m: { kind: 'error' | 'success'; text: string }) => void;
}) {
  const s = useStyles();
  const refresh = useRefreshRewards();
  const [busy, setBusy] = useState(false);
  const names = useNames();
  const router = useRouter();
  const guest = useSession((s) => s.me?.isGuest);
  const w = liveops?.weeklySupply;
  if (guest && w?.nextDay && !w.claimedToday)
    return (
      <Button kind="quiet" label="綁定帳號後領取每日補給" onPress={() => router.push('/settings?section=account')} />
    );
  if (!w) return null;
  if (w.claimedToday || !w.nextDay) return null;
  return (
    <View style={{ width: '100%' }}>
      <Button
        label="領取今日補給"
        kind="secondary"
        busy={busy}
        onPress={() => {
          if (busy) return;
          setBusy(true);
          void claimSupply()
            .then((paid) => {
              cue('gift_open');
              showPrize(supplyDayText(paid.reward, names), paid.reward);
            })
            .catch((e: unknown) => onMessage?.({ kind: 'error', text: errorText(e) }))
            .finally(() => {
              setBusy(false);
              void refresh();
            });
        }}
      />
    </View>
  );
}

/** Only the first lobby visit of an authenticated session may open this dialog. */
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
  const path = usePathname();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const w = liveops?.weeklySupply;
  const key = userId && settings.today ? supplyPopupKey(userId, settings.today) : null;
  const attempted = useRef(false);
  const [active, setActive] = useState(true);
  useEffect(() => {
    const stop = () => {
      loginSupply.consume();
      setActive(false);
      setOpenKey(null);
    };
    if (path !== '/' || isGuest) {
      stop();
      return;
    }
    const sub = AppState.addEventListener('change', (v) => {
      if (v === 'background') stop();
    });
    return () => {
      sub.remove();
    };
  }, [path, isGuest]);
  const eligible = shouldShowSupplyPopup({ settings, supply: w, shownToday: 0, announcementOpen, isGuest });
  useEffect(() => {
    if (!active || attempted.current || announcementOpen || !liveops || !key || path !== '/') return;
    let live = true;
    void AsyncStorage.getItem(key)
      .then((stored) => {
        if (!live || attempted.current) return;
        attempted.current = true;
        if (!loginSupply.consume() || !eligible || stored !== null || AppState.currentState !== 'active') return;
        setOpenKey(key);
        return AsyncStorage.setItem(key, '1');
      })
      .catch(() => {
        if (live) {
          attempted.current = true;
          loginSupply.consume();
        }
      });
    return () => {
      live = false;
    };
  }, [active, announcementOpen, liveops, key, path, eligible]);
  useEffect(() => {
    if (!eligible) setOpenKey(null);
  }, [eligible]);
  const open = !!key && openKey === key && active && eligible && path === '/';
  if (!w || !open) return null;
  const today = w.nextDay ? w.days[w.nextDay - 1] : null;
  const close = () => setOpenKey(null);
  return (
    <Dialog visible={open} title="每日簽到" onClose={busy ? () => {} : close}>
      {!!failure && <Body>{failure}</Body>}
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
              .then((paid) => {
                cue('gift_open');
                close();
                showPrize(supplyDayText(paid.reward, names), paid.reward);
              })
              .catch((e: unknown) => setFailure(errorText(e)))
              .finally(() => {
                setBusy(false);
                void refresh();
              });
          }}
        />
      ) : null}
      <Button disabled={busy} label="之後再說" kind="quiet" onPress={close} />
    </Dialog>
  );
}

const liveOpArt = {
  daily: require('../../assets/round2/studio-daily-run.webp'),
  club: require('../../assets/round2/studio-club-pass.webp'),
};

function LiveOpArt({ mode }: { mode: keyof typeof liveOpArt }) {
  return (
    <View pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}>
      <Image
        source={liveOpArt[mode]}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        contentPosition="right"
        accessible={false}
      />
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: mode === 'daily' ? 'rgba(12, 20, 34, 0.62)' : 'rgba(28, 20, 42, 0.68)' },
        ]}
      />
    </View>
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
    <Card style={[s.bento, s.dailyStage]}>
      <LiveOpArt mode="daily" />
      <View style={s.stageLabel}>
        <Icon name="flag" size={19} color={ink.ice} />
        <Text style={s.stageKicker}>今日進度</Text>
      </View>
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
                .then((paid) => {
                  markClaim((n) => n + 1);
                  cue(next.coins ? 'coin_claim' : 'spark_gain');
                  showPrize(supplyDayText(paid, names), paid);
                })
                .catch((e: unknown) => onMessage?.({ kind: 'error', text: errorText(e) }))
                .finally(() => {
                  setBusy(false);
                  void refresh();
                });
            }}
          />
        ) : next ? (
          <Body style={s.stageCopy} small>
            再玩 {next.plays - d.plays} 局拿 {reward}
          </Body>
        ) : (
          <Body style={s.stageCopy} small>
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
      <Card style={[s.bento, s.clubStage]} onPress={onOpenStore} label="看看俱樂部月卡">
        <LiveOpArt mode="club" />
        <View style={s.stageLabel}>
          <Image source={CLUB_BADGE} style={s.crest} accessible={false} />
          <Text style={s.stageKicker}>俱樂部月卡</Text>
        </View>
        <Text style={s.clubText}>
          {`每天領${names.gems}`}
          {'\n'}
          {names.credits}上限變多
        </Text>
      </Card>
    );
  return (
    <Card style={[s.bento, s.clubStage]}>
      <LiveOpArt mode="club" />
      <View style={s.stageLabel}>
        <Image source={CLUB_BADGE} style={s.crest} accessible={false} />
        <Text style={s.stageKicker}>俱樂部月卡</Text>
      </View>
      <Text style={s.clubText}>剩 {c.daysLeft} 天</Text>
      <Pop event={claimVersion || undefined}>
        {c.dailyClaimed ? (
          <Body style={s.stageCopy} small>
            今天的 {c.dailyGems} {names.gems}領過了。
          </Body>
        ) : (
          <Button
            label={`領今天的 ${c.dailyGems} ${names.gems}${c.dailyCoins ? `和 ${c.dailyCoins} ${names.coins}` : ''}`}
            kind="secondary"
            compact
            busy={busy}
            onPress={() => {
              setBusy(true);
              claimClubDaily()
                .then((paid) => {
                  markClaim((n) => n + 1);
                  cue('gem_claim');
                  showPrize(`${paid.gems} ${names.gems}`, paid);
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
      {liveops.ads && liveops.ads.provider !== 'none' ? (
        <Text style={s.stageCaption}>
          免廣告券今天剩 {Math.max(0, c.adFreeTickets.perDay - c.adFreeTickets.usedToday)} 張
        </Text>
      ) : null}
    </Card>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    caption: { color: palette.inkSoft, fontSize: font.caption, textAlign: 'center' },
    bento: { flexBasis: '100%', minWidth: 0, gap: space.sm, borderRadius: radius.lg },
    stageLabel: {
      flexDirection: 'row',
      gap: 6,
      alignItems: 'center',
      alignSelf: 'flex-start',
      maxWidth: '100%',
      backgroundColor: 'rgba(12, 20, 34, 0.86)',
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 6,
    },
    stageKicker: { color: ink.ink, fontSize: font.small, fontWeight: '800', flexShrink: 1 },
    stageCopy: { color: ink.soft },
    stageCaption: { color: ink.soft, fontSize: font.caption },
    dailyStage: { overflow: 'hidden', backgroundColor: ink.panel, borderColor: ink.seam },
    // the corgi holds the pass on the right half
    clubText: { color: '#FFFFFF', fontSize: font.body, lineHeight: 23, fontWeight: '800', maxWidth: '55%' },
    crest: { width: 32, height: 32 },
    clubStage: { overflow: 'hidden', backgroundColor: '#241B35', borderColor: 'rgba(229, 196, 131, 0.4)' },
    big: { color: ink.ice, fontSize: font.display, fontWeight: '800' },
    of: { color: ink.soft, fontSize: font.body, fontWeight: '600' },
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
    track: { height: 6, borderRadius: 3, backgroundColor: ink.seam, overflow: 'hidden' },
    fill: { height: 6, backgroundColor: ink.ice },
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
  onDismiss,
  liveops,
  nextCreditText,
  onNavigate,
  freeModes,
}: {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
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
    <Sheet visible={visible} onClose={onClose} onDismiss={onDismiss} title={`${names.credits}不夠了`}>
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
        <Button label="打一場排位（不用靈感）" kind="secondary" onPress={() => go('/ranked')} />
      ) : null}
      {freeModes.room ? <Button label="開好友房（不用靈感）" kind="secondary" onPress={() => go('/room')} /> : null}
      <Button label={`用${names.coins}或${names.gems}兌換`} kind="secondary" onPress={() => go('/credits')} />
      <Button label="看看月卡與禮包" kind="quiet" onPress={() => go('/store')} />
    </Sheet>
  );
}
