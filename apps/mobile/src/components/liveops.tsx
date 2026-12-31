import { useClaimGate } from '../lib/use-claim-gate';
import { useQueryClient } from '@tanstack/react-query';
import { openPrize, showPrize } from './RewardChest';
import { CLUB_BADGE } from '../lib/badge-art';
import { rewardUnit } from '../lib/rewarded';
/**
 * Live-ops pieces shared by the home page, 造型館, the result screen and the low-靈感 sheet: the rewarded-ad button,
 * the 每週補給 card, today's chest and the club pass.
 */
import { useSession } from '../state/session';
import { useRouter, usePathname } from 'expo-router';
import { Image } from 'expo-image';
import { loginSupply } from '../lib/lobby.logic';
import { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { Body, Button } from './ui';
import { CutPanel, LEAN, LeanBar } from './block';
import { Icon, ResourceIcon } from './icons';
import { Dialog, Sheet } from './game';
import { errorText } from '../lib/api';
import { cue } from '../lib/feedback';
import { Pop } from './play-feedback';
import {
  clubReady,
  adButton,
  canPlayAd,
  nextPlaysTier,
  withClaimedTier,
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
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, space } from '../theme';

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
  const { busy, begin, finish } = useClaimGate(false);
  const pending = usePendingAd(which, context);
  const p = placement(liveops, which);
  const b = adButton(p, names, {
    canPlay: canPlayAd(liveops?.ads.provider ?? 'none', __DEV__, rewardUnit(which)),
    now: Date.now(),
  });
  const go = async () => {
    if (!begin(true)) return;
    try {
      const receipt = await watchAndClaim(which, {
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
      // Local refusal or an unfilled view cannot change the wallet, credits, or daily counters.
      if (!(e instanceof Error && e.name === 'RewardedAdIncomplete')) await refresh();
    } finally {
      finish();
      void pending.refetch();
    }
  };
  if (!pending.data && b.kind === 'none') return null;
  return (
    <View style={{ gap: 4 }}>
      <Button
        label={pending.data ? '確認上次獎勵' : b.label}
        kind="secondary"
        disabled={!pending.data && b.kind === 'off'}
        busy={busy}
        onPress={() => void go()}
      />
      <Text style={s.caption}>{pending.data ? '確認中，稍等一下就能領獎。' : b.caption}</Text>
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
  const refresh = useRefreshRewards();
  const { busy, begin, finish } = useClaimGate(false);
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
        busy={busy}
        onPress={() => {
          if (!begin(true)) return;
          void claimSupply()
            .then((paid) => {
              cue('gift_open');
              showPrize(supplyDayText(paid.reward, names), paid.reward);
            })
            .catch((e: unknown) => onMessage?.({ kind: 'error', text: errorText(e) }))
            .finally(() => {
              return refresh().finally(finish);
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
  const { busy, begin, finish } = useClaimGate(false);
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
          <View key={i} style={s.cell}>
            <View
              style={[
                StyleSheet.absoluteFill,
                LEAN,
                s.cellFace,
                i === 6 && s.cellSeven,
                i === w.claimedDays && !w.claimedToday && s.cellToday,
                i < w.claimedDays && s.cellDone,
              ]}
            />
            {i < w.claimedDays ? (
              <Icon name="check" size={17} color={palette.white} />
            ) : (
              <Text
                allowFontScaling={false}
                style={[s.cellText, i === w.claimedDays && !w.claimedToday && { color: '#4A2300' }]}
              >
                {i + 1}
              </Text>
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
            if (!begin(true)) return;
            claimSupply()
              .then((paid) => {
                cue('gift_open');
                close();
                showPrize(supplyDayText(paid.reward, names), paid.reward);
              })
              .catch((e: unknown) => setFailure(errorText(e)))
              .finally(() => {
                return refresh().finally(finish);
              });
          }}
        />
      ) : null}
      <Button disabled={busy} label="之後再說" kind="quiet" onPress={close} />
    </Dialog>
  );
}

const CLUB_ART = require('../../assets/round2/studio-club-pass.webp') as number;
const DAILY_CHEST = {
  closed: require('../../assets/ui/quest/chest-daily-locked.webp') as number,
  ready: require('../../assets/ui/quest/chest-daily-ready.webp') as number,
  opened: require('../../assets/ui/quest/chest-daily-opened.webp') as number,
};

/** 今日寶箱: how many more games open today's next chest. It stands on the stage, with no box around it. */
export function DailyChest({
  liveops,
  onMessage,
}: {
  liveops: LiveOps | undefined;
  onMessage?: (m: { kind: 'error' | 'success'; text: string }) => void;
}) {
  const s = useStyles();
  const names = useNames();
  const qc = useQueryClient();
  const refresh = useRefreshRewards();
  const { busy, begin, finish } = useClaimGate(false);
  const d = liveops?.dailyPlays;
  if (!d) return null;
  const next = nextPlaysTier(d);
  const max = d.tiers[d.tiers.length - 1]?.plays ?? 1;
  const ready = !!next?.reached;
  const open = () => {
    if (!next) return;
    if (!begin(true)) return;
    const uid = useSession.getState().me?.userId;
    const chest = openPrize('今日寶箱');
    claimDailyPlays(next.plays)
      .then((paid) => {
        if (!uid || useSession.getState().me?.userId !== uid) {
          chest.drop();
          return;
        }
        chest.show(supplyDayText(paid, names), paid);
        // the row moves on under the dialog, once, instead of when every refresh has come back
        qc.setQueryData<LiveOps>(['liveops', uid], (old) => old && withClaimedTier(old, next.plays));
      })
      .catch((e: unknown) => {
        chest.drop();
        onMessage?.({ kind: 'error', text: errorText(e) });
      })
      .finally(() => {
        finish();
        void refresh();
      });
  };
  // every state has the same three places with the same sizes: opening a chest never moves the page
  return (
    <View style={s.chestRow}>
      <Image
        source={ready ? DAILY_CHEST.ready : next ? DAILY_CHEST.closed : DAILY_CHEST.opened}
        style={s.chest}
        contentFit="contain"
        transition={0}
        accessible={false}
      />
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text style={s.chestText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
          {ready ? '寶箱可以開了！' : next ? `今天再玩 ${next.plays - d.plays} 局開寶箱` : '今天的寶箱都開完了'}
        </Text>
        <LeanBar fraction={d.plays / max} steps={max} label={`今天玩了 ${Math.min(d.plays, max)} 局，共 ${max} 局`} />
      </View>
      <View style={s.chestSide}>
        {ready ? (
          <Button label="打開" compact busy={busy} onPress={open} />
        ) : next ? (
          <View
            style={s.chestNext}
            accessible
            accessibilityLabel={`下一個寶箱：${supplyDayText({ coins: next.coins, credits: next.credits }, names)}`}
          >
            <ResourceIcon kind={next.coins ? 'coins' : 'play_credit'} size={26} />
            <Text style={s.chestAmount}>{next.coins || next.credits}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** 俱樂部月卡 with today's gems, for a player who has it. */
export function ClubCard({
  liveops,
  onMessage,
}: {
  liveops: LiveOps | undefined;
  onMessage?: (m: { kind: 'error' | 'success'; text: string }) => void;
}) {
  const s = useStyles();
  const names = useNames();
  const refresh = useRefreshRewards('club');
  const { busy, begin, finish } = useClaimGate(false);
  const [claimVersion, markClaim] = useState(0);
  const c = liveops?.clubPass;
  if (!liveops || !c?.active) return null;
  return (
    <CutPanel gold tone="purple" style={s.club}>
      <Image source={CLUB_ART} style={s.clubArt} contentFit="cover" contentPosition="right" accessible={false} />
      <View style={s.clubHead}>
        <Image source={CLUB_BADGE} style={s.crest} accessible={false} />
        <Text style={s.chestText}>俱樂部月卡</Text>
      </View>
      <Text style={s.clubText}>剩 {c.daysLeft} 天</Text>
      <Pop event={claimVersion || undefined}>
        {!clubReady(c) ? (
          <Text style={s.clubText}>{c.dailyClaimed ? '今日福利已領取' : '今日沒有可領取的福利'}</Text>
        ) : (
          <Button
            label={`領取 ${supplyDayText({ gems: c.dailyGems, coins: c.dailyCoins }, names)}`}
            compact
            busy={busy}
            onPress={() => {
              const user = useSession.getState().me?.userId;
              if (!user) return;
              if (!begin(true)) return;
              claimClubDaily()
                .then((paid) => {
                  if (useSession.getState().me?.userId !== user || paid.replayed) return;
                  markClaim((n) => n + 1);
                  cue(paid.gems ? 'gem_claim' : 'coin_claim');
                  showPrize(supplyDayText(paid, names), paid);
                })
                .catch((e: unknown) => onMessage?.({ kind: 'error', text: errorText(e) }))
                .finally(() => {
                  return refresh().finally(finish);
                });
            }}
          />
        )}
      </Pop>
    </CutPanel>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    caption: { color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.caption, textAlign: 'center' },
    chestRow: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 62 },
    chestSide: { width: 84, alignItems: 'stretch', justifyContent: 'center' },
    chestNext: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
    chestAmount: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 20, lineHeight: 26 },
    chest: { width: 72, height: 60 },
    chestText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 18, lineHeight: 23 },
    club: { gap: space.sm },
    clubArt: { position: 'absolute', right: 6, top: 6, bottom: 12, width: '46%', borderRadius: 6 },
    clubHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    // the corgi holds the pass on the right half
    clubText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.body, lineHeight: 23, maxWidth: '55%' },
    crest: { width: 32, height: 32 },
    week: { flexDirection: 'row', gap: 6, justifyContent: 'center' },
    cell: { flex: 1, aspectRatio: 0.92, maxWidth: 40, alignItems: 'center', justifyContent: 'center' },
    cellFace: { borderRadius: 6, backgroundColor: palette.navyDeep },
    cellDone: { backgroundColor: palette.correctFill },
    cellToday: { backgroundColor: '#FFC021' },
    cellSeven: { borderWidth: 3, borderColor: palette.chalk },
    cellText: { color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.body },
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
      {liveops?.topUps ? <Button label="看看月卡與禮包" kind="quiet" onPress={() => go('/store')} /> : null}
    </Sheet>
  );
}
