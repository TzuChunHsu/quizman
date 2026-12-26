/**
 * A title as an award (Owner 2026-12-23): its emblem stands on the left end of a ribbon in the colour of its rarity,
 * and is a little taller than the ribbon. One component for the tags, the wardrobe, the shop and the profile.
 */
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useState } from 'react';
import { TITLE_LOOK, type TitleTier } from '../lib/title-art';
import { DISPLAY_FONT } from '../theme';

const TIER: Record<TitleTier, { top: string; low: string; edge: string; text: string }> = {
  common: { top: '#5D7FB0', low: '#2C5CD0', edge: '#A9C4EA', text: '#FFFFFF' },
  rare: { top: '#23969F', low: '#0E5C69', edge: '#86EAF0', text: '#FFFFFF' },
  epic: { top: '#9A54D6', low: '#5A2391', edge: '#DDB2FF', text: '#FFFFFF' },
  legendary: { top: '#FFE08A', low: '#E39A12', edge: '#FFF6D2', text: '#4A2300' },
};

export function TitlePlate({
  assetId,
  name,
  height = 24,
  maxWidth,
}: {
  assetId?: string;
  name: string;
  height?: number;
  maxWidth?: number;
}) {
  const look = TITLE_LOOK[assetId ?? ''];
  const tier = TIER[look?.tier ?? 'common'];
  const emblem = Math.round(height * 1.42);
  const [w, setW] = useState(0);
  const notch = Math.round(height * 0.34);
  const b = height - 1;
  // a ribbon: straight on the emblem's side, a swallow tail on the free end
  const path = `M1 1H${w - 1}L${w - notch} ${height / 2}L${w - 1} ${b}H1Z`;
  const id = `title-${look?.tier ?? 'common'}-${height}`;
  return (
    <View style={[s.wrap, { height: emblem, maxWidth: maxWidth ?? '100%' }]}>
      <View
        onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}
        style={[
          s.ribbon,
          {
            height,
            marginLeft: look ? emblem * 0.45 : 0,
            paddingLeft: look ? emblem * 0.62 : height * 0.5,
            paddingRight: notch + height * 0.3,
          },
        ]}
      >
        {w > 0 ? (
          <Svg width={w} height={height} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={tier.top} />
                <Stop offset="1" stopColor={tier.low} />
              </LinearGradient>
            </Defs>
            <Path d={path} fill={`url(#${id})`} stroke={tier.edge} strokeWidth={height > 30 ? 2 : 1.3} />
          </Svg>
        ) : null}
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          style={{
            color: tier.text,
            fontFamily: DISPLAY_FONT,
            // a short title is never under 12; a long one would lose its end on a small phone
            fontSize: Math.max(Array.from(name).length > 4 ? 10 : 12, Math.round(height * 0.56)),
            lineHeight: Math.max(15, Math.round(height * 0.8)),
            flexShrink: 1,
          }}
        >
          {name}
        </Text>
      </View>
      {look ? (
        <Image
          source={look.emblem}
          style={{ position: 'absolute', left: 0, top: 0, width: emblem, height: emblem }}
          contentFit="contain"
          transition={0}
          accessible={false}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  ribbon: { flexShrink: 1, flexDirection: 'row', alignItems: 'center' },
});
