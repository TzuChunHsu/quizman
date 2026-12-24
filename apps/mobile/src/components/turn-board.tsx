/**
 * Whose turn it is, in 極限攻防 and 逛三園: two name plates as wide as the screen. The lower one answers now, the upper one
 * is next. When the turn passes the plates roll down by one (`turn-belt.logic.ts`), so nobody has to look for the change.
 * With the keyboard open only the lower plate stays.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { lightHaptic } from '../lib/feedback';
import { fitName } from '../lib/stage-fit.logic';
import { rollBelt, startBelt } from '../lib/turn-belt.logic';
import { DISPLAY_FONT } from '../theme';
import { LeanBar, LeanTag } from './block';
import { PlateStrip } from './plate-strip';
import { Pop, useGameplayReduceMotion } from './play-feedback';
import { PlayerFace, TitleChip } from './player-card';
import { useRemaining } from './QuestionView';

export interface TurnPlayer {
  name: string;
  outfit?: EquipmentArt;
  me: boolean;
  /** their own colour in a room of three and more */
  colour?: string;
  /** the end of their running clock, or null while it stands */
  deadline: number | null;
  /** what a standing clock shows */
  ms: number;
  fullMs: number;
  /** the tag while they answer */
  status: string;
  label: string;
  /** rounds won, answers given */
  extra?: ReactNode;
}

/** The lower plate is the page's clock, so it is the larger one; the upper one only announces. */
const SIZE = { now: 72, next: 50 } as const;
/** with the keyboard open */
const SMALL = 54;
const ROLL_MS = 520;

export function TurnBoard({
  active,
  next,
  after,
  player,
  urgentAt = 10,
  compact,
}: {
  active: string;
  next: string | null;
  /** who comes after the next one; without it the turn goes back to the active player */
  after?: string | null;
  player: (id: string) => TurnPlayer;
  /** seconds left when the clock turns red */
  urgentAt?: number;
  compact?: boolean;
}) {
  const reduce = useGameplayReduceMotion();
  const [belt, setBelt] = useState(() => startBelt(active, next));
  const rolled = rollBelt(belt, active, next, after);
  // taken over while drawing, so the new plate is never missing for a frame
  if (rolled !== belt) setBelt(rolled);
  const height = compact ? SMALL : SIZE.now;
  const above = compact ? 0 : SIZE.next;
  const at = useRef(new Animated.Value(rolled.at)).current;
  useEffect(() => {
    if (reduce) {
      at.setValue(rolled.at);
      return;
    }
    const a = Animated.timing(at, {
      toValue: rolled.at,
      duration: ROLL_MS,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
      isInteraction: false,
    });
    a.start();
    return () => a.stop();
  }, [at, reduce, rolled.at]);
  const waits = SIZE.next / SIZE.now;
  const waiting = compact ? -height : (above - height) / 2;
  return (
    <View>
      <View style={{ height: above + height, overflow: 'hidden', backgroundColor: '#0A1650' }}>
        {/* the plates further up the belt lie under the ones below them */}
        {[...rolled.plates].reverse().map((p) => {
          // from above the windows, through the upper and the lower one, out below
          const on = (range: [number, number, number, number]) =>
            at.interpolate({ inputRange: [p.k - 2, p.k - 1, p.k, p.k + 1], outputRange: range, extrapolate: 'clamp' });
          return (
            <Animated.View
              key={p.k}
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 0,
                height,
                transform: [
                  // each plate follows the one below it without a gap
                  { translateY: on([waiting - height, waiting, above, above + height]) },
                ],
              }}
            >
              <Plate
                player={player(p.id)}
                height={height}
                scale={compact ? 1 : on([waits, waits, 1, 1])}
                now={p.k === rolled.at}
                next={p.k > rolled.at}
                hidden={p.k !== rolled.at && (compact || p.k !== rolled.at + 1)}
                urgentAt={urgentAt}
              />
            </Animated.View>
          );
        })}
        {/* the upper window is in the shade: a plate lights up as it rolls out of it */}
        {above ? <View pointerEvents="none" style={[s.shade, { height: above }]} /> : null}
        <View pointerEvents="none" style={[s.frame, { height }]} />
      </View>
      <Bar key={active} player={player(active)} urgentAt={urgentAt} />
    </View>
  );
}

function Plate({
  player: p,
  height,
  scale,
  now,
  next,
  hidden,
  urgentAt,
}: {
  player: TurnPlayer;
  height: number;
  /** what stands on the plate grows as it rolls into the lower window; the plate itself stays as wide as the screen */
  scale: number | Animated.AnimatedInterpolation<number>;
  now: boolean;
  next: boolean;
  /** outside the windows */
  hidden: boolean;
  urgentAt: number;
}) {
  const { width } = useWindowDimensions();
  const room = width - (height - 4) - 24 - RIGHT;
  const letters = fitName(p.name, room, 25);
  return (
    <PlateStrip outfit={p.outfit} side={p.me ? 'red' : 'blue'} colour={p.colour} height={height}>
      <View
        style={s.row}
        accessible={!hidden}
        accessibilityElementsHidden={hidden}
        importantForAccessibility={hidden ? 'no-hide-descendants' : 'yes'}
        accessibilityLabel={`${now ? '' : '下一位，'}${p.label}`}
      >
        <Animated.View style={[s.who, { transformOrigin: '0% 50%', transform: [{ scale }] }]}>
          <PlayerFace outfit={p.outfit} size={height - 4} />
          <View style={s.copy}>
            <Text allowFontScaling={false} numberOfLines={letters.numberOfLines} style={[s.name, letters.font]}>
              {p.name}
            </Text>
            <TitleChip outfit={p.outfit} small />
          </View>
        </Animated.View>
        <Animated.View style={[s.clock, { transformOrigin: '100% 50%', transform: [{ scale }] }]}>
          <View style={s.beside}>
            <LeanTag text={next ? '下一位' : p.status} tone={next ? 'deep' : 'gold'} size={14} style={s.tag} />
            {p.extra}
          </View>
          <Seconds player={p} now={now} urgentAt={urgentAt} />
        </Animated.View>
      </View>
    </PlateStrip>
  );
}
/** the room the tag and the seconds take */
const RIGHT = 176;

function useClock(p: TurnPlayer) {
  const running = useRemaining(p.deadline ?? 0, p.deadline !== null);
  return p.deadline !== null ? running : p.ms;
}

/** Its own clock, so the plates are not drawn again ten times a second. */
function Seconds({ player: p, now, urgentAt }: { player: TurnPlayer; now: boolean; urgentAt: number }) {
  const seconds = Math.max(0, Math.ceil(useClock(p) / 1000));
  const runs = now && p.deadline !== null;
  const urgent = runs && seconds <= urgentAt;
  const buzzed = useRef<string | null>(null);
  useEffect(() => {
    const key = `${p.deadline}:${seconds}`;
    if (!runs || !p.me || seconds > 3 || seconds < 1 || buzzed.current === key) return;
    buzzed.current = key;
    lightHaptic();
  }, [p.deadline, p.me, runs, seconds]);
  return (
    <Pop event={urgent ? seconds : undefined}>
      <Text allowFontScaling={false} style={[s.seconds, { color: urgent ? '#FFB4A8' : now ? '#FFE27A' : '#FFFFFF' }]}>
        {seconds}
        <Text style={s.unit}> 秒</Text>
      </Text>
    </Pop>
  );
}

function Bar({ player: p, urgentAt }: { player: TurnPlayer; urgentAt: number }) {
  const ms = useClock(p);
  const urgent = p.deadline !== null && Math.ceil(ms / 1000) <= urgentAt;
  return (
    <View style={s.track}>
      <LeanBar
        fraction={ms / Math.max(1, p.fullMs)}
        tone={urgent ? 'red' : 'gold'}
        height={11}
        label=""
        style={s.bar}
      />
    </View>
  );
}

/**
 * Everybody of a larger room in the order of their turns, one row of faces: the one who answers is the largest, whoever
 * is out fades. The rings carry the colours of the answers below; the names stand on the plates.
 */
export function TurnOrder({
  players,
}: {
  players: readonly {
    id: string;
    name: string;
    outfit?: EquipmentArt;
    colour: string;
    on: boolean;
    out: string | null;
  }[];
}) {
  return (
    <View style={s.order} accessibilityLabel="出場順序">
      {players.map((p) => (
        <View
          key={p.id}
          style={[s.ring, { borderColor: p.on ? '#FFE27A' : p.colour, backgroundColor: p.colour }]}
          accessible
          accessibilityLabel={`${p.name}${p.on ? '，作答中' : ''}${p.out ? `，出局，${p.out}` : ''}`}
        >
          <View style={!!p.out && { opacity: 0.35 }}>
            <PlayerFace outfit={p.outfit} size={p.on ? 34 : 26} />
          </View>
          {p.out ? (
            <Text allowFontScaling={false} style={s.out}>
              出局
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const shadow = {
  textShadowColor: 'rgba(8, 12, 40, 0.85)',
  textShadowRadius: 4,
  textShadowOffset: { width: 0, height: 2 },
} as const;

const s = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 12 },
  who: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  copy: { flex: 1, minWidth: 0, gap: 1 },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, ...shadow },
  clock: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  beside: { alignItems: 'flex-end', gap: 4 },
  tag: { alignSelf: 'flex-end' },
  seconds: {
    minWidth: 84,
    textAlign: 'right',
    fontFamily: DISPLAY_FONT,
    fontSize: 44,
    lineHeight: 54,
    fontVariant: ['tabular-nums'],
    ...shadow,
  },
  unit: { fontFamily: DISPLAY_FONT, fontSize: 16, color: '#FFFFFF' },
  shade: { position: 'absolute', left: 0, right: 0, top: 0, backgroundColor: 'rgba(9, 17, 60, 0.42)' },
  frame: {
    position: 'absolute',
    left: -4,
    right: -4,
    bottom: 0,
    borderTopWidth: 4,
    borderBottomWidth: 4,
    borderColor: '#FFD24A',
  },
  track: { backgroundColor: '#0A1650', paddingVertical: 1 },
  bar: { marginHorizontal: -3 },
  order: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, height: 46 },
  ring: { borderWidth: 3, borderRadius: 24, padding: 1, alignItems: 'center', justifyContent: 'center' },
  out: { position: 'absolute', color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 12, lineHeight: 16, ...shadow },
});
