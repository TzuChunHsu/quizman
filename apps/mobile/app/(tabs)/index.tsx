/**
 * The home page: the player, the corgi on its buzzer, three ways to play and today's chest, all on one screen. What waits
 * to be claimed is counted on the missions icon at the top (Owner 2026-12-25), so nothing pushes the game down the page.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArenaTile } from '../../src/components/arena-stage';
import { useHideAppTabs } from '../../src/components/app-navigation-shell';
import { ErrorView } from '../../src/components/campus';
import { Dialog, HudIconButton, PlayerHud, Sheet, type HudResource } from '../../src/components/game';
import { Strip, useRewardCount } from '../../src/components/home-rewards';
import { LevelUpMoment } from '../../src/components/level-up';
import { DailyChest, LowSparksSheet, SupplyPopup } from '../../src/components/liveops';
import { LoadingScene } from '../../src/components/loading-scene';
import { HomeBand, ModePoster } from '../../src/components/lobby';
import { FirstNamePrompt } from '../../src/components/first-name';
import { ReferralPrompt } from '../../src/components/referral-entry';
import { Body, Button, Floor, TransientNotice } from '../../src/components/ui';
import {
  boardNotice,
  categoryLabel,
  launchNotice,
  noticeDestination,
  noticeLabel,
  type Notice,
} from '../../src/lib/announcements.logic';
import { api, errorText, fetchHomeRepresentation, markAnnouncementRead, serverClock } from '../../src/lib/api';
import { xpFraction } from '../../src/lib/campus.logic';
import { formatDuration } from '../../src/lib/clock.logic';
import { useCosmeticEquipment } from '../../src/lib/cosmetics';
import { compactCount, fitHome, modeEntries, taipeiBoardDate } from '../../src/lib/home.logic';
import { useService } from '../../src/state/service';
import { useUpdateGate } from '../../src/state/update-gate';
import { clubReady } from '../../src/lib/liveops.logic';
import { useLiveOps } from '../../src/lib/liveops';
import { badgeText } from '../../src/lib/mail.logic';
import { missionsBadge } from '../../src/lib/missions.logic';
import { missionsQuery } from '../../src/lib/missions-query';
import { homeRankedOptions } from '../../src/lib/navigation-shell.logic';
import { profileQueryOptions } from '../../src/lib/profile-query';
import type { ConditionalValue } from '../../src/lib/request-optimizer';
import { pollInterval } from '../../src/lib/settings.logic';
import type { Me } from '../../src/lib/types';
import { useWarmPages } from '../../src/lib/warm-pages';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { contentColumn, space } from '../../src/theme';

/** The parts of the page with a height of their own, as they were last measured, so a return to the page never jumps. */
const measured = { page: 0, width: 0, hud: 0, foot: 0 };

interface Home {
  cards: string[];
  /** absent on servers older than announcements V2 */
  releaseId?: string;
  announcements: Notice[];
  maintenance: boolean;
}

export default function HomeScreen() {
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const setMe = useSession((s) => s.setMe);
  const currentUser = useSession((s) => s.me?.userId);
  const lowData = useSession((s) => !!s.settings.lowDataMode);
  const outfit = useCosmeticEquipment();
  const me = useQuery(profileQueryOptions((signal) => api<Me>('/v1/me', { signal })));
  const queryClient = useQueryClient();
  const homeKey = ['home', me.data?.userId] as const;
  const home = useQuery({
    queryKey: homeKey,
    queryFn: ({ signal }) => fetchHomeRepresentation(queryClient.getQueryData<ConditionalValue<Home>>(homeKey), signal),
    enabled: !!me.data?.userId,
    select: (representation) => representation.data,
  });
  const focused = useIsFocused();
  const mailCount = useQuery({
    staleTime: 30_000,
    queryKey: ['mail-count'],
    queryFn: () => api<{ unread: number; claimable: number }>('/v1/me/mail/unread-count'),
    enabled: focused && !!me.data?.userId,
    refetchInterval: pollInterval(lowData, 5 * 60_000),
  });
  // operations-ready §3: the red dot counts rewards waiting; the entry hides while missions are off
  const missions = useQuery({
    ...missionsQuery,
    enabled: focused && !!me.data?.userId,
    refetchInterval: pollInterval(lowData, 5 * 60_000),
  });
  const liveops = useLiveOps();
  useWarmPages(me.data?.userId, !!home.data && !lowData);
  const updating = useUpdateGate((x) => !!x.gate);
  const maintenance = useService((x) => x.maintenance);
  const blocked = updating || maintenance || !!home.data?.maintenance;
  const rewards = useRewardCount(liveops.data);
  const [chooseRank, setChooseRank] = useState(false);
  const rankAfterLowSparks = useRef(false);

  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [size, setSize] = useState({ ...measured });
  const note = (part: Partial<typeof measured>) => {
    const now = { ...measured, ...part };
    if ((Object.keys(now) as (keyof typeof measured)[]).every((k) => Math.abs(now[k] - measured[k]) < 1)) return;
    Object.assign(measured, now);
    setSize(now);
  };
  const [lowSparks, setLowSparks] = useState(false);
  const [askingReferral, setAskingReferral] = useState(false);
  // the player whose name is settled; the other windows wait for that
  const [named, setNamed] = useState<string | null>(null);
  // urgent notices closed in this app session; the server's read mark keeps them closed after that
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  useEffect(() => {
    if (me.data) setMe(me.data);
  }, [me.data, setMe]);

  useHideAppTabs(me.isLoading);
  if (me.isLoading) return <LoadingScene title="柯基正在暖身…" />;
  if (me.error || !me.data)
    return (
      <Floor style={{ justifyContent: 'center', padding: space.lg }}>
        <ErrorView text={errorText(me.error)} onRetry={() => void me.refetch()} />
      </Floor>
    );

  const m = me.data;
  const c = m.credits;
  const names = d.resources.displayNames;
  const now = serverClock.now();
  const resources: HudResource[] = m.wallet
    ? [
        ...(c
          ? [
              {
                kind: 'play_credit' as const,
                label: names.play_credit,
                value: compactCount(c.free + c.reserve),
                balance: c.free + c.reserve,
                onPress: () => router.push('/credits'),
              },
            ]
          : []),
        { kind: 'coins', label: names.coins, value: compactCount(m.wallet.coins), balance: m.wallet.coins },
        {
          kind: 'gems',
          label: names.gems,
          value: compactCount(m.wallet.gems),
          balance: m.wallet.gems,
          ...(liveops.data?.topUps ? { onPress: () => router.push('/store') } : {}),
        },
      ]
    : [];
  const xpLabel = m.xp.toNext === null ? `等級 ${m.xp.level}・已滿級` : `經驗 ${m.xp.intoLevel} / ${m.xp.toNext}`;
  const notice = boardNotice(home.data?.announcements);
  // an unread urgent notice, else the once-per-player login popup (operations-ready §7)
  const urgent = launchNotice(home.data?.announcements, dismissed);
  const allowName = focused && !blocked && !!home.data && !urgent && !lowSparks && !chooseRank;
  const allowPrompt = allowName && named === m.userId;
  const urgentDestination = urgent ? noticeDestination(urgent, Platform.OS) : null;
  const closeUrgent = () => {
    if (!urgent) return;
    setDismissed((s) => new Set(s).add(urgent.announcement_id));
    const releaseId = home.data?.releaseId;
    if (releaseId)
      void markAnnouncementRead(releaseId, urgent.announcement_id)
        .then(() => queryClient.invalidateQueries({ queryKey: ['announcements'] }))
        .catch(() => null); // still closed for this session; the next launch asks again
  };
  const posters = modeEntries(home.data?.cards).filter((e) => e.key !== 'room' || d.roomsEnabled);
  const width = Math.min(size.width || screen.width, contentColumn.maxWidth);
  const page = size.page || screen.height - insets.bottom - 62;
  const fixed = (size.hud || insets.top + 128) + (size.foot || 114) + space.xl + space.sm + space.md;
  const fit = fitHome(width, page - fixed, posters.length);
  const noCredits = !!c && c.free + c.reserve < d.entryCost.CLASSIC;
  const start = () => (noCredits ? setLowSparks(true) : router.push('/classic'));

  return (
    <Floor>
      <Sheet visible={chooseRank && !blocked && !urgent} title="排位競技" onClose={() => setChooseRank(false)}>
        {homeRankedOptions.map(({ mode, title }) => (
          <ArenaTile
            key={mode}
            variant={mode === 'TEXT_ENTRY' ? 'duel' : 'quick'}
            title={title}
            disabled={mode === 'TEXT_ENTRY' && !d.quizDuel.ranked}
            caption={m.isGuest ? '需綁定帳號' : mode === 'TEXT_ENTRY' && !d.quizDuel.ranked ? '尚未開放' : '排位賽'}
            onPress={() => {
              if (mode === 'TEXT_ENTRY' && !d.quizDuel.ranked) return;
              setChooseRank(false);
              if (m.isGuest) router.push('/settings?section=account');
              else router.push({ pathname: '/ranked', params: { mode, start: '1' } });
            }}
          />
        ))}
      </Sheet>
      <ScrollView
        contentContainerStyle={[styles.page, contentColumn]}
        showsVerticalScrollIndicator={false}
        // the page fits; it only moves when large text or an extra line needs more room
        alwaysBounceVertical={false}
        onLayout={(e) => note({ page: e.nativeEvent.layout.height, width: e.nativeEvent.layout.width })}
      >
        <View onLayout={(e) => note({ hud: e.nativeEvent.layout.height })}>
          <PlayerHud
            nickname={m.nickname}
            outfit={outfit.data}
            level={m.xp.level}
            xpFraction={xpFraction(m.xp.intoLevel, m.xp.toNext)}
            xpLabel={xpLabel}
            resources={resources}
            onPressPlayer={() => router.push('/profile')}
            onPressAvatar={() => router.push('/wardrobe')}
            trailing={
              <View style={styles.hudButtons}>
                {missions.data?.enabled ? (
                  <HudIconButton
                    label="任務"
                    icon="mission"
                    badge={missionsBadge(rewards)}
                    onPress={() => router.push('/missions')}
                  />
                ) : null}
                <HudIconButton
                  label="官方信箱"
                  icon="mail"
                  badge={badgeText(mailCount.data)}
                  onPress={() => router.push('/mail')}
                />
              </View>
            }
          />
          {/* the missions icon counts this one too; it needs a line of its own only while missions are off */}
          {!blocked &&
          missions.data?.enabled === false &&
          !m.isGuest &&
          currentUser === m.userId &&
          clubReady(liveops.data?.clubPass) ? (
            <View style={{ paddingHorizontal: space.lg }}>
              <Strip text="月卡福利待領取 ›" tone="gold" onPress={() => router.push('/store')} />
            </View>
          ) : null}
        </View>
        <HomeBand
          width={width}
          height={fit.band}
          cost={d.entryCost.CLASSIC}
          costLabel={names.play_credit}
          hint
          onStart={start}
        />
        <View style={[styles.posters, { gap: fit.gap }]}>
          {posters.map((e) => (
            <ModePoster
              key={e.key}
              entry={e}
              width={fit.poster}
              note={e.key !== 'topics' && d.entryCost[e.key === 'room' ? 'ROOM' : 'RANKED'] === 0 ? '免費' : e.caption}
              onPress={() => (e.key === 'ranked' ? setChooseRank(true) : router.navigate(e.href))}
            />
          ))}
        </View>
        <View style={styles.foot} onLayout={(e) => note({ foot: e.nativeEvent.layout.height })}>
          {home.data?.maintenance ? <Strip tone="red" text="系統維護中，部分功能暫停；已開始的對局不受影響" /> : null}
          {home.data?.maintenance ? null : c && noCredits ? (
            <Strip
              text={
                c.nextCreditAt
                  ? `${formatDuration(Date.parse(c.nextCreditAt) - now)} 後恢復 1 點${names.play_credit}`
                  : `${names.play_credit}用完了，看看還能做什麼`
              }
              onPress={() => setLowSparks(true)}
            />
          ) : m.isGuest ? (
            <Strip text="綁定帳號，換手機也不會遺失" onPress={() => router.push('/settings?section=account')} />
          ) : notice ? (
            <Strip
              text={notice.title}
              label={`${taipeiBoardDate(now)}，${noticeLabel(notice)}`}
              onPress={() => {
                const to = notice.home_banner ? noticeDestination(notice, Platform.OS) : null;
                if (to?.kind === 'screen') router.push(to.route as never);
                else router.push('/announcements');
              }}
            />
          ) : null}
          <DailyChest liveops={liveops.data} onMessage={setMsg} />
        </View>
        {allowPrompt && !askingReferral && <LevelUpMoment user={me.data?.userId} />}
      </ScrollView>
      <Dialog
        visible={focused && !updating && !maintenance && !!urgent}
        title={urgent ? `【${categoryLabel(urgent.category)}】${urgent.title}` : ''}
        onClose={closeUrgent}
      >
        <Body>{urgent?.body ?? ''}</Body>
        {urgentDestination && (
          <Button
            label={urgentDestination.label}
            onPress={() => {
              closeUrgent();
              if (urgentDestination.kind === 'screen') router.push(urgentDestination.route as never);
              else void Linking.openURL(urgentDestination.url);
            }}
          />
        )}
        <Button label="知道了" kind="secondary" onPress={closeUrgent} />
      </Dialog>
      <FirstNamePrompt key={`name:${m.userId}`} me={m} allowed={allowName} onSettled={() => setNamed(m.userId)} />
      <ReferralPrompt key={`referral:${m.userId}`} allowed={allowPrompt} onOpenChange={setAskingReferral} />
      <SupplyPopup
        key={m.userId}
        liveops={currentUser === m.userId ? liveops.data : undefined}
        userId={m.userId}
        isGuest={m.isGuest}
        announcementOpen={askingReferral || !allowPrompt}
        onMessage={setMsg}
      />
      <LowSparksSheet
        visible={lowSparks && !blocked && !urgent}
        onClose={() => setLowSparks(false)}
        onDismiss={() => {
          if (!rankAfterLowSparks.current) return;
          rankAfterLowSparks.current = false;
          setChooseRank(true);
        }}
        liveops={liveops.data}
        nextCreditText={
          c?.nextCreditAt
            ? `下一個${names.play_credit} ${formatDuration(Date.parse(c.nextCreditAt) - now)} 後送達。`
            : null
        }
        freeModes={{ ranked: d.entryCost.RANKED === 0, room: d.entryCost.ROOM === 0 }}
        onNavigate={(href) => {
          if (href !== '/ranked') router.navigate(href);
          // iOS cannot present a second native modal while the first one is dismissing.
          else if (Platform.OS === 'ios') rankAfterLowSparks.current = true;
          else setChooseRank(true);
        }}
      />
      <TransientNotice notice={msg} floating />
    </Floor>
  );
}

const styles = StyleSheet.create({
  // on a tall phone the pieces spread out
  page: { flexGrow: 1, justifyContent: 'space-between', paddingBottom: space.md },
  hudButtons: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  posters: { flexDirection: 'row', justifyContent: 'center', marginTop: space.xl },
  foot: { paddingHorizontal: space.lg, gap: 6, marginTop: space.sm },
});
