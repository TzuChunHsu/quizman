/**
 * Topic cards and covers (NEW-TOPIC-03). A topic shows its own picture, managed in Directus (ka_topics.cover →
 * ka_media, published with the release). Without one — no picture yet, a failed load, or 省流量模式 — the card draws
 * a station sign in one of the line colours with a stable code (「G07」), so pictureless topics still differ.
 */
import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { CATEGORY_LABELS } from '../lib/campus.logic';
import {
  masteredModes,
  modeFormats,
  playersText,
  signFor,
  starsOf,
  isAvailable,
  hasImages,
  type Topic,
  MODE_SHORT,
} from '../lib/topics.logic';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, lines, lip, usePalette, makeThemedStyles, radius, space } from '../theme';
import { Icon } from './icons';

const LINE_COLOURS = [lines.red, lines.blue, lines.green, lines.orange, lines.brown, lines.purple];

/** 16:9 cover: the topic's picture, or the drawn station sign. */
export function CoverArt({
  topic,
  size,
  lowData,
  style,
}: {
  topic: Pick<Topic, 'topicId' | 'category' | 'name' | 'coverImage' | 'thumbnail'>;
  size: 'thumb' | 'cover';
  lowData?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const [failed, setFailed] = useState(false);
  // 省流量模式: lists skip pictures entirely; the detail page still shows the small thumbnail
  const img =
    size === 'cover'
      ? lowData
        ? topic.thumbnail
        : (topic.coverImage ?? topic.thumbnail)
      : lowData
        ? null
        : topic.thumbnail;
  const sign = signFor(topic.topicId, topic.category);
  const colour = LINE_COLOURS[sign.line]!;
  if (img && !failed)
    return (
      <View style={[styles.frame, style]}>
        <Image
          source={{ uri: img.url }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          accessible={!!img.alt}
          accessibilityLabel={img.alt || undefined}
          onError={() => setFailed(true)}
        />
      </View>
    );
  return (
    <View style={[styles.frame, { backgroundColor: colour }, style]} accessible={false}>
      <View style={styles.signRail} />
      <View style={[styles.signCode, size === 'cover' && styles.signCodeBig]}>
        <Text style={[styles.signCodeText, { color: colour }, size === 'cover' && { fontSize: font.title }]}>
          {sign.code}
        </Text>
      </View>
      {size === 'cover' ? (
        <Text style={styles.signName} numberOfLines={1}>
          {topic.name}
        </Text>
      ) : null}
    </View>
  );
}

/** Small tags that say how a topic is played: picture/text glyphs and 選擇 / 打字. */
export function FormatTags({ topic }: { topic: Topic }) {
  const palette = usePalette();
  const styles = useStyles();
  const modes = modeFormats(topic);
  return (
    <View style={styles.formats}>
      {hasImages(topic) ? <Icon name="image" size={16} color={palette.inkSoft} /> : null}
      {(topic.supportedMediaTypes ?? ['TEXT']).some((m) => m !== 'IMAGE') ? (
        <Icon name="textLines" size={16} color={palette.inkSoft} />
      ) : null}
      {modes.map((m) => (
        <View key={m.answerMode} style={styles.modeTag}>
          <Text style={styles.modeTagText}>{MODE_SHORT[m.answerMode]}</Text>
        </View>
      ))}
    </View>
  );
}

export function TopicCard({
  topic,
  onPress,
  lowData,
  width,
  style,
}: {
  topic: Topic;
  onPress: () => void;
  lowData?: boolean;
  width?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const fName = useFont(font.body, 21);
  const { stars, max } = starsOf(topic);
  const mastered = masteredModes(topic);
  const ready = isAvailable(topic);
  const players = playersText(topic);
  const category = CATEGORY_LABELS[topic.category] ?? topic.category;
  const how = modeFormats(topic)
    .map((m) => m.label)
    .join('、');
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[
        topic.name,
        category,
        how || null,
        `${stars} / ${max} 顆星`,
        mastered.length ? `精通 ${mastered.map((m) => MODE_SHORT[m]).join('、')}` : null,
        ready ? null : '題庫準備中',
        players,
      ]
        .filter(Boolean)
        .join('，')}
      style={({ pressed }) => [styles.card, { width }, pressed && styles.pressed, !ready && styles.off, style]}
    >
      <CoverArt topic={topic} size="thumb" lowData={lowData} />
      {mastered.length ? (
        <View style={styles.mastery}>
          <Icon name="medal" size={14} color={palette.navyDeep} />
          <Text style={styles.masteryText}>精通</Text>
        </View>
      ) : null}
      <View style={styles.body}>
        <Text style={[styles.name, fName]} numberOfLines={2}>
          {topic.name}
        </Text>
        <FormatTags topic={topic} />
        <View style={styles.meta}>
          <Text style={styles.stars}>{`★ ${stars}/${max}`}</Text>
          {!ready ? (
            <Text style={styles.preparing}>題庫準備中</Text>
          ) : players ? (
            <Text style={styles.players} numberOfLines={1}>
              {players}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    frame: { aspectRatio: 16 / 9, overflow: 'hidden', backgroundColor: palette.wainscot, justifyContent: 'center' },
    signRail: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: '22%',
      height: 6,
      backgroundColor: 'rgba(255,255,255,0.55)',
    },
    signCode: {
      alignSelf: 'center',
      backgroundColor: palette.plaster,
      borderRadius: radius.md,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    signCodeBig: { paddingHorizontal: 16, paddingVertical: 8 },
    signCodeText: { fontFamily: DISPLAY_FONT, fontSize: font.lead, letterSpacing: 1 },
    signName: {
      position: 'absolute',
      left: space.lg,
      bottom: space.md,
      right: space.lg,
      color: palette.white,
      fontFamily: DISPLAY_FONT,
      fontSize: font.lead,
    },
    card: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.md,
      overflow: 'hidden',
    },
    pressed: { borderBottomWidth: 1, marginTop: lip.md },
    off: { opacity: 0.6 },
    mastery: {
      position: 'absolute',
      top: 8,
      right: 8,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: palette.chalk,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    masteryText: { color: palette.navyDeep, fontSize: font.caption, fontWeight: '900' },
    body: { padding: space.sm + 2, gap: 6, flexGrow: 1 },
    name: { fontFamily: DISPLAY_FONT, color: palette.ink },
    formats: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
    modeTag: { borderWidth: 1.5, borderColor: palette.navy, borderRadius: radius.sm, paddingHorizontal: 5 },
    modeTagText: { color: palette.navy, fontSize: font.caption, fontWeight: '800' },
    meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
    stars: { fontFamily: DISPLAY_FONT, fontSize: font.small, color: palette.corgiDeep },
    players: { fontSize: font.caption, color: palette.inkSoft, flexShrink: 1 },
    preparing: { fontSize: font.caption, color: palette.corgiDeep, fontWeight: '800' },
  }),
);
