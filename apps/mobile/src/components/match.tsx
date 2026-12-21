import { stageChrome as ink } from '../lib/stage-chrome';
import { ArenaImpact, useArenaMotion } from './ArenaMotion';
import { MotionSprite } from './MotionSprite';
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
import { CosmeticAvatar, CosmeticNameplate, CosmeticTitleIcon, hasNameplate } from './cosmetics';
import type { EquipmentArt, PlayerLooks } from '../lib/cosmetics.logic';
import { useCosmeticEquipment } from '../lib/cosmetics';
import { packStickers } from '../lib/cosmetic-scenes.logic';
import { useSession } from '../state/session';
import { AvatarRing, Tag } from './game';
import { Icon } from './icons';
import { multiplierLabel } from '../lib/campus.logic';
import { matchProgressSegments } from '../lib/gameplay-feedback.logic';
import { cue } from '../lib/feedback';
import { GOLD, Pop } from './play-feedback';
import { TUG_CORGI } from '../lib/battle-art';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { ropeShare, tugMood } from '../lib/battle-stage.logic';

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
        <Text style={styles.emoteTriggerLabel}>☺</Text>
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
 * Seating chart: one desk per player in join order. The host wears the 房主 tag, ready players get a green check,
 * disconnected players are dimmed. Muting another player's emotes is a per-desk switch that only affects this phone.
 */
export function SeatChart({
  players,
  hostId,
  meId,
  muted,
  onToggleMute,
  showReady,
  sticker,
  outfits,
}: {
  players: SeatPlayer[];
  hostId: string | null;
  meId?: string;
  muted: ReadonlySet<string>;
  onToggleMute: (userId: string) => void;
  showReady: boolean;
  sticker?: MatchSticker | null;
  outfits?: Outfits;
}) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <View style={styles.seats}>
      {players.map((p, i) => {
        const me = p.userId === meId;
        const host = p.userId === hostId;
        const quiet = muted.has(p.userId);
        const outfit = me ? undefined : outfits?.get(p.userId);
        const ring = <AvatarRing size={40} frame={me ? palette.navy : host ? palette.corgi : palette.line} />;
        return (
          <View
            key={p.userId}
            style={[styles.desk, me && styles.deskMe, !p.connected && { opacity: 0.55 }]}
            accessible={false}
          >
            <Text style={styles.seatNo}>{String(i + 1).padStart(2, '0')}</Text>
            <View>
              {outfit ? <CosmeticAvatar size={40} use="match" outfit={outfit} fallback={ring} /> : ring}
              {sticker?.userId === p.userId && <StickerBubble sticker={sticker} outfit={outfit} />}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.deskName} numberOfLines={1}>
                {p.nickname}
                {me ? '（你）' : ''}
              </Text>
              {outfit?.title ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                  <CosmeticTitleIcon slot={outfit.title} cdn={outfit.cdn} size={14} />
                  <Text style={styles.deskTitle} numberOfLines={1}>
                    {outfit.title.name}
                  </Text>
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 4, flexWrap: 'wrap' }}>
                {host ? <Tag text="房主" tone="corgi" /> : null}
                {!p.connected ? <Tag text="離線" tone="red" /> : null}
                {showReady && !host && p.connected ? (
                  <Tag text={p.ready ? '已準備' : '還沒準備'} tone={p.ready ? 'green' : 'navy'} />
                ) : null}
              </View>
            </View>
            {!me ? (
              <Pressable
                onPress={() => onToggleMute(p.userId)}
                accessibilityRole="switch"
                accessibilityState={{ checked: quiet }}
                accessibilityLabel={`${quiet ? '已靜音' : '靜音'} ${p.nickname} 的表情`}
                accessibilityHint={`只影響你的畫面，不影響 ${p.nickname} 的比賽`}
                hitSlop={4}
                style={({ pressed }) => [styles.mute, quiet && styles.muteOn, pressed && { opacity: 0.7 }]}
              >
                <Icon name={quiet ? 'cross' : 'chat'} size={18} color={quiet ? palette.white : palette.navy} />
              </Pressable>
            ) : null}
          </View>
        );
      })}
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
  rankedMotion = false,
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
  rankedMotion?: boolean;
  children?: React.ReactNode;
  outfit?: EquipmentArt;
  /** other players' outfits (opponent cosmetic sync) */
  outfits?: Outfits;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const motion = useArenaMotion();
  const [tugWidth, setTugWidth] = useState(0);
  const first = players.find((p) => p.userId === meId) ?? players[0];
  const second = players.find((p) => p !== first);
  const left = first && second ? ropeShare(first.total, second.total) : 0.5;
  const mood = tugMood(left, !!revealed && !!burst?.overtook);
  const energy = useRef(new Animated.Value(left)).current;
  useEffect(() => {
    if (!motion) {
      energy.setValue(left);
      return;
    }
    const move = Animated.timing(energy, {
      toValue: left,
      duration: 330,
      useNativeDriver: true,
      isInteraction: false,
    });
    move.start();
    return () => move.stop();
  }, [energy, left, motion]);
  if (players.length === 2 && first && second) {
    const markerX = motion ? energy.interpolate({ inputRange: [0, 1], outputRange: [0, tugWidth] }) : left * tugWidth;
    const fillX = motion
      ? energy.interpolate({ inputRange: [0, 1], outputRange: [-tugWidth, 0] })
      : (left - 1) * tugWidth;
    const myLock = !revealed && answered.has(first.userId);
    const theirLock = !revealed && answered.has(second.userId);
    return (
      <View testID="duel-stage" style={styles.duel}>
        {revealed && (
          <Pop event={first.total - second.total}>
            <Text style={{ color: GOLD, textAlign: 'center', fontWeight: '800' }}>
              {first.total === second.total
                ? '平手'
                : `${first.total > second.total ? '領先' : '落後'} ${Math.abs(first.total - second.total)} 分`}
            </Text>
          </Pop>
        )}
        <View style={styles.duelRow}>
          <DuelSide
            player={first}
            mine
            outfit={outfit}
            leading={Math.sign(first.total - second.total)}
            tick={myLock}
            sticker={sticker}
            points={points}
            flare={burst ?? null}
          />
          <Text style={styles.duelVs} accessible={false}>
            VS
          </Text>
          <DuelSide
            player={second}
            outfit={outfits?.get(second.userId)}
            leading={Math.sign(second.total - first.total)}
            tick={theirLock}
            sticker={sticker}
          />
        </View>
        <View
          style={styles.tug}
          onLayout={(e) => setTugWidth(Math.round(e.nativeEvent.layout.width))}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`拔河：${first.nickname} ${first.total} 分，${second.nickname} ${second.total} 分`}
        >
          <View style={styles.rope}>
            <Animated.View style={[styles.ropeMine, { width: tugWidth, transform: [{ translateX: fillX }] }]} />
          </View>
          <Animated.View
            style={[styles.tugMarker, rankedMotion && styles.rankedTugAnchor, { transform: [{ translateX: markerX }] }]}
            pointerEvents="none"
          >
            {rankedMotion ? (
              <MotionSprite kind="tug" size={40} play={revealed && !!burst?.overtook} event={burst?.question} />
            ) : (
              <Pop event={mood + (burst?.question ?? '')} style={styles.tugCorgiBox}>
                <Image source={TUG_CORGI[mood]} style={styles.tugCorgi} contentFit="contain" accessible={false} />
              </Pop>
            )}
            {revealed && burst?.overtook ? (
              <Pop event={burst.question} style={styles.collision}>
                <Text style={{ color: GOLD, fontSize: 16 }}>✦</Text>
              </Pop>
            ) : null}
          </Animated.View>
        </View>
        {!!impact && <ArenaImpact beat={impact} motion={motion} />}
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

function DuelSide({
  player,
  mine,
  leading,
  tick,
  points,
  sticker,
  flare,
  outfit,
}: {
  player: SeatPlayer;
  mine?: boolean;
  outfit?: EquipmentArt;
  leading: number;
  tick: boolean;
  points?: number;
  sticker?: MatchSticker | null;
  flare?: { question: number; overtook: boolean; brokeStreak: boolean } | null;
}) {
  const styles = useStyles();
  const name = player.connected ? player.nickname : `${player.nickname}・離線`;
  const nameplate = outfit?.nameplate?.art;
  return (
    <View
      style={[styles.duelSide, !mine && styles.duelSideRival, !player.connected && { opacity: 0.58 }]}
      accessible
      accessibilityLabel={`${mine ? '你' : '對手'} ${name} ${player.total} 分${leading > 0 ? '，領先' : leading < 0 ? '，落後' : ''}${tick ? '，已作答' : ''}`}
    >
      <View style={[styles.metalFrame, !mine && styles.rivalFrame, tick && styles.frameLocked]}>
        <CosmeticAvatar
          size={40}
          use="match"
          outfit={outfit}
          fallback={
            <Image
              source={AVATAR_DEFAULT}
              style={{ width: 40, height: 40, borderRadius: 20 }}
              contentFit="cover"
              accessible={false}
            />
          }
        />
        {leading > 0 ? <Text style={[styles.leadMark, !mine && styles.leadMarkRival]}>♛</Text> : null}
        {tick ? (
          <Pop event={player.userId} style={styles.lockBubble}>
            <Text style={styles.lockLabel}>{mine ? '已鎖定' : '已搶答'}</Text>
          </Pop>
        ) : null}
        {sticker?.userId === player.userId ? (
          <StickerBubble sticker={sticker} outfit={mine ? undefined : outfit} />
        ) : null}
      </View>
      <View style={[styles.duelText, !mine && { alignItems: 'flex-end' }]}>
        {hasNameplate(nameplate, outfit?.cdn) ? (
          <CosmeticNameplate compact art={nameplate} cdn={outfit?.cdn} name={name} />
        ) : (
          <Text style={styles.duelName} numberOfLines={1}>
            {name}
          </Text>
        )}
        <Text style={[styles.duelScore, !mine && styles.duelScoreRival]}>{player.total.toLocaleString('zh-TW')}</Text>
      </View>
      {points !== undefined ? (
        <Pop event={flare?.question} style={styles.points}>
          <Text style={styles.pointsText}>
            {flare?.overtook ? '逆轉超車！ ' : ''}+{points.toLocaleString('zh-TW')}
          </Text>
          {flare?.brokeStreak ? <Text style={styles.pointsText}>斷連勝！</Text> : null}
        </Pop>
      ) : null}
    </View>
  );
}

/** Final standings, best first. Ties share a rank; the player's own row is set in navy like the uniform. */
export function Standings({
  rows,
  meId,
  unit = '分',
}: {
  rows: { userId: string; nickname: string; total: number; rank: number }[];
  meId?: string;
  /** spoken unit for the right-hand number (survival counts answers, not points) */
  unit?: string;
}) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <View style={{ gap: 0 }}>
      {rows.map((s) => {
        const me = s.userId === meId;
        return (
          <View
            key={s.userId}
            style={[styles.stand, me && styles.standMe]}
            accessible
            accessibilityLabel={`第 ${s.rank} 名 ${s.nickname}${me ? '（你）' : ''} ${s.total} ${unit}`}
          >
            <View style={[styles.rankDisc, s.rank === 1 && { backgroundColor: ink.gold }]}>
              <Text style={[styles.rankText, s.rank === 1 && { color: ink.shell }]}>{s.rank}</Text>
            </View>
            <Text style={[styles.standName, me && { color: palette.white }]} numberOfLines={1}>
              {s.nickname}
              {me ? '（你）' : ''}
            </Text>
            <Text style={[styles.standScore, me && { color: palette.chalk }]}>{s.total}</Text>
          </View>
        );
      })}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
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
    seats: { gap: space.sm },
    desk: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      minHeight: touch + 16,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
      backgroundColor: palette.plaster,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
    },
    deskMe: { borderColor: palette.navy, backgroundColor: palette.navySoft },
    seatNo: { width: 22, color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.small, textAlign: 'center' },
    deskName: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    deskTitle: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    mute: {
      width: touch,
      height: touch,
      borderRadius: touch / 2,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: palette.line,
      backgroundColor: palette.plaster,
    },
    muteOn: { backgroundColor: palette.inkSoft, borderColor: palette.inkSoft },
    duel: {
      paddingHorizontal: space.sm,
      paddingTop: space.sm,
      paddingBottom: 4,
      backgroundColor: 'rgba(12, 20, 34, 0.86)',
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: ink.seam,
      zIndex: 3,
    },
    duelRow: { flexDirection: 'row', alignItems: 'center' },
    duelSide: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
    duelSideRival: { flexDirection: 'row-reverse' },
    duelText: { flex: 1, minWidth: 0 },
    metalFrame: {
      width: 50,
      height: 50,
      borderRadius: 25,
      borderWidth: 3,
      borderTopColor: '#FFF3BC',
      borderRightColor: GOLD,
      borderLeftColor: GOLD,
      borderBottomColor: '#9D6C2A',
      backgroundColor: palette.plaster,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rivalFrame: {
      borderTopColor: '#F4F9FF',
      borderLeftColor: '#AFC2D8',
      borderRightColor: '#AFC2D8',
      borderBottomColor: '#6B8099',
    },
    frameLocked: { shadowColor: GOLD, shadowOpacity: 0.9, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } },
    leadMark: { position: 'absolute', top: -13, left: -4, color: GOLD, fontSize: 17 },
    leadMarkRival: { left: undefined, right: -4 },
    duelName: { color: palette.white, fontWeight: '700', fontSize: 12, maxWidth: '100%' },
    duelScore: {
      color: '#FF8A7E',
      fontFamily: DISPLAY_FONT,
      fontSize: 22,
      fontVariant: ['tabular-nums'],
      lineHeight: 26,
    },
    duelScoreRival: { color: '#9DB8F0' },
    duelVs: { color: GOLD, fontFamily: DISPLAY_FONT, fontSize: 15, marginHorizontal: 6 },
    tug: { height: 30, justifyContent: 'center', marginTop: 4, marginBottom: 2 },
    rope: { height: 8, borderRadius: 5, backgroundColor: '#5B7FD0', overflow: 'hidden' },
    ropeMine: { height: 8, backgroundColor: '#E8564B' },
    tugMarker: { position: 'absolute', top: -6, left: -20, width: 40, height: 40 },
    // The official pull point (64, 83) sits directly on the existing rope center.
    rankedTugAnchor: { top: 15 - (83 * 40) / 128 },
    tugCorgiBox: { width: 40, height: 40 },
    tugCorgi: { width: 40, height: 40 },
    collision: { position: 'absolute', right: -10, top: -6 },
    lockBubble: {
      position: 'absolute',
      bottom: -6,
      backgroundColor: GOLD,
      borderRadius: 6,
      paddingHorizontal: 4,
      paddingVertical: 1,
      zIndex: 4,
    },
    lockLabel: { color: ink.shell, fontSize: 10, fontWeight: '900' },
    points: {
      position: 'absolute',
      top: -6,
      left: 56,
      borderRadius: 6,
      paddingHorizontal: 5,
      backgroundColor: palette.board,
      zIndex: 4,
    },
    pointsText: { color: GOLD, fontSize: 11, fontWeight: '900' },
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
    emoteDock: { position: 'absolute', top: 0, right: 0, zIndex: 9 },
    emoteRow: { paddingRight: 44, justifyContent: 'center', minHeight: 36, zIndex: 9 },
    emoteTrigger: {
      width: 36,
      height: 36,
      alignSelf: 'flex-end',
      borderRadius: 18,
      backgroundColor: palette.navyFill,
      justifyContent: 'center',
      alignItems: 'center',
    },
    emoteTriggerLabel: { color: palette.chalk, fontSize: 21 },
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
    standScore: { fontFamily: DISPLAY_FONT, color: palette.ink, fontSize: font.lead, fontVariant: ['tabular-nums'] },
  }),
);
