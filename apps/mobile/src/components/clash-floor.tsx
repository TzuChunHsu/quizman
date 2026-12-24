import { Image } from 'expo-image';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { CLASH } from '../lib/battle-art';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { clashPlace, SEAM_DEG } from '../lib/seam.logic';
import { hasNameplate, PlateFill } from './cosmetics';

/**
 * Red against blue behind two players. The white line crosses the middle at height `y`: give the middle of their name
 * plates, and leave `seamGap` between the plates.
 */
export function ClashFloor({ y, dx }: { y: number; dx?: number }) {
  const { width } = useWindowDimensions();
  return (
    <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} pointerEvents="none">
      <Image
        source={CLASH}
        style={[{ position: 'absolute', left: '50%' }, clashPlace(width, y, dx)]}
        contentFit="fill"
        transition={0}
        accessible={false}
      />
    </View>
  );
}

const TEAM = {
  red: 'linear-gradient(180deg, rgba(8,14,46,0.34) 0%, rgba(216,36,60,0.34) 46%, #D8243C 86%)',
  blue: 'linear-gradient(180deg, rgba(8,14,46,0.34) 0%, rgba(28,85,214,0.34) 46%, #1C55D6 86%)',
} as const;
/** how far a half reaches past the edge of the screen, so its leaning end stays outside */
const PAST = 60;
/** and how far its picture reaches under the line */
const UNDER = 24;

/**
 * The ground of a 1v1 match: each half is that player's own name plate, tinted in their colour down to the floor the
 * animals stand on. A player without a plate has the plain floor. It fills its box; the line crosses the middle of it.
 */
export function ArenaFloor({
  width,
  height,
  mine,
  rival,
}: {
  /** of its box: the screen in a match, less in a preview on a sheet */
  width: number;
  height: number;
  mine?: EquipmentArt;
  rival?: EquipmentArt;
}) {
  const half = width / 2;
  const side = (outfit: EquipmentArt | undefined, team: keyof typeof TEAM) => {
    if (!hasNameplate(outfit?.nameplate?.art, outfit?.cdn, outfit?.nameplate?.assetId)) return null;
    const red = team === 'red';
    const box = { position: 'absolute', top: 0, height, width: half + PAST, left: red ? -PAST : half } as const;
    return (
      <View style={[box, { overflow: 'hidden', transform: [{ skewX: `-${SEAM_DEG}deg` }] }]}>
        <View style={[StyleSheet.absoluteFill, { transform: [{ skewX: `${SEAM_DEG}deg` }] }]}>
          <View
            style={{
              position: 'absolute',
              top: 0,
              height: height * 0.88,
              width: half + UNDER,
              left: red ? PAST : -UNDER,
              overflow: 'hidden',
            }}
          >
            <PlateFill outfit={outfit} height={height * 0.88} shade={0} at={0.5} />
          </View>
          <View
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: -UNDER,
              right: -UNDER,
              backgroundImage: TEAM[team],
            }}
          />
        </View>
      </View>
    );
  };
  return (
    <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} pointerEvents="none">
      <ClashFloor y={height / 2} />
      {side(mine, 'red')}
      {side(rival, 'blue')}
      <View
        style={{
          position: 'absolute',
          top: 0,
          height,
          left: half - (width * 4) / 390,
          width: (width * 8) / 390,
          backgroundColor: '#FFFFFF',
          transform: [{ skewX: `-${SEAM_DEG}deg` }],
        }}
      />
    </View>
  );
}
