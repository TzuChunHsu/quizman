import { stageChrome as ink } from '../lib/stage-chrome';
import { Image } from 'expo-image';
import { useId } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { ARENA_MAIN } from '../lib/battle-art';
import { DISPLAY_FONT } from '../theme';
import { Icon, type IconName } from './icons';

const variants = {
  ranked: {
    image: require('../../assets/round2/arena-rank-hero.webp') as number,
    accent: '#FFD684',
    surface: '#302016',
    position: { left: '100%', top: '48%' },
    icon: 'buzzer',
  },
  room: {
    image: require('../../assets/round2/arena-friends-room.webp') as number,
    accent: '#78DDD3',
    surface: '#133636',
    position: { left: '54%', top: '48%' },
    icon: 'users',
  },
  board: {
    image: require('../../assets/round2/arena-leaderboard.webp') as number,
    accent: '#EDBCFF',
    surface: '#312044',
    position: { left: '53%', top: '43%' },
    icon: 'trophy',
  },
  quick: {
    image: require('../../assets/round2/arena-ranked-choices.webp') as number,
    accent: '#9CD6FD',
    surface: '#112D4C',
    position: { left: '100%', top: '53%' },
    icon: 'buzzer',
  },
  duel: {
    image: require('../../assets/round2/arena-ranked-duel.webp') as number,
    accent: '#FFB9A5',
    surface: '#583024',
    position: { left: '100%', top: '48%' },
    icon: 'clock',
  },
} satisfies Record<
  string,
  {
    image: number;
    accent: string;
    surface: string;
    position: { left: string; top: string };
    icon: IconName;
  }
>;

export const arenaInk = {
  base: ink.shell,
  text: ink.ink,
  soft: ink.soft,
  brass: ink.gold,
} as const;

export function ArenaBackdrop() {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: arenaInk.base }]} pointerEvents="none" accessible={false}>
      <Image
        source={ARENA_MAIN}
        contentFit="cover"
        style={[StyleSheet.absoluteFill, { opacity: 0.19 }]}
        accessible={false}
      />
    </View>
  );
}

export function ArenaArtShade({ color = '#091222' }: { color?: string }) {
  const id = 'arena' + useId().replace(/[^a-z0-9]/gi, '');
  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%" accessible={false}>
      <Defs>
        <LinearGradient id={id} x1="0%" x2="100%" y1="100%" y2="0%">
          <Stop offset="0" stopColor={color} stopOpacity={1} />
          <Stop offset="0.33" stopColor={color} stopOpacity={0.84} />
          <Stop offset="0.7" stopColor={color} stopOpacity={0.1} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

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
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}，${caption}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        hero && styles.hero,
        { borderColor: selected ? v.accent : v.accent + '77', backgroundColor: v.surface },
        style,
        pressed && styles.pressed,
      ]}
    >
      <Image source={v.image} style={styles.image} contentFit="cover" contentPosition={v.position} accessible={false} />
      <ArenaArtShade color={v.surface} />
      <View style={[styles.rail, { backgroundColor: v.accent }]} />
      <View style={styles.copy}>
        <View style={styles.labelRow}>
          <Icon name={v.icon} size={hero ? 22 : 18} color={v.accent} />
          <Text style={[styles.title, hero && styles.heroTitle]}>{title}</Text>
        </View>
        <Text style={[styles.caption, { color: v.accent }]}>{caption}</Text>
      </View>
      <View style={[styles.end, { backgroundColor: selected ? v.accent : '#0A1126E6' }]} pointerEvents="none">
        <Icon name={selected ? 'check' : 'chevron'} color={selected ? '#0A1126' : v.accent} size={17} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    borderWidth: 1,
    borderBottomWidth: 4,
    borderRadius: 16,
    overflow: 'hidden',
    minHeight: 124,
    justifyContent: 'flex-end',
  },
  hero: { minHeight: 186 },
  pressed: { transform: [{ scale: 0.982 }], opacity: 0.91 },
  // Use the whole painting; wide originals already reserve their left caption area.
  image: StyleSheet.absoluteFill,
  rail: { position: 'absolute', left: 0, top: 18, width: 3, height: 35 },
  copy: { paddingHorizontal: 14, paddingRight: 46, paddingTop: 28, paddingBottom: 13, gap: 3 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: arenaInk.text, fontFamily: DISPLAY_FONT, fontSize: 20, flexShrink: 1 },
  heroTitle: { fontSize: 30 },
  caption: { fontWeight: '800', fontSize: 12 },
  end: {
    position: 'absolute',
    right: 9,
    bottom: 11,
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
