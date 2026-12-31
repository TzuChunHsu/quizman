import { stageChrome as ink } from '../lib/stage-chrome';
import type { ArenaBeat } from '../lib/arena-motion.logic';
/**
 * Match kit (docs/DESIGN_SYSTEM.md §Battle): the room number printed like a classroom door plate, the seating
 * chart (座位表) for the lobby, the sports-day scoreboard for live play, and the standings list on the certificate.
 * Presentation only: every name, mark and number comes from server envelopes.
 */
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { seamGap, seamShift } from '../lib/seam.logic';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius } from '../theme';
import { CutPanel, LEAN, LeanFace, LeanTag } from './block';
import { ArenaFloor } from './clash-floor';
import type { EquipmentArt, PlayerLooks } from '../lib/cosmetics.logic';
import { useCosmeticEquipment } from '../lib/cosmetics';
import { stickerTray, type StickerSlot } from '../lib/cosmetic-scenes.logic';
import { useSession } from '../state/session';
import { Icon } from './icons';
import { roundBonusLabel } from '../lib/campus.logic';
import { matchProgressSegments } from '../lib/gameplay-feedback.logic';
import { cue } from '../lib/feedback';
import { arenaFit, fitName, type ArenaFit } from '../lib/stage-fit.logic';
import { AnimatedNumber, Pop, useGameplayReduceMotion } from './play-feedback';
import { bestRank, PlayerBanner, PlayerFace, TitleChip, usePlayer } from './player-card';
import { CLOCK_HEIGHT } from './stage-hud';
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

/** The six stickers everybody has. A pack redraws them. */
export const stickers: Record<StickerSlot, { title: string; image: number }> = {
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
  return stickerTray(e?.emote_pack, e?.cdn);
}

/** The picture of a sticker as its sender wears it: their pack's drawing, else the standard one. */
export function stickerSource(id: keyof typeof stickers, pack: ReturnType<typeof stickerTray>) {
  return pack[id] ? { uri: pack[id].uri, cacheKey: pack[id].uri } : stickers[id].image;
}

/** A sticker in a speech bubble; the tail points at whoever sent it. */
export function EmoteBubble({
  source,
  label,
  event,
  tail,
  size = 58,
  style,
}: {
  source: number | { uri: string; cacheKey: string };
  label: string;
  event: string | number;
  tail: 'left' | 'right';
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  return (
    <Pop event={event} style={[styles.bubble, style]}>
      <View style={[styles.bubbleTail, tail === 'left' ? { left: -6 } : { right: -6 }]} />
      <Image
        source={source}
        style={{ width: size, height: size }}
        contentFit="contain"
        transition={0}
        accessible
        accessibilityLabel={label}
      />
    </Pop>
  );
}

function StickerBubble({
  sticker,
  outfit,
  tail,
  size,
  style,
}: {
  sticker: MatchSticker;
  outfit?: EquipmentArt;
  tail: 'left' | 'right';
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const own = usePackStickers();
  const meId = useSession((x) => x.me?.userId);
  // my own sticker in my pack's style; another player's in theirs when the room shares outfits, else standard
  const pack = sticker.userId === meId ? own : stickerTray(outfit?.emote_pack, outfit?.cdn);
  return (
    <EmoteBubble
      event={sticker.sequence}
      source={stickerSource(sticker.id, pack)}
      label={pack[sticker.id]?.label ?? stickers[sticker.id].title}
      tail={tail}
      size={size}
      style={style}
    />
  );
}

/** Six stickers on one tray under the scoreboard: one tap opens it, one more sends. */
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
  const width = Math.min(useWindowDimensions().width, 680) - 20;
  useEffect(() => setExpanded(false), [questionIndex, reveal]);
  return (
    <View style={{ zIndex: 9 }}>
      <Pressable
        accessibilityRole="button"
        disabled={!sendable}
        accessibilityState={{ expanded, disabled: !sendable }}
        accessibilityLabel={!sendable ? '揭曉後可送表情' : expanded ? '收起表情' : '開啟表情'}
        style={[styles.emoteTrigger, !sendable && { opacity: 0.55 }]}
        onPress={() => {
          cue('ui_tap');
          setExpanded(!expanded);
        }}
      >
        {({ pressed }) => (
          <>
            <LeanFace tone={expanded ? 'gold' : 'blue'} depth={4} pressed={pressed} />
            <Icon name="chat" size={25} />
          </>
        )}
      </Pressable>
      {expanded && (
        <View style={[styles.tray, { width }]}>
          <CutPanel gold tone="cream" cut={14} lip={5} style={styles.trayInside}>
            <View style={styles.trayRow}>
              {(Object.keys(stickers) as (keyof typeof stickers)[]).map((id) => (
                <Pressable
                  key={id}
                  accessibilityRole="button"
                  accessibilityLabel={`送出表情 ${pack[id]?.label ?? stickers[id].title}`}
                  accessibilityState={{ disabled: !sendable }}
                  disabled={!sendable}
                  onPress={() => {
                    cue('ui_tap');
                    onSend(id);
                    setExpanded(false);
                  }}
                  style={({ pressed }) => [
                    styles.stickerButton,
                    !sendable && { opacity: 0.45 },
                    pressed && { transform: [{ scale: 0.88 }] },
                  ]}
                >
                  <Image
                    source={stickerSource(id, pack)}
                    style={styles.stickerArt}
                    contentFit="contain"
                    transition={0}
                    accessible={false}
                  />
                </Pressable>
              ))}
            </View>
            {!sendable && <Text style={styles.stickerHint}>公布答案後就能送出</Text>}
          </CutPanel>
        </View>
      )}
    </View>
  );
}

export function MatchProgress({
  count,
  index,
  climax,
  baseScore,
  finalBonus = 0,
  marks,
}: {
  count: number;
  index: number;
  /** right or wrong by question; a question without an entry keeps the plain colour */
  marks?: ReadonlyMap<number, boolean>;
  climax: readonly number[];
  baseScore?: number;
  finalBonus?: number;
}) {
  const styles = useStyles();
  const segments = matchProgressSegments(count, index, finalBonus > 0 ? [10] : climax);
  const right = [...(marks?.values() ?? [])].filter(Boolean).length;
  return (
    <View
      testID="match-progress"
      style={[styles.roundTrack, count > 15 && { gap: 2 }]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`第 ${index + 1} / ${count} 題 ${roundBonusLabel(segments.find((x) => x.current)?.tenths, index === count - 1 ? finalBonus : 0, baseScore) ?? ''}${marks?.size ? `，答對 ${right} 題` : ''}`}
      accessibilityValue={{ min: 0, max: count, now: index + 1 }}
    >
      {segments.map(({ tenths, reached, current }, slot) => {
        const label = roundBonusLabel(tenths, slot === segments.length - 1 ? finalBonus : 0, baseScore);
        return (
          <Pop
            key={slot}
            event={current ? index : undefined}
            style={[
              styles.roundCell,
              LEAN,
              label && styles.roundGold,
              reached && styles.roundReached,
              current && styles.roundActive,
              marks?.has(slot) && (marks.get(slot) ? styles.roundRight : styles.roundWrong),
            ]}
          >
            {label ? (
              <Text
                allowFontScaling={false}
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[
                  styles.roundMultiplier,
                  reached && { color: '#4A2300' },
                  marks?.has(slot) && { color: '#FFFFFF' },
                ]}
              >
                {label === '分數加倍' ? '×2' : label}
              </Text>
            ) : null}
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
        <CutPanel
          key={`open-${i}`}
          tone="deep"
          cut={12}
          lip={4}
          style={styles.openSeat}
          onPress={onInvite}
          label="空位，邀請好友"
        >
          <Text style={styles.openSeatText}>{onInvite ? '＋ 邀請好友入座' : '等人入座'}</Text>
        </CutPanel>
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
        bleed
        dim={!player.connected}
        onPress={onPress}
        right={
          state ? (
            <Pop event={state}>
              <LeanTag
                text={state}
                size={15}
                tone={!player.connected ? 'deep' : host ? 'gold' : player.ready ? 'green' : 'deep'}
              />
            </Pop>
          ) : null
        }
      />
      {sticker?.userId === player.userId && (
        <StickerBubble sticker={sticker} outfit={outfit} tail="left" size={50} style={{ left: 84, top: -6 }} />
      )}
    </View>
  );
}

/**
 * Live scoreboard. Two players: their name plates are the ground of the tug of war, red against blue. More: a row of name plates in join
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
  arena = 176,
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
  /** height of the whole 1v1 board (`arenaHeight`) */
  arena?: number;
  children?: React.ReactNode;
  outfit?: EquipmentArt;
  /** other players' outfits (opponent cosmetic sync) */
  outfits?: Outfits;
}) {
  const styles = useStyles();
  // a match fills the screen; a preview on a sheet is narrower
  const screen = useWindowDimensions().width;
  const [box, setBox] = useState<number | null>(null);
  const width = box ?? screen;
  const first = players.find((p) => p.userId === meId) ?? players[0];
  const second = players.find((p) => p !== first);
  const gainMine = gains?.mine ?? 0;
  const gainRival = gains?.theirs ?? 0;
  const lead = first && second ? first.total - second.total : 0;
  // the rival just passed me when I was ahead before these points and am behind after them
  const overtaken = revealed && lead < 0 && lead - gainMine + gainRival > 0;
  if (players.length === 2 && first && second) {
    const gap = first.total - second.total;
    const rivalOutfit = outfits?.get(second.userId);
    const fit = arenaFit(arena, width);
    // the line leans: it stands right of the middle beside the names
    const lean = seamShift((arena - fit.header) / 2);
    const clear = seamGap(fit.header, width) / 2;
    const changedLead = revealed && !!burst && burst.question === question && (burst.overtook || overtaken);
    const pull: TugPull | null = revealed
      ? {
          key: `reveal:${question ?? 0}`,
          side: gainMine === gainRival ? 'both' : gainMine > gainRival ? 'mine' : 'theirs',
          overtake: changedLead,
          strength: changedLead || tenths >= 20 ? 3 : Math.abs(gainMine - gainRival) < 300 ? 1 : 2,
        }
      : impact && 'side' in impact
        ? { key: impact.key, side: impact.side === 'self' ? 'mine' : 'theirs', strength: 1 }
        : null;
    const callout = !revealed
      ? null
      : burst?.overtook
        ? '比分反超！'
        : overtaken
          ? '被超車了！'
          : burst?.brokeStreak
            ? '中斷對手連對！'
            : gap === 0 && gainMine > gainRival
              ? '追平了！'
              : gainMine > 0 && gainRival > 0
                ? '互不相讓！'
                : gainMine > 0
                  ? '拉過來了！'
                  : gainRival > 0
                    ? '被拉走了！'
                    : '兩邊都落空！';
    return (
      <View
        testID="duel-stage"
        style={{ zIndex: 3 }}
        onLayout={(e) => {
          const seen = Math.round(e.nativeEvent.layout.width);
          if (seen > 0 && Math.abs(seen - width) > 1) setBox(seen);
        }}
      >
        <ArenaFloor width={width} height={arena} mine={outfit} rival={rivalOutfit} />
        <View style={{ height: fit.header, flexDirection: 'row' }}>
          <View style={{ width: width / 2 + lean - clear, paddingLeft: 7 }}>
            <DuelSide
              player={first}
              mine
              fit={fit}
              room={width / 2 + lean - clear - 7}
              outfit={outfit}
              leading={Math.sign(gap)}
              overtake={changedLead && gap > 0 ? question : undefined}
              tick={!revealed && answered.has(first.userId)}
            />
          </View>
          <View style={{ width: width / 2 - lean - clear, marginLeft: clear * 2, paddingRight: 7 }}>
            <DuelSide
              player={second}
              fit={fit}
              room={width / 2 - lean - clear - 7}
              outfit={rivalOutfit}
              leading={-Math.sign(gap)}
              overtake={changedLead && gap < 0 ? question : undefined}
              tick={!revealed && answered.has(second.userId)}
            />
          </View>
        </View>
        <TugOfWar
          mine={first.total}
          theirs={second.total}
          label={`拔河：${first.nickname} ${first.total} 分，${second.nickname} ${second.total} 分`}
          pull={pull}
          heave={!revealed}
          outfit={outfit}
          rivalOutfit={outfits?.get(second.userId)}
          tenths={tenths}
          height={fit.tug}
        />
        {sticker?.userId === first.userId ? (
          <StickerBubble
            sticker={sticker}
            outfit={outfit}
            tail="left"
            style={{ left: '31%', bottom: fit.tug * 0.26 }}
          />
        ) : null}
        {sticker?.userId === second.userId ? (
          <StickerBubble
            sticker={sticker}
            outfit={outfits?.get(second.userId)}
            tail="right"
            style={{ right: '31%', bottom: fit.tug * 0.26 }}
          />
        ) : null}
        {callout ? (
          <Slam event={`reveal:${question ?? 0}`} style={styles.callout}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.calloutText, { flexShrink: 1 }, gainMine < gainRival && styles.calloutCold]}
            >
              {callout}
            </Text>
            {gainMine || gainRival ? <Text style={styles.calloutPoints}>你 +{gainMine}</Text> : null}
            {gainMine || gainRival ? (
              <Text style={[styles.calloutPoints, styles.calloutCold]}>對手 +{gainRival}</Text>
            ) : null}
          </Slam>
        ) : null}
        {children}
      </View>
    );
  }
  return (
    <View style={styles.groupScore}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.plates}>
        {[...players]
          .sort((a, b) => b.total - a.total)
          .map((p) => {
            const mine = p.userId === meId;
            const tick = !revealed && answered.has(p.userId);
            const wear = mine ? outfit : outfits?.get(p.userId);
            return (
              <View
                key={p.userId}
                style={[styles.plate, !p.connected && { opacity: 0.5 }]}
                accessible
                accessibilityLabel={`${p.nickname}${mine ? '（你）' : ''} ${p.total} 分${tick ? '，已作答' : ''}`}
              >
                <View style={[StyleSheet.absoluteFill, LEAN, styles.plateFace, mine && styles.plateMe]} />
                <PlayerFace outfit={wear} size={34} />
                <View style={{ flexShrink: 1 }}>
                  <Text style={styles.plateName} numberOfLines={1}>
                    {mine ? '你' : p.nickname}
                    {p.connected ? '' : ' · 離線'}
                  </Text>
                  <Text style={styles.plateScore}>
                    {p.total.toLocaleString('zh-TW')}
                    {mine && points !== undefined ? (
                      <Text style={styles.groupPoints}>　+{points.toLocaleString('zh-TW')}</Text>
                    ) : null}
                  </Text>
                </View>
                {tick && (
                  <View style={styles.tick}>
                    <Icon name="check" size={13} color="#FFFFFF" />
                  </View>
                )}
                {sticker?.userId === p.userId && (
                  <StickerBubble sticker={sticker} outfit={wear} tail="left" size={40} style={{ left: 44, top: 2 }} />
                )}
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

/** One player over their half of the ground: face, name, title and score. The leader's score is gold. */
export function DuelSide({
  player,
  mine,
  leading = 0,
  overtake,
  tick,
  outfit,
  fit,
  room,
}: {
  fit: ArenaFit;
  /** width of this side at the height of the names */
  room: number;
  player: Pick<SeatPlayer, 'userId' | 'nickname' | 'total' | 'connected'>;
  mine?: boolean;
  outfit?: EquipmentArt;
  leading?: number;
  overtake?: number;
  tick?: boolean;
}) {
  const styles = useStyles();
  const name = (mine ? '你 · ' : '') + (player.connected ? player.nickname : `離線 · ${player.nickname}`);
  const words = room - fit.face - GAP;
  const letters = fitName(name, words, fit.name, 13);
  return (
    <View
      style={[
        styles.fighter,
        { height: fit.header, gap: GAP },
        !mine && { flexDirection: 'row-reverse' },
        !player.connected && { opacity: 0.58 },
      ]}
      accessible
      accessibilityLabel={`${mine ? '你' : '對手'} ${name}${outfit?.title ? `，${outfit.title.name}` : ''} ${player.total} 分${leading > 0 ? '，領先' : leading < 0 ? '，落後' : ''}${tick ? '，已作答' : ''}`}
    >
      <View style={!outfit?.frame && styles.ring}>
        <PlayerFace outfit={outfit} size={outfit?.frame ? fit.face : fit.face - 8} />
      </View>
      <View style={[styles.fighterCopy, !mine && { alignItems: 'flex-end' }]}>
        <Text
          allowFontScaling={false}
          style={[styles.fighterName, letters.font, !mine && { textAlign: 'right' }]}
          numberOfLines={letters.numberOfLines}
        >
          {name}
        </Text>
        <TitleChip outfit={outfit} small align={mine ? 'flex-start' : 'flex-end'} />
        <Pop event={overtake} delay={220}>
          <AnimatedNumber
            value={player.total}
            skip={false}
            fromCurrent
            style={[
              styles.fighterScore,
              { fontSize: fit.score, lineHeight: Math.ceil(fit.score * 1.12) },
              leading > 0 && { color: '#FFE27A' },
            ]}
          />
        </Pop>
      </View>
      {tick ? (
        <Pop event={player.userId} style={[styles.lockStamp, mine ? { left: 0 } : { right: 0 }]}>
          <LeanTag text={mine ? '鎖定' : '搶答'} tone="gold" />
        </Pop>
      ) : null}
    </View>
  );
}
const GAP = 8;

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
                bleed
                faceSize={first ? 72 : 52}
                style={[{ minHeight: first ? 96 : 72 }, first && { borderColor: '#FFE27A' }]}
                note={
                  <Text style={styles.placeNote}>
                    {[me ? '你' : '', s.correct !== undefined ? `答對 ${s.correct} 題` : ''].filter(Boolean).join('　')}
                  </Text>
                }
                label={`${first ? '本場勝者 ' : ''}${s.nickname}${me ? '（你）' : ''} ${s.total} ${unit}`}
                onPress={onOpen && !me ? () => onOpen(s.userId) : undefined}
                right={
                  <View style={styles.placeScore} accessible accessibilityLabel={`${s.total} ${unit}`}>
                    <Text style={[styles.placeTotal, first && { fontSize: 34, color: '#FFE27A' }]}>
                      {s.total.toLocaleString('en-US')}
                    </Text>
                    <Text style={styles.placeUnit}>{unit}</Text>
                  </View>
                }
              />
              {first ? <LeanTag text="本場勝者" tone="gold" size={14} style={styles.winnerTag} /> : null}
            </View>
          );
        })}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    winnerTag: { position: 'absolute', top: -10, left: 18 },
    placeNote: { color: '#DCE6FF', fontSize: font.small, fontFamily: DISPLAY_FONT },
    placeScore: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
    placeTotal: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 26, fontVariant: ['tabular-nums'] },
    placeUnit: { color: '#DCE6FF', fontSize: font.small, fontFamily: DISPLAY_FONT },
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
    fighter: { flexDirection: 'row', alignItems: 'center' },
    ring: { borderWidth: 3, borderColor: '#FFFFFF', borderRadius: 40, backgroundColor: '#FFFFFF' },
    openSeat: {
      minHeight: 58,
      opacity: 0.85,
      alignItems: 'center',
      justifyContent: 'center',
    },
    openSeatText: { color: '#C3D1FF', fontFamily: DISPLAY_FONT, fontSize: font.body },
    fighterCopy: { flex: 1, minWidth: 0 },
    fighterName: {
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      maxWidth: '100%',
      textShadowColor: 'rgba(8, 12, 40, 0.7)',
      textShadowRadius: 3,
      textShadowOffset: { width: 0, height: 1 },
    },
    fighterScore: {
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      textShadowColor: 'rgba(8, 12, 40, 0.7)',
      textShadowRadius: 3,
      textShadowOffset: { width: 0, height: 1 },
      fontVariant: ['tabular-nums'],
    },
    lockStamp: { position: 'absolute', bottom: -7, zIndex: 4 },
    // on the clock's place: the time is over, so nothing covers an animal that was pulled across
    callout: {
      position: 'absolute',
      left: 0,
      right: 0,
      top: '100%',
      height: CLOCK_HEIGHT,
      paddingBottom: 5,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
    },
    calloutText: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 21, lineHeight: 28 },
    calloutCold: { color: '#CFE2FF' },
    calloutPoints: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 28 },
    groupPoints: { color: palette.chalk, fontFamily: DISPLAY_FONT, fontSize: 14 },
    groupScore: { paddingTop: 4, paddingBottom: 8, zIndex: 3 },
    roundTrack: { flexDirection: 'row', height: 18, gap: 4, paddingHorizontal: 2 },
    roundCell: {
      flex: 1,
      backgroundColor: 'rgba(8, 20, 70, 0.6)',
      borderRadius: 3,
      alignItems: 'center',
      justifyContent: 'center',
    },
    roundGold: { minWidth: 31, backgroundColor: '#7A1B2A' },
    roundReached: { backgroundColor: '#FFD24A' },
    roundActive: { backgroundColor: '#FFFFFF' },
    roundRight: { backgroundColor: '#2FC46B' },
    roundWrong: { backgroundColor: '#F0475A' },
    roundMultiplier: {
      fontSize: 12,
      lineHeight: 15,
      fontFamily: DISPLAY_FONT,
      color: '#FFE27A',
      transform: [{ skewX: '9deg' }],
    },
    emoteTrigger: { width: 46, height: 40, paddingBottom: 4, justifyContent: 'center', alignItems: 'center' },
    tray: { position: 'absolute', right: 0, top: 46, zIndex: 30, elevation: 8 },
    trayInside: { paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
    trayRow: { flexDirection: 'row', justifyContent: 'space-between' },
    stickerHint: { color: '#6A4300', fontFamily: DISPLAY_FONT, textAlign: 'center', fontSize: 14 },
    stickerButton: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 56 },
    stickerArt: { width: 52, height: 52 },
    bubble: {
      position: 'absolute',
      zIndex: 8,
      elevation: 6,
      paddingHorizontal: 7,
      paddingVertical: 5,
      borderRadius: 18,
      backgroundColor: '#FFFFFF',
      borderBottomWidth: 5,
      borderBottomColor: '#B9C8EE',
    },
    bubbleTail: {
      position: 'absolute',
      bottom: 14,
      width: 17,
      height: 17,
      borderRadius: 3,
      backgroundColor: '#FFFFFF',
      transform: [{ rotate: '45deg' }],
    },
    plates: { gap: 14, paddingVertical: 4, paddingHorizontal: 16 },
    plate: {
      minWidth: 112,
      maxWidth: 170,
      minHeight: 50,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 9,
    },
    plateFace: { borderRadius: 7, backgroundColor: palette.navyDeep },
    plateMe: { backgroundColor: palette.teamRed },
    plateName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 18 },
    plateScore: {
      fontFamily: DISPLAY_FONT,
      color: '#FFFFFF',
      fontSize: 19,
      lineHeight: 23,
      fontVariant: ['tabular-nums'],
    },
    tick: {
      position: 'absolute',
      top: -5,
      right: -5,
      width: 22,
      height: 22,
      borderRadius: 6,
      backgroundColor: palette.correctFill,
      alignItems: 'center',
      justifyContent: 'center',
    },
  }),
);
