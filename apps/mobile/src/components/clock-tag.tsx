/**
 * A player with their own remaining seconds (極限攻防 and 逛三園). Two players stand straight on the red and blue band,
 * each over a bar that runs out with their clock; a room of three and more gets one leaning plate per seat.
 */
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { seamGap, seamShift } from '../lib/seam.logic';
import { nameFont } from '../lib/stage-fit.logic';
import { DISPLAY_FONT } from '../theme';
import { LEAN, LeanBar, LeanTag } from './block';
import { hasNameplate, PlateFill } from './cosmetics';
import { PlayerFace, SIDE, TitleChip, type BannerSide } from './player-card';
import { Pop } from './play-feedback';

interface Props {
  name: string;
  outfit?: EquipmentArt;
  side: BannerSide;
  /** this player's own colour in a room of three and more; also on their answers */
  colour?: { back: string; edge: string };
  /** time left on this player's own clock */
  ms: number;
  /** the whole clock, for the bar */
  fullMs: number;
  /** their clock is running */
  on: boolean;
  /** out of the game: the word replaces the seconds */
  out?: string | null;
  compact?: boolean;
  label: string;
  /** a word beside the seconds while their clock runs */
  status?: string;
  /** seconds left when the clock turns red */
  urgentAt?: number;
  /** round pips and the like, beside the seconds */
  children?: ReactNode;
}

/** Where the plates of two players stand below the top row, and the room to leave between the two tags. */
export const CLOCK_PLATE = { height: 58, middle: 29, compact: 50 } as const;
const OUTSET = 5;
export const clockGap = (screenWidth: number, compact = false) =>
  compact ? seamGap(CLOCK_PLATE.compact, screenWidth) : seamGap(CLOCK_PLATE.height, screenWidth) + OUTSET * 2;
/** what stands under the plates follows the line to the left */
const FOLLOW = seamShift(76);

export function ClockTag(p: Props) {
  const seconds = Math.max(0, Math.ceil(p.ms / 1000));
  const urgent = p.on && seconds <= (p.urgentAt ?? 10);
  const tint = p.out ? '#FFFFFF' : urgent ? '#FFB4A8' : p.on ? '#FFE27A' : '#FFFFFF';
  if (p.compact) {
    const tone = p.colour ?? SIDE[p.side];
    return (
      <View style={[s.plate, !!p.out && { opacity: 0.55 }]} accessible accessibilityLabel={p.label}>
        <View
          style={[
            StyleSheet.absoluteFill,
            LEAN,
            s.plateFace,
            { backgroundColor: tone.back, borderBottomColor: tone.edge },
            p.on && s.plateOn,
          ]}
        />
        <PlayerFace outfit={p.outfit} size={36} />
        <Text style={[s.plateName, nameFont(p.name, 16)]} numberOfLines={2}>
          {p.name}
        </Text>
        <Pop event={urgent ? seconds : undefined}>
          <Text allowFontScaling={false} style={[p.out ? s.outWord : s.plateSeconds, { color: tint }]}>
            {p.out ?? seconds}
          </Text>
        </Pop>
      </View>
    );
  }
  const right = p.side === 'blue';
  const follow = p.side === 'red' ? { marginRight: FOLLOW } : right ? { marginLeft: -FOLLOW } : null;
  const plated = hasNameplate(p.outfit?.nameplate?.art, p.outfit?.cdn, p.outfit?.nameplate?.assetId);
  return (
    <View style={[s.side, !!p.out && { opacity: 0.6 }]} accessible accessibilityLabel={p.label}>
      <View style={[s.who, right && { flexDirection: 'row-reverse' }]}>
        {plated ? (
          <View style={s.nameplate}>
            <PlateFill outfit={p.outfit} height={CLOCK_PLATE.height} shade={0.3} mirror={right} />
          </View>
        ) : null}
        <PlayerFace outfit={p.outfit} size={50} />
        <View style={[s.copy, right && { alignItems: 'flex-end' }]}>
          <Text
            allowFontScaling={false}
            style={[s.name, nameFont(p.name, 16), right && { textAlign: 'right' }]}
            numberOfLines={2}
          >
            {p.name}
          </Text>
          <TitleChip outfit={p.outfit} small align={right ? 'flex-end' : 'flex-start'} />
        </View>
      </View>
      <View style={[s.line, follow, right && { flexDirection: 'row-reverse' }]}>
        <Pop event={urgent ? seconds : undefined}>
          <Text allowFontScaling={false} style={[p.out ? s.outBig : s.seconds, { color: tint }]}>
            {p.out ?? seconds}
            {p.out ? null : <Text style={s.unit}> 秒</Text>}
          </Text>
        </Pop>
        <View style={[s.beside, right && { alignItems: 'flex-start' }]}>
          {p.on && p.status ? <LeanTag text={p.status} tone={urgent ? 'red' : 'gold'} size={14} /> : null}
          {p.children}
        </View>
      </View>
      <LeanBar
        fraction={p.out ? 0 : p.ms / Math.max(1, p.fullMs)}
        tone={urgent ? 'red' : 'gold'}
        height={14}
        label=""
        style={[follow, right && { transform: [{ scaleX: -1 }] }, !p.on && { opacity: 0.6 }]}
      />
    </View>
  );
}

const shadow = {
  textShadowColor: 'rgba(8, 12, 40, 0.75)',
  textShadowRadius: 3,
  textShadowOffset: { width: 0, height: 1 },
} as const;

const s = StyleSheet.create({
  side: { flex: 1, minWidth: 0, gap: 2 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: CLOCK_PLATE.height },
  nameplate: {
    position: 'absolute',
    left: -OUTSET,
    right: -OUTSET,
    top: 0,
    bottom: 0,
    borderRadius: 6,
    overflow: 'hidden',
  },
  copy: { flex: 1, minWidth: 0, gap: 1 },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 20, maxWidth: '100%', ...shadow },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, minHeight: 48 },
  beside: { alignItems: 'flex-end', gap: 4 },
  seconds: { fontFamily: DISPLAY_FONT, fontSize: 40, lineHeight: 48, fontVariant: ['tabular-nums'], ...shadow },
  unit: { fontFamily: DISPLAY_FONT, fontSize: 16, color: '#FFFFFF' },
  outBig: { fontFamily: DISPLAY_FONT, fontSize: 22, lineHeight: 48, ...shadow },
  plate: {
    minHeight: CLOCK_PLATE.compact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingLeft: 11,
    paddingRight: 12,
  },
  plateFace: { borderRadius: 7, borderBottomWidth: 4 },
  plateOn: { borderWidth: 3, borderColor: '#FFE27A', borderBottomWidth: 4, borderBottomColor: '#FFE27A' },
  plateName: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 18 },
  plateSeconds: { fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 30, fontVariant: ['tabular-nums'] },
  outWord: { fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 20 },
});
