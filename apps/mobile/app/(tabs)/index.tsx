import { ArenaTile } from '../../src/components/arena-stage';
import { stageChrome as ink } from '../../src/lib/stage-chrome';
import { Hero, ModeCard, Goal, LobbyBackdrop } from '../../src/components/lobby';
import { Image } from 'expo-image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ErrorView, ProgressBar } from '../../src/components/campus';
import { useHideAppTabs } from '../../src/components/app-navigation-shell';
import { homeRankedOptions } from '../../src/lib/navigation-shell.logic';
import { LoadingScene } from '../../src/components/loading-scene';
import { Sheet, Dialog, HudIconButton, PlayerHud, type HudResource } from '../../src/components/game';
import { ClubCard, DailyPlaysCard, LowSparksSheet, SupplyCard, SupplyPopup } from '../../src/components/liveops';
import { TopicCard } from '../../src/components/topic';
import { Banner, TransientNotice, Body, Button, Display, Floor } from '../../src/components/ui';
import { api, errorText, fetchHomeRepresentation, markAnnouncementRead, serverClock } from '../../src/lib/api';
import {
  categoryLabel,
  noticeDestination,
  noticeLabel,
  boardNotice,
  launchNotice,
  type Notice,
} from '../../src/lib/announcements.logic';
import type { ConditionalValue } from '../../src/lib/request-optimizer';
import { pollInterval } from '../../src/lib/settings.logic';
import { profileQueryOptions } from '../../src/lib/profile-query';
import { CATEGORY_LABELS, xpFraction } from '../../src/lib/campus.logic';
import { useCosmeticEquipment, useHomeThemes } from '../../src/lib/cosmetics';
import { homeThemePalette } from '../../src/lib/theme.logic';
import { formatDuration } from '../../src/lib/clock.logic';
import { compactCount, creditText, modeEntries, taipeiBoardDate } from '../../src/lib/home.logic';
import { useLiveOps } from '../../src/lib/liveops';
import { badgeText } from '../../src/lib/mail.logic';
import { missionsBadge } from '../../src/lib/missions.logic';
import { missionsQuery } from '../../src/lib/missions-query';
import { sortTopics, type TopicCatalog } from '../../src/lib/topics.logic';
import type { Me } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import {
  contentColumn,
  HomePaletteContext,
  DISPLAY_FONT,
  font,
  useScheme,
  usePalette,
  makeThemedStyles,
  radius,
  space,
} from '../../src/theme';

interface Home {
  cards: string[];
  /** absent on servers older than announcements V2 */
  releaseId?: string;
  announcements: Notice[];
  maintenance: boolean;
}

export default function HomeScreen() {
  const equipment = useCosmeticEquipment();
  const catalog = useHomeThemes();
  const theme = catalog.data?.enabled
    ? catalog.data.themes.find((t) => t.assetId && t.assetId === equipment.data?.home_theme?.assetId)
    : undefined;
  const palette = useMemo(
    () => (theme ? homeThemePalette(theme.manifest.fallback_theme_id, theme.manifest.color_tokens) : null),
    [theme],
  );
  return (
    <HomePaletteContext.Provider value={palette}>
      <HomeContent night={theme ? theme.manifest.fallback_theme_id === 'minimal-dark' : undefined} />
    </HomePaletteContext.Provider>
  );
}

function HomeContent({ night }: { night?: boolean }) {
  const scheme = useScheme();
  const palette = usePalette();
  const styles = useStyles();
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const setMe = useSession((s) => s.setMe);
  const currentUser = useSession((s) => s.me?.userId);
  const lowData = useSession((s) => !!s.settings.lowDataMode);
  const me = useQuery(profileQueryOptions((signal) => api<Me>('/v1/me', { signal })));
  const queryClient = useQueryClient();
  const homeKey = ['home', me.data?.userId] as const;
  const home = useQuery({
    queryKey: homeKey,
    queryFn: ({ signal }) => fetchHomeRepresentation(queryClient.getQueryData<ConditionalValue<Home>>(homeKey), signal),
    enabled: !!me.data?.userId,
    select: (representation) => representation.data,
  });
  const mailCount = useQuery({
    queryKey: ['mail-count'],
    queryFn: () => api<{ unread: number; claimable: number }>('/v1/me/mail/unread-count'),
    refetchInterval: pollInterval(lowData, 5 * 60_000),
  });
  // operations-ready §3: the red dot counts rewards waiting; the entry hides while missions are off
  const missions = useQuery({
    ...missionsQuery,
    enabled: !!me.data?.userId,
    refetchInterval: pollInterval(lowData, 5 * 60_000),
  });
  const topics = useQuery({
    queryKey: ['topics'],
    staleTime: 60000,
    queryFn: ({ signal }) => api<TopicCatalog>('/v1/topics', { signal }),
    enabled: !!me.data,
  });
  const liveops = useLiveOps();
  const [chooseRank, setChooseRank] = useState(false);
  const rankAfterLowSparks = useRef(false);

  const [lowSparks, setLowSparks] = useState(false);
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
                value: creditText(c),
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
          onPress: () => router.push('/store'),
        },
      ]
    : [];
  const xpLabel = m.xp.toNext === null ? `等級 ${m.xp.level}・已滿級` : `經驗 ${m.xp.intoLevel} / ${m.xp.toNext}`;
  const notice = boardNotice(home.data?.announcements);
  // an unread urgent notice, else the once-per-player login popup (operations-ready §7)
  const urgent = launchNotice(home.data?.announcements, dismissed);
  const urgentDestination = urgent ? noticeDestination(urgent) : null;
  const closeUrgent = () => {
    if (!urgent) return;
    setDismissed((s) => new Set(s).add(urgent.announcement_id));
    const releaseId = home.data?.releaseId;
    if (releaseId)
      void markAnnouncementRead(releaseId, urgent.announcement_id)
        .then(() => queryClient.invalidateQueries({ queryKey: ['announcements'] }))
        .catch(() => null); // still closed for this session; the next launch asks again
  };
  const covers = sortTopics(topics.data?.topics ?? [], 'popular').slice(0, 6);
  const noCredits = !!c && c.free + c.reserve < d.entryCost.CLASSIC;

  return (
    <Floor stage={false} style={{ backgroundColor: ink.shell }}>
      <LobbyBackdrop />
      <Sheet visible={chooseRank} title="排位競技" onClose={() => setChooseRank(false)}>
        <View style={{ gap: space.sm }}>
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
                if (m.isGuest) router.push('/settings');
                else router.push({ pathname: '/ranked', params: { mode, start: '1' } });
              }}
            />
          ))}
        </View>
      </Sheet>
      <ScrollView contentContainerStyle={[{ paddingBottom: space.xxl }, contentColumn]}>
        <PlayerHud
          nickname={m.nickname}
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
                  icon="flag"
                  label="任務"
                  badge={missionsBadge(missions.data)}
                  onPress={() => router.push('/missions' as never)}
                />
              ) : null}
              <HudIconButton
                icon="mail"
                label="官方信箱"
                badge={badgeText(mailCount.data)}
                onPress={() => router.push('/mail')}
              />
            </View>
          }
          note={
            c?.nextCreditAt ? (
              <Text style={styles.hudNote}>
                構思中 · {formatDuration(Date.parse(c.nextCreditAt) - now)} 後恢復 1 點{names.play_credit}
              </Text>
            ) : null
          }
        />

        <View style={styles.body}>
          {home.data?.maintenance && <Banner kind="warn" text="系統維護中，部分功能暫停；已開始的對局不受影響。" />}

          <Hero
            night={night ?? scheme === 'dark'}
            cost={names.play_credit + ' ×' + d.entryCost.CLASSIC}
            onStart={() => (noCredits ? setLowSparks(true) : router.push('/classic'))}
          />
          {notice && (
            <Pressable
              style={styles.board}
              accessible
              accessibilityRole="button"
              accessibilityLabel={`${taipeiBoardDate(now)}，${noticeLabel(notice)}`}
              onPress={() => {
                const to = notice?.home_banner ? noticeDestination(notice) : null;
                if (to?.kind === 'screen') router.push(to.route as never);
                else router.push('/announcements');
              }}
            >
              <View style={styles.signLight} />
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.boardDate}>{taipeiBoardDate(now)}</Text>
                <Display size={font.body} color={palette.boardText} numberOfLines={1}>
                  {notice.title}
                </Display>
              </View>
            </Pressable>
          )}

          {m.isGuest && (
            <Banner
              kind="info"
              text="訪客進度存在這支手機。綁定 Google、Facebook 或 Apple，換手機也不會遺失；儲值與排位也要先綁定。"
              action={{ label: '綁定', onPress: () => router.push('/settings') }}
            />
          )}
          {c && noCredits ? (
            <Text style={styles.costHint}>
              {names.play_credit}用完了，
              <Text style={styles.link} onPress={() => setLowSparks(true)}>
                看看還能做什麼
              </Text>
            </Text>
          ) : null}

          <View style={styles.corridor}>
            {modeEntries(home.data?.cards)
              .filter((e) => e.key !== 'room' || d.roomsEnabled)
              .map((e) => (
                <ModeCard
                  key={e.key}
                  mode={e.key}
                  title={e.title}
                  caption={
                    e.key !== 'topics' && d.entryCost[e.key === 'room' ? 'ROOM' : 'RANKED'] === 0 ? '免費' : e.caption
                  }
                  onPress={() => (e.key === 'ranked' ? setChooseRank(true) : router.navigate(e.href))}
                />
              ))}
          </View>

          {missions.data?.enabled && (
            <Pressable
              onPress={() => router.push('/missions')}
              accessibilityRole="button"
              style={{
                backgroundColor: ink.panel,
                borderWidth: 1,
                borderColor: ink.seam,
                borderRadius: 16,
                paddingHorizontal: 16,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <Text style={{ color: ink.ink, fontSize: 18, fontWeight: '800' }}>每日任務　›</Text>
              <Image
                source={require('../../assets/p0/daily-mission-board.webp')}
                style={{ width: 112, height: 75 }}
                contentFit="contain"
                accessible={false}
              />
            </Pressable>
          )}
          <Goal />
          {liveops.data && (liveops.data.weeklySupply || liveops.data.dailyPlays || liveops.data.clubPass) ? (
            <View style={styles.bento} accessibilityLabel="今天的進度">
              <DailyPlaysCard liveops={liveops.data} onMessage={setMsg} />
              {!m.isGuest && liveops.data.weeklySupply && !liveops.data.weeklySupply.claimedToday && (
                <SupplyCard liveops={liveops.data} onMessage={setMsg} />
              )}
              <ClubCard liveops={liveops.data} onOpenStore={() => router.push('/store')} onMessage={setMsg} />
            </View>
          ) : null}

          {m.milestones && m.milestones.caps.count > 0 && (
            <View
              style={{
                padding: 16,
                gap: 9,
                borderRadius: 16,
                backgroundColor: palette.board,
                borderBottomWidth: 4,
                borderBottomColor: palette.boardDeep,
              }}
            >
              <Text style={{ color: palette.chalk, fontWeight: '800' }}>
                今日里程碑　{m.milestones.today.count} / {m.milestones.caps.count}
              </Text>
              <ProgressBar
                label="今日里程碑進度"
                fraction={m.milestones.today.count / m.milestones.caps.count}
                tone="chalk"
              />
              <Text style={{ color: palette.boardText }}>
                寶箱已獲得 {m.milestones.today.stickers} {names.coins} · 午夜更新
              </Text>
            </View>
          )}

          {covers.length > 0 && (
            <View style={styles.sectionHead}>
              <View style={styles.sectionBar} />
              <Display size={font.lead} color={ink.ink} header style={{ flex: 1 }}>
                熱門主題
              </Display>
              <Text onPress={() => router.push('/topics')} style={styles.more} accessibilityRole="link">
                全部主題
              </Text>
            </View>
          )}
        </View>

        {covers.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.shelf}
            accessibilityLabel="熱門主題"
          >
            {covers.map((t) => (
              <TopicCard
                key={t.topicId}
                topic={t}
                stage
                width={184}
                lowData={lowData}
                onPress={() => router.push(`/topic/${t.topicId}`)}
              />
            ))}
          </ScrollView>
        )}

        <Button label="公告中心" kind="quiet" onPress={() => router.push('/announcements')} />
      </ScrollView>
      <Dialog
        visible={!!urgent}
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
      <SupplyPopup
        key={m.userId}
        liveops={currentUser === m.userId ? liveops.data : undefined}
        userId={m.userId}
        isGuest={m.isGuest}
        announcementOpen={!!urgent || !home.data || lowSparks || !!home.data.maintenance}
        onMessage={setMsg}
      />
      <LowSparksSheet
        visible={lowSparks}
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

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    hudNote: { color: ink.soft, fontSize: font.caption, textAlign: 'right' },
    hudButtons: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    body: { paddingHorizontal: space.lg, paddingTop: space.md, gap: 14 },
    board: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      backgroundColor: palette.board,
      borderRadius: radius.tile,
      padding: space.md,
      paddingLeft: space.md + 4,
      borderWidth: 1,
      borderColor: ink.seam,
      overflow: 'hidden',
    },
    signLight: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: palette.chalk },
    boardDate: { color: palette.chalk, fontSize: font.small, fontWeight: '700' },
    costHint: { textAlign: 'center', color: ink.soft, fontSize: font.small },
    link: { color: ink.gold, fontWeight: '800', textDecorationLine: 'underline' },
    corridor: { flexDirection: 'row', gap: 10 },
    bento: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs },
    sectionBar: { width: 3, height: 18, borderRadius: 2, backgroundColor: ink.gold },
    more: { color: ink.gold, fontWeight: '800', padding: space.xs },
    shelf: { paddingHorizontal: space.lg, gap: space.md, paddingTop: space.md, paddingBottom: space.sm },
  }),
);
