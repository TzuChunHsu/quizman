/**
 * Campus kit (docs/DESIGN_SYSTEM.md): chalkboard, exam sheet, red-pen stamp, 開考 overlay, 榮譽集點卡, resource
 * counters, lives / progress / Fever / multiplier badges and the load / empty / error states with the corgi host.
 * Presentation only: every number shown comes from the server.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Image as ExpoImage } from 'expo-image';
import {
  AccessibilityInfo,
  Animated,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageStyle,
  type StyleProp,
} from 'react-native';
import { stageChrome as broadcast } from '../lib/stage-chrome';
import { CORGI_POSE, type CorgiPose } from '../lib/brand-art';

import { useSession } from '../state/session';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../theme';
import { Icon } from './icons';
import { CutPanel, LeanBar, LeanChip } from './block';
import { Button, Display } from './ui';
import { GOLD, Pop, useGameplayReduceMotion } from './play-feedback';
import { TopicProgressRunner } from './topic-progress';

const mascot = require('../../assets/brand/mascot-256.png');

// ---------------------------------------------------------------- surfaces

/**
 * Dark stage surface with a warm light strip. (Named Chalkboard for source compatibility.)
 */
export function Chalkboard({
  title,
  subtitle,
  right,
  children,
}: {
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  children?: ReactNode;
}) {
  const palette = usePalette();
  const s = useStyles();
  const fSub = useFont(font.small + 1, 20);
  return (
    <CutPanel cut={14} lip={5} style={s.boardFrame}>
      <View style={s.lightStrip} pointerEvents="none" />
      <View style={s.board}>
        {!!(title || right) && (
          <View style={s.boardHead}>
            {title ? (
              <Display size={font.title + 2} color={palette.boardText} header style={{ flex: 1 }}>
                {title}
              </Display>
            ) : (
              <View />
            )}
            {right}
          </View>
        )}
        {subtitle ? <Text style={[s.boardSub, fSub]}>{subtitle}</Text> : null}
        {children}
      </View>
    </CutPanel>
  );
}

/** Chalk-coloured text for use inside a Chalkboard. */
export function Chalk({
  children,
  size = font.body,
  yellow,
}: {
  children: ReactNode;
  size?: number;
  yellow?: boolean;
}) {
  const palette = usePalette();
  const s = useStyles();
  const f = useFont(size, Math.round(size * 1.45));
  return <Text style={[s.chalkText, f, yellow && { color: palette.chalk }]}>{children}</Text>;
}

/** Section heading, straight on the stage. */
export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const s = useStyles();
  return (
    <View style={s.sectionRow}>
      <Display size={font.title - 2} header style={{ flexShrink: 1 }}>
        {children}
      </Display>
      {right}
    </View>
  );
}

// ---------------------------------------------------------------- 開考 overlay

/**
 * 「讓我考考你！」 speech bubble shown once when a run opens its first question (§19.5; the Owner's 2026-12-11 brand
 * line replaces the old 「開考！」 stamp). Tap anywhere to skip; auto-dismisses.
 * Never delays the server deadline: it is drawn over the screen while the first question is still closed.
 */
export function ExamStartOverlay({ visible, onDone }: { visible: boolean; onDone: () => void }) {
  const s = useStyles();
  const scale = useRef(new Animated.Value(1.6)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const appReduce = useSession((x) => !!x.settings.reduceMotion || !!x.settings.lowPowerMode);
  const done = useRef(onDone);
  done.current = onDone;
  const fired = useRef(false);
  const finish = useRef(() => {
    if (fired.current) return;
    fired.current = true;
    done.current();
  }).current;
  useEffect(() => {
    if (!visible) return;
    fired.current = false;
    scale.setValue(1.6);
    opacity.setValue(0);
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((systemReduce) => {
        if (cancelled) return;
        AccessibilityInfo.announceForAccessibility?.('讓我考考你！');
        const reduce = systemReduce || appReduce;
        if (reduce) {
          scale.setValue(1);
          opacity.setValue(1);
        } else
          Animated.parallel([
            Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 8 }),
            Animated.timing(opacity, { toValue: 1, duration: 120, useNativeDriver: true }),
          ]).start();
        timer = setTimeout(finish, reduce ? 700 : 1100);
      });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [visible, finish, scale, opacity, appReduce]);
  if (!visible) return null;
  return (
    <Pressable
      style={s.overlay}
      onPress={finish}
      accessibilityRole="button"
      accessibilityLabel="讓我考考你！點一下略過"
      accessibilityViewIsModal
    >
      <Animated.View style={{ transform: [{ scale }], opacity, alignItems: 'center', gap: space.md }}>
        <SpeechBubble text="讓我考考你！" size={font.hero + 4} />
        <Image source={mascot} style={s.overlayMascot} />
      </Animated.View>
      <Text style={s.overlayHint}>點一下略過</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------- speech bubble

/**
 * The 「讓我考考你！」 speech bubble: the brand's one loud typographic moment (welcome, the first question of a
 * run). White bubble, thick navy outline, a tail pointing down-left at the corgi. Friendly challenge, never a taunt.
 */
export function SpeechBubble({ text, size = font.hero }: { text: string; size?: number }) {
  const palette = usePalette();
  const s = useStyles();
  return (
    <View style={s.bubbleWrap} accessibilityRole="header" accessibilityLabel={text}>
      <View style={s.bubble}>
        <Display size={size} color={palette.navy} style={{ letterSpacing: 1 }}>
          {text}
        </Display>
      </View>
      <View style={s.bubbleTail} />
      <View style={s.bubbleTailFill} />
    </View>
  );
}

export function LivesBar({ lives, cap }: { lives: number; cap: number }) {
  const s = useStyles();
  return (
    <View style={s.lives} accessible accessibilityLabel={`生命 ${lives}/${cap}`}>
      {Array.from({ length: Math.max(0, cap) }, (_, i) => (
        <Icon key={i} name="heart" size={20} color={i < lives ? '#FF5A48' : '#3D68DA'} />
      ))}
    </View>
  );
}

/** Continuous progress using confirmed counts and the run's pinned goal thresholds. */
export function ChargeProgress({
  value,
  total,
  label,
  marks = [],
  runner = false,
}: {
  value: number;
  total: number;
  label: string;
  marks?: readonly { at: number; label: string }[];
  runner?: boolean;
}) {
  const reduce = useGameplayReduceMotion();
  const ratio = total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  const width = useRef(new Animated.Value(runner ? 0 : ratio)).current;
  useEffect(() => {
    if (reduce) {
      width.setValue(ratio);
      return;
    }
    const animation = Animated.timing(width, {
      toValue: ratio,
      duration: runner ? 560 : 220,
      useNativeDriver: false,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [ratio, reduce, runner, width]);
  const fill = reduce
    ? (`${ratio * 100}%` as const)
    : width.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: total, now: Math.min(value, total) }}
    >
      {runner && <TopicProgressRunner ratio={ratio} />}
      <View style={charge.track}>
        <Animated.View style={[charge.fill, { width: fill }]} />
        {marks.map((mark) =>
          mark.at < total ? (
            <View key={mark.at} style={[charge.notch, { left: `${(mark.at / Math.max(total, 1)) * 100}%` }]} />
          ) : null,
        )}
      </View>
      {marks.length > 0 && (
        <View style={charge.labels}>
          {marks.map((mark) => (
            <Text
              key={mark.at}
              style={[
                charge.label,
                { right: `${Math.max(0, (1 - mark.at / Math.max(total, 1)) * 100)}%` },
                value >= mark.at && { color: '#FFE27A' },
              ]}
            >
              {mark.label}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const charge = StyleSheet.create({
  track: {
    height: 12,
    overflow: 'hidden',
    transform: [{ skewX: '-10deg' }],
    backgroundColor: '#040B33',
    borderBottomWidth: 2,
    borderBottomColor: '#3E68D8',
  },
  fill: { height: '100%', backgroundColor: '#FFB31A', borderTopWidth: 3, borderTopColor: '#FFE27A' },
  notch: { position: 'absolute', top: 0, bottom: 0, width: 3, marginLeft: -1.5, backgroundColor: '#3E68D8' },
  labels: { height: 22 },
  label: { position: 'absolute', top: 2, color: '#C9D8FF', fontFamily: DISPLAY_FONT, fontSize: 15 },
});

export { LeanChip as Chip };

/** What is done of something, as a leaning bar. */
export function ProgressBar({
  fraction,
  label,
  tone = 'gold',
}: {
  fraction: number;
  label: string;
  tone?: 'gold' | 'green';
}) {
  return <LeanBar fraction={fraction} label={label} tone={tone} />;
}

// ---------------------------------------------------------------- states

/** The corgi host for loading, empty and error states. */
/** A V1 brand corgi pose (transparent art, no ring), sized as a square. */
export function CorgiArt({
  pose,
  size = 96,
  style,
}: {
  pose: CorgiPose;
  size?: number;
  style?: StyleProp<ImageStyle>;
}) {
  return (
    <ExpoImage
      source={CORGI_POSE[pose]}
      style={[{ width: size, height: size }, style]}
      contentFit="contain"
      accessible={false}
    />
  );
}

export function LoadingView({ text = '準備中…' }: { text?: string }) {
  const s = useStyles();
  const pulse = useRef(new Animated.Value(0.55)).current;
  const reduce = useGameplayReduceMotion();
  useEffect(() => {
    if (reduce) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 520, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.55, duration: 520, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduce]);
  return (
    <View style={s.state} accessibilityLiveRegion="polite" accessibilityLabel={text}>
      <Animated.View style={{ opacity: reduce ? 1 : pulse }}>
        <CorgiArt pose="thinking" size={88} />
      </Animated.View>
      <Text style={s.stateText}>{text}</Text>
    </View>
  );
}

/** Skeleton rows while a list loads (no spinner wall). */
export function SkeletonRows({ rows = 3 }: { rows?: number }) {
  const s = useStyles();
  return (
    <View style={{ gap: space.sm }} accessibilityLabel="載入中" accessible>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={[s.skeleton, { width: `${92 - i * 14}%` }]} />
      ))}
    </View>
  );
}

export function EmptyView({
  text,
  glyph,
  action,
}: {
  text: string;
  glyph?: string;
  action?: { label: string; onPress: () => void };
}) {
  const s = useStyles();
  return (
    <View style={[s.state, s.emptyBox]}>
      {glyph ? <Text style={{ fontSize: 32 }}>{glyph}</Text> : <CorgiArt pose="empty" size={150} />}
      <Text style={[s.stateText, s.emptyText]}>{text}</Text>
      {action ? <Button kind="secondary" compact label={action.label} onPress={action.onPress} /> : null}
    </View>
  );
}

export function ErrorView({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const s = useStyles();
  return (
    <View style={s.state} accessibilityLiveRegion="assertive">
      <CorgiArt pose="error" size={150} />
      <Text style={[s.stateText, s.emptyText]}>{text}</Text>
      {onRetry && <Button label="再試一次" kind="secondary" compact onPress={onRetry} />}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    boardFrame: {},
    lightStrip: { height: 3, backgroundColor: broadcast.gold, opacity: 0.85 },
    board: {
      backgroundColor: palette.board,
      borderRadius: radius.md,
      padding: space.lg,
      gap: space.sm,
      overflow: 'hidden',
    },
    boardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    boardSub: { color: palette.boardText, opacity: 0.85 },
    chalkText: { color: palette.boardText },
    sheet: {
      borderBottomWidth: 5,
      borderBottomColor: '#0B2169',
      backgroundColor: palette.plaster,
      borderRadius: radius.md,
      overflow: 'hidden',
    },
    sectionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: space.sm,
    },
    overlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(8, 18, 74,0.94)',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.lg,
    },
    bubbleWrap: { alignItems: 'center', paddingBottom: 14 },
    bubble: {
      backgroundColor: palette.plaster,
      borderWidth: 4,
      borderColor: palette.navy,
      borderRadius: radius.sheet,
      paddingHorizontal: space.xl,
      paddingVertical: space.md,
      transform: [{ rotate: '-2deg' }],
    },
    bubbleTail: {
      position: 'absolute',
      bottom: 2,
      left: '32%',
      width: 26,
      height: 26,
      backgroundColor: palette.plaster,
      borderColor: palette.navy,
      borderRightWidth: 4,
      transform: [{ rotate: '40deg' }],
    },
    bubbleTailFill: {
      position: 'absolute',
      bottom: 16,
      left: '31%',
      width: 34,
      height: 10,
      backgroundColor: palette.plaster,
      transform: [{ rotate: '-2deg' }],
    },
    overlayMascot: { width: 96, height: 96, borderRadius: 48, borderWidth: 3, borderColor: palette.white },
    overlayHint: { fontFamily: DISPLAY_FONT, color: palette.white, opacity: 0.85, fontSize: font.small },
    lives: { flexDirection: 'row', gap: 2 },
    state: { alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
    stateText: {
      fontFamily: DISPLAY_FONT,
      color: palette.inkSoft,
      fontSize: font.body,
      textAlign: 'center',
      lineHeight: 23,
    },
    emptyBox: { flexGrow: 1, maxHeight: 340 },
    emptyText: { color: '#E8EEFF', fontFamily: DISPLAY_FONT, fontSize: font.lead, lineHeight: 26 },
    skeleton: { height: 18, borderRadius: 8, backgroundColor: 'rgba(19,34,69,0.08)' },
  }),
);
