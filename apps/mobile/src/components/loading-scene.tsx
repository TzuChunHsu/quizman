import { CutPanel } from './block';
import { stageChrome as ink } from '../lib/stage-chrome';
/** An illustrated intermission with local copy and an indeterminate cue, not a fabricated percentage. */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LOADING_SCENES } from '../lib/battle-art';
import { LOADING_TRIVIA_ZH_TW, pickLoadingTrivia } from '../lib/loading-trivia';
import { DISPLAY_FONT, contentColumn, font, radius, space } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';
import { StageMark } from './StageMark';
import { Button } from './ui';

const INK = ink.shell;
const BRASS = ink.gold;

function IndeterminateBar() {
  const reduce = useGameplayReduceMotion();
  const [width, setWidth] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  const segment = Math.round(width * 0.34);
  useEffect(() => {
    if (reduce || width === 0) return;
    x.setValue(0);
    const loop = Animated.loop(
      Animated.timing(x, { toValue: 1, duration: 1400, useNativeDriver: true, isInteraction: false }),
    );
    loop.start();
    return () => loop.stop();
  }, [reduce, width, x]);

  return (
    <View
      style={styles.track}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      accessibilityRole="progressbar"
      accessibilityLabel="正在載入"
    >
      {reduce || !segment ? (
        <View style={[styles.fill, styles.staticFill]} />
      ) : (
        <Animated.View
          style={[
            styles.fill,
            {
              width: segment,
              transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-segment, width] }) }],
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
  art,
}: {
  title?: string;
  /** Show a bundled tip under the title. */
  tip?: boolean;
  onCancel?: () => void;
  cancelLabel?: string;
  art?: import('react').ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [pick] = useState(() => ({
    scene: Math.floor(Math.random() * LOADING_SCENES.length),
    tip: Math.floor(Math.random() * LOADING_TRIVIA_ZH_TW.length),
  }));
  return (
    <View style={styles.root}>
      <Image
        source={LOADING_SCENES[pick.scene]}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        pointerEvents="none"
        accessible={false}
      />
      <View pointerEvents="none" style={styles.scrim} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.layout,
          { paddingTop: insets.top + space.lg, paddingBottom: insets.bottom + space.lg },
        ]}
        alwaysBounceVertical={false}
      >
        <View style={[contentColumn, styles.stage]}>
          {/* the wordmark sits straight on the scene art, no panel behind it (Owner request 2026-12-25) */}
          <View style={styles.mark}>
            <StageMark glow />
          </View>
          <CutPanel cut={14} lip={5} style={styles.plate}>
            <View style={styles.cue}>
              <View style={styles.lamp} accessible={false} />
              <Text style={styles.kicker}>幕後準備</Text>
            </View>
            {art ? <View style={{ alignSelf: 'center' }}>{art}</View> : null}
            <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite">
              {title}
            </Text>
            <IndeterminateBar />
            {tip ? <Text style={styles.tip}>{pickLoadingTrivia(pick.tip)}</Text> : null}
            {onCancel ? <Button label={cancelLabel} kind="secondary" compact onPress={onCancel} /> : null}
          </CutPanel>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: INK },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(8,18,33,0.18)' },
  scroll: { flex: 1 },
  layout: { flexGrow: 1, paddingHorizontal: space.lg },
  stage: { flexGrow: 1, justifyContent: 'space-between', gap: space.xxl },
  mark: { alignSelf: 'center', paddingTop: space.sm },
  plate: { padding: space.lg, gap: space.md },
  cue: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  lamp: { height: 8, width: 8, borderRadius: 4, backgroundColor: BRASS },
  kicker: { fontSize: font.small, color: BRASS, fontFamily: DISPLAY_FONT, letterSpacing: 1.5 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.display },
  tip: { fontFamily: DISPLAY_FONT, color: '#DCE6FF', fontSize: font.small, lineHeight: 20 },
  track: {
    height: 6,
    borderRadius: radius.md,
    backgroundColor: '#344564',
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.md, backgroundColor: BRASS },
  staticFill: { width: '34%', alignSelf: 'center' },
});
