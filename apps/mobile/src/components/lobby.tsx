import { useId } from 'react';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { ARENA_MAIN } from '../lib/battle-art';
import { StageMark } from './StageMark';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { api } from '../lib/api';
import { type AwardsView } from '../lib/record.logic';
import { nearCompletion } from '../lib/experience';
import { useExperience } from '../lib/experience-query';
import { DISPLAY_FONT } from '../theme';
import { stageChrome as ink } from '../lib/stage-chrome';
import { Icon } from './icons';
import { ProgressBar } from './campus';

const modes = {
  board: require('../../assets/stage/tile-leaderboard.webp'),
  topics: require('../../assets/p0/mode-topic.webp'),
  ranked: require('../../assets/stage/tile-ranked.webp'),
  room: require('../../assets/p0/mode-friends.webp'),
  duel: require('../../assets/p0/mode-duel.webp'),
  survival: require('../../assets/p0/mode-survival.webp'),
};
/** Keep the approved stage illustration under a warm, subtle spotlight. */
export function LobbyBackdrop() {
  const id = 'lobby-glow-' + useId().replace(/[^a-z0-9]/gi, '');
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: ink.shell }]} pointerEvents="none" accessible={false}>
      <Image
        source={ARENA_MAIN}
        contentFit="cover"
        style={[StyleSheet.absoluteFill, { opacity: 0.14 }]}
        accessible={false}
      />
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <RadialGradient id={id} cx="50%" cy="22%" rx="68%" ry="42%">
            <Stop offset="0" stopColor={ink.gold} stopOpacity={0.14} />
            <Stop offset="0.6" stopColor={ink.gold} stopOpacity={0.04} />
            <Stop offset="1" stopColor={ink.shell} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

function GradientScrim({ direction, color = '#0A1220' }: { direction: 'bottom' | 'left'; color?: string }) {
  const id = 'scrim-' + useId().replace(/[^a-z0-9]/gi, '');
  const coords =
    direction === 'left'
      ? { x1: '0%', y1: '50%', x2: '78%', y2: '50%' }
      : { x1: '50%', y1: '100%', x2: '50%', y2: '34%' };
  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%" accessible={false}>
      <Defs>
        <LinearGradient id={id} {...coords}>
          <Stop offset="0" stopColor={color} stopOpacity={direction === 'left' ? 0.86 : 0.92} />
          <Stop offset="0.55" stopColor={color} stopOpacity={direction === 'left' ? 0.48 : 0.42} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

export function ModeCard({
  mode,
  title,
  caption,
  onPress,
}: {
  mode: keyof typeof modes;
  title: string;
  caption: string;
  onPress: () => void;
}) {
  const { fontScale, width } = useWindowDimensions();
  const small = width < 375 || fontScale > 1.1;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title + '，' + caption}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        maxWidth: mode === 'duel' || mode === 'survival' ? '50%' : '100%',
        borderRadius: 16,
        overflow: 'hidden',
        aspectRatio: 3 / 4,
        backgroundColor: ink.panel,
        borderWidth: 1,
        borderColor: ink.seam,
        justifyContent: 'flex-end',
        transform: [{ scale: pressed ? 0.978 : 1 }],
        opacity: pressed ? 0.92 : 1,
      })}
    >
      <Image source={modes[mode]} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
      <GradientScrim direction="bottom" />
      <View style={{ paddingTop: 18, paddingBottom: small ? 8 : 10, paddingHorizontal: 4 }}>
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
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 370 || fontScale > 1.15 || preview;
  return (
    <View
      style={{
        aspectRatio: 2,
        width: '100%',
        borderRadius: 18,
        overflow: 'hidden',
        backgroundColor: ink.panel,
        borderWidth: 1,
        borderColor: ink.seam,
        justifyContent: 'center',
      }}
    >
      <Image
        style={StyleSheet.absoluteFill}
        source={night ? require('../../assets/p0/home-hero-night.webp') : require('../../assets/p0/home-hero-day.webp')}
        accessible={false}
      />
      <GradientScrim direction="left" />
      <View style={{ width: '46%', marginLeft: '4%', gap: compact ? 4 : 8 }}>
        <StageMark compact />
        {!preview && !!cost && (
          <Text style={[s.label, { color: ink.ink, fontSize: compact ? 11 : 13, textAlign: 'left' }]} numberOfLines={1}>
            {compact ? cost : `經典闖關 · ${cost}`}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'開始經典闖關 ' + (cost ?? '')}
          disabled={preview}
          onPress={onStart}
          style={({ pressed }) => ({
            minHeight: 44,
            backgroundColor: ink.action,
            borderRadius: 10,
            borderTopWidth: 1,
            borderTopColor: 'rgba(255, 255, 255, 0.32)',
            borderBottomWidth: 4,
            borderBottomColor: '#8F2910',
            alignItems: 'center',
            justifyContent: 'center',
            transform: [{ scale: pressed ? 0.978 : 1 }],
            opacity: pressed ? 0.92 : 1,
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
  const router = useRouter();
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
      style={{
        gap: 8,
        borderRadius: 12,
        backgroundColor: ink.panel,
        padding: 14,
        borderWidth: 1,
        borderColor: ink.seam,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="medal" size={19} color={ink.gold} />
        <Text style={{ color: ink.soft, fontSize: 13, flex: 1 }}>成就進度</Text>
        <Text style={{ color: ink.gold, fontSize: 13, fontVariant: ['tabular-nums'] }}>
          {data.unlockedCount} / {data.total}
        </Text>
      </View>
      {next?.progress ? (
        <>
          <Text style={{ color: ink.ink, fontSize: 16, fontWeight: '700' }}>
            {next.title}　{next.progress.value} / {next.progress.target}
          </Text>
          <ProgressBar
            tone="chalk"
            label={next.title}
            fraction={Math.min(1, next.progress.value / next.progress.target)}
          />
        </>
      ) : (
        <Text style={{ color: ink.ink }}>查看榮譽展示櫃</Text>
      )}
    </Pressable>
  );
}
const s = StyleSheet.create({
  label: {
    textAlign: 'center',
    color: ink.onAction,
    textShadowColor: '#0009',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 1 },
  },
});
