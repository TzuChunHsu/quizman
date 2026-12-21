/**
 * Full-screen loading scene (art inventory category 10): one of the bundled loading pictures, chosen once per visit,
 * with the title, a local tip and an indeterminate bar in the picture's dark bottom band. Never shows a made-up
 * percentage; tips come from the bundled list, never the live question bank.
 */
import { Image } from 'expo-image';
import { useNavigation } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LOADING_SCENES } from '../lib/battle-art';
import { CORGI_PROGRESS_RUN } from '../lib/brand-art';
import { pickLoadingTrivia, LOADING_TRIVIA_ZH_TW } from '../lib/loading-trivia';
import { DISPLAY_FONT, font, radius, space, usePalette } from '../theme';
import { tabBarStyle } from './nav';
import { GOLD, useGameplayReduceMotion } from './play-feedback';
import { StageMark } from './StageMark';
import { Button } from './ui';

const INK = '#141824';

/**
 * The stage light bar: a gold track with the little corgi running along it, looping. Never a made-up percentage.
 * Reduced motion shows the corgi standing in the middle of a full, dim bar.
 */
function RunnerBar() {
  const reduce = useGameplayReduceMotion();
  const x = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (reduce || !width) return;
    x.setValue(0);
    const loop = Animated.loop(
      Animated.timing(x, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [reduce, width, x]);
  const runner = 34;
  return (
    <View style={styles.barWrap} accessibilityRole="progressbar" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <View style={styles.track}>
        {reduce ? (
          <View style={[styles.fill, { width: '100%', opacity: 0.5 }]} />
        ) : (
          <Animated.View
            style={[
              styles.fill,
              {
                width: width,
                transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] }) }],
              },
            ]}
          />
        )}
      </View>
      {width > 0 ? (
        <Animated.View
          style={{
            position: 'absolute',
            bottom: 6,
            left: 0,
            transform: [
              {
                translateX: reduce
                  ? (width - runner) / 2
                  : x.interpolate({ inputRange: [0, 1], outputRange: [0, width - runner] }),
              },
            ],
          }}
        >
          <Image source={CORGI_PROGRESS_RUN} style={{ width: runner, height: runner }} contentFit="contain" />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** Three dots that fill one after another after the title, so a short wait still reads as work going on. */
function useDots() {
  const reduce = useGameplayReduceMotion();
  const [n, setN] = useState(3);
  useEffect(() => {
    if (reduce) return;
    const t = setInterval(() => setN((v) => (v % 3) + 1), 450);
    return () => clearInterval(t);
  }, [reduce]);
  return '．'.repeat(n);
}

/** While the scene shows on a tab page, the tab bar steps away and comes back when loading ends. */
function useHideTabBar() {
  const navigation = useNavigation();
  const palette = usePalette();
  useLayoutEffect(() => {
    const tabs = navigation.getParent?.() ?? null;
    const target = tabs && (tabs.getState?.() as { type?: string } | undefined)?.type === 'tab' ? tabs : navigation;
    target.setOptions?.({ tabBarStyle: { display: 'none' } });
    return () => target.setOptions?.({ tabBarStyle: tabBarStyle(palette) });
  }, [navigation, palette]);
}

export function LoadingScene({
  title = '準備中',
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
  useHideTabBar();
  const insets = useSafeAreaInsets();
  const dots = useDots();
  const [pick] = useState(() => ({
    scene: Math.floor(Math.random() * LOADING_SCENES.length),
    tip: Math.floor(Math.random() * LOADING_TRIVIA_ZH_TW.length),
  }));
  const clean = title.replace(/[.．…]+$/u, '');
  return (
    <View style={styles.root} accessibilityLiveRegion="polite" accessibilityLabel={clean}>
      <Image
        source={LOADING_SCENES[pick.scene]}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        accessible={false}
      />
      {/* a top and bottom fade so the logo and the panel sit on the picture, not on a box */}
      <View style={styles.fadeTop} pointerEvents="none" />
      <View style={styles.fadeBottom} pointerEvents="none" />
      <View style={[styles.logo, { paddingTop: insets.top + space.lg }]}>
        <StageMark compact />
      </View>
      <View style={[styles.panelWrap, { paddingBottom: insets.bottom + space.xl }]}>
        <Text style={styles.title}>
          {clean}
          <Text style={styles.dots}>{dots}</Text>
        </Text>
        <RunnerBar />
        {tip ? (
          <View style={styles.tipCard}>
            <Text style={styles.tipHead}>你知道嗎？</Text>
            <Text style={styles.tip}>{pickLoadingTrivia(pick.tip)}</Text>
          </View>
        ) : null}
        {onCancel ? <Button label={cancelLabel} kind="secondary" compact onPress={onCancel} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: INK, justifyContent: 'space-between' },
  fadeTop: { position: 'absolute', top: 0, left: 0, right: 0, height: '22%', backgroundColor: 'rgba(7,12,28,0.45)' },
  fadeBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '42%',
    backgroundColor: 'rgba(7,12,28,0.62)',
  },
  logo: { alignItems: 'center' },
  panelWrap: { paddingHorizontal: space.xl, gap: space.md },
  title: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: font.title,
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 2 },
  },
  dots: { color: GOLD },
  barWrap: { height: 46, justifyContent: 'flex-end' },
  track: {
    height: 10,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(245,196,81,0.45)',
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: GOLD },
  tipCard: {
    gap: 4,
    padding: space.md,
    borderRadius: radius.tile,
    backgroundColor: 'rgba(14,24,50,0.82)',
    borderWidth: 1,
    borderTopWidth: 2,
    borderColor: 'rgba(245,196,81,0.35)',
    borderTopColor: 'rgba(245,196,81,0.7)',
    borderBottomWidth: 4,
    borderBottomColor: '#050B1C',
  },
  tipHead: { color: GOLD, fontFamily: DISPLAY_FONT, fontSize: font.body },
  tip: { color: '#E3E8F2', fontSize: font.small, lineHeight: font.small * 1.55 },
});
