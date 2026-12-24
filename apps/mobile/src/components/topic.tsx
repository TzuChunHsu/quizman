/**
 * Topic cards and covers (NEW-TOPIC-03). A topic shows its own picture, managed in Directus (ka_topics.cover →
 * ka_media, published with the release). Offline or low-data clients can use bundled launch thumbnails.
 * A topic without a picture of its own shows a bundled painting.
 */
import { Image } from 'expo-image';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { stageChrome as ink } from '../lib/stage-chrome';
import { topicCover } from '../lib/topic-covers';
import { round2TopicArt, usesLegacyTopicArt, type Round2TopicArt } from '../lib/topic-display';
import {
  isAvailable,
  masteredModes,
  MODE_SHORT,
  modeFormats,
  playersText,
  starsOf,
  topicCategoryLabel,
  type Topic,
} from '../lib/topics.logic';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../theme';
import { ArenaStage, LeanPoster, LeanTag, type Tone } from './block';
import { StarMark } from './icons';
import { Button } from './ui';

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
  return <ArenaStage />;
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
      {loading ? <ActivityIndicator color={TOPIC_STAGE.brass} /> : null}
      <Text style={stageNotice.copy}>{text}</Text>
      {action && <Button label={action.label} compact kind="secondary" onPress={action.onPress} />}
    </View>
  );
}

const stageNotice = StyleSheet.create({
  panel: { alignItems: 'center', gap: space.md, paddingVertical: space.xl },
  copy: { color: TOPIC_STAGE.ink, fontFamily: DISPLAY_FONT, fontSize: font.lead, lineHeight: 28, textAlign: 'center' },
});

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

/** 16:9 cover: the topic's own picture, or the bundled one for its name or category (topic-covers.ts). */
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
  const img = lowData ? null : size === 'cover' ? (topic.coverImage ?? topic.thumbnail) : topic.thumbnail;
  const refreshed = round2TopicArt(topic);
  const remote = img && img.url !== failedUrl && !(refreshed && usesLegacyTopicArt(refreshed, img.url)) ? img : null;
  const local = refreshed ? round2Covers[refreshed][lowData ? 'thumb' : size] : topicCover(topic);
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
        onError={() => remote && setFailedUrl(remote.url)}
      />
    </View>
  );
}

/** One colour for each family of topics, so the grid can be read by colour. */
const CATEGORY_TONE: Record<string, Tone> = {
  life: 'teal',
  geography: 'green',
  history_culture: 'orange',
  science: 'blue',
  technology: 'deep',
  entertainment: 'purple',
  sports: 'red',
};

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
  const styles = useStyles();
  const { stars, max } = starsOf(topic);
  const mastered = masteredModes(topic);
  const ready = isAvailable(topic);
  const players = playersText(topic);
  const category = topicCategoryLabel(topic.category);
  const how = modeFormats(topic)
    .map((m) => m.label)
    .join('、');
  return (
    <LeanPoster
      onPress={onPress}
      tone={CATEGORY_TONE[topic.category] ?? 'blue'}
      band={66}
      style={[{ height: 172, width }, !ready && { opacity: 0.6 }, style]}
      label={[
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
      picture={<CoverArt topic={topic} size="thumb" lowData={lowData} style={styles.poster} />}
    >
      {mastered.length ? <LeanTag text="精通" tone="gold" size={15} style={styles.mastery} /> : null}
      <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
        {topic.name}
      </Text>
      <View style={styles.meta}>
        <StarMark on={stars > 0} size={19} />
        <Text style={styles.stars}>
          {stars} / {max}
        </Text>
        {ready ? null : <Text style={styles.stars}>準備中</Text>}
      </View>
    </LeanPoster>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    frame: { aspectRatio: 16 / 9, overflow: 'hidden', backgroundColor: palette.wainscot, justifyContent: 'center' },
    // the picture reaches a little under the band, so the part people look at stays above it
    poster: { position: 'absolute', left: 0, right: 0, top: 0, height: '72%', aspectRatio: undefined },
    mastery: { position: 'absolute', right: -4, bottom: '100%', marginBottom: 8 },
    name: { fontFamily: DISPLAY_FONT, color: '#FFFFFF', fontSize: 20, lineHeight: 27 },
    meta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    stars: { fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22, color: '#FFE27A' },
  }),
);
