/**
 * Topic card: a white card with its category's line colour (stripe and roundel), the same language as the home mode
 * tiles. Each category has its own colour and mark so topics are recognisable before their names are read.
 * (The 2026-12-11 refinement retired the exercise-book cover.)
 */
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, lines, lip, palette, radius, space } from '../theme';
import { Stars } from './campus';
import { Icon, type IconName } from './icons';

export const CATEGORY_COVERS: Record<string, { cover: string; ink: string; icon: IconName }> = {
  life: { cover: lines.orange, ink: palette.ink, icon: 'store' },
  geography: { cover: lines.green, ink: palette.ink, icon: 'flag' },
  science: { cover: lines.blue, ink: palette.ink, icon: 'sparkle' },
  history_culture: { cover: lines.brown, ink: palette.ink, icon: 'book' },
  entertainment: { cover: lines.purple, ink: palette.ink, icon: 'play' },
  sports: { cover: lines.red, ink: palette.ink, icon: 'trophy' },
  technology: { cover: '#3F4A63', ink: palette.ink, icon: 'keyboard' },
};

const fallback = { cover: palette.navy, ink: palette.navyDeep, icon: 'book' as IconName };

export function coverFor(category: string) {
  return CATEGORY_COVERS[category] ?? fallback;
}

export function TopicCover({
  name,
  category,
  categoryLabel,
  stars,
  maxStars,
  onPress,
  width,
  style,
  status,
}: {
  name: string;
  category: string;
  categoryLabel: string;
  stars?: number;
  maxStars?: number;
  onPress?: () => void;
  width?: number;
  style?: StyleProp<ViewStyle>;
  /** e.g. 題庫準備中 */
  status?: string;
}) {
  const c = coverFor(category);
  const fName = useFont(font.body, 21);
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}，${categoryLabel}${stars !== undefined ? `，${stars} 顆星` : ''}${status ? `，${status}` : ''}`}
      style={({ pressed }) => [styles.card, { width }, pressed && styles.pressed, style]}
    >
      <View style={[styles.stripe, { backgroundColor: c.cover }]} />
      <View style={styles.top}>
        <View style={[styles.roundel, { backgroundColor: c.cover }]}>
          <Icon name={c.icon} size={16} color={palette.white} />
        </View>
        <Text style={[styles.category, { color: c.cover }]}>{categoryLabel}</Text>
      </View>
      <Text style={[styles.name, fName, { color: c.ink }]} numberOfLines={2}>
        {name}
      </Text>
      <View style={{ flexGrow: 1 }} />
      {stars !== undefined ? (
        <View style={styles.starsRow}>
          <Stars count={Math.min(3, Math.round((stars / Math.max(1, maxStars ?? 9)) * 3))} size={14} />
          <Text style={styles.starText}>
            {stars}
            {maxStars ? `/${maxStars}` : ''}
          </Text>
        </View>
      ) : null}
      {status ? <Text style={styles.status}>{status}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 132,
    backgroundColor: palette.white,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: palette.line,
    borderBottomWidth: 1 + lip.md,
    padding: space.md,
    paddingTop: space.md + 4,
    gap: space.sm,
    overflow: 'hidden',
  },
  pressed: { borderBottomWidth: 1, marginTop: lip.md },
  stripe: { position: 'absolute', left: 0, right: 0, top: 0, height: 5 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  roundel: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  category: { fontSize: font.caption, fontWeight: '800' },
  name: { fontFamily: DISPLAY_FONT },
  starsRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  starText: { fontFamily: DISPLAY_FONT, fontSize: font.caption, color: palette.inkSoft },
  status: { fontSize: font.caption, color: palette.corgiDeep, fontWeight: '800' },
});
