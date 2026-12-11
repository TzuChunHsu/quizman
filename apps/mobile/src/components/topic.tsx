/**
 * Topic cover drawn as a Taiwanese exercise book (作業簿): a coloured cover by category, the white label box with
 * 科目 and 姓名 lines, and a spine. Each category has its own cover colour and mark so topics are recognisable
 * before their names are read.
 */
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, lip, palette, radius, space } from '../theme';
import { Stars } from './campus';
import { Icon, type IconName } from './icons';

export const CATEGORY_COVERS: Record<string, { cover: string; ink: string; icon: IconName }> = {
  life: { cover: '#A4520E', ink: '#5A2A05', icon: 'store' },
  geography: { cover: '#2F6B4F', ink: '#0F2E20', icon: 'flag' },
  science: { cover: '#2563A6', ink: '#0E2B4D', icon: 'sparkle' },
  history_culture: { cover: '#8E3B2E', ink: '#3D130C', icon: 'book' },
  entertainment: { cover: '#A13E6C', ink: '#4A1430', icon: 'play' },
  sports: { cover: '#8A6A00', ink: '#4A3A06', icon: 'trophy' },
  technology: { cover: '#3F4A63', ink: '#141A28', icon: 'keyboard' },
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
      style={({ pressed }) => [styles.book, { backgroundColor: c.cover, width }, pressed && styles.pressed, style]}
    >
      <View style={styles.spine} />
      <View style={styles.top}>
        <Icon name={c.icon} size={18} color="rgba(255,255,255,0.9)" />
        <Text style={styles.category}>{categoryLabel}</Text>
      </View>
      <View style={styles.label}>
        <Text style={styles.labelKey}>科目</Text>
        <Text style={[styles.name, fName, { color: c.ink }]} numberOfLines={2}>
          {name}
        </Text>
        <View style={styles.labelLine} />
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
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  book: {
    minHeight: 150,
    borderRadius: radius.plate,
    borderTopRightRadius: radius.tile,
    borderBottomRightRadius: radius.tile,
    padding: space.sm,
    paddingLeft: space.sm + 8,
    gap: space.sm,
    borderBottomWidth: lip.md,
    borderBottomColor: 'rgba(0,0,0,0.22)',
    overflow: 'hidden',
  },
  pressed: { borderBottomWidth: 0, marginTop: lip.md },
  spine: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 8,
    backgroundColor: 'rgba(0,0,0,0.18)',
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  category: { color: 'rgba(255,255,255,0.95)', fontSize: font.caption, fontWeight: '800' },
  label: {
    backgroundColor: palette.white,
    borderRadius: radius.sm,
    padding: space.sm,
    gap: 2,
    flexGrow: 1,
  },
  labelKey: { color: palette.inkSoft, fontSize: 10 },
  name: { fontFamily: DISPLAY_FONT },
  labelLine: { height: 1, backgroundColor: palette.line, marginVertical: 2 },
  starsRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  starText: { fontFamily: DISPLAY_FONT, fontSize: font.caption, color: palette.inkSoft },
  status: { fontSize: font.caption, color: palette.corgiDeep, fontWeight: '800' },
});
