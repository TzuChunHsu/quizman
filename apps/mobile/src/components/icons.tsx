/**
 * Icons (docs/DESIGN_SYSTEM.md §Iconography). Owner decision 2026-12-21: no icon is drawn in code. An icon is either
 * commissioned art (`ART`), a plain typographic sign the player reads as text (`SIGN`), or nothing at all, in which
 * case the control's own label carries it. To add an icon the owner has drawn, drop the file in assets/icons and map
 * its name in `ART`; the wanted list is docs/ART_REQUESTS.md. Icons are decorative: the control always has a label.
 */
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { DISPLAY_FONT, usePalette } from '../theme';
import { WALLET_ICON } from '../lib/brand-art';

const ART = {
  home: require('../../assets/r4/nav-home.webp'),
  book: require('../../assets/r4/nav-topics.webp'),
  buzzer: require('../../assets/r4/nav-battle.webp'),
  store: require('../../assets/r4/nav-shop.webp'),
  idcard: require('../../assets/r4/nav-profile.webp'),
  medal: require('../../assets/r4/ranked-medal.webp'),
  gift: require('../../assets/r4/reward-chest-common.webp'),
  mail: require('../../assets/icons/icon-mail.webp'),
  chat: require('../../assets/icons/icon-emote.webp'),
  search: require('../../assets/icons/icon-search.webp'),
  lock: require('../../assets/icons/icon-lock.webp'),
  clock: require('../../assets/icons/icon-clock.webp'),
  history: require('../../assets/icons/icon-history.webp'),
  pencil: require('../../assets/icons/icon-pencil.webp'),
  wifiOff: require('../../assets/icons/icon-offline.webp'),
  mission: require('../../assets/icons/icon-mission.webp'),
  xp: require('../../assets/icons/icon-xp.webp'),
} as const satisfies Record<string, number>;

/** U+FE0E keeps the sign a text character instead of a platform emoji. */
const SIGN = {
  chevron: '›',
  close: '✕',
  check: '✓',
  star: '★',
  heart: '♥\uFE0E',
  info: '？',
} as const satisfies Record<string, string>;

/** Only names that have a picture or a sign: an icon can never silently draw nothing. */
export type IconName = keyof typeof ART | keyof typeof SIGN;

export function Icon({
  name,
  size = 24,
  color: inputcolor,
  fill,
}: {
  name: IconName;
  size?: number;
  color?: string;
  /** kept so callers can ask for a heavier sign; typographic signs are always solid */
  strokeWidth?: number;
  fill?: string;
}) {
  const palette = usePalette();
  const color = fill ?? inputcolor ?? palette.navy;
  if (name in ART)
    return (
      <Image
        source={ART[name as keyof typeof ART]}
        style={{ width: size * 1.15, height: size * 1.15 }}
        contentFit="contain"
        accessible={false}
      />
    );
  const sign = SIGN[name as keyof typeof SIGN];
  const thin = name === 'chevron';
  return (
    <Text
      allowFontScaling={false}
      accessible={false}
      importantForAccessibility="no"
      style={{
        width: size,
        color,
        textAlign: 'center',
        fontFamily: DISPLAY_FONT,
        fontSize: thin ? size * 1.25 : size * 0.82,
        lineHeight: size * 1.1,
        includeFontPadding: false,
      }}
    >
      {sign}
    </Text>
  );
}

export type ResourceKind = 'play_credit' | 'coins' | 'gems';

const SPARK = require('../../assets/icons/icon-spark.webp') as number;

/** The three currencies, drawn from the wallet art and the 靈感 token. */
export function ResourceIcon({ kind, size = 22 }: { kind: ResourceKind; size?: number }) {
  if (kind === 'coins' || kind === 'gems') {
    const art = WALLET_ICON[kind];
    return (
      <Image
        source={size <= 24 ? art.small : art.large}
        style={{ width: size, height: size }}
        contentFit="contain"
        accessible={false}
      />
    );
  }
  return <Image source={SPARK} style={{ width: size, height: size }} contentFit="contain" accessible={false} />;
}

/** Rating star: gold when earned, a dim one when not. */
export function StarMark({ on, size = 18 }: { on: boolean; size?: number }) {
  const palette = usePalette();
  return (
    <Text
      allowFontScaling={false}
      accessible={false}
      style={{
        fontSize: size,
        lineHeight: size * 1.15,
        color: on ? palette.chalk : 'rgba(255,255,255,0.22)',
        includeFontPadding: false,
      }}
    >
      ★
    </Text>
  );
}

/** Answer feedback: a solid stamp, a tick or a cross, so the result never depends on colour alone. */
export function GradeMark({ ok, size = 40 }: { ok: boolean; size?: number }) {
  const palette = usePalette();
  return (
    <View
      style={[
        styles.grade,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: ok ? palette.correct : palette.wrong },
      ]}
    >
      <Text
        allowFontScaling={false}
        accessible={false}
        style={{ color: '#0C1422', fontFamily: DISPLAY_FONT, fontSize: size * 0.62, lineHeight: size * 0.86 }}
      >
        {ok ? '✓' : '✕'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  grade: { alignItems: 'center', justifyContent: 'center' },
});
