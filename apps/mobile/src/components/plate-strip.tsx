/**
 * A name plate across the whole screen, the shape its art was painted for (1200x240): a dark end on the left for the
 * face and the name, the scene on the right. Red is me, blue the rival, as everywhere in a match. Without a plate the
 * strip is plain in that colour. Children stand on top and may stick out of it.
 */
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { PlateFill } from './cosmetics';
import { face, TONE } from './block';

export function PlateStrip({
  outfit,
  side,
  height,
  covered = 0,
  colour,
  edge,
  style,
  children,
}: {
  outfit?: EquipmentArt;
  side: 'red' | 'blue';
  height: number;
  /** how much of the right end something stands on (a score); the scene moves out from under it */
  covered?: number;
  /** this player's own colour in a room of three and more, instead of red or blue */
  colour?: string;
  /** the two lines alone: gold, silver and bronze on the leaderboard */
  edge?: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const line = edge ?? colour ?? TONE[side].top;
  return (
    <View style={[{ height }, style]}>
      <View
        style={[
          StyleSheet.absoluteFill,
          { overflow: 'hidden' },
          colour ? { backgroundColor: colour } : { backgroundColor: TONE[side].bottom, backgroundImage: face(side) },
        ]}
        pointerEvents="none"
      >
        <View style={[StyleSheet.absoluteFill, { left: -covered / 2, right: covered / 2 }]}>
          <PlateFill outfit={outfit} height={height} shade={0.06} emblemInset={covered / 2} />
        </View>
        <View style={[StyleSheet.absoluteFill, s.shade]} />
        <View style={[s.line, { top: 0, backgroundColor: line }]} />
        <View style={[s.line, { bottom: 0, backgroundColor: line }]} />
      </View>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  // the name's end, for plates that are light all over
  shade: {
    backgroundImage: 'linear-gradient(90deg, rgba(8,12,34,0.62) 0%, rgba(8,12,34,0.34) 42%, rgba(8,12,34,0) 64%)',
  },
  line: { position: 'absolute', left: 0, right: 0, height: 3 },
});
