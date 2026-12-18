/**
 * 首頁 — the lobby (docs/UI_REBRAND_GUIDE.md §Lobby). Order of reading: who I am and what I have (HUD) → today's sign
 * (date and the newest notice or the hour's line) → the buzzer that starts a classic run → the three mode tiles →
 * the Bento row (今日進度, 每週補給, 俱樂部月卡) → milestone card → popular topics → news. Every number is server data.
 * Out of 靈感, the buzzer opens the 靈感不足 sheet instead of going dead.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ErrorView, LoadingView, Mascot, SectionTitle, StickerCard } from '../../src/components/campus';
import { CostLine, Dialog, DoorPlate, HudIconButton, PlayerHud, type HudResource } from '../../src/components/game';
import { ClubCard, DailyPlaysCard, LowSparksSheet, SupplyCard, SupplyPopup } from '../../src/components/liveops';
import { TopicCard } from '../../src/components/topic';
import { Banner, Body, Button, Display, Floor } from '../../src/components/ui';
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
import { boardGreeting, compactCount, creditText, modeEntries, taipeiBoardDate } from '../../src/lib/home.logic';
import { useLiveOps } from '../../src/lib/liveops';
import { badgeText } from '../../src/lib/mail.logic';
import { missionsBadge } from '../../src/lib/missions.logic';
import { missionsQuery } from '../../src/lib/missions-query';
import type { TopicCatalog } from '../../src/lib/topics.logic';
import type { Me } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import {
  contentColumn,
  HomePaletteContext,
  DISPLAY_FONT,
  font,
  lines,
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

const BANDS = { topics: lines.green, room: lines.orange, ranked: lines.blue } as const;
const ICONS = { topics: 'book', room: 'door', ranked: 'trophy' } as const;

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
      <HomeContent />
    </HomePaletteContext.Provider>
  );
}

function HomeContent() {
  const palette = usePalette();
  const styles = useStyles();
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const setMe = useSession((s) => s.setMe);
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
    queryFn: () => api<TopicCatalog>('/v1/topics'),
    enabled: !!me.data,
  });
  const liveops = useLiveOps();
  const [lowSparks, setLowSparks] = useState(false);
  // urgent notices closed in this app session; the server's read mark keeps them closed after that
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  useEffect(() => {
    if (me.data) setMe(me.data);
  }, [me.data, setMe]);

  if (me.isLoading)
    return (
      <Floor style={{ justifyContent: 'center' }}>
        <LoadingView text="柯基正在暖身…" />
      </Floor>
    );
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
  const covers = [...(topics.data?.topics ?? [])]
    .sort((a, b) => b.tiers.reduce((n, t) => n + t.plays, 0) - a.tiers.reduce((n, t) => n + t.plays, 0))
    .slice(0, 6);
  const noCredits = !!c && c.free + c.reserve < d.entryCost.CLASSIC;

  return (
    <Floor>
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
                下一個{names.play_credit} {formatDuration(Date.parse(c.nextCreditAt) - now)} 後送達
              </Text>
            ) : null
          }
        />

        <View style={styles.body}>
          {home.data?.maintenance && <Banner kind="warn" text="系統維護中，部分功能暫停；已開始的對局不受影響。" />}

          <Pressable
            style={styles.board}
            accessible
            accessibilityRole={notice ? 'button' : undefined}
            accessibilityLabel={`${taipeiBoardDate(now)}，${notice ? noticeLabel(notice) : boardGreeting(now)}`}
            disabled={!notice}
            onPress={() => {
              const to = notice?.home_banner ? noticeDestination(notice) : null;
              if (to?.kind === 'screen') router.push(to.route as never);
              else router.push('/announcements');
            }}
          >
            <View style={styles.signLight} />
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={styles.boardDate}>{taipeiBoardDate(now)}</Text>
              <Display size={font.title} color={palette.boardText} numberOfLines={2}>
                {notice ? notice.title : boardGreeting(now)}
              </Display>
            </View>
            <Mascot size={64} />
          </Pressable>

          {m.isGuest && (
            <Banner
              kind="info"
              text="訪客進度存在這支手機。綁定 Google、Facebook 或 Apple，換手機也不會遺失；儲值與排位也要先綁定。"
              action={{ label: '綁定', onPress: () => router.push('/settings') }}
            />
          )}
          <View style={{ gap: space.xs }}>
            <Button
              hero
              icon="buzzer"
              label="開始　經典闖關"
              accessibilityHint={`消耗 ${d.entryCost.CLASSIC} 個${names.play_credit}，進入下一步確認`}
              onPress={() => (noCredits ? setLowSparks(true) : router.push('/classic'))}
              detail={
                <View style={styles.costChip}>
                  <Text style={styles.costChipText}>×{d.entryCost.CLASSIC}</Text>
                </View>
              }
            />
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
                <DoorPlate
                  key={e.key}
                  title={e.title}
                  caption={e.caption}
                  icon={ICONS[e.key]}
                  band={BANDS[e.key]}
                  badge={
                    e.key !== 'topics' && d.entryCost[e.key === 'room' ? 'ROOM' : 'RANKED'] === 0 ? '免費' : undefined
                  }
                  onPress={() => router.push(e.href as never)}
                />
              ))}
          </View>

          {msg && <Banner kind={msg.kind} text={msg.text} />}
          {liveops.data && (liveops.data.weeklySupply || liveops.data.dailyPlays || liveops.data.clubPass) ? (
            <View style={styles.bento} accessibilityLabel="今天的進度">
              <DailyPlaysCard liveops={liveops.data} onMessage={setMsg} />
              <SupplyCard liveops={liveops.data} onMessage={setMsg} />
              <ClubCard liveops={liveops.data} onOpenStore={() => router.push('/store')} onMessage={setMsg} />
            </View>
          ) : null}

          {m.milestones && (
            <StickerCard
              stickers={m.milestones.today.stickers}
              capStickers={m.milestones.caps.stickers}
              milestones={m.milestones.today.count}
              capMilestones={m.milestones.caps.count}
              perRow={d.ui.stickerGridPerRow}
              coinName={names.coins}
            />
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
        liveops={liveops.data}
        userId={m.userId}
        isGuest={m.isGuest}
        announcementOpen={!!urgent || !home.data}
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
    board: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      backgroundColor: palette.board,
      borderRadius: radius.tile,
      padding: space.lg,
      paddingLeft: space.lg + 6,
      overflow: 'hidden',
    },
    signLight: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 6, backgroundColor: palette.chalk },
    boardDate: { color: palette.chalk, fontSize: font.small, fontWeight: '700' },
    costChip: {
      backgroundColor: palette.buzzerFill,
      borderRadius: radius.pill,
      paddingHorizontal: space.sm,
      paddingVertical: 2,
    },
    costChipText: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.body },
    costHint: { textAlign: 'center', color: palette.inkSoft, fontSize: font.small },
    link: { color: palette.navy, fontWeight: '800', textDecorationLine: 'underline' },
    corridor: { flexDirection: 'row', gap: space.sm, paddingTop: space.sm },
    bento: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    more: { color: palette.navy, fontWeight: '800', padding: space.xs },
    shelf: { paddingHorizontal: space.lg, gap: space.md, paddingTop: space.md, paddingBottom: space.sm },
  }),
);
