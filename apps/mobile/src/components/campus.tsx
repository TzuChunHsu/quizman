/**
 * Campus kit (docs/DESIGN_SYSTEM.md): chalkboard, exam sheet, red-pen stamp, 開考 overlay, 榮譽集點卡, resource
 * counters, lives / progress / Fever / multiplier badges and the load / empty / error states with the corgi host.
 * Presentation only: every number shown comes from the server.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  type ViewStyle,
} from 'react-native';
import { CORGI_POSE, CORGI_PROGRESS_RUN, type CorgiPose } from '../lib/brand-art';
import { stickerCardSummary, stickerGrid } from '../lib/campus.logic';
import { useSession } from '../state/session';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../theme';
import { Icon, ResourceIcon, StarMark, type ResourceKind } from './icons';
import { Button, Display } from './ui';
import { GOLD, Pop, useGameplayReduceMotion } from './play-feedback';
import { cue } from '../lib/feedback';

const mascot = require('../../assets/brand/mascot-256.png');

// ---------------------------------------------------------------- surfaces

/**
 * The game stage: the surface for game content (questions, scoreboards, the home sign). Night blue with a row of
 * sign-yellow bulbs along the top, like a quiz-show set or a night-market light box. (Named Chalkboard for history.)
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
    <View style={s.boardFrame}>
      <View style={s.bulbs} pointerEvents="none">
        {BULBS.map((i) => (
          <View key={i} style={s.bulb} />
        ))}
      </View>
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
    </View>
  );
}

const BULBS = Array.from({ length: 9 }, (_, i) => i);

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

/** Exam sheet: white answer paper with a faint ruled grid and the red margin. Holds reading content in a run. */
export function PaperSheet({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const s = useStyles();
  return (
    <View style={[s.sheet, style]}>
      <View pointerEvents="none" style={s.marginLine} />
      <View style={s.sheetBody}>{children}</View>
    </View>
  );
}

/** Rotated red-ink stamp with a double border. Text is always present (colour is not the only signal). */
export function RedStamp({
  text,
  color: inputcolor,
  size = font.title,
  rotate = -8,
}: {
  text: string;
  color?: string;
  size?: number;
  rotate?: number;
}) {
  const palette = usePalette();
  const color = inputcolor === undefined ? palette.buzzer : inputcolor;
  const s = useStyles();
  return (
    <View
      style={[s.stampOuter, { borderColor: color, transform: [{ rotate: `${rotate}deg` }] }]}
      accessibilityLabel={text}
    >
      <View style={[s.stampInner, { borderColor: color }]}>
        <Display size={size} color={color}>
          {text}
        </Display>
      </View>
    </View>
  );
}

/** Section heading: a short navy tab like the label strip on a classroom bulletin board. */
export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const palette = usePalette();
  const s = useStyles();
  return (
    <View style={s.sectionRow}>
      <View style={s.sectionTab}>
        <Display size={font.lead} color={palette.navy} header>
          {children}
        </Display>
      </View>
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

/**
 * A one-line reaction from the corgi (config `copy.*`), shown after the server has judged or revealed. Polite live
 * region, so screen readers hear it once without interrupting.
 */
export function ReactionLine({ text, tone = 'neutral' }: { text: string; tone?: 'good' | 'bad' | 'neutral' }) {
  const palette = usePalette();
  const s = useStyles();
  if (!text) return null;
  const edge = tone === 'good' ? palette.correct : tone === 'bad' ? palette.wrong : palette.navy;
  return (
    <View style={s.reaction} accessibilityLiveRegion="polite" accessible accessibilityLabel={text}>
      <Image source={mascot} style={s.reactionFace} />
      <View style={[s.reactionBubble, { borderColor: edge }]}>
        <Text style={[s.reactionText, { color: edge }]}>{text}</Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- 榮譽集點卡

/**
 * Honour sticker card (校園集點卡): one cell per 10 柯基幣 earned from milestones today, `perRow` cells per row
 * (config ui.stickerGridPerRow, default 10) up to the shared daily cap. Shows earned progress only.
 */
export function StickerCard({
  stickers,
  capStickers,
  milestones,
  capMilestones,
  perRow,
  coinName,
}: {
  stickers: number;
  capStickers: number;
  milestones: number;
  capMilestones: number;
  perRow: number;
  coinName: string;
}) {
  const palette = usePalette();
  const s = useStyles();
  const previous = useRef(stickers);
  const [stamp, setStamp] = useState<number>();
  useEffect(() => {
    const old = previous.current;
    previous.current = stickers;
    if (stickers > old) {
      cue('gift_open');
      setStamp(stickers);
    } else if (stickers < old) setStamp(undefined);
  }, [stickers]);
  const g = stickerGrid(stickers, capStickers, perRow);
  const fSmall = useFont(font.small, 18);
  return (
    <View
      style={s.stickerCard}
      accessible
      accessibilityLabel={`今日集點卡：${stickerCardSummary(stickers, capStickers, milestones, capMilestones)}（${coinName}）`}
    >
      <View style={s.stickerHead}>
        <View style={s.punchHole} />
        <Display size={font.body} color={palette.corgiDeep} style={{ flex: 1 }}>
          今日集點卡
        </Display>
        <Text style={[s.stickerSummary, fSmall]}>
          {stickerCardSummary(stickers, capStickers, milestones, capMilestones)}
        </Text>
      </View>
      {Array.from({ length: g.rows }, (_, r) => (
        <View key={r} style={s.stickerRow}>
          {Array.from({ length: g.perRow }, (_, c) => {
            const i = r * g.perRow + c;
            if (i >= g.total) return <View key={c} style={s.stickerCellEmpty} />;
            const on = i < g.filled;
            return (
              <Pop
                key={c}
                event={stamp === i + 1 ? stamp : undefined}
                style={[s.stickerCell, on ? s.stickerOn : s.stickerOff]}
              >
                {on ? <ResourceIcon kind="coins" size={18} /> : null}
              </Pop>
            );
          })}
        </View>
      ))}
      <Text style={[s.muted, fSmall]}>每格是 10 張{coinName}，只顯示已入帳的固定獎勵；台灣時間午夜換新卡。</Text>
    </View>
  );
}

// ---------------------------------------------------------------- counters & badges

/**
 * Resource counter. Pass `resource` to draw the game item mark; `glyph` (published display config) is the fallback
 * for any other counter.
 */
export function Pill({
  glyph,
  label,
  value,
  onPress,
  tone = 'paper',
  resource,
}: {
  glyph?: string;
  label: string;
  value: string;
  onPress?: () => void;
  tone?: 'paper' | 'chalk';
  resource?: ResourceKind;
}) {
  const palette = usePalette();
  const s = useStyles();
  const content = (
    <>
      {resource ? <ResourceIcon kind={resource} size={20} /> : <Text style={{ fontSize: 16 }}>{glyph}</Text>}
      <Text style={[s.pillValue, useFont(font.body), { color: tone === 'chalk' ? palette.boardText : palette.ink }]}>
        {value}
      </Text>
    </>
  );
  const style = [s.pill, tone === 'chalk' ? s.pillChalk : s.pillPaper];
  return onPress ? (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label} ${value}`}
      style={({ pressed }) => [...style, pressed && { opacity: 0.8 }]}
      hitSlop={8}
    >
      {content}
    </Pressable>
  ) : (
    <View style={style} accessible accessibilityLabel={`${label} ${value}`}>
      {content}
    </View>
  );
}

export function LivesBar({ lives, cap }: { lives: number; cap: number }) {
  const palette = usePalette();
  const s = useStyles();
  return (
    <View style={s.lives} accessible accessibilityLabel={`生命 ${lives}/${cap}`}>
      {Array.from({ length: Math.max(0, cap) }, (_, i) => (
        <Icon
          key={i}
          name="heart"
          size={20}
          color={i < lives ? palette.buzzerDeep : palette.line}
          fill={i < lives ? palette.buzzer : 'none'}
          strokeWidth={1.6}
        />
      ))}
    </View>
  );
}

/** Question progress: filled = answered, ringed = current, hollow = upcoming (shape, not only colour). */
export function ProgressDots({ total, current }: { total: number; current: number }) {
  const s = useStyles();
  return (
    <View style={s.dots} accessible accessibilityLabel={`第 ${current + 1} 題，共 ${total} 題`}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={[s.dot, i < current && s.dotDone, i === current && s.dotNow]} />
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
  const palette = usePalette();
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
      {runner && (
        <View style={{ height: 23, marginHorizontal: 12 }} pointerEvents="none" accessibilityElementsHidden>
          <Animated.View style={{ position: 'absolute', left: fill, bottom: 0, marginLeft: -12 }}>
            <Pop event={value}>
              <ExpoImage
                source={CORGI_PROGRESS_RUN}
                style={{ width: 24, height: 24 }}
                contentFit="contain"
                accessible={false}
              />
            </Pop>
          </Animated.View>
        </View>
      )}
      <View style={{ height: 6, borderRadius: 4, backgroundColor: palette.navySoft }}>
        <Animated.View
          style={{
            height: 6,
            borderRadius: 4,
            backgroundColor: GOLD,
            width: fill,
          }}
        />
      </View>
      {marks.length > 0 && (
        <View style={{ height: 13 }}>
          {marks.map((mark, i) => {
            const near = mark.at === value + 1;
            return (
              <Pop
                key={mark.label}
                event={near ? value : undefined}
                delay={i * 25}
                style={{
                  position: 'absolute',
                  right: `${Math.max(0, (1 - mark.at / Math.max(total, 1)) * 100)}%`,
                }}
              >
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: GOLD,
                    backgroundColor: near ? palette.navyDeep : undefined,
                  }}
                >
                  {near ? '✦' : ''}
                  {mark.label}
                </Text>
              </Pop>
            );
          })}
        </View>
      )}
    </View>
  );
}

export function FeverBadge({ level, streak }: { level: 0 | 1 | 2; streak: number }) {
  const palette = usePalette();
  const s = useStyles();
  if (level === 0) return null;
  return (
    <View
      style={[s.badge, { backgroundColor: level === 2 ? palette.buzzer : palette.chalk }]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${level === 2 ? 'Fever 最高' : 'Fever'}，連續答對 ${streak} 題`}
    >
      <Icon
        name="flame"
        size={16}
        color={level === 2 ? palette.white : palette.buzzerDeep}
        fill={level === 2 ? palette.chalk : palette.corgi}
        strokeWidth={1.5}
      />
      <Text style={[s.badgeText, { color: level === 2 ? palette.white : palette.ink }]}>
        {level === 2 ? `FEVER MAX ${streak} 連對` : `FEVER ${streak} 連對`}
      </Text>
    </View>
  );
}

export function MultiplierBadge({ label }: { label: string | null }) {
  const palette = usePalette();
  const s = useStyles();
  if (!label) return null;
  return (
    <View style={[s.badge, { backgroundColor: palette.navyFill }]} accessibilityLabel={`最終題，本題分數 ${label}`}>
      <Text style={[s.badgeText, { color: palette.chalk }]}>最終題 {label}</Text>
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const palette = usePalette();
  const s = useStyles();
  const f = useFont(font.small + 1);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [s.chip, selected ? s.chipOn : s.chipOff, pressed && { opacity: 0.85 }]}
      hitSlop={6}
    >
      {selected ? <Icon name="check" size={14} color={palette.white} strokeWidth={3} /> : null}
      <Text style={[f, { color: selected ? palette.white : palette.navy, fontWeight: '700' }]}>{label}</Text>
    </Pressable>
  );
}

/** Progress bar drawn as a ruler: navy track, orange fill. */
export function ProgressBar({
  fraction,
  label,
  tone = 'corgi',
}: {
  fraction: number;
  label: string;
  tone?: 'corgi' | 'chalk' | 'correct';
}) {
  const palette = usePalette();
  const s = useStyles();
  const fill = tone === 'chalk' ? palette.chalk : tone === 'correct' ? palette.correct : palette.corgi;
  return (
    <View
      style={[s.barTrack, tone === 'chalk' && { backgroundColor: 'rgba(255,255,255,0.2)' }]}
      accessible
      accessibilityLabel={label}
    >
      <View
        style={[
          s.barFill,
          { backgroundColor: fill, width: `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%` },
        ]}
      />
    </View>
  );
}

/** Three-star row (topic tiers). */
export function Stars({ count, max = 3, size = 18 }: { count: number; max?: number; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 1 }} accessible accessibilityLabel={`${count} 顆星，滿分 ${max}`}>
      {Array.from({ length: max }, (_, i) => (
        <StarMark key={i} on={i < count} size={size} />
      ))}
    </View>
  );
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

export function Mascot({ size = 72, mood = 'happy' }: { size?: number; mood?: 'happy' | 'sad' | 'think' }) {
  const palette = usePalette();
  const s = useStyles();
  return (
    <View
      style={[
        s.mascotRing,
        { width: size + 8, height: size + 8, borderRadius: (size + 8) / 2 },
        mood === 'sad' && { borderColor: palette.line, opacity: 0.85 },
      ]}
    >
      <Image source={mascot} style={{ width: size, height: size, borderRadius: size / 2 }} />
      {mood === 'think' ? (
        <View style={s.mascotBubble}>
          <Text style={{ color: palette.navy, fontWeight: '900' }}>?</Text>
        </View>
      ) : null}
    </View>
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
    <View style={s.state}>
      {glyph ? <Text style={{ fontSize: 32 }}>{glyph}</Text> : <CorgiArt pose="empty" size={80} />}
      <Text style={s.stateText}>{text}</Text>
      {action ? <Button kind="secondary" compact label={action.label} onPress={action.onPress} /> : null}
    </View>
  );
}

export function ErrorView({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const palette = usePalette();
  const s = useStyles();
  return (
    <View style={[s.state, s.errorBox]} accessibilityLiveRegion="assertive">
      <CorgiArt pose="error" size={80} />
      <Text style={[s.stateText, { color: palette.wrong }]}>{text}</Text>
      {onRetry && <Button label="再試一次" icon="refresh" kind="secondary" compact onPress={onRetry} />}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    boardFrame: {
      backgroundColor: palette.boardDeep,
      borderRadius: radius.lg,
      padding: 4,
      paddingTop: 0,
    },
    bulbs: {
      height: 12,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: space.lg,
    },
    bulb: { width: 5, height: 5, borderRadius: 3, backgroundColor: palette.chalk, opacity: 0.9 },
    board: {
      backgroundColor: palette.board,
      borderRadius: radius.tile,
      padding: space.lg,
      gap: space.sm,
      overflow: 'hidden',
    },
    boardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    boardSub: { color: palette.boardText, opacity: 0.85 },
    chalkText: { color: palette.boardText },
    sheet: {
      backgroundColor: palette.plaster,
      borderRadius: radius.plate,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      overflow: 'hidden',
    },
    marginLine: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 18,
      width: 2,
      backgroundColor: palette.buzzerSoft,
    },
    sheetBody: { paddingVertical: space.lg, paddingRight: space.lg, paddingLeft: 32, gap: space.sm },
    stampOuter: { borderWidth: 3, borderRadius: radius.md, padding: 3, alignSelf: 'center' },
    stampInner: { borderWidth: 1.5, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: 2 },
    sectionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: space.sm,
    },
    sectionTab: { borderLeftWidth: 5, borderLeftColor: palette.corgi, paddingLeft: space.sm },
    overlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(17,26,58,0.94)',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.lg,
    },
    bubbleWrap: { alignItems: 'center', paddingBottom: 14 },
    reaction: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    reactionFace: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: palette.corgi },
    reactionBubble: {
      flexShrink: 1,
      backgroundColor: palette.plaster,
      borderWidth: 2,
      borderRadius: radius.lg,
      borderBottomLeftRadius: radius.sm,
      paddingHorizontal: space.md,
      paddingVertical: space.xs + 2,
    },
    reactionText: { fontFamily: DISPLAY_FONT, fontSize: font.lead },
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
      borderBottomWidth: 4,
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
    overlayHint: { color: palette.white, opacity: 0.85, fontSize: font.small },
    stickerCard: {
      backgroundColor: palette.corgiSoft,
      borderRadius: radius.plate,
      borderWidth: 1.5,
      borderColor: '#EFC59A',
      borderStyle: 'dashed',
      padding: space.md,
      gap: space.xs + 2,
    },
    stickerHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.xs },
    punchHole: {
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: palette.floor,
      borderWidth: 1,
      borderColor: '#EFC59A',
    },
    stickerSummary: { color: palette.corgiDeep, fontWeight: '700' },
    stickerRow: { flexDirection: 'row', gap: 3 },
    stickerCell: {
      flex: 1,
      aspectRatio: 1,
      borderRadius: 99,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stickerOn: { backgroundColor: palette.plaster, borderColor: palette.chalkDeep },
    stickerOff: { backgroundColor: 'rgba(255,255,255,0.55)', borderColor: '#EFC59A', borderStyle: 'dashed' },
    stickerCellEmpty: { flex: 1, aspectRatio: 1 },
    muted: { color: palette.inkSoft },
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: radius.pill,
      paddingLeft: 6,
      paddingRight: space.md,
      paddingVertical: 4,
      minHeight: 34,
    },
    pillPaper: { backgroundColor: palette.plaster, borderWidth: 1.5, borderColor: palette.line },
    pillChalk: { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.22)' },
    pillValue: { fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'] },
    lives: { flexDirection: 'row', gap: 2 },
    dots: { flexDirection: 'row', gap: 5, flexWrap: 'wrap' },
    dot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      borderWidth: 2,
      borderColor: palette.line,
      backgroundColor: palette.plaster,
    },
    dotDone: { backgroundColor: palette.navyFill, borderColor: palette.navy },
    dotNow: { borderColor: palette.buzzer, borderWidth: 3, transform: [{ scale: 1.25 }] },
    badge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: space.sm + 2,
      paddingVertical: 3,
      borderRadius: radius.pill,
      alignSelf: 'flex-start',
    },
    badgeText: { fontWeight: '900', fontSize: font.small },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: space.md,
      minHeight: 38,
      borderRadius: radius.pill,
      borderWidth: 1.5,
    },
    chipOn: { backgroundColor: palette.navyFill, borderColor: palette.navy },
    chipOff: { backgroundColor: palette.plaster, borderColor: palette.line },
    barTrack: {
      height: 10,
      borderRadius: 5,
      backgroundColor: 'rgba(19,34,69,0.14)',
      overflow: 'hidden',
    },
    barFill: { height: '100%', borderRadius: 5 },
    state: { alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
    stateText: { color: palette.inkSoft, fontSize: font.body, textAlign: 'center', lineHeight: 23 },
    errorBox: {
      borderRadius: radius.tile,
      backgroundColor: palette.wrongSoft,
    },
    skeleton: { height: 18, borderRadius: 9, backgroundColor: 'rgba(19,34,69,0.08)' },
    mascotRing: {
      borderWidth: 3,
      borderColor: palette.corgi,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.corgiSoft,
    },
    mascotBubble: {
      position: 'absolute',
      top: -4,
      right: -6,
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: palette.chalk,
      borderWidth: 2,
      borderColor: palette.navy,
      alignItems: 'center',
      justifyContent: 'center',
    },
  }),
);
