/**
 * Equipped backgrounds and banners (operations-ready §5). A picture fills the area behind the screen's content with a
 * scrim so text keeps its contrast; with no art nothing is drawn and the screen looks as before. Decorative only:
 * hidden from screen readers.
 */
import { Image } from 'expo-image';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useCosmeticEquipment } from '../lib/cosmetics';
import { sceneUri, spriteOf, type SceneType, type SpriteType } from '../lib/cosmetic-scenes.logic';

export function useEquippedScene(type: SceneType): string | null {
  const e = useCosmeticEquipment().data;
  return sceneUri(type, e?.[type], e?.cdn);
}

export function useEquippedSprite(type: SpriteType) {
  const e = useCosmeticEquipment().data;
  return spriteOf(type, e?.[type], e?.cdn);
}

export function SceneBackdrop({
  uri,
  scrim = 0.55,
  scrimColor = '#0B1220',
  style,
}: {
  /** an art URL, or bundled art (a require() number, e.g. the default stage) */
  uri: string | number | null;
  scrim?: number;
  scrimColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  if (!uri) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, style]}
    >
      <Image
        source={typeof uri === 'string' ? { uri, cacheKey: uri } : uri}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={150}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: scrimColor, opacity: scrim }]} />
    </View>
  );
}

/** The VS banner across the match intro, at its 5:2 shape; nothing without art. */
export function VsBannerArt({ uri }: { uri: string | null }) {
  if (!uri) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: '100%', aspectRatio: 1200 / 480, borderRadius: 12, overflow: 'hidden' }}
    >
      <Image
        source={{ uri, cacheKey: uri }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        cachePolicy="memory-disk"
      />
    </View>
  );
}
