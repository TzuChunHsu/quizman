/**
 * Campus component kit (plan §05, §19.5; docs/UI_DESIGN.md): chalkboard header, exam sheet, red-pen stamp,
 * 開考 overlay, 榮譽集點卡, resource pills, lives/progress/Fever/multiplier badges and load/empty/error states.
 * Presentation only: every number shown comes from the server.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { stickerCardSummary, stickerGrid } from '../lib/campus.logic';
import { useSession } from '../state/session';
import { useFont } from '../state/text-scale';
import { colors, font, radius, space, touch } from '../theme';
import { Button } from './ui';

// ---------------------------------------------------------------- surfaces

/** Green chalkboard with a wooden frame. Used for screen heroes and match scoreboards. */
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
  const fTitle = useFont(font.title + 2);
  const fSub = useFont(font.small + 1);
  return (
    <View style={s.boardFrame}>
      <View style={s.board}>
        {(title || right) && (
          <View style={s.boardHead}>
            {title ? (
              <Text style={[s.boardTitle, fTitle]} accessibilityRole="header">
                {title}
              </Text>
            ) : (
              <View />
            )}
            {right}
          </View>
        )}
        {subtitle ? <Text style={[s.boardSub, fSub]}>{subtitle}</Text> : null}
        {children}
        <View style={s.chalkTray} />
      </View>
    </View>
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
  const f = useFont(size);
  return <Text style={[s.chalkText, f, yellow && { color: colors.chalkYellow }]}>{children}</Text>;
}

/** Exam sheet: cream paper, faint ruled lines and a red margin line. */
export function PaperSheet({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return (
    <View style={[s.sheet, style]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {Array.from({ length: 40 }, (_, i) => (
          <View key={i} style={[s.ruled, { top: 36 + i * 28 }]} />
        ))}
        <View style={s.marginLine} />
      </View>
      <View style={s.sheetBody}>{children}</View>
    </View>
  );
}

/** Rotated red-ink stamp with a double border. Text is always present (colour is not the only signal). */
export function RedStamp({
  text,
  color = colors.red,
  size = font.title,
  rotate = -8,
}: {
  text: string;
  color?: string;
  size?: number;
  rotate?: number;
}) {
  const f = useFont(size);
  return (
    <View
      style={[s.stampOuter, { borderColor: color, transform: [{ rotate: `${rotate}deg` }] }]}
      accessibilityLabel={text}
    >
      <View style={[s.stampInner, { borderColor: color }]}>
        <Text style={[s.stampText, f, { color }]}>{text}</Text>
      </View>
    </View>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const f = useFont(font.body + 1);
  return (
    <View style={s.sectionRow}>
      <Text style={[s.section, f]} accessibilityRole="header">
        {children}
      </Text>
      {right}
    </View>
  );
}

// ---------------------------------------------------------------- 開考 overlay

/**
 * 「開考！」 stamp shown once when a run opens its first question (§19.5). Tap anywhere to skip; auto-dismisses.
 * Never delays the server deadline: it is drawn over the screen while the first question is still closed.
 */
export function ExamStartOverlay({ visible, onDone }: { visible: boolean; onDone: () => void }) {
  const scale = useRef(new Animated.Value(1.6)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  // in-app 減少動態效果 or the system setting: the stamp appears without motion (still tap-to-skip)
  const appReduce = useSession((x) => !!x.settings.reduceMotion);
  // latest callback without restarting the animation; fire at most once per showing (tap and timer can race)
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
        AccessibilityInfo.announceForAccessibility?.('開考');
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
      accessibilityLabel="開考！點一下略過"
      accessibilityViewIsModal
    >
      <Animated.View style={{ transform: [{ scale }], opacity }}>
        <RedStamp text="開考！" size={font.hero + 10} rotate={-12} />
      </Animated.View>
      <Text style={s.overlayHint}>點一下略過</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------- 榮譽集點卡

/**
 * Honour sticker card: one cell per 10 好寶寶貼紙 earned from milestones today, `perRow` cells per row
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
  const g = stickerGrid(stickers, capStickers, perRow);
  const fSmall = useFont(font.small);
  return (
    <View
      style={s.stickerCard}
      accessible
      accessibilityLabel={`榮譽集點卡：${stickerCardSummary(stickers, capStickers, milestones, capMilestones)}（${coinName}）`}
    >
      <View style={s.sectionRow}>
        <Text style={[s.stickerTitle, fSmall]}>⭐ 榮譽集點卡（今日）</Text>
        <Text style={[s.muted, fSmall]}>{stickerCardSummary(stickers, capStickers, milestones, capMilestones)}</Text>
      </View>
      {Array.from({ length: g.rows }, (_, r) => (
        <View key={r} style={s.stickerRow}>
          {Array.from({ length: g.perRow }, (_, c) => {
            const i = r * g.perRow + c;
            if (i >= g.total) return <View key={c} style={s.stickerCellEmpty} />;
            const on = i < g.filled;
            return (
              <View
                key={c}
                style={[
                  s.stickerCell,
                  on
                    ? { backgroundColor: colors.sticker[i % colors.sticker.length], borderColor: colors.gold }
                    : { backgroundColor: colors.white, borderColor: colors.rule, borderStyle: 'dashed' },
                ]}
              >
                {on ? <Text style={s.stickerGlyph}>★</Text> : null}
              </View>
            );
          })}
        </View>
      ))}
      <Text style={[s.muted, fSmall]}>每格代表 10 {coinName}；只顯示已入帳的固定獎勵，台灣時間午夜重置。</Text>
    </View>
  );
}

// ---------------------------------------------------------------- pills & badges

export function Pill({
  glyph,
  label,
  value,
  onPress,
  tone = 'paper',
}: {
  glyph: string;
  label: string;
  value: string;
  onPress?: () => void;
  tone?: 'paper' | 'chalk';
}) {
  const f = useFont(font.small + 1);
  const content = (
    <>
      <Text style={[f, { color: tone === 'chalk' ? colors.chalkText : colors.ink }]}>
        {glyph} <Text style={{ fontWeight: '800' }}>{value}</Text>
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
  return (
    <Text accessibilityLabel={`生命 ${lives}/${cap}`} style={{ fontSize: font.body }}>
      {'❤️'.repeat(Math.max(0, lives))}
      {'🤍'.repeat(Math.max(0, cap - lives))}
    </Text>
  );
}

/** Question progress: ◉ answered, ◎ current, ○ upcoming (shape, not only colour). */
export function ProgressDots({ total, current }: { total: number; current: number }) {
  return (
    <View style={s.dots} accessible accessibilityLabel={`第 ${current + 1} 題，共 ${total} 題`}>
      {Array.from({ length: total }, (_, i) => (
        <View
          key={i}
          style={[
            s.dot,
            i < current && { backgroundColor: colors.ink, borderColor: colors.ink },
            i === current && { borderColor: colors.red, borderWidth: 3 },
          ]}
        />
      ))}
    </View>
  );
}

export function FeverBadge({ level, streak }: { level: 0 | 1 | 2; streak: number }) {
  if (level === 0) return null;
  return (
    <View
      style={[s.badge, { backgroundColor: level === 2 ? colors.red : colors.gold }]}
      accessibilityLiveRegion="polite"
    >
      <Text style={s.badgeText}>{level === 2 ? `🔥 FEVER MAX · ${streak} 連對` : `🔥 FEVER · ${streak} 連對`}</Text>
    </View>
  );
}

export function MultiplierBadge({ label }: { label: string | null }) {
  if (!label) return null;
  return (
    <View style={[s.badge, { backgroundColor: colors.chalk }]} accessibilityLabel={`本題分數 ${label}`}>
      <Text style={[s.badgeText, { color: colors.chalkYellow }]}>決勝題 {label}</Text>
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={[s.chip, selected ? s.chipOn : s.chipOff]}
      hitSlop={6}
    >
      <Text style={{ color: selected ? colors.white : colors.ink, fontWeight: '700' }}>
        {selected ? '✓ ' : ''}
        {label}
      </Text>
    </Pressable>
  );
}

export function ProgressBar({ fraction, label }: { fraction: number; label: string }) {
  return (
    <View style={s.barTrack} accessible accessibilityLabel={label}>
      <View style={[s.barFill, { width: `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%` }]} />
    </View>
  );
}

// ---------------------------------------------------------------- states

export function LoadingView({ text = '載入中…' }: { text?: string }) {
  return (
    <View style={s.state} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.ink} />
      <Text style={s.muted}>{text}</Text>
    </View>
  );
}

export function EmptyView({ text, glyph = '📄' }: { text: string; glyph?: string }) {
  return (
    <View style={s.state}>
      <Text style={{ fontSize: 32 }}>{glyph}</Text>
      <Text style={s.muted}>{text}</Text>
    </View>
  );
}

export function ErrorView({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <View style={[s.state, s.errorBox]} accessibilityLiveRegion="assertive">
      <Text style={{ color: colors.red, fontWeight: '700', textAlign: 'center' }}>✕ {text}</Text>
      {onRetry && <Button label="重試" kind="secondary" onPress={onRetry} />}
    </View>
  );
}

const s = StyleSheet.create({
  boardFrame: { backgroundColor: colors.wood, borderRadius: radius.lg, padding: 6 },
  board: {
    backgroundColor: colors.chalk,
    borderRadius: radius.md,
    padding: space.lg,
    gap: space.sm,
    overflow: 'hidden',
  },
  boardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  boardTitle: { color: colors.chalkText, fontWeight: '800', letterSpacing: 1 },
  boardSub: { color: colors.chalkText, opacity: 0.85 },
  chalkText: { color: colors.chalkText },
  chalkTray: { height: 4, backgroundColor: colors.chalkDeep, borderRadius: 2, marginTop: space.xs, opacity: 0.6 },
  sheet: {
    backgroundColor: colors.paper,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.rule,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  ruled: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: colors.line },
  marginLine: { position: 'absolute', top: 0, bottom: 0, left: 28, width: 2, backgroundColor: colors.margin },
  sheetBody: { paddingVertical: space.lg, paddingRight: space.lg, paddingLeft: 40, gap: space.sm },
  stampOuter: { borderWidth: 3, borderRadius: radius.md, padding: 2, alignSelf: 'center' },
  stampInner: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: 2 },
  stampText: { fontWeight: '900', letterSpacing: 2 },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  section: {
    fontWeight: '800',
    color: colors.ink,
    borderBottomWidth: 3,
    borderBottomColor: colors.red,
    paddingBottom: 2,
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(251,248,241,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    zIndex: 10,
  },
  overlayHint: { color: colors.inkMuted, fontSize: font.small },
  stickerCard: {
    backgroundColor: colors.goldSoft,
    borderRadius: radius.lg,
    borderWidth: 2,
    borderColor: colors.gold,
    padding: space.md,
    gap: 6,
  },
  stickerTitle: { fontWeight: '800', color: colors.ink },
  stickerRow: { flexDirection: 'row', gap: 4 },
  stickerCell: {
    flex: 1,
    aspectRatio: 1,
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stickerCellEmpty: { flex: 1, aspectRatio: 1 },
  stickerGlyph: { color: colors.white, fontWeight: '900', fontSize: 12 },
  muted: { color: colors.inkMuted, fontSize: font.small },
  pill: {
    minHeight: 36,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    justifyContent: 'center',
    borderWidth: 1,
  },
  pillPaper: { backgroundColor: colors.white, borderColor: colors.rule },
  pillChalk: { backgroundColor: colors.chalkDeep, borderColor: 'rgba(244,241,232,0.3)' },
  dots: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    backgroundColor: colors.white,
  },
  badge: { borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 4, alignSelf: 'flex-start' },
  badgeText: { color: colors.white, fontWeight: '800', fontSize: font.small },
  chip: {
    minHeight: 36,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    justifyContent: 'center',
    borderWidth: 2,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipOff: { backgroundColor: colors.white, borderColor: colors.rule },
  barTrack: { height: 8, borderRadius: 4, backgroundColor: 'rgba(244,241,232,0.25)', overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4, backgroundColor: colors.chalkYellow },
  state: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.xl,
    minHeight: touch * 2,
  },
  errorBox: {
    borderWidth: 2,
    borderColor: colors.red,
    borderRadius: radius.md,
    backgroundColor: colors.redSoft,
    padding: space.lg,
  },
});
