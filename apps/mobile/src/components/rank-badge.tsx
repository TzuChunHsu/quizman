/** A rank tier's badge (13_rank_badge). Draws nothing for a missing or unknown tier. */
import { Image } from 'expo-image';
import { View, Text, type StyleProp, type ImageStyle } from 'react-native';
import { rankBadge } from '../lib/brand-art';
import { rankTierLabel } from '../lib/leaderboard.logic';

export function RankBadge({
  tier,
  size = 32,
  style,
}: {
  tier: string | null | undefined;
  size?: number;
  style?: StyleProp<ImageStyle>;
}) {
  const art = rankBadge(tier, size);
  if (!art) return null;
  return (
    <Image
      source={art}
      style={[{ width: size, height: size }, style]}
      contentFit="contain"
      accessibilityLabel={`${rankTierLabel(tier) ?? ''}段位`}
    />
  );
}

export function LegendCrest({ season }: { season?: string }) {
  if (!season) return null;
  return (
    <View
      accessible
      accessibilityLabel={season + ' 賽季傳奇'}
      style={{
        alignSelf: 'center',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        backgroundColor: '#241D39',
        borderColor: '#ECC472',
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 3,
        borderRadius: 22,
      }}
    >
      <RankBadge tier="LEGEND" size={32} />
      <Text style={{ fontWeight: '900', fontSize: 15, color: '#FFE7A6' }}>{season} 賽季傳奇</Text>
    </View>
  );
}
