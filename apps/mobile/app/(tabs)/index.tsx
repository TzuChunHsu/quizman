/**
 * 首頁 (plan §05): avatar/level, both currencies and play credits, classic entry, ranked, friend room, hot topics,
 * today's 榮譽集點卡 and announcements. Every number is server data.
 */
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Chalk,
  Chalkboard,
  ErrorView,
  LoadingView,
  Pill,
  ProgressBar,
  SectionTitle,
  StickerCard,
} from '../../src/components/campus';
import { Banner, Body, Button, Card, Screen } from '../../src/components/ui';
import { api, errorText, serverClock } from '../../src/lib/api';
import { CATEGORY_LABELS, xpFraction } from '../../src/lib/campus.logic';
import { formatDuration } from '../../src/lib/clock.logic';
import { glyph } from '../../src/lib/remote-config.logic';
import type { Me } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { colors, font, radius, space, touch } from '../../src/theme';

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

const MODES: Record<string, { title: string; desc: string; href: string; glyph: string }> = {
  topics: { title: '主題測驗', desc: '10 題拿星星', href: '/topics', glyph: '📚' },
  ranked: { title: '排位賽', desc: '1 對 1 即時對戰', href: '/battle', glyph: '⚔️' },
  room: { title: '好友房', desc: '開房邀朋友', href: '/room', glyph: '🏠' },
  shop: { title: '福利社', desc: '外觀不影響勝負', href: '/shop', glyph: '🛍️' },
};

export default function HomeScreen() {
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const setMe = useSession((s) => s.setMe);
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/v1/me') });
  const home = useQuery({ queryKey: ['home'], queryFn: () => api<Home>('/v1/home') });
  const topics = useQuery({
    queryKey: ['topics'],
    queryFn: () => api<{ topics: TopicSummary[] }>('/v1/topics'),
    enabled: !!me.data && !me.data.isGuest,
  });
  useEffect(() => {
    if (me.data) setMe(me.data);
  }, [me.data, setMe]);

  if (me.isLoading) return <Screen edges={[]}>{<LoadingView />}</Screen>;
  if (me.error || !me.data)
    return <Screen edges={[]}>{<ErrorView text={errorText(me.error)} onRetry={() => void me.refetch()} />}</Screen>;
  const m = me.data;
  const c = m.credits;
  const names = d.resources.displayNames;
  const cards = (home.data?.cards ?? ['classic', 'topics', 'ranked', 'room', 'shop']).filter((k) => MODES[k]);
  // "hot" = the player's most-played topics first, then publication order (no invented popularity numbers)
  const hot = [...(topics.data?.topics ?? [])]
    .sort((a, b) => b.tiers.reduce((n, t) => n + t.plays, 0) - a.tiers.reduce((n, t) => n + t.plays, 0))
    .slice(0, 4);

  return (
    <Screen edges={[]}>
      {home.data?.maintenance && <Banner kind="error" text="系統維護中，部分功能暫停。" />}

      <Chalkboard
        title={m.nickname}
        right={
          <Pressable
            onPress={() => router.push('/profile')}
            accessibilityRole="button"
            accessibilityLabel="個人資料"
            style={styles.avatar}
          >
            <Text style={{ fontSize: 26 }}>🎒</Text>
          </Pressable>
        }
      >
        <Chalk yellow>
          Lv.{m.xp.level}　{m.xp.toNext === null ? 'MAX' : `${m.xp.intoLevel}/${m.xp.toNext} XP`}
        </Chalk>
        <ProgressBar fraction={xpFraction(m.xp.intoLevel, m.xp.toNext)} label={`經驗值 Lv.${m.xp.level}`} />
        {m.wallet ? (
          <View style={styles.pills}>
            {c && (
              <Pill
                tone="chalk"
                glyph={glyph(d, 'play_credit')}
                label={names.play_credit}
                value={`${c.free}/${c.freeCap}${c.reserve ? ` +${c.reserve}` : ''}`}
                onPress={() => router.push('/credits')}
              />
            )}
            <Pill
              tone="chalk"
              glyph={glyph(d, 'coins')}
              label={names.coins}
              value={String(m.wallet.coins)}
              onPress={() => router.push('/shop')}
            />
            <Pill
              tone="chalk"
              glyph={glyph(d, 'gems')}
              label={names.gems}
              value={String(m.wallet.gems)}
              onPress={() => router.push('/shop')}
            />
          </View>
        ) : (
          <Chalk>訪客模式：綁定帳號即可開始正式闖關、領獎與排位。</Chalk>
        )}
        {c?.nextCreditAt && (
          <Chalk size={font.small}>
            下一個{names.play_credit}：{formatDuration(Date.parse(c.nextCreditAt) - serverClock.now())}
          </Chalk>
        )}
      </Chalkboard>

      {m.isGuest && (
        <Card>
          <Body>訪客可以先看看介面；正式闖關、獎勵、排行與購買需要綁定帳號。</Body>
          <Button label="前往綁定帳號" onPress={() => router.push('/profile')} />
        </Card>
      )}

      {!m.isGuest && (
        <Pressable
          onPress={() => router.push('/classic')}
          accessibilityRole="button"
          accessibilityLabel={`經典闖關，消耗 1 ${names.play_credit}`}
          style={({ pressed }) => [styles.hero, pressed && { transform: [{ scale: 0.99 }] }]}
        >
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.heroTitle}>經典闖關</Text>
            <Text style={styles.heroDesc}>每 5 題一關、3 條命；每 3 關依固定條件發貼紙</Text>
          </View>
          <View style={styles.heroCost}>
            <Text style={styles.heroCostText}>{glyph(d, 'play_credit')} ×1</Text>
            <Text style={styles.heroGo}>開考 ›</Text>
          </View>
        </Pressable>
      )}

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

      <View style={styles.grid}>
        {cards.map((k) => {
          const card = MODES[k]!;
          return (
            <Pressable
              key={k}
              onPress={() => router.push(card.href as never)}
              accessibilityRole="button"
              accessibilityLabel={`${card.title}：${card.desc}`}
              style={({ pressed }) => [styles.tile, pressed && { opacity: 0.85 }]}
            >
              <Text style={{ fontSize: 28 }}>{card.glyph}</Text>
              <Text style={styles.tileTitle}>{card.title}</Text>
              <Text style={styles.tileDesc}>{card.desc}</Text>
            </Pressable>
          );
        })}
      </View>

      {hot.length > 0 && (
        <>
          <SectionTitle
            right={
              <Text onPress={() => router.push('/topics')} style={styles.more} accessibilityRole="link">
                全部 ›
              </Text>
            }
          >
            熱門主題
          </SectionTitle>
          <View style={styles.grid}>
            {hot.map((t) => {
              const stars = t.tiers.reduce((n, x) => n + x.stars, 0);
              return (
                <Pressable
                  key={t.topicId}
                  onPress={() => router.push({ pathname: '/topics', params: { focus: t.topicId } })}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.name}，已得 ${stars} 星`}
                  style={({ pressed }) => [styles.tile, pressed && { opacity: 0.85 }]}
                >
                  <Text style={styles.tileTag}>{CATEGORY_LABELS[t.category] ?? t.category}</Text>
                  <Text style={styles.tileTitle}>{t.name}</Text>
                  <Text style={styles.tileDesc}>★ {stars}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}

      {(home.data?.announcements.length ?? 0) > 0 && <SectionTitle>公告欄</SectionTitle>}
      {home.data?.announcements.map((a) => (
        <Card key={a.announcement_id} style={{ borderLeftWidth: 6, borderLeftColor: colors.gold }}>
          <Body style={{ fontWeight: '700' }}>📌 {a.title}</Body>
          <Body muted>{a.body}</Body>
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: touch,
    height: touch,
    borderRadius: touch / 2,
    backgroundColor: colors.chalkText,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.red,
    borderRadius: radius.lg,
    padding: space.lg,
    minHeight: 88,
  },
  heroTitle: { color: colors.white, fontSize: font.title + 2, fontWeight: '900' },
  heroDesc: { color: colors.white, opacity: 0.92, fontSize: font.small + 1 },
  heroCost: { alignItems: 'flex-end', gap: 4 },
  heroCostText: { color: colors.white, fontWeight: '800', fontSize: font.body },
  heroGo: {
    color: colors.red,
    backgroundColor: colors.white,
    fontWeight: '900',
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: 96,
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.rule,
    padding: space.md,
    gap: 2,
  },
  tileTitle: { fontSize: font.body + 1, fontWeight: '800', color: colors.ink },
  tileDesc: { fontSize: font.small, color: colors.inkMuted },
  tileTag: { fontSize: 11, color: colors.red, fontWeight: '800' },
  more: { color: colors.red, fontWeight: '700', padding: space.xs },
});
