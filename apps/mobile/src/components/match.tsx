import { stageChrome as ink } from '../lib/stage-chrome';
import type { ArenaBeat } from '../lib/arena-motion.logic';
/**
 * Match kit (docs/DESIGN_SYSTEM.md §Battle): the room number printed like a classroom door plate, the seating
 * chart (座位表) for the lobby, the sports-day scoreboard for live play, and the standings list on the certificate.
 * Presentation only: every name, mark and number comes from server envelopes.
 */
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space, touch } from '../theme';
import { CosmeticAvatar, PlateFill } from './cosmetics';
import type { EquipmentArt, PlayerLooks } from '../lib/cosmetics.logic';
import { useCosmeticEquipment } from '../lib/cosmetics';
import { packStickers } from '../lib/cosmetic-scenes.logic';
import { useSession } from '../state/session';
import { AvatarRing } from './game';
import { Icon } from './icons';
import { multiplierLabel } from '../lib/campus.logic';
import { matchProgressSegments } from '../lib/gameplay-feedback.logic';
import { cue } from '../lib/feedback';
import { AnimatedNumber, GOLD, Pop, useGameplayReduceMotion } from './play-feedback';
import { bestRank, PlayerBanner, PlayerFace, SIDE, TitleChip, usePlayer } from './player-card';
import { TugOfWar, type TugPull } from './tug-of-war';

export interface SeatPlayer {
  userId: string;
  nickname: string;
  ready: boolean;
  connected: boolean;
  total: number;
  /** public cosmetics the room shares (only while the server's opponent cosmetic flag is on) */
  looks?: PlayerLooks;
}

/** Other players' outfits by user id (useOpponentOutfits); empty while the room shares none. */
export type Outfits = ReadonlyMap<string, EquipmentArt>;

const stickers = {
  surprised: { title: '驚訝', image: require('../../assets/feedback/set02_corgi_daily--shocked.thumb.png') },
  sweat: { title: '冒汗', image: require('../../assets/feedback/set02_corgi_daily--helpless.thumb.png') },
  clap: { title: '鼓掌', image: require('../../assets/feedback/set05_blackcat_prestige--applause.thumb.png') },
  respect: { title: '致敬', image: require('../../assets/feedback/set03_shiba_attitude--respect.thumb.png') },
  cheer: { title: '加油', image: require('../../assets/feedback/set01_corgi_buzzer--nice.thumb.png') },
  gg: { title: '好局', image: require('../../assets/feedback/set01_corgi_buzzer--gg.thumb.png') },
};

export function stickerId(value: unknown): value is keyof typeof stickers {
  return typeof value === 'string' && Object.hasOwn(stickers, value);
}

export type MatchSticker = { userId: string; id: keyof typeof stickers; sequence: number };

/** The equipped emote pack's pictures by standard emote id (operations-ready §5); empty without a pack. */
function usePackStickers() {
  const e = useCosmeticEquipment().data;
  return packStickers(e?.emote_pack, e?.cdn);
}

function StickerBubble({ sticker, outfit }: { sticker: MatchSticker; outfit?: EquipmentArt }) {
  const styles = useStyles();
  const pack = usePackStickers();
  const meId = useSession((x) => x.me?.userId);
  // your own sticker in your pack's style; another player's in their pack when the room shares outfits, else standard
  const own = sticker.userId === meId ? pack[sticker.id] : packStickers(outfit?.emote_pack, outfit?.cdn)[sticker.id];
  return (
    <Pop event={sticker.sequence} style={styles.stickerBubble}>
      <View accessible accessibilityRole="image" accessibilityLabel={stickers[sticker.id].title}>
        <Image
          source={own ? { uri: own.uri, cacheKey: own.uri } : stickers[sticker.id].image}
          style={{ width: 40, height: 40 }}
          contentFit="contain"
        />
      </View>
    </Pop>
  );
}

export function MatchEmotes({
  reveal,
  sendable,
  onSend,
  questionIndex,
}: {
  reveal?: boolean;
  sendable: boolean;
  onSend: (id: string) => void;
  questionIndex?: number;
}) {
  // opens only when tapped: an automatic picker at reveal covered the question and the first option
  const [expanded, setExpanded] = useState(false);
  const styles = useStyles();
  const pack = usePackStickers();
  useEffect(() => setExpanded(false), [questionIndex, reveal]);
  return (
    <View style={styles.emoteDock}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={expanded ? '收起表情' : '開啟表情'}
        style={styles.emoteTrigger}
        onPress={() => {
          cue('ui_tap');
          setExpanded(!expanded);
        }}
      >
        <Icon name="chat" size={30} />
      </Pressable>
      {expanded && (
        <View style={styles.stickerPicker}>
          {!sendable && <Text style={styles.stickerHint}>揭曉後可以送出表情</Text>}
          {Object.entries(stickers).map(([id, sticker]) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={`送出表情 ${sticker.title}`}
              accessibilityState={{ disabled: !sendable }}
              disabled={!sendable}
              onPress={() => {
                cue('ui_tap');
                onSend(id);
                setExpanded(false);
              }}
              style={[styles.stickerButton, !sendable && { opacity: 0.55 }]}
            >
              <Image
                source={pack[id] ? { uri: pack[id].uri, cacheKey: pack[id].uri } : sticker.image}
                style={{ width: 31, height: 31 }}
                contentFit="contain"
              />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

export function MatchProgress({ count, index, climax }: { count: number; index: number; climax: readonly number[] }) {
  const styles = useStyles();
  return (
    <View
      testID="match-progress"
      style={styles.roundTrack}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`第 ${index + 1} / ${count} 題`}
      accessibilityValue={{ min: 0, max: count, now: index + 1 }}
    >
      {matchProgressSegments(count, index, climax).map(({ tenths, reached, current }, slot) => {
        const label = multiplierLabel(tenths);
        return (
          <Pop
            key={slot}
            event={current ? index : undefined}
            style={[
              styles.roundCell,
              reached && styles.roundReached,
              label && styles.roundGold,
              current && styles.roundActive,
            ]}
          >
            {label ? <Text style={styles.roundMultiplier}>{label}</Text> : null}
          </Pop>
        );
      })}
    </View>
  );
}

/** The six-character room code, one letter per tile, big enough to read across a table. */
export function RoomCode({ code }: { code: string }) {
  const styles = useStyles();
  return (
    <View
      style={styles.code}
      accessible
      accessibilityLabel={`房號 ${code.split('').join(' ')}`}
      accessibilityRole="text"
    >
      {code.split('').map((ch, i) => (
        <View key={i} style={styles.codeTile}>
          <Text style={styles.codeChar}>{ch}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Who is in the room: everyone's own banner in join order, then the seats still open. Tapping a banner opens that
 * player's page (badges, record, 加好友, sticker mute); tapping an open seat invites someone.
 */
export function SeatChart({
  players,
  hostId,
  meId,
  showReady,
  sticker,
  outfits,
  mine,
  seats,
  onOpenPlayer,
  onInvite,
}: {
  players: SeatPlayer[];
  hostId: string | null;
  meId?: string;
  showReady: boolean;
  sticker?: MatchSticker | null;
  outfits?: Outfits;
  /** my own outfit; the room only carries the others' */
  mine?: EquipmentArt;
  /** how many the room takes; the rest are drawn as open seats (at most two rows) */
  seats?: number;
  onOpenPlayer: (userId: string) => void;
  onInvite?: () => void;
}) {
  const styles = useStyles();
  const open = Math.min(2, Math.max(0, (seats ?? players.length) - players.length));
  return (
    <View style={{ gap: 8 }}>
      {players.map((p) => (
        <LobbySeat
          key={p.userId}
          player={p}
          me={p.userId === meId}
          host={p.userId === hostId}
          showReady={showReady}
          sticker={sticker}
          outfit={p.userId === meId ? mine : outfits?.get(p.userId)}
          onPress={() => onOpenPlayer(p.userId)}
        />
      ))}
      {Array.from({ length: open }, (_, i) => (
        <Pressable
          key={`open-${i}`}
          disabled={!onInvite}
          accessibilityRole="button"
          accessibilityLabel="空位，邀請好友"
          onPress={onInvite}
          style={({ pressed }) => [styles.openSeat, pressed && { opacity: 0.75 }]}
        >
          <Text style={styles.openSeatText}>{onInvite ? '＋ 邀請好友入座' : '等人入座'}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function LobbySeat({
  player,
  me,
  host,
  showReady,
  sticker,
  outfit,
  onPress,
}: {
  player: SeatPlayer;
  me: boolean;
  host: boolean;
  showReady: boolean;
  sticker?: MatchSticker | null;
  outfit?: EquipmentArt;
  onPress: () => void;
}) {
  const styles = useStyles();
  const card = usePlayer(player.userId).data;
  const state = !player.connected
    ? '離線中'
    : host
      ? '房主'
      : !showReady
        ? null
        : player.ready
          ? '準備好了'
          : '還沒準備';
  return (
    <View>
      <PlayerBanner
        nickname={player.nickname}
        label={me ? `${player.nickname}（你）` : undefined}
        outfit={outfit}
        level={card?.level}
        tier={bestRank(card)?.tier}
        division={bestRank(card)?.division}
        side={me ? 'red' : 'plain'}
        dim={!player.connected}
        onPress={onPress}
        right={
          state ? (
            <Pop event={state}>
              <Text
                style={[
                  styles.seatState,
                  host && styles.seatHost,
                  !host && player.ready && player.connected && styles.seatReady,
                ]}
              >
                {state}
              </Text>
            </Pop>
          ) : null
        }
      />
      {sticker?.userId === player.userId && <StickerBubble sticker={sticker} outfit={me ? undefined : outfit} />}
    </View>
  );
}

/**
 * Live scoreboard. Two players: a red/white sports-day bar with both totals. More: a row of name plates in join
 * order (it never reorders mid-question), each with its total and a one-time "已作答" tick before the reveal.
 */
export function ScoreStrip({
  players,
  meId,
  answered,
  revealed,
  sticker,
  points,
  burst,
  impact,
  gains,
  question,
  tenths = 10,
  tugHeight = 84,
  children,
  outfit,
  outfits,
}: {
  players: SeatPlayer[];
  meId?: string;
  answered: ReadonlySet<string>;
  revealed: boolean;
  sticker?: MatchSticker | null;
  points?: number;
  burst?: { question: number; overtook: boolean; brokeStreak: boolean } | null;
  impact?: ArenaBeat | null;
  /** what each side just scored; decides who pulls the rope at the reveal */
  gains?: { mine: number; theirs: number } | null;
  question?: number;
  tenths?: number;
  tugHeight?: number;
  children?: React.ReactNode;
  outfit?: EquipmentArt;
  /** other players' outfits (opponent cosmetic sync) */
  outfits?: Outfits;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const first = players.find((p) => p.userId === meId) ?? players[0];
  const second = players.find((p) => p !== first);
  const gainMine = gains?.mine ?? 0;
  const gainRival = gains?.theirs ?? 0;
  const lead = first && second ? first.total - second.total : 0;
  // the rival just passed me when I was ahead before these points and am behind after them
  const overtaken = revealed && lead < 0 && lead - gainMine + gainRival > 0;
  if (players.length === 2 && first && second) {
    const gap = first.total - second.total;
    const pull: TugPull | null = revealed
      ? {
          key: `reveal:${question ?? 0}`,
          side: gainMine === gainRival ? 'both' : gainMine > gainRival ? 'mine' : 'theirs',
          strength: burst?.overtook || overtaken ? 3 : 2,
        }
      : impact && 'side' in impact
        ? { key: impact.key, side: impact.side === 'self' ? 'mine' : 'theirs', strength: 1 }
        : null;
    const callout = !revealed
      ? null
      : burst?.overtook
        ? '逆轉超車！'
        : overtaken
          ? '被超車了！'
          : burst?.brokeStreak
            ? '斷他連勝！'
            : gainMine > 0 && gainRival > 0
              ? '互不相讓！'
              : gainMine > 0
                ? '拉過來了！'
                : gainRival > 0
                  ? '被拉走了！'
                  : '兩邊都落空！';
    return (
      <View testID="duel-stage" style={styles.duel}>
        <View style={styles.duelRow}>
          <DuelSide
            player={first}
            mine
            outfit={outfit}
            leading={Math.sign(gap)}
            tick={!revealed && answered.has(first.userId)}
            sticker={sticker}
          />
          <DuelSide
            player={second}
            outfit={outfits?.get(second.userId)}
            leading={-Math.sign(gap)}
            tick={!revealed && answered.has(second.userId)}
            sticker={sticker}
          />
        </View>
        <View>
          <TugOfWar
            mine={first.total}
            theirs={second.total}
            label={`拔河：${first.nickname} ${first.total} 分，${second.nickname} ${second.total} 分`}
            pull={pull}
            heave={!revealed}
            outfit={outfit}
            rivalOutfit={outfits?.get(second.userId)}
            tenths={tenths}
            height={tugHeight}
            // the same ground on both phones
            ground={[first.userId, second.userId].sort().join()}
          />
          {callout ? (
            <Slam event={`reveal:${question ?? 0}`} style={styles.callout}>
              <Text style={[styles.calloutText, gainMine < gainRival && styles.calloutCold]}>{callout}</Text>
              {points ? <Text style={styles.calloutPoints}>+{points.toLocaleString('zh-TW')}</Text> : null}
            </Slam>
          ) : null}
        </View>
        {children}
      </View>
    );
  }
  return (
    <View style={styles.groupScore}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.plates}>
        {players.map((p) => {
          const mine = p.userId === meId;
          const tick = !revealed && answered.has(p.userId);
          const other = mine ? undefined : outfits?.get(p.userId);
          const ring = <AvatarRing size={18} frame={mine ? GOLD : palette.navy} />;
          return (
            <View
              key={p.userId}
              style={[styles.plate, mine && styles.plateMe, !p.connected && { opacity: 0.5 }]}
              accessible
              accessibilityLabel={`${p.nickname}${mine ? '（你）' : ''} ${p.total} 分${tick ? '，已作答' : ''}`}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                {other ? <CosmeticAvatar size={18} use="match" outfit={other} fallback={ring} /> : ring}
                <Text style={[styles.plateName, mine && { color: palette.white }]} numberOfLines={1}>
                  {p.nickname}
                </Text>
              </View>
              <Text style={[styles.plateScore, mine && { color: palette.chalk }]}>
                {p.total.toLocaleString('zh-TW')}
              </Text>
              {mine && points !== undefined && (
                <Text style={styles.groupPoints}>+{points.toLocaleString('zh-TW')}</Text>
              )}
              {tick && (
                <View style={styles.tick}>
                  <Icon name="check" size={11} color={palette.white} strokeWidth={3.5} />
                </View>
              )}
              {sticker?.userId === p.userId && <StickerBubble sticker={sticker} outfit={other} />}
            </View>
          );
        })}
      </ScrollView>
      {children}
    </View>
  );
}

/** A word slammed onto the pit at the reveal: it lands big, holds, and stays readable. */
function Slam({ event, style, children }: { event: string; style?: object; children: React.ReactNode }) {
  const reduce = useGameplayReduceMotion();
  const drop = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  useEffect(() => {
    if (reduce) {
      drop.setValue(1);
      return;
    }
    drop.setValue(0);
    const a = Animated.spring(drop, { toValue: 1, friction: 5, tension: 150, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [drop, event, reduce]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        style,
        { opacity: drop, transform: [{ scale: drop.interpolate({ inputRange: [0, 1], outputRange: [2.1, 1] }) }] },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** One fighter's plate: red is always me, blue the rival. The leader's plate is lit, a locked-in player's is stamped. */
function DuelSide({
  player,
  mine,
  leading,
  tick,
  sticker,
  outfit,
}: {
  player: SeatPlayer;
  mine?: boolean;
  outfit?: EquipmentArt;
  leading: number;
  tick: boolean;
  sticker?: MatchSticker | null;
}) {
  const styles = useStyles();
  const name = player.connected ? player.nickname : `${player.nickname}（離線）`;
  const tone = SIDE[mine ? 'red' : 'blue'];
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View
        style={[
          styles.fighter,
          { backgroundColor: tone.back, borderColor: leading > 0 ? '#FFD36B' : tone.edge },
          !mine && { flexDirection: 'row-reverse' },
          !player.connected && { opacity: 0.58 },
        ]}
        accessible
        accessibilityLabel={`${mine ? '你' : '對手'} ${name}${outfit?.title ? `，${outfit.title.name}` : ''} ${player.total} 分${leading > 0 ? '，領先' : leading < 0 ? '，落後' : ''}${tick ? '，已作答' : ''}`}
      >
        <PlateFill outfit={outfit} height={82} shade={0.34} mirror={!mine} />
        <PlayerFace outfit={outfit} size={54} />
        <View style={[styles.fighterCopy, !mine && { alignItems: 'flex-end' }]}>
          <Text style={styles.fighterName} numberOfLines={1}>
            {name}
          </Text>
          <TitleChip outfit={outfit} small />
          <AnimatedNumber value={player.total} skip={false} fromCurrent style={styles.fighterScore} />
        </View>
      </View>
      {sticker?.userId === player.userId ? (
        <StickerBubble sticker={sticker} outfit={mine ? undefined : outfit} />
      ) : null}
      {tick ? (
        <Pop event={player.userId} style={[styles.lockStamp, mine ? { right: 6 } : { left: 6 }]}>
          <Text style={styles.lockText}>{mine ? '鎖定' : '搶答'}</Text>
        </Pop>
      ) : null}
    </View>
  );
}

/** Everybody of a room on their own banner, best first. The winner stands taller and wears the same tag as in a duel. */
export function Standings({
  rows,
  meId,
  unit = '分',
  outfitOf,
  onOpen,
}: {
  onOpen?: (userId: string) => void;
  rows: { correct?: number; userId: string; nickname: string; total: number; rank: number }[];
  meId?: string;
  /** what the right-hand number counts (survival counts answers, not points) */
  unit?: string;
  outfitOf?: (userId: string) => EquipmentArt | undefined;
}) {
  const styles = useStyles();
  return (
    <View style={{ gap: 12, paddingTop: 8 }}>
      {[...rows]
        .sort((a, b) => a.rank - b.rank)
        .map((s) => {
          const me = s.userId === meId;
          const first = s.rank === 1;
          return (
            <View key={s.userId}>
              <PlayerBanner
                nickname={s.nickname}
                outfit={outfitOf?.(s.userId)}
                side={me ? 'red' : 'plain'}
                faceSize={first ? 60 : 46}
                style={[{ minHeight: first ? 92 : 70 }, first && { borderColor: '#FFE27A' }]}
                note={
                  <Text style={styles.placeNote}>
                    {[me ? '你' : '', s.correct !== undefined ? `答對 ${s.correct} 題` : ''].filter(Boolean).join('　')}
                  </Text>
                }
                label={`${first ? '本場勝者 ' : ''}${s.nickname}${me ? '（你）' : ''} ${s.total} ${unit}`}
                onPress={onOpen && !me ? () => onOpen(s.userId) : undefined}
                right={
                  <View style={styles.placeScore} accessible accessibilityLabel={`${s.total} ${unit}`}>
                    <Text style={[styles.placeTotal, first && { fontSize: 28, color: '#FFE27A' }]}>
                      {s.total.toLocaleString('en-US')}
                    </Text>
                    <Text style={styles.placeUnit}>{unit}</Text>
                  </View>
                }
              />
              {first ? <Text style={styles.winnerTag}>本場勝者</Text> : null}
            </View>
          );
        })}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    winnerTag: {
      position: 'absolute',
      top: -10,
      left: 18,
      paddingHorizontal: 10,
      borderRadius: 10,
      overflow: 'hidden',
      backgroundColor: '#FFE27A',
      color: '#4A2300',
      fontSize: 13,
      lineHeight: 20,
      fontWeight: '800',
    },
    placeNote: { color: '#DCE8FF', fontSize: font.small, fontWeight: '700' },
    placeScore: {
      minWidth: 62,
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
      backgroundColor: 'rgba(9,18,34,0.62)',
    },
    placeTotal: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 22, fontVariant: ['tabular-nums'] },
    placeUnit: { color: '#DCE8FF', fontSize: font.caption, fontWeight: '700' },
    code: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
    codeTile: {
      width: 44,
      height: 56,
      borderRadius: radius.sm + 2,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: ink.seam,
      borderBottomWidth: 1 + lip.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    codeChar: { fontFamily: DISPLAY_FONT, fontSize: font.display - 4, color: palette.navy },
    duel: { gap: 6, zIndex: 3 },
    duelRow: { flexDirection: 'row', gap: 8 },
    fighter: {
      minHeight: 82,
      overflow: 'hidden',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 16,
      borderWidth: 2,
    },
    openSeat: {
      minHeight: 58,
      borderRadius: 18,
      borderWidth: 2,
      borderStyle: 'dashed',
      borderColor: '#4B658F',
      alignItems: 'center',
      justifyContent: 'center',
    },
    openSeatText: { color: '#A9C0E4', fontFamily: DISPLAY_FONT, fontSize: font.body },
    seatState: {
      color: '#D5E0F2',
      backgroundColor: '#0D182B',
      fontFamily: DISPLAY_FONT,
      fontSize: font.small,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 10,
      overflow: 'hidden',
    },
    seatHost: { backgroundColor: '#FFC02E', color: '#4A2300' },
    seatReady: { backgroundColor: '#1E8A4C', color: '#FFFFFF' },
    fighterCopy: { flex: 1, minWidth: 0, gap: 1 },
    fighterName: {
      color: '#FFFFFF',
      fontWeight: '800',
      fontSize: 13,
      maxWidth: '100%',
      textShadowColor: '#000000AA',
      textShadowRadius: 3,
    },
    fighterScore: {
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      fontSize: 26,
      lineHeight: 30,
      textShadowColor: '#000000AA',
      textShadowRadius: 3,
      fontVariant: ['tabular-nums'],
    },
    lockStamp: {
      position: 'absolute',
      top: -8,
      backgroundColor: '#FFC02E',
      borderRadius: 8,
      paddingHorizontal: 7,
      paddingVertical: 1,
      borderWidth: 1.5,
      borderColor: '#4A2300',
      zIndex: 4,
    },
    lockText: { color: '#4A2300', fontSize: 12, fontFamily: DISPLAY_FONT },
    callout: {
      position: 'absolute',
      left: 0,
      right: 0,
      // under the rope, where the spent timer was: over it the words covered an animal that had been pulled across
      top: '100%',
      height: 34,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
    },
    calloutText: {
      color: '#FFE27A',
      fontFamily: DISPLAY_FONT,
      fontSize: 22,
      lineHeight: 30,
      textShadowColor: '#5A1300',
      textShadowRadius: 5,
      textShadowOffset: { width: 0, height: 2 },
    },
    calloutCold: { color: '#CFE2FF', textShadowColor: '#0A1F4C' },
    calloutPoints: {
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      fontSize: 22,
      lineHeight: 30,
      textShadowColor: '#000000CC',
      textShadowRadius: 5,
      textShadowOffset: { width: 0, height: 2 },
    },
    groupPoints: { color: palette.chalk, fontSize: 11, fontWeight: '900' },
    groupScore: { paddingRight: 34, zIndex: 3 },
    roundTrack: { flexDirection: 'row', height: 18, gap: 3 },
    roundCell: {
      flex: 1,
      backgroundColor: palette.navySoft,
      borderRadius: 3,
      alignItems: 'center',
      justifyContent: 'center',
    },
    roundReached: { backgroundColor: palette.navyFill },
    roundGold: { backgroundColor: GOLD },
    roundActive: { borderWidth: 1, borderColor: '#FFFFFF' },
    roundMultiplier: { fontSize: 9, lineHeight: 11, fontWeight: '800', color: ink.shell },
    emoteDock: { width: 38, alignSelf: 'flex-end', zIndex: 9 },
    emoteTrigger: {
      width: 36,
      height: 36,
      alignSelf: 'flex-end',
      borderRadius: 18,
      backgroundColor: palette.navyFill,
      justifyContent: 'center',
      alignItems: 'center',
    },
    stickerPicker: {
      position: 'absolute',
      top: 37,
      right: 0,
      width: 184,
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 2,
      borderWidth: 1,
      borderColor: palette.line,
      borderRadius: radius.tile,
      padding: 5,
      backgroundColor: palette.plaster,
    },
    stickerHint: { width: '100%', color: palette.inkSoft, textAlign: 'center', fontSize: 12 },
    stickerButton: { width: 53, height: 44, alignItems: 'center', justifyContent: 'center' },
    stickerBubble: {
      zIndex: 6,
      elevation: 4,
      backgroundColor: palette.plaster,
      borderRadius: 13,
      position: 'absolute',
      top: -1,
      left: 32,
      borderWidth: 1,
      borderColor: palette.line,
    },
    plates: { gap: space.xs, paddingVertical: 2 },
    plate: {
      minWidth: 76,
      maxWidth: 120,
      paddingHorizontal: space.sm,
      paddingVertical: 6,
      borderRadius: radius.md,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      alignItems: 'center',
    },
    plateMe: { backgroundColor: palette.navyFill, borderColor: palette.navyDeep },
    plateName: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    plateScore: { fontFamily: DISPLAY_FONT, color: palette.ink, fontSize: font.lead, fontVariant: ['tabular-nums'] },
    tick: {
      position: 'absolute',
      top: -5,
      right: -5,
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: palette.correctFill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stand: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      paddingVertical: space.xs + 2,
      paddingHorizontal: space.sm,
      borderRadius: radius.sm + 2,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.line,
    },
    standMe: { backgroundColor: palette.navyFill, borderBottomColor: palette.navy },
    rankDisc: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: palette.navySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rankText: { fontFamily: DISPLAY_FONT, color: palette.navy, fontSize: font.body },
    standName: { flex: 1, color: palette.ink, fontSize: font.body, fontWeight: '700' },
    standNote: { color: palette.inkSoft, fontSize: font.small, fontWeight: '700' },
    standScore: { fontFamily: DISPLAY_FONT, color: palette.ink, fontSize: font.lead, fontVariant: ['tabular-nums'] },
  }),
);
