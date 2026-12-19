/** A rank tier's badge (13_rank_badge). Draws nothing for a missing or unknown tier. */
import { Image } from 'expo-image';
import type { StyleProp, ImageStyle } from 'react-native';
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
