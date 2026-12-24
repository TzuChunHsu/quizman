import { Image } from 'expo-image';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { CLASH } from '../lib/battle-art';
import { clashPlace } from '../lib/seam.logic';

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
