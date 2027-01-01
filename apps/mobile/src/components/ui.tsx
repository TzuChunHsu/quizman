/**
 * Base primitives of the QuizMan design system (docs/DESIGN_SYSTEM.md). Screens compose these and the game kit in
 * ./game.tsx; they never set colours or radii of their own beyond layout.
 */
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import { useAppTabsOwnBottomInset } from './app-navigation-shell';
import { ArenaStage, LeanFace, TONE } from './block';
import { useFont } from '../state/text-scale';
import { contentColumn, DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../theme';
import { tapFeedback } from '../lib/tap';
import { Icon } from './icons';

/** The arena behind a page. Equipped scenes replace this layer. */
export function Floor({
  children,
  style,
  stage = true,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  stage?: boolean;
}) {
  const palette = usePalette();
  return (
    <View style={[{ flex: 1, backgroundColor: palette.floor }, style]}>
      {stage && <ArenaStage />}
      {children}
    </View>
  );
}

/**
 * Page container. Safe-area edges default to the bottom only, because stack screens have a header. Tab screens pass
 * `edges={[]}` (header and tab bar own the insets); headerless screens pass top and bottom. `footer` stays pinned
 * above the bottom inset (the primary action of a flow, as in the Code Studio games).
 */
export function Screen({
  children,
  scroll = true,
  edges = ['bottom'],
  footer,
  padded = true,
  bleed = false,
  backdrop,
  onClose,
  title,
  overlay,
}: {
  children: ReactNode;
  /** a moment that covers the whole page, wider than its content column */
  overlay?: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  footer?: ReactNode;
  padded?: boolean;
  /** a question page: it draws to the edges itself, under the status bar too */
  bleed?: boolean;
  /** a decorative layer behind the content (an equipped background, operations-ready §5) */
  backdrop?: ReactNode;
  /** full-screen game pages have no header, only a floating ✕ over their own art */
  onClose?: () => void;
  /** a page that scrolls keeps its name and the ✕ on a bar of their own, or they would lie on what passes under them */
  title?: string;
}) {
  const styles = useStyles();
  const pad = bleed ? null : padded ? styles.content : styles.contentFlush;
  const tabsOwnBottom = useAppTabsOwnBottomInset();
  const top = useSafeAreaInsets().top;
  const own: Edge[] = onClose && !title && !edges.includes('top') ? ['top', ...edges] : edges;
  return (
    <Floor stage={!backdrop}>
      {backdrop}
      {title ? <PageHeader title={title} onClose={onClose} /> : null}
      {/* Android draws edge to edge, so the window does not get smaller for the keyboard there either */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={scroll ? 'padding' : undefined}>
        <SafeAreaView style={{ flex: 1 }} edges={tabsOwnBottom ? own.filter((edge) => edge !== 'bottom') : own}>
          {scroll ? (
            <ScrollView
              contentContainerStyle={[pad, contentColumn, { flexGrow: 1 }]}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
          ) : (
            // a list of its own runs down to the edge of the page
            <View style={[pad, { paddingBottom: 0 }, contentColumn, { flex: 1 }]}>{children}</View>
          )}
          {footer ? <View style={[styles.footer, contentColumn]}>{footer}</View> : null}
        </SafeAreaView>
      </KeyboardAvoidingView>
      {onClose && !title ? <CloseButton onPress={onClose} style={[styles.floatClose, { top: top + 8 }]} /> : null}
      {overlay}
    </Floor>
  );
}

/** Display-face text (brand, headings, big numbers). */
export function Display({
  children,
  size = font.display,
  color: inputcolor,
  style,
  header,
  numberOfLines,
}: {
  children: ReactNode;
  size?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
  header?: boolean;
  numberOfLines?: number;
}) {
  const palette = usePalette();
  const color = inputcolor === undefined ? palette.ink : inputcolor;
  const f = useFont(size, Math.round(size * 1.22));
  return (
    <Text
      style={[{ fontFamily: DISPLAY_FONT, color }, f, style]}
      accessibilityRole={header ? 'header' : undefined}
      numberOfLines={numberOfLines}
    >
      {children}
    </Text>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <Display size={font.title} header>
      {children}
    </Display>
  );
}

export function Body({
  children,
  muted,
  style,
  small,
}: {
  children: ReactNode;
  muted?: boolean;
  style?: StyleProp<TextStyle>;
  small?: boolean;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const f = useFont(small ? font.small : font.body, small ? 19 : 24);
  return <Text style={[styles.body, f, muted && { color: palette.inkSoft }, style]}>{children}</Text>;
}

export type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'danger';

const KEY_TONE = { primary: 'gold', secondary: 'blue', quiet: 'deep', danger: 'red' } as const;

/**
 * The game key: one thick leaning piece on a solid edge, and pressing pushes it down with a tap sound and a tick of
 * haptics. `primary` is gold and appears once per screen; `secondary` is blue; `quiet` is dark for leaving and
 * skipping; `danger` is red for destructive choices. No icons: the label and the optional cost say everything.
 */
export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
  busy,
  accessibilityHint,
  detail,
  compact,
  hero,
  style,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  busy?: boolean;
  accessibilityHint?: string;
  /** a short cost or status beside the label (e.g. the resource the action spends) */
  detail?: ReactNode;
  compact?: boolean;
  /** the one oversized key a screen exists for */
  hero?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const small = compact || kind === 'quiet';
  const f = useFont(hero ? 29 : small ? 17 : 20);
  const off = !!disabled || !!busy;
  const tone = KEY_TONE[kind];
  const depth = hero ? 8 : small ? 5 : 6;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: !!busy }}
      accessibilityHint={accessibilityHint}
      accessibilityLabel={label}
      onPressIn={() => {
        if (!off) tapFeedback();
      }}
      onPress={onPress}
      disabled={off}
      hitSlop={small ? 4 : 0}
      style={[
        styles.key,
        { minHeight: (hero ? 70 : small ? 40 : 52) + depth, paddingBottom: depth, paddingHorizontal: small ? 16 : 20 },
        disabled && { opacity: 0.45 },
        style,
      ]}
    >
      {({ pressed }) => (
        <>
          <LeanFace tone={tone} pressed={pressed && !off} depth={depth} round={hero ? 11 : 9} />
          <View style={[styles.keyRow, pressed && !off && { transform: [{ translateY: depth - 2 }] }]}>
            {/* the label keeps its place under the spinner, so a key never changes size while it works */}
            <Text style={[styles.keyText, f, { color: TONE[tone].text }, busy && { opacity: 0 }]} numberOfLines={2}>
              {label}
            </Text>
            {detail ? <View style={[styles.detail, busy && { opacity: 0 }]}>{detail}</View> : null}
            {busy ? <ActivityIndicator color={TONE[tone].text} style={StyleSheet.absoluteFill} /> : null}
          </View>
        </>
      )}
    </Pressable>
  );
}

/** The ✕ that leaves a full-screen game page. */
export function CloseButton({
  onPress,
  label = '離開',
  style,
}: {
  onPress: () => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={[styles.close, style]}
    >
      {({ pressed }) => (
        <>
          <LeanFace tone="blue" depth={4} pressed={pressed} />
          <Icon name="close" size={19} color="#FFFFFF" />
        </>
      )}
    </Pressable>
  );
}

/** Title row of a page: the name at the left, ✕ at the right. It replaces the platform navigation bar. */
export function PageHeader({ title, onClose, corner }: { title: string; onClose?: () => void; corner?: ReactNode }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.pageHeader, { paddingTop: insets.top + 8 }]}>
      <Display size={font.display - 2} header numberOfLines={1} style={{ flex: 1 }}>
        {title}
      </Display>
      {corner}
      {onClose ? <CloseButton onPress={onClose} label="返回" /> : null}
    </View>
  );
}

/**
 * Inline notice. `error` explains what happened and what to do; it never shows a raw server message
 * (errors are mapped to zh-TW in lib/errors.logic.ts).
 */
export function Banner({
  text,
  kind = 'info',
  action,
}: {
  text: string;
  kind?: 'info' | 'error' | 'success' | 'warn';
  action?: { label: string; onPress: () => void };
}) {
  const palette = usePalette();
  const styles = useStyles();
  const map = {
    info: { bg: palette.navySoft, fg: palette.navy },
    error: { bg: palette.wrongSoft, fg: palette.wrong },
    success: { bg: palette.correctSoft, fg: palette.correct },
    warn: { bg: palette.goldSoft, fg: palette.chalkDeep },
  }[kind];
  const f = useFont(font.body - 1, 22);
  return (
    <View style={[styles.banner, { backgroundColor: map.bg }]} accessibilityLiveRegion="polite">
      <Text style={[{ color: map.fg, flex: 1, fontFamily: DISPLAY_FONT }, f]}>{text}</Text>
      {action ? <Button label={action.label} kind="secondary" compact onPress={action.onPress} /> : null}
    </View>
  );
}

type OperationNotice = { kind: 'info' | 'error' | 'success' | 'warn'; text: string };

/** An operation response expires without moving the home layout or dismissing a real action prompt. */
export function TransientNotice({ notice, floating = false }: { notice: OperationNotice | null; floating?: boolean }) {
  const [dismissed, setDismissed] = useState<OperationNotice | null>(null);
  const top = useSafeAreaInsets().top;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setDismissed(notice), notice.kind === 'error' ? 6500 : 3300);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice || notice === dismissed) return null;
  const tone = notice.kind === 'error' ? 'red' : notice.kind === 'success' ? 'green' : 'blue';
  return (
    <View pointerEvents="box-none" style={floating ? [noticeStyles.overlay, { top: top + 8 }] : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="點一下關閉通知"
        accessibilityLiveRegion="polite"
        onPress={() => setDismissed(notice)}
        style={noticeStyles.outer}
      >
        <LeanFace tone={tone} depth={5} />
        <Text style={[noticeStyles.copy, { color: TONE[tone].text }]}>{notice.text}</Text>
      </Pressable>
    </View>
  );
}

const noticeStyles = StyleSheet.create({
  overlay: { position: 'absolute', left: 12, right: 12, zIndex: 100, elevation: 6, maxWidth: 560, alignSelf: 'center' },
  outer: { minHeight: 53, paddingBottom: 5, paddingHorizontal: 20, justifyContent: 'center' },
  copy: { paddingVertical: 9, fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22, textAlign: 'center' },
});

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
    contentFlush: { gap: space.md, paddingBottom: space.xxl },
    footer: {
      paddingHorizontal: space.lg,
      paddingTop: space.sm,
      paddingBottom: space.sm,
      gap: space.sm,
    },
    body: { fontFamily: DISPLAY_FONT, fontSize: font.body, color: palette.ink, lineHeight: 24 },
    key: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
    keyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 3 },
    keyText: { fontFamily: DISPLAY_FONT, textAlign: 'center', flexShrink: 1 },
    close: { width: 48, height: 44, paddingBottom: 4, alignItems: 'center', justifyContent: 'center' },
    floatClose: { position: 'absolute', right: 12, zIndex: 50 },
    pageHeader: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingBottom: 8,
      backgroundColor: palette.floor,
    },
    detail: { flexDirection: 'row', alignItems: 'center', gap: 3 },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
  }),
);
