import { Hero, ModeCard, Goal } from '../../src/components/lobby';
import { Image } from 'expo-image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CorgiArt, ErrorView, SectionTitle, ProgressBar } from '../../src/components/campus';
import { Icon } from '../../src/components/icons';
import { LoadingScene } from '../../src/components/loading-scene';
import { CostLine, Sheet, Dialog, HudIconButton, PlayerHud, type HudResource } from '../../src/components/game';
import { ClubCard, DailyPlaysCard, LowSparksSheet, SupplyCard, SupplyPopup } from '../../src/components/liveops';
import { TopicCard } from '../../src/components/topic';
import { Banner, Body, Button, Display, Floor, raisedPanel } from '../../src/components/ui';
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

const NOTICE_STAGE = require('../../assets/p0/ranked-season-arena.webp') as number;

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
    refetchInterval: 5 * 60_000,
  });
  // operations-ready §3: the red dot counts rewards waiting; the entry hides while missions are off
  const missions = useQuery({ ...missionsQuery, enabled: !!me.data?.userId, refetchInterval: 5 * 60_000 });
  const topics = useQuery({
    queryKey: ['topics'],
    staleTime: 60000,
    queryFn: ({ signal }) => api<TopicCatalog>('/v1/topics', { signal }),
    enabled: !!me.data,
  });
  const liveops = useLiveOps();
  const [chooseRank, setChooseRank] = useState(false);

  const [lowSparks, setLowSparks] = useState(false);
  // urgent notices closed in this app session; the server's read mark keeps them closed after that
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  useEffect(() => {
    if (me.data) setMe(me.data);
  }, [me.data, setMe]);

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
    <Floor>
      <Sheet visible={chooseRank} title="排位競技" onClose={() => setChooseRank(false)}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {(['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).map((mode) => (
            <ModeCard
              key={mode}
              mode={mode === 'TEXT_ENTRY' ? 'duel' : 'ranked'}
              title={mode === 'TEXT_ENTRY' ? '極限攻防' : '選擇題'}
              caption={m.isGuest ? '需綁定帳號' : mode === 'TEXT_ENTRY' && !d.quizDuel.ranked ? '尚未開放' : '排位賽'}
              onPress={() => {
                if (mode === 'TEXT_ENTRY' && !d.quizDuel.ranked) return;
                setChooseRank(false);
                if (m.isGuest) router.push('/settings');
                else router.push({ pathname: '/ranked', params: { mode } });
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
              <Image source={NOTICE_STAGE} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
              <View style={styles.boardShade} pointerEvents="none" />
              <View style={{ flex: 1, gap: 6 }}>
                <View style={styles.boardTagRow}>
                  <View style={styles.boardTag}>
                    <Icon name="bell" size={14} color="#271D0A" />
                    <Text style={styles.boardTagText}>{categoryLabel(notice.category)}</Text>
                  </View>
                  <Text style={styles.boardDate}>{taipeiBoardDate(now)}</Text>
                </View>
                <Display size={font.lead} color={palette.boardText} numberOfLines={2}>
                  {notice.title}
                </Display>
                <Text style={styles.boardMore}>看詳情 ›</Text>
              </View>
              <CorgiArt pose="peek" size={84} style={styles.boardCorgi} />
            </Pressable>
          )}

          {m.isGuest && (
            <Banner
              kind="info"
              text="訪客進度存在這支手機。綁定 Google、Facebook 或 Apple，換手機也不會遺失；儲值與排位也要先綁定。"
              action={{ label: '綁定', onPress: () => router.push('/settings') }}
            />
          )}
          <View style={{ gap: space.xs }}>
            {c ? (
              noCredits ? (
                <Text style={styles.costHint}>
                  {names.play_credit}用完了，
                  <Text style={styles.link} onPress={() => setLowSparks(true)}>
                    看看還能做什麼
                  </Text>
                </Text>
              ) : (
                <CostLine
                  kind="play_credit"
                  label={names.play_credit}
                  cost={d.entryCost.CLASSIC}
                  left={c.free + c.reserve - d.entryCost.CLASSIC}
                />
              )
            ) : null}
          </View>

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
                  onPress={() => (e.key === 'ranked' ? setChooseRank(true) : router.push(e.href as never))}
                />
              ))}
          </View>

          {missions.data?.enabled && (
            <Pressable
              onPress={() => router.push('/missions')}
              accessibilityRole="button"
              style={{
                ...raisedPanel(palette),
                paddingHorizontal: 16,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <Text style={{ color: palette.ink, fontSize: 18, fontWeight: '800' }}>每日任務　›</Text>
              <Image
                source={require('../../assets/p0/daily-mission-board.webp')}
                style={{ width: 112, height: 75 }}
                contentFit="contain"
                accessible={false}
              />
            </Pressable>
          )}
          <Goal />
          {msg && <Banner kind={msg.kind} text={msg.text} />}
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
            <SectionTitle
              right={
                <Text onPress={() => router.push('/topics')} style={styles.more} accessibilityRole="link">
                  全部主題
                </Text>
              }
            >
              熱門主題
            </SectionTitle>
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
        liveops={liveops.data}
        nextCreditText={
          c?.nextCreditAt
            ? `下一個${names.play_credit} ${formatDuration(Date.parse(c.nextCreditAt) - now)} 後送達。`
            : null
        }
        freeModes={{ ranked: d.entryCost.RANKED === 0, room: d.entryCost.ROOM === 0 }}
        onNavigate={(href) => router.push(href)}
      />
    </Floor>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    hudNote: { color: palette.navySoft, fontSize: font.caption, textAlign: 'right' },
    hudButtons: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    body: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.lg },
    // a lit marquee on the stage, not a school notice: banner art, a gold category tag and the host corgi
    board: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      minHeight: 112,
      backgroundColor: palette.board,
      borderRadius: radius.lg,
      paddingVertical: space.md,
      paddingLeft: space.lg,
      paddingRight: space.xs,
      overflow: 'hidden',
      borderWidth: 1.5,
      borderColor: 'rgba(245,196,81,0.6)',
      borderBottomWidth: 4,
      borderBottomColor: '#050B1C',
    },
    boardShade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(8,16,38,0.55)' },
    boardTagRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    boardTag: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: palette.chalk,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    boardTagText: { color: '#271D0A', fontSize: font.caption, fontWeight: '900' },
    boardDate: { color: '#D9DEEA', fontSize: font.caption, fontWeight: '700' },
    boardMore: { color: palette.chalk, fontSize: font.small, fontWeight: '800' },
    boardCorgi: { alignSelf: 'flex-end', marginBottom: -space.md },
    costHint: { textAlign: 'center', color: palette.inkSoft, fontSize: font.small },
    link: { color: palette.navy, fontWeight: '800', textDecorationLine: 'underline' },
    corridor: { flexDirection: 'row', gap: 10 },
    bento: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    more: { color: palette.navy, fontWeight: '800', padding: space.xs },
    shelf: { paddingHorizontal: space.lg, gap: space.md, paddingTop: space.md, paddingBottom: space.sm },
  }),
);
