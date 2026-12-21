/**
 * Base primitives of the QuizMan design system (docs/DESIGN_SYSTEM.md). Screens compose these and the game kit in
 * ./game.tsx; they never set colours or radii of their own beyond layout.
 */
import { type ReactNode } from 'react';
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
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { ARENA_MAIN } from '../lib/battle-art';
import { useFont } from '../state/text-scale';
import {
  contentColumn,
  DISPLAY_FONT,
  font,
  lip,
  usePalette,
  useScheme,
  makeThemedStyles,
  radius,
  space,
  touch,
} from '../theme';
import { Icon, type IconName } from './icons';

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
  const dark = useScheme() === 'dark';
  return (
    <View style={[{ flex: 1, backgroundColor: palette.floor }, style]}>
      {stage && (
        <>
          <Image
            source={ARENA_MAIN}
            pointerEvents="none"
            accessible={false}
            contentFit="cover"
            style={[StyleSheet.absoluteFill, { opacity: dark ? 0.9 : 0.13 }]}
          />
          {dark ? (
            // the arena stays visible as a lit stage; the wash keeps text on panels readable
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(7,14,34,0.5)' }]} />
          ) : null}
        </>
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
}: {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  footer?: ReactNode;
  padded?: boolean;
  compactStage?: boolean;
  /** a decorative layer behind the content (an equipped background, operations-ready §5) */
  backdrop?: ReactNode;
}) {
  const styles = useStyles();
  const pad = compactStage ? styles.compactStage : padded ? styles.content : styles.contentFlush;
  return (
    <Floor stage={!backdrop}>
      {backdrop}
      {/* iOS: the scroll view insets itself above the keyboard (header included); fixed screens pad instead.
          Android draws edge to edge, where the window no longer resizes for the keyboard, so the view shrinks. */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? (scroll ? undefined : 'padding') : 'height'}
      >
        <SafeAreaView style={{ flex: 1 }} edges={edges}>
          {scroll ? (
            <ScrollView
              contentContainerStyle={[pad, contentColumn, { flexGrow: 1 }]}
              keyboardShouldPersistTaps="handled"
              automaticallyAdjustKeyboardInsets
              keyboardDismissMode="interactive"
            >
              {children}
            </ScrollView>
          ) : (
            <View style={[pad, contentColumn, { flex: 1 }]}>{children}</View>
          )}
          {footer ? <View style={[styles.footer, contentColumn]}>{footer}</View> : null}
        </SafeAreaView>
      </KeyboardAvoidingView>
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

/**
 * Buttons. `primary` is the 搶答鈴 (buzzer): red with a deep lip that collapses when pressed — the one bold element,
 * used once per screen for the action the screen exists for. `secondary` is a navy-outlined plate, `quiet` a text
 * button, `danger` a red outline for destructive choices (never the buzzer, so nobody deletes by reflex).
 */
export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
  busy,
  accessibilityHint,
  icon,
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
  icon?: IconName;
  /** a short cost or status shown at the right edge (e.g. the resource the action spends) */
  detail?: ReactNode;
  compact?: boolean;
  /** the lobby's big buzzer (one per app screen at most) */
  hero?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const f = useFont(compact ? font.body : hero ? font.title : font.lead);
  const fPlate = useFont(compact ? font.small + 1 : font.body);
  const off = !!disabled || !!busy;
  if (kind === 'primary') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: off, busy: !!busy }}
        accessibilityHint={accessibilityHint}
        accessibilityLabel={label}
        onPress={onPress}
        disabled={off}
        style={[
          styles.buzzerBase,
          compact && { minHeight: touch + lip.md },
          hero && { minHeight: 76 + lip.lg, paddingBottom: lip.lg, borderRadius: radius.sheet },
          off && { opacity: 0.45 },
          style,
        ]}
      >
        {({ pressed }) => (
          <View
            style={[
              styles.buzzerFace,
              compact && { minHeight: touch },
              hero && { minHeight: 76, borderRadius: radius.sheet },
              { transform: [{ translateY: pressed && !off ? (hero ? lip.lg : lip.md) : 0 }] },
            ]}
          >
            {busy ? (
              <ActivityIndicator color={palette.white} />
            ) : (
              <>
                {icon ? <Icon name={icon} color={palette.white} size={hero ? 28 : 22} /> : null}
                <Text style={[styles.buzzerText, f]} numberOfLines={1}>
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
  const fg = kind === 'danger' ? palette.wrong : palette.navy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: !!busy }}
      accessibilityHint={accessibilityHint}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        kind === 'quiet' ? styles.quiet : styles.plate,
        kind === 'danger' && { borderColor: palette.wrong },
        compact && { minHeight: 40 },
        pressed && !off && (kind === 'quiet' ? { backgroundColor: palette.navySoft } : styles.platePressed),
        off && { opacity: 0.45 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Icon name={icon} color={fg} size={20} /> : null}
          <Text style={[styles.plateText, fPlate, { color: fg }]}>{label}</Text>
          {detail ? <View style={styles.detail}>{detail}</View> : null}
        </>
      )}
    </Pressable>
  );
}

/** The raised stage panel as a plain style, for one-off containers that are not a Card. */
export function raisedPanel(palette: { plaster: string; line: string }): ViewStyle {
  return {
    backgroundColor: palette.plaster,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: palette.line,
    borderTopWidth: 2,
    borderTopColor: 'rgba(245,196,81,0.55)',
    borderBottomWidth: 4,
    borderBottomColor: '#050B1C',
    shadowColor: '#020814',
    shadowOpacity: 0.38,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  };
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
    info: { bg: palette.navySoft, fg: palette.navy, icon: 'bell' as IconName },
    error: { bg: palette.wrongSoft, fg: palette.wrong, icon: 'cross' as IconName },
    success: { bg: palette.correctSoft, fg: palette.correct, icon: 'check' as IconName },
    warn: { bg: palette.goldSoft, fg: palette.chalkDeep, icon: 'pin' as IconName },
  }[kind];
  const f = useFont(font.body - 1, 21);
  return (
    <View style={[styles.banner, { backgroundColor: map.bg }]} accessibilityLiveRegion="polite">
      <Icon name={map.icon} color={map.fg} size={20} />
      <Text style={[{ color: map.fg, flex: 1, fontWeight: '600' }, f]}>{text}</Text>
      {action ? (
        <Text accessibilityRole="button" onPress={action.onPress} style={[styles.bannerAction, { color: map.fg }]}>
          {action.label}
        </Text>
      ) : null}
    </View>
  );
}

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

const useTones = makeThemedStyles((palette): Record<CardTone, ViewStyle> => {
  const stage = palette.floor === '#0A1430';
  // on the stage every panel gets a gold-lit top edge and a near-black lip; the day theme keeps its printed look
  const rim = stage ? { borderTopColor: 'rgba(245,196,81,0.55)', borderBottomColor: '#050B1C' } : {};
  return {
    plaster: { backgroundColor: palette.plaster, borderColor: palette.line, ...rim },
    wainscot: { backgroundColor: palette.wainscot, borderColor: stage ? palette.line : '#B4CDB9', ...rim },
    navy: { backgroundColor: palette.navyFill, borderColor: palette.navyDeep, ...rim },
    board: { backgroundColor: palette.board, borderColor: palette.boardDeep, ...rim },
  };
});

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
    buzzerBase: {
      minHeight: 58 + 5,
      borderRadius: radius.lg,
      backgroundColor: '#7A1F0C',
      paddingBottom: 5,
      shadowColor: '#000',
      shadowOpacity: 0.35,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 4 },
      elevation: 5,
    },
    buzzerFace: {
      minHeight: 58,
      borderRadius: radius.lg,
      backgroundColor: palette.buzzer,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.sm,
      paddingHorizontal: space.xl,
      borderTopWidth: 3,
      borderTopColor: '#FF8A6A',
      borderWidth: 1,
      borderColor: '#E0552F',
    },
    buzzerText: {
      color: palette.white,
      fontFamily: DISPLAY_FONT,
      fontSize: font.lead,
      textShadowColor: 'rgba(80,16,4,0.6)',
      textShadowRadius: 2,
      textShadowOffset: { width: 0, height: 1 },
    },
    detail: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4 },
    plate: {
      minHeight: touch,
      borderRadius: radius.tile,
      borderWidth: 2,
      borderColor: palette.navy,
      backgroundColor: palette.plaster,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.sm,
      paddingHorizontal: space.lg,
      borderBottomWidth: 5,
    },
    platePressed: { backgroundColor: palette.navySoft, borderBottomWidth: 2, marginTop: 3 },
    plateText: { fontWeight: '700' },
    quiet: {
      minHeight: 40,
      borderRadius: radius.pill,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.xs,
      paddingHorizontal: space.md,
    },
    // a raised panel: a lit top edge, a deep bottom lip and a real drop shadow, so it reads as an object on stage
    card: {
      shadowColor: '#020814',
      shadowOpacity: 0.38,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 6 },
      elevation: 6,
      borderRadius: radius.tile,
      padding: space.lg,
      borderWidth: 1,
      borderTopWidth: 2,
      borderBottomWidth: 4,
      gap: space.sm,
    },
    cardPressed: { borderBottomWidth: 2, marginTop: 2 },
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
