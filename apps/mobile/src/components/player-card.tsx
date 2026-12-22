/**
 * Players as other players see them: the banner (nameplate, avatar, title, level, rank) used in the lobby, the VS
 * screen and lists, and the sheet that opens on tap with the badges they chose to show, their ranks and record, and
 * 加好友. Everything comes from GET /v1/players/:userId, which returns public fields only.
 */
import { rankedModeLabels } from '../lib/remote-config.logic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { api, ApiError, errorText, newKey } from '../lib/api';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { useOpponentOutfits } from '../lib/cosmetics';
import { type EquipmentArt, type PlayerLooks } from '../lib/cosmetics.logic';
import { rankName } from '../lib/ranked-result.logic';
import { relationText, socialErrorText, type Relation } from '../lib/social.logic';
import { stageChrome as ink } from '../lib/stage-chrome';
import { tapFeedback } from '../lib/tap';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT, font } from '../theme';
import { CosmeticAvatar, CosmeticTitleIcon, PlateFill } from './cosmetics';
import { Sheet } from './game';
import { Badge } from './PlayerRecord';
import { RankBadge } from './rank-badge';
import { RankPlaceBadge } from './rating-change';
import { Button } from './ui';

export interface PublicPlayer {
  userId: string;
  nickname: string;
  level: number;
  ranks: {
    answerMode: string;
    rating: number;
    tier: string;
    division?: 1 | 2 | 3 | null;
    games: number;
    wins: number;
    losses: number;
  }[];
  badges: { id: string; title: string; category: string; rarity: string }[];
  stats: { games: number; correct: number; accuracyPct: number | null; bestStreak: number | null } | null;
  looks?: PlayerLooks;
  relation: Relation;
  canRequest: boolean;
}

export function usePlayer(userId: string | null | undefined) {
  return useQuery({
    queryKey: ['player', userId],
    queryFn: ({ signal }) => api<PublicPlayer>(`/v1/players/${userId}`, { signal }),
    enabled: !!userId,
    staleTime: 60_000,
    retry: false,
  });
}

/** The strongest rank a player holds this season, or null before their first ranked game. */
export function bestRank(p: PublicPlayer | undefined, mode?: string) {
  const own = p?.ranks.filter((r) => r.games > 0) ?? [];
  return own.find((r) => r.answerMode === mode) ?? [...own].sort((a, b) => b.rating - a.rating)[0] ?? null;
}

export type BannerSide = 'red' | 'blue' | 'plain';
export const SIDE: Record<BannerSide, { back: string; edge: string }> = {
  red: { back: '#7F3F33', edge: '#E9967B' },
  blue: { back: '#31548F', edge: '#8FB6F0' },
  plain: { back: '#2B4066', edge: '#5F7DAE' },
};

/**
 * One colour per seat for rooms of three and more (Owner 2026-12-22): the tag and every answer of a player share it.
 * Seats follow the turn order, so all phones in a room show the same colours. White text stays readable on each.
 */
export const SEAT_COLOURS: readonly { back: string; edge: string }[] = [
  { back: '#B4402B', edge: '#FF9A86' },
  { back: '#2B5FB8', edge: '#8FC0FF' },
  { back: '#1F7A4D', edge: '#7BE6A8' },
  { back: '#7A3FB0', edge: '#D3A6FF' },
  { back: '#9A5B00', edge: '#FFC766' },
  { back: '#0F7485', edge: '#7FE3F2' },
  { back: '#A83272', edge: '#FF9FCF' },
  { back: '#5B6473', edge: '#C6D0DF' },
];
export const seatColour = (order: readonly string[], id: string) =>
  SEAT_COLOURS[Math.max(0, order.indexOf(id)) % SEAT_COLOURS.length]!;

/** The title a player wears, on its own little plaque so it reads as an award on any nameplate. */
export function TitleChip({ outfit, small }: { outfit?: EquipmentArt; small?: boolean }) {
  const title = outfit?.title;
  if (!title?.name) return null;
  return (
    <View style={[styles.titleChip, small && styles.titleChipSmall]}>
      <CosmeticTitleIcon slot={title} cdn={outfit?.cdn} size={small ? 12 : 15} />
      <Text style={[styles.title, small && { fontSize: 11, lineHeight: 14 }]} numberOfLines={1}>
        {title.name}
      </Text>
    </View>
  );
}

export function PlayerFace({ outfit, size }: { outfit?: EquipmentArt; size: number }) {
  return (
    <CosmeticAvatar
      size={size}
      use={size > 60 ? 'equipped' : 'match'}
      outfit={outfit}
      fallback={<Image source={AVATAR_DEFAULT} style={styles.face} contentFit="cover" accessible={false} />}
    />
  );
}

export function PlayerBanner({
  nickname,
  outfit,
  level,
  tier,
  division,
  side = 'plain',
  note,
  right,
  onPress,
  dim,
  label,
  style,
  faceSize = 60,
}: {
  nickname: string;
  outfit?: EquipmentArt;
  level?: number;
  tier?: string | null;
  division?: 1 | 2 | 3 | null;
  side?: BannerSide;
  /** a short line under the name (準備好了, 勝場) */
  note?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  dim?: boolean;
  label?: string;
  style?: StyleProp<ViewStyle>;
  faceSize?: number;
}) {
  const tone = SIDE[side];
  const body = (
    <>
      <PlateFill outfit={outfit} height={faceSize + 20} shade={0.3} emblemInset={tier || right ? 62 : 0} />
      <View>
        <PlayerFace outfit={outfit} size={faceSize} />
        {level !== undefined ? (
          <View style={styles.level}>
            <Text allowFontScaling={false} style={styles.levelText}>
              {level}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.copy}>
        <Text style={styles.name} numberOfLines={1}>
          {nickname}
        </Text>
        <TitleChip outfit={outfit} />
        {typeof note === 'string' ? <Text style={styles.note}>{note}</Text> : note}
      </View>
      {tier ? <RankPlaceBadge tier={tier} division={division} size={46} /> : null}
      {right}
    </>
  );
  const box = [styles.banner, { backgroundColor: tone.back, borderColor: tone.edge }, dim && { opacity: 0.55 }, style];
  if (!onPress) return <View style={box}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? `查看 ${nickname} 的玩家檔案`}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [...box, pressed && { transform: [{ translateY: 3 }] }]}
    >
      {body}
    </Pressable>
  );
}

/** Another player's page: who they are, what they are proud of, and one key to become friends. */
export function PlayerSheet({
  userId,
  onClose,
  muted,
  onToggleMute,
  children,
}: {
  userId: string | null;
  onClose: () => void;
  /** in a room: silence this player's stickers on this phone only */
  muted?: boolean;
  onToggleMute?: () => void;
  children?: ReactNode;
}) {
  const q = usePlayer(userId);
  const qc = useQueryClient();
  const baseLabels = useDisplay((x) => x.display.ui.answerModeLabels);
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  // both places list ranked modes, where typed answers are played as 極限攻防
  const labels = rankedModeLabels(baseLabels, quizDuel);
  const p = q.data;
  const outfit = useOpponentOutfits(p ? [{ userId: p.userId, looks: p.looks }] : undefined, undefined).get(
    p?.userId ?? '',
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const close = () => {
    setNotice(null);
    onClose();
  };
  const add = async () => {
    if (!p || busy) return;
    setBusy(true);
    try {
      const r = await api<{ status?: string }>('/v1/friends/requests', {
        method: 'POST',
        body: { userId: p.userId },
        idempotencyKey: newKey(),
      });
      setNotice(r.status === 'ACCEPTED' || r.status === 'ALREADY_FRIENDS' ? '你們成為好友了！' : '好友申請送出了。');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['player', p.userId] }),
        qc.invalidateQueries({ queryKey: ['friends'] }),
        qc.invalidateQueries({ queryKey: ['friend-requests'] }),
      ]);
    } catch (e) {
      setNotice(e instanceof ApiError ? socialErrorText(e.code, e.details, errorText(e)) : errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const ranks = p?.ranks.filter((r) => r.games > 0) ?? [];
  const canAdd = p && (p.canRequest || p.relation === 'REQUESTED_YOU');
  return (
    <Sheet visible={!!userId} onClose={close} title="玩家檔案">
      {q.isLoading ? <ActivityIndicator color={ink.gold} /> : null}
      {q.error ? (
        <>
          <Text style={styles.empty}>現在讀不到這位玩家的檔案。</Text>
          <Button label="再試一次" kind="secondary" onPress={() => void q.refetch()} />
        </>
      ) : null}
      {p ? (
        <>
          <PlayerBanner
            nickname={p.nickname}
            level={p.level}
            outfit={outfit}
            tier={bestRank(p)?.tier}
            division={bestRank(p)?.division}
          />
          {p.badges.length ? (
            <View style={styles.badges} accessibilityLabel="展示的成就">
              {p.badges.slice(0, 4).map((b) => (
                <View key={b.id} style={styles.badge}>
                  <Badge
                    a={{
                      ...(b as { id: string; title: string; category: never; rarity: never }),
                      hidden: false,
                      state: 'UNLOCKED',
                      description: '',
                      progress: null,
                      unlockedAt: null,
                    }}
                    size={58}
                    bare
                  />
                  <Text style={styles.badgeText} numberOfLines={2}>
                    {b.title}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.empty}>還沒有展示成就。</Text>
          )}
          {ranks.map((r) => (
            <View key={r.answerMode} style={styles.line}>
              <RankBadge tier={r.tier} size={34} />
              <Text style={styles.lineLabel}>
                {labels[r.answerMode as keyof typeof labels] ?? r.answerMode}　{rankName(r.tier, r.division)}
              </Text>
              <Text style={styles.lineValue}>
                {r.wins} 勝 {r.losses} 敗
              </Text>
            </View>
          ))}
          {p.stats ? (
            <View style={styles.stats}>
              {(
                [
                  [String(p.stats.games), '對局'],
                  [String(p.stats.correct), '答對'],
                  [p.stats.accuracyPct === null ? '—' : `${p.stats.accuracyPct}%`, '答對率'],
                  [p.stats.bestStreak === null ? '—' : String(p.stats.bestStreak), '最長連對'],
                ] as const
              ).map(([value, label]) => (
                <View key={label} style={styles.stat} accessible accessibilityLabel={`${label} ${value}`}>
                  <Text style={styles.statValue}>{value}</Text>
                  <Text style={styles.statLabel}>{label}</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.empty}>這位玩家沒有公開戰績。</Text>
          )}
          {notice ? (
            <Text style={styles.notice} accessibilityLiveRegion="polite">
              {notice}
            </Text>
          ) : null}
          {canAdd ? (
            <Button
              label={p.relation === 'REQUESTED_YOU' ? '接受好友邀請' : '加好友'}
              busy={busy}
              onPress={() => void add()}
            />
          ) : p.relation === 'FRIEND' || p.relation === 'REQUESTED' ? (
            <Text style={styles.empty}>{relationText(p.relation)}</Text>
          ) : null}
        </>
      ) : null}
      {children}
      {onToggleMute ? (
        <Button
          label={muted ? '重新顯示他的表情' : '不看他的表情'}
          kind="quiet"
          accessibilityHint="只影響你的畫面"
          onPress={onToggleMute}
        />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  face: { width: '100%', height: '100%' },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 80,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 18,
    borderWidth: 2,
    overflow: 'hidden',
  },
  level: {
    position: 'absolute',
    right: -7,
    bottom: -3,
    minWidth: 25,
    paddingHorizontal: 4,
    borderRadius: 11,
    backgroundColor: '#FFC02E',
    borderWidth: 2,
    borderColor: '#4A2300',
    alignItems: 'center',
  },
  levelText: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: 13, lineHeight: 17 },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  name: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: font.lead + 1,
    textShadowColor: '#000000AA',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 1 },
  },
  titleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5C483',
    backgroundColor: 'rgba(24, 16, 6, 0.72)',
  },
  titleChipSmall: { paddingHorizontal: 5, paddingVertical: 0, borderRadius: 6 },
  title: { color: '#FFE3A6', fontWeight: '800', fontSize: font.small, flexShrink: 1 },
  note: { color: '#E3ECFA', fontWeight: '700', fontSize: font.small },
  badges: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  badge: { flex: 1, maxWidth: 92, alignItems: 'center', gap: 4 },
  badgeText: { color: '#FFD98A', fontWeight: '800', fontSize: font.caption, textAlign: 'center' },
  empty: { color: ink.soft, fontSize: font.small + 1, textAlign: 'center' },
  notice: { color: '#FFD04F', fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineLabel: { flex: 1, color: ink.ink, fontSize: font.body, fontWeight: '700' },
  lineValue: { color: ink.gold, fontFamily: DISPLAY_FONT, fontSize: font.body },
  stats: { flexDirection: 'row', borderRadius: 16, backgroundColor: ink.panelInset, paddingVertical: 10 },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: font.title, fontVariant: ['tabular-nums'] },
  statLabel: { color: ink.soft, fontSize: font.caption },
});
