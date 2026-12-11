/**
 * 首頁 — the lobby (docs/DESIGN_SYSTEM.md §Home). Order of reading: who I am and what I have (HUD) → today's board
 * (date, duty student, the newest notice) → the buzzer that starts a classic run → the three classroom doors →
 * today's sticker card → topic exercise books → the notice board. Every number is server data.
 */
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ErrorView, LoadingView, Mascot, SectionTitle, StickerCard } from '../../src/components/campus';
import { CostLine, DoorPlate, PlayerHud, type HudResource } from '../../src/components/game';
import { Icon } from '../../src/components/icons';
import { TopicCover } from '../../src/components/topic';
import { Banner, Body, Button, Display, Floor } from '../../src/components/ui';
import { api, errorText, serverClock } from '../../src/lib/api';
import { CATEGORY_LABELS, xpFraction } from '../../src/lib/campus.logic';
import { formatDuration } from '../../src/lib/clock.logic';
import { boardGreeting, compactCount, creditText, modeEntries, taipeiBoardDate } from '../../src/lib/home.logic';
import type { Me } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, palette, radius, space } from '../../src/theme';

interface Home {
  cards: string[];
  announcements: { announcement_id: string; title: string; body: string }[];
  maintenance: boolean;
}
interface TopicSummary {
  topicId: string;
  name: string;
  category: string;
  tiers: { stars: number; plays: number }[];
}

const BANDS = { topics: palette.wainscotDeep, room: palette.corgiDeep, ranked: palette.navy } as const;
const ICONS = { topics: 'book', room: 'door', ranked: 'trophy' } as const;

export default function HomeScreen() {
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const setMe = useSession((s) => s.setMe);
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/v1/me') });
  const home = useQuery({ queryKey: ['home'], queryFn: () => api<Home>('/v1/home') });
  const topics = useQuery({
    queryKey: ['topics'],
    queryFn: () => api<{ topics: TopicSummary[] }>('/v1/topics'),
    enabled: !!me.data,
  });
  useEffect(() => {
    if (me.data) setMe(me.data);
  }, [me.data, setMe]);

  if (me.isLoading)
    return (
      <Floor style={{ justifyContent: 'center' }}>
        <LoadingView text="柯基老師正在點名…" />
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
                onPress: () => router.push('/credits'),
              },
            ]
          : []),
        { kind: 'coins', label: names.coins, value: compactCount(m.wallet.coins) },
        { kind: 'gems', label: names.gems, value: compactCount(m.wallet.gems), onPress: () => router.push('/shop') },
      ]
    : [];
  const xpLabel = m.xp.toNext === null ? `等級 ${m.xp.level}・已滿級` : `經驗 ${m.xp.intoLevel} / ${m.xp.toNext}`;
  const notice = home.data?.announcements[0];
  const covers = [...(topics.data?.topics ?? [])]
    .sort((a, b) => b.tiers.reduce((n, t) => n + t.plays, 0) - a.tiers.reduce((n, t) => n + t.plays, 0))
    .slice(0, 6);
  const noCredits = !!c && c.free + c.reserve < d.entryCost.CLASSIC;

  return (
    <Floor>
      <ScrollView contentContainerStyle={{ paddingBottom: space.xxl }}>
        <PlayerHud
          nickname={m.nickname}
          level={m.xp.level}
          xpFraction={xpFraction(m.xp.intoLevel, m.xp.toNext)}
          xpLabel={xpLabel}
          resources={resources}
          onPressPlayer={() => router.push('/profile')}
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

          <View
            style={styles.board}
            accessible
            accessibilityLabel={`今日黑板：${taipeiBoardDate(now)}，值日生 ${m.nickname}`}
          >
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={styles.boardDate}>{taipeiBoardDate(now)}</Text>
              <Display size={font.title} color={palette.boardText} numberOfLines={2}>
                {notice ? notice.title : boardGreeting(now)}
              </Display>
              <Text style={styles.boardDuty} numberOfLines={1}>
                值日生　{m.nickname}
              </Text>
            </View>
            <Mascot size={64} />
          </View>

          {m.isGuest ? (
            <>
              <Button label="新手教學・免費試玩" icon="play" onPress={() => router.push('/tutorial')} />
              <Banner
                kind="info"
                text="訪客進度存在這支手機。綁定 Google、Facebook 或 Apple 後，換手機也不會遺失，也才能儲值。"
                action={{ label: '綁定', onPress: () => router.push('/settings') }}
              />
            </>
          ) : (
            <View style={{ gap: space.xs }}>
              <Button
                hero
                icon="buzzer"
                label="開考　經典闖關"
                accessibilityHint={`消耗 ${d.entryCost.CLASSIC} 個${names.play_credit}，進入下一步確認`}
                disabled={noCredits}
                onPress={() => router.push('/classic')}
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
                    <Text style={styles.link} onPress={() => router.push('/credits')}>
                      看看怎麼補充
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
          )}

          <View style={styles.corridor}>
            {modeEntries(home.data?.cards).map((e) => (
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
              今天複習哪一科
            </SectionTitle>
          )}
        </View>

        {covers.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.shelf}
            accessibilityLabel="主題作業簿"
          >
            {covers.map((t) => (
              <TopicCover
                key={t.topicId}
                width={132}
                name={t.name}
                category={t.category}
                categoryLabel={CATEGORY_LABELS[t.category] ?? t.category}
                stars={t.tiers.reduce((n, x) => n + x.stars, 0)}
                maxStars={t.tiers.length * 3}
                onPress={() => router.push({ pathname: '/topics', params: { focus: t.topicId } })}
              />
            ))}
          </ScrollView>
        )}

        {(home.data?.announcements.length ?? 0) > 1 && (
          <View style={styles.body}>
            <SectionTitle>布告欄</SectionTitle>
            {home.data!.announcements.slice(1).map((a, i) => (
              <View
                key={a.announcement_id}
                style={[styles.notice, { transform: [{ rotate: i % 2 ? '0.6deg' : '-0.6deg' }] }]}
              >
                <View style={styles.pin}>
                  <Icon name="pin" size={16} color={palette.buzzer} />
                </View>
                <Body style={{ fontWeight: '800' }}>{a.title}</Body>
                <Body muted small>
                  {a.body}
                </Body>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </Floor>
  );
}

const styles = StyleSheet.create({
  hudNote: { color: palette.navySoft, fontSize: font.caption, textAlign: 'right' },
  body: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.lg },
  board: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: palette.board,
    borderRadius: radius.tile,
    borderWidth: 4,
    borderColor: palette.navyDeep,
    padding: space.lg,
  },
  boardDate: { color: palette.chalk, fontSize: font.small, fontWeight: '700' },
  boardDuty: {
    color: palette.boardText,
    opacity: 0.8,
    fontSize: font.small,
    fontFamily: DISPLAY_FONT,
    alignSelf: 'flex-start',
  },
  costChip: {
    backgroundColor: palette.buzzerDeep,
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  costChipText: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.body },
  costHint: { textAlign: 'center', color: palette.inkSoft, fontSize: font.small },
  link: { color: palette.navy, fontWeight: '800', textDecorationLine: 'underline' },
  corridor: { flexDirection: 'row', gap: space.sm, paddingTop: space.sm },
  more: { color: palette.navy, fontWeight: '800', padding: space.xs },
  shelf: { paddingHorizontal: space.lg, gap: space.md, paddingTop: space.md, paddingBottom: space.sm },
  notice: {
    backgroundColor: palette.white,
    padding: space.md,
    paddingTop: space.lg,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: palette.line,
    gap: 4,
  },
  pin: { position: 'absolute', top: -6, alignSelf: 'center' },
});
