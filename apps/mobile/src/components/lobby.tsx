import { StageMark } from './StageMark';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { api } from '../lib/api';
import { type AwardsView } from '../lib/record.logic';
import { nearCompletion } from '../lib/experience';
import { useExperience } from '../lib/experience-query';
import { usePalette, DISPLAY_FONT } from '../theme';
import { ProgressBar } from './campus';
import { raisedPanel } from './ui';

const modes = {
  board: require('../../assets/stage/tile-leaderboard.webp'),
  topics: require('../../assets/p0/mode-topic.webp'),
  ranked: require('../../assets/stage/tile-ranked.webp'),
  room: require('../../assets/p0/mode-friends.webp'),
  duel: require('../../assets/p0/mode-duel.webp'),
  survival: require('../../assets/p0/mode-survival.webp'),
};
export function ModeCard({
  mode,
  title,
  caption,
  onPress,
  selected,
}: {
  mode: keyof typeof modes;
  title: string;
  caption: string;
  onPress: () => void;
  /** set when the card is one of several choices: square, with a gold rim on the chosen one */
  selected?: boolean;
}) {
  const choice = selected !== undefined;
  const { fontScale, width } = useWindowDimensions();
  const small = width < 375 || fontScale > 1.1;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title + '，' + caption}
      accessibilityState={choice ? { selected } : undefined}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        maxWidth: !choice && (mode === 'duel' || mode === 'survival') ? '50%' : '100%',
        borderRadius: 16,
        overflow: 'hidden',
        aspectRatio: choice ? 1 : 3 / 4,
        borderWidth: choice ? 3 : 0,
        borderColor: selected ? '#F5C451' : 'transparent',
        transform: [{ scale: selected ? 1 : choice ? 0.95 : 1 }],
        backgroundColor: '#182844',
        justifyContent: 'flex-end',
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Image source={modes[mode]} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
      <View style={{ backgroundColor: '#0A1A3299', paddingTop: 5, paddingBottom: small ? 8 : 6, paddingHorizontal: 2 }}>
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          style={[s.label, { fontSize: small ? 16 : 17, fontFamily: DISPLAY_FONT }]}
        >
          {title}
        </Text>
        {!small && (
          <Text numberOfLines={1} style={[s.label, { fontSize: 11, opacity: 0.9 }]}>
            {caption}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

export function Hero({
  night,
  cost,
  onStart,
  preview = false,
}: {
  night: boolean;
  cost?: string;
  onStart?: () => void;
  preview?: boolean;
}) {
  const p = usePalette();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 370 || fontScale > 1.15 || preview;
  return (
    <View
      style={{
        aspectRatio: 2,
        width: '100%',
        borderRadius: 18,
        overflow: 'hidden',
        backgroundColor: '#182844',
        justifyContent: 'center',
      }}
    >
      <Image
        style={StyleSheet.absoluteFill}
        source={night ? require('../../assets/p0/home-hero-night.webp') : require('../../assets/p0/home-hero-day.webp')}
        accessible={false}
      />
      <View style={{ width: '45%', marginLeft: '4%', gap: compact ? 6 : 10 }}>
        <StageMark compact />
        {!compact && (
          <Text style={[s.label, { fontSize: 13, textAlign: 'left' }]} numberOfLines={1}>
            經典闖關 · {cost}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'開始經典闖關 ' + (cost ?? '')}
          disabled={preview}
          onPress={onStart}
          style={({ pressed }) => ({
            minHeight: 44,
            backgroundColor: p.buzzer,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Text numberOfLines={1} adjustsFontSizeToFit style={[s.label, { fontFamily: DISPLAY_FONT, fontSize: 18 }]}>
            開始闖關
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function Goal() {
  const router = useRouter(),
    p = usePalette();
  const config = useExperience().achievements;
  const { data } = useQuery({
    enabled: config.nearCompletionLimit > 0,
    queryKey: ['me', 'achievements'],
    queryFn: ({ signal }) => api<AwardsView>('/v1/me/achievements', { signal }),
    staleTime: 60000,
  });
  const next = nearCompletion(data?.achievements ?? [], config)[0];
  if (!config.nearCompletionLimit || !data || !data.total) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/achievements')}
      style={{ ...raisedPanel(p), gap: 8, padding: 14 }}
    >
      <Text style={{ color: p.inkSoft, fontSize: 13 }}>
        成就進度　{data.unlockedCount} / {data.total}
      </Text>
      {next?.progress ? (
        <>
          <Text style={{ color: p.ink, fontSize: 16, fontWeight: '700' }}>
            {next.title}　{next.progress.value} / {next.progress.target}
          </Text>
          <ProgressBar label={next.title} fraction={Math.min(1, next.progress.value / next.progress.target)} />
        </>
      ) : (
        <Text style={{ color: p.ink }}>查看榮譽展示櫃</Text>
      )}
    </Pressable>
  );
}
const s = StyleSheet.create({
  label: {
    textAlign: 'center',
    color: '#FFFFFF',
    textShadowColor: '#0009',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 1 },
  },
});
