import { stageChrome as ink } from '../lib/stage-chrome';
import { Image } from 'expo-image';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { DISPLAY_FONT } from '../theme';
import { ArenaStage, LeanPoster, LeanTag, type Tone } from './block';

const variants = {
  ranked: {
    image: require('../../assets/round2/arena-rank-hero.webp') as number,
    tone: 'red',
    position: { left: '100%', top: '48%' },
  },
  room: {
    image: require('../../assets/round2/arena-friends-room.webp') as number,
    tone: 'orange',
    position: { left: '54%', top: '48%' },
  },
  board: {
    image: require('../../assets/round2/arena-leaderboard.webp') as number,
    tone: 'purple',
    position: { left: '53%', top: '43%' },
  },
  quick: {
    image: require('../../assets/round2/arena-ranked-choices.webp') as number,
    tone: 'blue',
    position: { left: '100%', top: '38%' },
  },
  duel: {
    image: require('../../assets/round2/arena-ranked-duel.webp') as number,
    tone: 'red',
    position: { left: '100%', top: '48%' },
  },
} satisfies Record<
  string,
  {
    image: number;
    tone: Tone;
    position: { left: string; top: string };
  }
>;

export const arenaInk = {
  base: ink.shell,
  text: ink.ink,
  soft: ink.soft,
  brass: ink.gold,
} as const;

export function ArenaBackdrop() {
  return <ArenaStage />;
}

/** Lets a wide picture run out into the stage below it instead of ending in a line. */
export function ArenaArtShade() {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.shade]} />;
}

/** One place to play, as a poster: its picture, its name and a word about it. */
export function ArenaTile({
  variant,
  title,
  caption,
  onPress,
  selected,
  disabled,
  hero,
  style,
}: {
  variant: keyof typeof variants;
  title: string;
  caption: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  hero?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const v = variants[variant];
  return (
    <LeanPoster
      picture={
        <Image
          source={v.image}
          style={styles.image}
          contentFit="cover"
          contentPosition={v.position}
          transition={0}
          accessible={false}
        />
      }
      tone={v.tone}
      band={hero ? 76 : 64}
      label={`${title}，${caption}`}
      onPress={onPress}
      selected={selected}
      disabled={disabled}
      style={[{ minHeight: hero ? 200 : 150 }, style]}
    >
      <Text style={[styles.title, hero && styles.heroTitle]} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.caption} numberOfLines={1}>
        {caption}
      </Text>
      {selected ? <LeanTag text="已選" tone="green" size={15} style={styles.chosen} /> : null}
    </LeanPoster>
  );
}

const styles = StyleSheet.create({
  shade: { backgroundImage: 'linear-gradient(180deg, rgba(18, 40, 128, 0) 45%, #152F8C 100%)' },
  // the picture ends under the band, so nobody's face is behind the words
  image: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 52 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 23, lineHeight: 31 },
  heroTitle: { fontFamily: DISPLAY_FONT, fontSize: 32, lineHeight: 42 },
  caption: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 21 },
  chosen: { position: 'absolute', right: 0, bottom: '100%', marginBottom: 8 },
});
