/**
 * Players as other players see them: the banner (nameplate, avatar, title, level, rank) used in the lobby, the VS
 * screen and lists, and the sheet that opens on tap with the badges they chose to show, their ranks and record, and
 * 加好友. Everything comes from GET /v1/players/:userId, which returns public fields only.
 */
import { rankedModeLabels } from '../lib/remote-config.logic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { api, ApiError, errorText, newKey } from '../lib/api';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { useOpponentOutfits } from '../lib/cosmetics';
import { type EquipmentArt, type PlayerLooks } from '../lib/cosmetics.logic';
import { rankName } from '../lib/ranked-result.logic';
import { relationText, socialErrorText, type Relation } from '../lib/social.logic';
import { stageChrome as ink } from '../lib/stage-chrome';
import { nameFont } from '../lib/stage-fit.logic';
import { tapFeedback } from '../lib/tap';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font, space } from '../theme';
import { CosmeticAvatar, PlateFill } from './cosmetics';
import { Sheet } from './game';
import { Badge } from './PlayerRecord';
import { PlayerReport } from './player-report';
import { RankBadge, LegendCrest } from './rank-badge';
import { RankPlaceBadge } from './rating-change';
import { TitlePlate } from './title-plate';
import { Button } from './ui';

export interface PublicPlayer {
  userId: string;
  nickname: string;
  level: number;
  legendSeason?: string;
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
export const SIDE: Record<BannerSide, { back: string; edge: string; lip: string }> = {
  red: { back: '#C4243A', edge: '#7A0E20', lip: '#7A0E20' },
  blue: { back: '#2C5CD0', edge: '#0F2F8A', lip: '#0F2F8A' },
  plain: { back: '#1F43B4', edge: '#0B2169', lip: '#0B2169' },
};

const SIDE_LINE: Record<BannerSide, string> = { red: '#F0505C', blue: '#5088FB', plain: '#5B86F0' };

/**
 * One colour per seat for rooms of three and more (Owner 2026-12-22): the tag and every answer of a player share it.
 * Seats follow the turn order, so all phones in a room show the same colours. White text stays readable on each.
 */
export const SEAT_COLOURS: readonly { back: string; edge: string }[] = [
  { back: '#C4243A', edge: '#FF9A86' },
  { back: '#2459D6', edge: '#8FC0FF' },
  { back: '#1F7A4D', edge: '#7BE6A8' },
  { back: '#7A3FB0', edge: '#D3A6FF' },
  { back: '#9A5B00', edge: '#FFC766' },
  { back: '#0F7485', edge: '#7FE3F2' },
  { back: '#A83272', edge: '#FF9FCF' },
  { back: '#46558F', edge: '#C3D1FF' },
];
export const seatColour = (order: readonly string[], id: string) =>
  SEAT_COLOURS[Math.max(0, order.indexOf(id)) % SEAT_COLOURS.length]!;

/** The title a player wears (title-plate.tsx). */
export function TitleChip({
  outfit,
  small,
  align = 'flex-start',
}: {
  outfit?: EquipmentArt;
  small?: boolean;
  align?: 'flex-start' | 'center' | 'flex-end';
}) {
  const title = outfit?.title;
  if (!title?.name) return null;
  return (
    <View style={{ alignSelf: align, maxWidth: '100%' }}>
      <TitlePlate assetId={title.assetId} name={title.name} height={small ? 17 : 21} />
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
  bleed,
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
  /** out to both edges of the screen */
  bleed?: boolean;
}) {
  const tone = SIDE[side];
  const body = (
    <>
      <PlateFill outfit={outfit} height={faceSize + 20} shade={0.08} emblemInset={tier || right ? 62 : 0} />
      <View style={[StyleSheet.absoluteFill, styles.shade]} pointerEvents="none" />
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
        {/* a name is never cut: a long one takes two smaller lines */}
        <Text style={[styles.name, nameFont(nickname, font.lead + 1)]} numberOfLines={2}>
          {nickname}
        </Text>
        <TitleChip outfit={outfit} />
        {typeof note === 'string' ? <Text style={styles.note}>{note}</Text> : note}
      </View>
      {tier ? <RankPlaceBadge tier={tier} division={division} size={46} /> : null}
      {right}
    </>
  );
  const box = [
    styles.banner,
    { backgroundColor: tone.back, borderBottomColor: tone.lip },
    bleed ? [styles.bleed, { borderColor: SIDE_LINE[side] }] : null,
    dim && { opacity: 0.55 },
    style,
  ];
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
  context,
  children,
}: {
  userId: string | null;
  onClose: () => void;
  /** in a room: silence this player's stickers on this phone only */
  muted?: boolean;
  onToggleMute?: () => void;
  /** the match both are in, sent with a report */
  context?: string;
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
  const [reporting, setReporting] = useState(false);
  const [blocked, setBlocked] = useState<ReadonlySet<string>>(() => new Set());
  const meId = useSession((x) => x.me?.userId);
  const close = () => {
    setNotice(null);
    setReporting(false);
    onClose();
  };
  const block = async () => {
    if (!p) return false;
    try {
      await api('/v1/blocks', { method: 'POST', body: { userId: p.userId } });
      setBlocked((s) => new Set(s).add(p.userId));
      setNotice(`已封鎖 ${p.nickname}，以後不會再和他同房，他也不能加你好友。`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['player', p.userId] }),
        qc.invalidateQueries({ queryKey: ['friends'] }),
        qc.invalidateQueries({ queryKey: ['blocks'] }),
      ]);
      return true;
    } catch (e) {
      setNotice(errorText(e));
      return false;
    }
  };
  const askBlock = () => {
    if (!p) return;
    const text = `封鎖後不會再和 ${p.nickname} 同房，他也不能加你好友或邀請你。你可以在好友頁解除。`;
    if (Platform.OS === 'web') return void block();
    Alert.alert('封鎖玩家', text, [
      { text: '取消', style: 'cancel' },
      { text: '封鎖', style: 'destructive', onPress: () => void block() },
    ]);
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
    <Sheet visible={!!userId} onClose={close} title={reporting && p ? '檢舉玩家' : '玩家檔案'}>
      {reporting && p ? (
        <PlayerReport
          userId={p.userId}
          nickname={p.nickname}
          context={context}
          blocked={blocked.has(p.userId)}
          onBlock={block}
          onDone={() => setReporting(false)}
        />
      ) : null}
      {q.isLoading ? <ActivityIndicator color={ink.gold} /> : null}
      {q.error ? (
        <>
          <Text style={styles.empty}>現在讀不到這位玩家的檔案。</Text>
          <Button label="再試一次" kind="secondary" onPress={() => void q.refetch()} />
        </>
      ) : null}
      {p && !reporting ? (
        <>
          <PlayerBanner
            nickname={p.nickname}
            level={p.level}
            outfit={outfit}
            tier={bestRank(p)?.tier}
            division={bestRank(p)?.division}
          />
          <LegendCrest season={p.legendSeason} />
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
      {reporting ? null : children}
      {onToggleMute && !reporting ? (
        <Button
          label={muted ? '重新顯示他的表情' : '不看他的表情'}
          kind="quiet"
          accessibilityHint="只影響你的畫面"
          onPress={onToggleMute}
        />
      ) : null}
      {p && !reporting && p.userId !== meId ? (
        <View style={styles.safety}>
          <Button label="檢舉" compact kind="quiet" style={styles.safetyKey} onPress={() => setReporting(true)} />
          {children || blocked.has(p.userId) ? null : (
            <Button label="封鎖" compact kind="quiet" style={styles.safetyKey} onPress={askBlock} />
          )}
        </View>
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
    minHeight: 82,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderBottomWidth: 6,
    overflow: 'hidden',
  },
  // the whole plate, like on the VS page: straight ends and a line in the player's colour
  bleed: {
    borderRadius: 0,
    borderTopWidth: 3,
    borderBottomWidth: 3,
    marginRight: -space.lg,
    paddingRight: space.lg,
    marginLeft: -space.lg,
    paddingLeft: space.lg,
  },
  // the name's end, for plates that are light all over
  shade: {
    backgroundImage: 'linear-gradient(90deg, rgba(8,12,34,0.6) 0%, rgba(8,12,34,0.34) 45%, rgba(8,12,34,0.1) 100%)',
  },
  level: {
    position: 'absolute',
    right: -7,
    bottom: -3,
    minWidth: 27,
    paddingHorizontal: 5,
    borderRadius: 5,
    backgroundColor: '#FFC021',
    borderBottomWidth: 3,
    borderBottomColor: '#9C5600',
    alignItems: 'center',
  },
  levelText: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 19 },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  name: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: font.lead + 1,
    textShadowColor: '#000000AA',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 1 },
  },
  note: { color: '#E8EEFF', fontFamily: DISPLAY_FONT, fontSize: font.small },
  badges: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  badge: { flex: 1, maxWidth: 92, alignItems: 'center', gap: 4 },
  badgeText: { color: '#FFD98A', fontFamily: DISPLAY_FONT, fontSize: font.caption, textAlign: 'center' },
  empty: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.small + 1, textAlign: 'center' },
  notice: { color: '#FFD04F', fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineLabel: { flex: 1, color: ink.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
  lineValue: { color: ink.gold, fontFamily: DISPLAY_FONT, fontSize: font.body },
  safety: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  safetyKey: { minWidth: 120 },
  stats: { flexDirection: 'row', borderRadius: 8, backgroundColor: ink.panelInset, paddingVertical: 10 },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: font.title, fontVariant: ['tabular-nums'] },
  statLabel: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.caption },
});
