/**
 * Full-screen loading scene (art inventory category 10): one of the bundled loading pictures, chosen once per visit,
 * with the title, a local tip and an indeterminate bar in the picture's dark bottom band. Never shows a made-up
 * percentage; tips come from the bundled list, never the live question bank.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LOADING_SCENES } from '../lib/battle-art';
import { pickLoadingTrivia, LOADING_TRIVIA_ZH_TW } from '../lib/loading-trivia';
import { DISPLAY_FONT, font, radius, space } from '../theme';
import { GOLD, useGameplayReduceMotion } from './play-feedback';
import { Button } from './ui';

const INK = '#141824';

/** Moving chunk of an indeterminate bar; a full static bar with reduced motion. */
function IndeterminateBar() {
  const reduce = useGameplayReduceMotion();
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce) return;
    x.setValue(0);
    const loop = Animated.loop(
      Animated.timing(x, { toValue: 1, duration: 1400, useNativeDriver: false, isInteraction: false }),
    );
    loop.start();
    return () => loop.stop();
  }, [reduce, x]);
  return (
    <View style={styles.track} accessibilityRole="progressbar">
      {reduce ? (
        <View style={[styles.fill, { width: '100%', opacity: 0.55 }]} />
      ) : (
        <Animated.View
          style={[
            styles.fill,
            {
              position: 'absolute',
              width: '36%',
              left: x.interpolate({ inputRange: [0, 1], outputRange: ['-36%', '100%'] }),
            },
          ]}
        />
      )}
    </View>
  );
}

export function LoadingScene({
  title = '準備中…',
  tip = true,
  onCancel,
  cancelLabel = '返回',
}: {
  title?: string;
  /** show a bundled tip under the title */
  tip?: boolean;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const insets = useSafeAreaInsets();
  const [pick] = useState(() => ({
    scene: Math.floor(Math.random() * LOADING_SCENES.length),
    tip: Math.floor(Math.random() * LOADING_TRIVIA_ZH_TW.length),
  }));
  return (
    <View style={styles.root} accessibilityLiveRegion="polite" accessibilityLabel={title}>
      <Image
        source={LOADING_SCENES[pick.scene]}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        accessible={false}
      />
      <View style={[styles.band, { paddingBottom: insets.bottom + space.lg }]}>
        <Image
          source={require('../../assets/p0/quizman-wordmark-mono.webp')}
          style={{ width: 98, height: 30, alignSelf: 'center' }}
          tintColor="#FFFFFF"
          contentFit="contain"
          accessible={false}
        />
        <Text style={styles.title}>{title}</Text>
        <IndeterminateBar />
        {tip ? <Text style={styles.tip}>{pickLoadingTrivia(pick.tip)}</Text> : null}
        {onCancel ? <Button label={cancelLabel} kind="secondary" compact onPress={onCancel} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: INK, justifyContent: 'flex-end' },
  band: {
    paddingHorizontal: space.xl,
    paddingTop: space.xl,
    gap: space.sm,
    // the art fades to this ink in its bottom fifth; the panel only guards wide screens where cover crops the band
    backgroundColor: 'rgba(20,24,36,0.55)',
  },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.title, textAlign: 'center' },
  tip: { color: '#D9DEEA', fontSize: font.small, lineHeight: font.small * 1.5, textAlign: 'center' },
  track: {
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
    marginVertical: space.xs,
  },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: GOLD },
});
