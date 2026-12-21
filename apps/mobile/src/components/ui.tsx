/**
 * Base primitives of the QuizMan design system (docs/DESIGN_SYSTEM.md). Screens compose these and the game kit in
 * ./game.tsx; they never set colours or radii of their own beyond layout.
 */
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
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
import { Image } from 'expo-image';
import { stageChrome as broadcast } from '../lib/stage-chrome';
import { ARENA_MAIN } from '../lib/battle-art';
import { useFont } from '../state/text-scale';
import { contentColumn, DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../theme';
import { tapFeedback } from '../lib/tap';
import { Icon } from './icons';

/** Low-contrast set behind the shared chrome. Equipped scenes replace this layer. */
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
      {stage && (
        <Image
          source={ARENA_MAIN}
          pointerEvents="none"
          accessible={false}
          contentFit="cover"
          style={[StyleSheet.absoluteFill, { opacity: 0.13 }]}
        />
      )}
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
  compactStage = false,
  backdrop,
  onClose,
}: {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  footer?: ReactNode;
  padded?: boolean;
  compactStage?: boolean;
  /** a decorative layer behind the content (an equipped background, operations-ready §5) */
  backdrop?: ReactNode;
  /** full-screen game pages have no header, only a floating ✕ over their own art */
  onClose?: () => void;
}) {
  const styles = useStyles();
  const pad = compactStage ? styles.compactStage : padded ? styles.content : styles.contentFlush;
  const tabsOwnBottom = useAppTabsOwnBottomInset();
  const top = useSafeAreaInsets().top;
  const own: Edge[] = onClose && !edges.includes('top') ? ['top', ...edges] : edges;
  return (
    <Floor stage={!backdrop}>
      {backdrop}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' && scroll ? 'padding' : undefined}>
        <SafeAreaView style={{ flex: 1 }} edges={tabsOwnBottom ? own.filter((edge) => edge !== 'bottom') : own}>
          {scroll ? (
            <ScrollView
              contentContainerStyle={[pad, contentColumn, { flexGrow: 1 }]}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
          ) : (
            <View style={[pad, contentColumn, { flex: 1 }]}>{children}</View>
          )}
          {footer ? <View style={[styles.footer, contentColumn]}>{footer}</View> : null}
        </SafeAreaView>
      </KeyboardAvoidingView>
      {onClose ? <CloseButton onPress={onClose} style={[styles.floatClose, { top: top + 8 }]} /> : null}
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

/** Tabular numbers for scores, timers and balances so digits do not jump while they change. */
export function Num({
  children,
  size = font.body,
  color: inputcolor,
  style,
}: {
  children: ReactNode;
  size?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
}) {
  const palette = usePalette();
  const color = inputcolor === undefined ? palette.ink : inputcolor;
  const f = useFont(size);
  return <Text style={[{ fontFamily: DISPLAY_FONT, color, fontVariant: ['tabular-nums'] }, f, style]}>{children}</Text>;
}

export type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'danger';

/** Key colours: face, its lit upper half, the lip under it, and the label. */
const KEYS = {
  primary: { face: '#FFB31F', light: '#FFD04F', lip: '#A95A06', edge: '#FFE9A3', text: '#4A2300' },
  secondary: { face: '#2C62C9', light: '#3E7BE6', lip: '#173A80', edge: '#86B0FF', text: '#FFFFFF' },
  quiet: { face: '#2A3B57', light: '#334867', lip: '#16233A', edge: '#506A92', text: '#E6EDF8' },
  danger: { face: '#C9321F', light: '#DE4A34', lip: '#741506', edge: '#FF9A86', text: '#FFFFFF' },
} as const;

/**
 * The game key. Every button is one moulded piece: a two-tone face on a thick lip, and pressing pushes the face down
 * into the lip with a tap sound and a tick of haptics. `primary` is gold and appears once per screen; `secondary`
 * is blue; `quiet` is slate for leaving and skipping; `danger` is red for destructive choices. No icons: the label
 * and the optional cost at the right edge say everything.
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
  /** a short cost or status shown at the right edge (e.g. the resource the action spends) */
  detail?: ReactNode;
  compact?: boolean;
  /** the one oversized key a screen exists for */
  hero?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const small = compact || kind === 'quiet';
  const f = useFont(hero ? font.display - 2 : small ? font.body : font.lead + 1);
  const off = !!disabled || !!busy;
  const key = KEYS[kind];
  const height = hero ? 68 : small ? 42 : 54;
  const depth = hero ? 7 : small ? 4 : 6;
  const round = hero ? 22 : small ? 14 : 18;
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
        styles.keyLip,
        { borderRadius: round, backgroundColor: key.lip, paddingBottom: depth },
        disabled && { opacity: 0.42 },
        style,
      ]}
    >
      {({ pressed }) => (
        <View
          style={[
            styles.keyFace,
            {
              minHeight: height,
              borderRadius: round,
              backgroundColor: key.face,
              borderColor: key.edge,
              paddingHorizontal: small ? space.md : space.lg,
              transform: [{ translateY: pressed && !off ? depth - 1 : 0 }],
            },
          ]}
        >
          <View
            pointerEvents="none"
            style={[styles.keyLight, { backgroundColor: key.light, borderRadius: round - 4 }]}
          />
          {busy ? (
            <ActivityIndicator color={key.text} />
          ) : (
            <>
              <Text style={[styles.keyText, f, { color: key.text }]} numberOfLines={2}>
                {label}
              </Text>
              {detail ? <View style={styles.detail}>{detail}</View> : null}
            </>
          )}
        </View>
      )}
    </Pressable>
  );
}

/** The small round ✕ that leaves a full-screen game page. */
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
      onPress={() => {
        tapFeedback();
        onPress();
      }}
      style={({ pressed }) => [styles.close, pressed && { transform: [{ translateY: 2 }], opacity: 0.85 }, style]}
    >
      <Icon name="close" size={17} color="#FFFFFF" />
    </Pressable>
  );
}

/** Title row of a page: the name at the left, ✕ at the right. It replaces the platform navigation bar. */
export function PageHeader({ title, onClose, corner }: { title: string; onClose?: () => void; corner?: ReactNode }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.pageHeader, { paddingTop: insets.top + 6 }]}>
      <Display size={font.title} header numberOfLines={1} style={{ flex: 1 }}>
        {title}
      </Display>
      {corner}
      {onClose ? <CloseButton onPress={onClose} label="返回" /> : null}
    </View>
  );
}

export type CardTone = 'plaster' | 'wainscot' | 'navy' | 'board';

/**
 * A panel on the wall. Tones carry meaning: `plaster` for reading content, `wainscot` for secondary or grouped
 * controls, `navy` for identity (the player's own things), `board` for game content. A solid lip replaces blurred
 * shadows so panels read as printed objects.
 */
export function Card({
  children,
  style,
  onPress,
  label,
  tone = 'plaster',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  label?: string;
  tone?: CardTone;
}) {
  const styles = useStyles();
  const toneStyle = useTones()[tone];
  if (onPress)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => [styles.card, toneStyle, style, pressed && styles.cardPressed]}
      >
        {children}
      </Pressable>
    );
  return <View style={[styles.card, toneStyle, style]}>{children}</View>;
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
  const f = useFont(font.body - 1, 21);
  return (
    <View style={[styles.banner, { backgroundColor: map.bg }]} accessibilityLiveRegion="polite">
      <Text style={[{ color: map.fg, flex: 1, fontWeight: '600' }, f]}>{text}</Text>
      {action ? (
        <Text accessibilityRole="button" onPress={action.onPress} style={[styles.bannerAction, { color: map.fg }]}>
          {action.label}
        </Text>
      ) : null}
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
  return (
    <View pointerEvents="box-none" style={floating ? [noticeStyles.overlay, { top: top + 8 }] : undefined}>
      <View style={noticeStyles.outer} accessibilityLiveRegion="polite">
        <View style={[noticeStyles.mark, notice.kind === 'error' && { backgroundColor: '#DB9B8C' }]} />
        <Text style={noticeStyles.copy}>{notice.text}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="關閉通知"
          onPress={() => setDismissed(notice)}
          style={noticeStyles.dismiss}
        >
          <Text style={noticeStyles.dismissText}>關閉</Text>
        </Pressable>
      </View>
    </View>
  );
}

const noticeStyles = StyleSheet.create({
  overlay: { position: 'absolute', left: 12, right: 12, zIndex: 100, elevation: 6, maxWidth: 560, alignSelf: 'center' },
  outer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#253346',
    borderColor: '#667281',
    borderWidth: 1,
    borderRadius: 10,
    minHeight: 48,
    paddingLeft: 10,
    gap: 8,
  },
  mark: { width: 3, height: 22, borderRadius: 2, backgroundColor: '#CBB789' },
  copy: { flex: 1, paddingVertical: 7, color: '#F8F0E3', fontSize: 14, lineHeight: 20, fontWeight: '600' },
  dismiss: { justifyContent: 'center', minWidth: 46, minHeight: 44, paddingHorizontal: 8 },
  dismissText: { color: '#E2C68D', fontSize: 13, fontWeight: '700' },
});

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space.sm }, style]}>{children}</View>;
}

/** Red-pen grading stamp; text always accompanies the colour. */
export function Stamp({ ok, label }: { ok: boolean; label?: string }) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <View
      style={[styles.stamp, { borderColor: ok ? palette.correct : palette.wrong }]}
      accessibilityLabel={label ?? (ok ? '答對' : '答錯')}
    >
      <Display size={font.title} color={ok ? palette.correct : palette.wrong}>
        {ok ? '◯ 答對了' : '✕ 答錯了'}
      </Display>
    </View>
  );
}

const useTones = makeThemedStyles(
  (palette): Record<CardTone, ViewStyle> => ({
    plaster: { backgroundColor: palette.plaster, borderColor: palette.line },
    wainscot: { backgroundColor: palette.wainscot, borderColor: palette.line },
    navy: { backgroundColor: palette.navyFill, borderColor: palette.navyDeep },
    board: { backgroundColor: palette.board, borderColor: palette.boardDeep },
  }),
);

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    compactStage: { paddingHorizontal: 12, paddingVertical: 6, gap: 6 },
    content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
    contentFlush: { gap: space.md, paddingBottom: space.xxl },
    footer: {
      paddingHorizontal: space.lg,
      paddingTop: space.sm,
      paddingBottom: space.sm,
      gap: space.sm,
    },
    body: { fontSize: font.body, color: palette.ink, lineHeight: 24 },
    keyLip: { alignSelf: 'stretch' },
    keyFace: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.sm,
      borderWidth: 1.5,
      paddingVertical: 4,
      overflow: 'hidden',
    },
    keyLight: { position: 'absolute', left: 3, right: 3, top: 3, height: '46%' },
    keyText: { fontFamily: DISPLAY_FONT, textAlign: 'center', flexShrink: 1 },
    close: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#22324C',
      borderWidth: 1.5,
      borderColor: '#5C7499',
      borderBottomWidth: 4,
      borderBottomColor: '#0D1729',
    },
    floatClose: { position: 'absolute', right: 12, zIndex: 50 },
    pageHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingBottom: 6,
      backgroundColor: broadcast.shell,
    },
    detail: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4 },
    card: {
      shadowColor: '#071A32',
      shadowOpacity: 0.13,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 4 },
      elevation: 3,
      borderRadius: radius.tile,
      padding: space.lg,
      borderWidth: 1,
      borderBottomWidth: 1 + lip.sm,
      gap: space.sm,
    },
    cardPressed: { transform: [{ translateY: 1 }], opacity: 0.94 },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm + 2,
    },
    bannerAction: { fontWeight: '800', textDecorationLine: 'underline', padding: space.xs },
    stamp: {
      borderWidth: 3,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.xs,
      alignSelf: 'center',
      transform: [{ rotate: '-6deg' }],
    },
  }),
);
