import { stageChrome as ink } from '../lib/stage-chrome';
/**
 * Topic cards and covers (NEW-TOPIC-03). A topic shows its own picture, managed in Directus (ka_topics.cover →
 * ka_media, published with the release). Offline or low-data clients can use bundled launch thumbnails.
 * Unknown topics retain a stable station sign when their art is unavailable.
 */
import { useState } from 'react';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  masteredModes,
  modeFormats,
  playersText,
  signFor,
  starsOf,
  topicCategoryLabel,
  isAvailable,
  hasImages,
  type Topic,
  MODE_SHORT,
} from '../lib/topics.logic';
import { round2TopicArt, usesLegacyTopicArt, type Round2TopicArt } from '../lib/topic-display';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, lines, usePalette, makeThemedStyles, radius, space } from '../theme';
import { Icon } from './icons';

// A dark stage surface isolates user text from unpredictable saturation in topic cover art.
export const TOPIC_STAGE = {
  floor: ink.shell,
  panel: ink.panel,
  selected: ink.selected,
  edge: ink.seam,
  ink: ink.ink,
  secondary: ink.soft,
  brass: ink.gold,
  cyan: ink.ice,
  button: ink.action,
  buttonText: ink.onAction,
  buttonEdge: 'rgba(255, 255, 255, 0.28)',
  buttonLip: '#8F2910',
} as const;

export function TopicStageFloor() {
  return <View style={[StyleSheet.absoluteFill, { backgroundColor: TOPIC_STAGE.floor }]} pointerEvents="none" />;
}

export function TopicStageNotice({
  text,
  action,
  fault,
  loading,
}: {
  text: string;
  action?: { label: string; onPress: () => void };
  fault?: boolean;
  loading?: boolean;
}) {
  return (
    <View style={stageNotice.panel} accessibilityLiveRegion={fault ? 'assertive' : 'polite'}>
      <Icon name={fault ? 'wifiOff' : loading ? 'clock' : 'flag'} size={23} color={TOPIC_STAGE.brass} />
      <Text style={stageNotice.copy}>{text}</Text>
      {action && (
        <Pressable
          style={({ pressed }) => [stageNotice.action, pressed && { backgroundColor: TOPIC_STAGE.selected }]}
          onPress={action.onPress}
          accessibilityRole="button"
        >
          <Text style={stageNotice.actionLabel}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}

const stageNotice = StyleSheet.create({
  panel: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.lg,
    backgroundColor: TOPIC_STAGE.panel,
    borderWidth: 1,
    borderRadius: radius.md,
    borderColor: TOPIC_STAGE.edge,
  },
  copy: { color: TOPIC_STAGE.ink, fontSize: font.body, textAlign: 'center' },
  action: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderBottomWidth: 2,
    borderColor: TOPIC_STAGE.brass,
  },
  actionLabel: { color: TOPIC_STAGE.brass, fontSize: font.body, fontWeight: '800' },
});

const localCovers = new Map<string, number>([
  ['生活英語', require('../../assets/topics/topic-language.thumb.webp')],
  ['地理', require('../../assets/topics/topic-geography.thumb.webp')],
  ['歷史', require('../../assets/topics/topic-history.thumb.webp')],
  ['影視娛樂', require('../../assets/topics/topic-entertainment.thumb.webp')],
  ['音樂', require('../../assets/topics/topic-music.thumb.webp')],
  ['運動', require('../../assets/topics/topic-sports.thumb.webp')],
  ['科技', require('../../assets/topics/topic-technology.thumb.webp')],
  ['品牌', require('../../assets/topics/topic-brands.thumb.webp')],
  ['冷知識', require('../../assets/topics/topic-trivia.thumb.webp')],
  ['語言文字', require('../../assets/topics/topic-language.thumb.webp')],
  ['藝術', require('../../assets/topics/topic-arts.thumb.webp')],
  ['動物辨識', require('../../assets/topics/topic-animals.thumb.webp')],
  ['世界地理', require('../../assets/topics/topic-geography.thumb.webp')],
]);
const round2Covers: Record<Round2TopicArt, { cover: number; thumb: number }> = {
  'taiwan-food': {
    cover: require('../../assets/round2/topic-taiwan-food.webp'),
    thumb: require('../../assets/round2/topic-taiwan-food-thumb.webp'),
  },
  'taiwan-culture': {
    cover: require('../../assets/round2/topic-taiwan-culture.webp'),
    thumb: require('../../assets/round2/topic-taiwan-culture-thumb.webp'),
  },
  science: {
    cover: require('../../assets/round2/topic-science.webp'),
    thumb: require('../../assets/round2/topic-science-thumb.webp'),
  },
  'daily-life': {
    cover: require('../../assets/round2/topic-daily-life.webp'),
    thumb: require('../../assets/round2/topic-daily-life-thumb.webp'),
  },
};
const LINE_COLOURS = [lines.red, lines.blue, lines.green, lines.orange, lines.brown, lines.purple];

/** 16:9 cover: the topic's picture, or the drawn station sign. */
export function CoverArt({
  topic,
  size,
  lowData,
  style,
}: {
  topic: Pick<Topic, 'topicId' | 'category' | 'name' | 'slug' | 'coverImage' | 'thumbnail'>;
  size: 'thumb' | 'cover';
  lowData?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [failedLocal, setFailedLocal] = useState<number | null>(null);
  const img = lowData ? null : size === 'cover' ? (topic.coverImage ?? topic.thumbnail) : topic.thumbnail;
  const refreshed = round2TopicArt(topic);
  const remote = img && img.url !== failedUrl && !(refreshed && usesLegacyTopicArt(refreshed, img.url)) ? img : null;
  const local = refreshed
    ? round2Covers[refreshed][lowData ? 'thumb' : size]
    : localCovers.get(topic.name.trim().replaceAll('臺', '台'));
  const sign = signFor(topic.topicId, topic.category);
  const colour = LINE_COLOURS[sign.line]!;
  if (remote || (local != null && failedLocal !== local))
    return (
      <View style={[styles.frame, style]}>
        <Image
          source={remote ? { uri: remote.url } : local}
          recyclingKey={remote?.url ?? String(local)}
          cachePolicy="memory-disk"
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessible={!!remote?.alt}
          accessibilityLabel={remote?.alt || undefined}
          onError={() => {
            if (remote) setFailedUrl(remote.url);
            else if (local != null) setFailedLocal(local);
          }}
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
export function FormatTags({ topic, stage }: { topic: Topic; stage?: boolean }) {
  const palette = usePalette();
  const styles = useStyles();
  const modes = modeFormats(topic);
  return (
    <View style={styles.formats}>
      {hasImages(topic) ? <Icon name="image" size={16} color={stage ? TOPIC_STAGE.cyan : palette.inkSoft} /> : null}
      {(topic.supportedMediaTypes ?? ['TEXT']).some((m) => m !== 'IMAGE') ? (
        <Icon name="textLines" size={16} color={stage ? TOPIC_STAGE.cyan : palette.inkSoft} />
      ) : null}
      {modes.map((m) => (
        <View key={m.answerMode} style={[styles.modeTag, stage && styles.stageMode]}>
          <Text style={[styles.modeTagText, stage && { color: TOPIC_STAGE.ink }]}>{MODE_SHORT[m.answerMode]}</Text>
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
  stage,
  style,
}: {
  topic: Topic;
  onPress: () => void;
  lowData?: boolean;
  width?: number;
  stage?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const fName = useFont(font.body, 21);
  const { stars, max } = starsOf(topic);
  const mastered = masteredModes(topic);
  const ready = isAvailable(topic);
  const players = playersText(topic);
  const category = topicCategoryLabel(topic.category);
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
      style={({ pressed }) => [
        styles.card,
        stage && styles.stageCard,
        { width },
        pressed && styles.pressed,
        !ready && !stage && styles.off,
        style,
      ]}
    >
      <CoverArt topic={topic} size="thumb" lowData={lowData} />
      {mastered.length ? (
        <View style={styles.mastery}>
          <Icon name="medal" size={14} color={palette.navyDeep} />
          <Text style={styles.masteryText}>精通</Text>
        </View>
      ) : null}
      <View style={styles.body}>
        {stage && (
          <Text style={styles.cardCategory} numberOfLines={1}>
            {category}
          </Text>
        )}
        <Text style={[styles.name, fName, stage && { color: TOPIC_STAGE.ink }]} numberOfLines={2}>
          {topic.name}
        </Text>
        <FormatTags topic={topic} stage={stage} />
        <View style={styles.meta}>
          <Text style={[styles.stars, stage && { color: TOPIC_STAGE.brass }]}>{`★ ${stars}/${max}`}</Text>
          {!ready ? (
            <Text style={[styles.preparing, stage && { color: TOPIC_STAGE.brass }]}>題庫準備中</Text>
          ) : players ? (
            <Text style={[styles.players, stage && { color: TOPIC_STAGE.secondary }]} numberOfLines={1}>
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
      overflow: 'hidden',
    },
    stageCard: {
      backgroundColor: TOPIC_STAGE.panel,
      borderColor: TOPIC_STAGE.edge,
    },
    stageMode: { borderColor: TOPIC_STAGE.edge, backgroundColor: 'rgba(255, 255, 255, 0.06)' },
    cardCategory: { color: TOPIC_STAGE.cyan, fontSize: font.caption, fontWeight: '800' },
    pressed: { transform: [{ scale: 0.98 }], opacity: 0.9 },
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
    modeTag: {
      borderWidth: 1,
      borderColor: palette.navy,
      borderRadius: radius.sm,
      paddingHorizontal: 6,
      paddingVertical: 1,
    },
    modeTagText: { color: palette.navy, fontSize: font.caption, fontWeight: '800' },
    meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
    stars: { fontFamily: DISPLAY_FONT, fontSize: font.small, color: palette.corgiDeep },
    players: { fontSize: font.caption, color: palette.inkSoft, flexShrink: 1 },
    preparing: { fontSize: font.caption, color: palette.corgiDeep, fontWeight: '800' },
  }),
);
