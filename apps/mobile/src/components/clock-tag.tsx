/**
 * A player's name tag with their own remaining seconds on it (極限攻防 and 逛三園). The nameplate, frame and title are
 * the ones the player wears; the seconds stay readable on any of them because they sit on their own dark plaque.
 */
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { DISPLAY_FONT } from '../theme';
import { PlateFill } from './cosmetics';
import { PlayerFace, SIDE, TitleChip, type BannerSide } from './player-card';
import { Pop } from './play-feedback';

export function ClockTag({
  name,
  outfit,
  side,
  colour,
  ms,
  on,
  out,
  compact,
  label,
  status,
  urgentAt = 10,
  children,
}: {
  name: string;
  outfit?: EquipmentArt;
  side: BannerSide;
  /** this player's own colour in a room of three and more; also on their answers */
  colour?: { back: string; edge: string };
  /** time left on this player's own clock */
  ms: number;
  /** their clock is running */
  on: boolean;
  /** out of the game: the word replaces the seconds */
  out?: string | null;
  compact?: boolean;
  label: string;
  /** a word on the tag's edge while their clock runs */
  status?: string;
  /** seconds left when the plaque turns red */
  urgentAt?: number;
  /** round pips and the like, beside the seconds */
  children?: ReactNode;
}) {
  const tone = colour ?? SIDE[side];
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const urgent = on && seconds <= urgentAt;
  const height = compact ? 58 : 106;
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View
        style={[
          s.tag,
          { minHeight: height, backgroundColor: tone.back, borderColor: tone.edge },
          on && s.on,
          !!colour && { paddingLeft: 15 },
          urgent && s.urgent,
          out ? { opacity: 0.5 } : null,
        ]}
        accessible
        accessibilityLabel={label}
      >
        <PlateFill outfit={outfit} height={height} shade={on ? 0.24 : 0.44} mirror={side === 'blue'} />
        {colour ? <View style={[s.band, { backgroundColor: colour.edge }]} /> : null}
        <View style={[s.row, side === 'blue' && { flexDirection: 'row-reverse' }]}>
          <PlayerFace outfit={outfit} size={compact ? 34 : 46} />
          <View style={[s.copy, side === 'blue' && { alignItems: 'flex-end' }]}>
            <Text style={[s.name, compact && s.nameCompact]} numberOfLines={compact ? 2 : 1}>
              {name}
            </Text>
            {compact ? null : <TitleChip outfit={outfit} small />}
          </View>
          {compact ? <Seconds seconds={seconds} urgent={urgent} on={on} out={out} compact /> : null}
        </View>
        {compact ? null : (
          <View style={[s.bottom, side === 'blue' && { flexDirection: 'row-reverse' }]}>
            <Seconds seconds={seconds} urgent={urgent} on={on} out={out} />
            {children}
          </View>
        )}
      </View>
      {on && status && !compact ? <Text style={[s.flag, urgent && s.flagUrgent]}>{status}</Text> : null}
    </View>
  );
}

function Seconds({
  seconds,
  urgent,
  on,
  out,
  compact,
}: {
  seconds: number;
  urgent: boolean;
  on: boolean;
  out?: string | null;
  compact?: boolean;
}) {
  return (
    <Pop event={urgent ? seconds : undefined}>
      <View style={[s.plaque, urgent && { backgroundColor: '#C8371F' }]}>
        <Text
          style={[s.seconds, compact && (out ? s.outWord : s.secondsCompact), on && !urgent && { color: '#FFD75A' }]}
          allowFontScaling={false}
        >
          {out ?? seconds}
        </Text>
        {out || compact ? null : <Text style={s.unit}>秒</Text>}
      </View>
    </Pop>
  );
}

const s = StyleSheet.create({
  tag: { borderRadius: 18, borderWidth: 2, overflow: 'hidden', padding: 8, justifyContent: 'space-between', gap: 5 },
  on: { borderColor: '#FFD36B', borderWidth: 3, padding: 7 },
  urgent: { borderColor: '#FF7A5C' },
  // stays visible over any nameplate
  band: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 9 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  name: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
    maxWidth: '100%',
    textShadowColor: '#000000AA',
    textShadowRadius: 3,
  },
  nameCompact: { fontSize: 13, lineHeight: 16 },
  secondsCompact: { fontSize: 20, lineHeight: 26 },
  outWord: { fontSize: 13, lineHeight: 24 },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  plaque: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3,
    paddingHorizontal: 9,
    borderRadius: 11,
    backgroundColor: '#0A1428E0',
  },
  seconds: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 27,
    lineHeight: 34,
    fontVariant: ['tabular-nums'],
  },
  unit: { color: '#E3ECFA', fontWeight: '800', fontSize: 12 },
  flag: {
    position: 'absolute',
    top: -9,
    alignSelf: 'center',
    color: '#4A2300',
    backgroundColor: '#FFD36B',
    fontFamily: DISPLAY_FONT,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 9,
    borderRadius: 8,
    overflow: 'hidden',
  },
  flagUrgent: { backgroundColor: '#FF7A5C', color: '#3A0C02' },
});
