import { nameFont } from '../lib/stage-fit.logic';
import { GameSwitch } from './game-switch';
import { GOLD_LIP, stageChrome as broadcast } from '../lib/stage-chrome';
/**
 * Game kit (docs/DESIGN_SYSTEM.md): the player HUD (學生證 strip), classroom door plates for mode entries, the
 * player card with its embroidered student number, sports-day VS banner, bottom sheet and dialog. Presentation only.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Image } from 'expo-image';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { splitHomeWallet } from '../lib/home.logic';
import { useFont, useTextScale } from '../state/text-scale';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space, touch } from '../theme';
import { TitlePlate } from './title-plate';
import { CosmeticAvatar } from './cosmetics';
import { PlateStrip } from './plate-strip';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { Icon, ResourceIcon, type IconName, type ResourceKind } from './icons';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { Button, Display } from './ui';
import { Pop, useGameplayReduceMotion } from './play-feedback';
import { feedbackMotion } from '../lib/experience';
import { useExperience } from '../lib/experience-query';
import { useFeedback } from '../state/feedback';
import { tapFeedback } from '../lib/tap';
import { CountDot, CutPanel, LEAN, LeanBar, LeanTabs } from './block';

// ---------------------------------------------------------------- HUD

export interface HudResource {
  kind: ResourceKind;
  label: string;
  value: string;
  balance?: number;
  onPress?: () => void;
}

/** One resource counter: item mark, tabular number, and a small "+" when it leads somewhere to get more. */
export function HudCounter({
  r,
  tight = false,
}: {
  r: HudResource;
  /** little room, e.g. beside a page title */ tight?: boolean;
}) {
  const styles = useStyles();
  // the whole balance is always on the plate: a longer number gets smaller figures
  const digits = r.value.length;
  // (the ＋ of a counter that leads somewhere takes the room of one of them)
  const f = useFont(
    (tight && digits > 5) || digits > 7 || (digits > 5 && r.onPress) ? 13 : (tight ? digits > 3 : digits > 5) ? 15 : 18,
  );
  const reduce = useGameplayReduceMotion();
  const settings = useExperience();
  // V7 §13: only an announced grant (deduplicated by its ledger id) shows "+N"; a refetch or resume never does
  const gainKind = r.kind === 'play_credit' ? 'credits' : r.kind;
  const pending = useFeedback((s) => s.pending.find((p) => p.kind === gainKind));
  const [gain, setGain] = useState<{ id: string; amount: number }>();
  useEffect(() => {
    if (!pending) return;
    useFeedback.getState().take(pending.kind);
    const motion = feedbackMotion(settings.feedback, reduce);
    if (!motion.show) return;
    setGain({ id: pending.txId, amount: pending.amount });
  }, [pending, reduce, settings.feedback]);
  // its own effect: taking the grant changes `pending`, and a timer that belonged to it was cancelled right away
  useEffect(() => {
    if (!gain) return;
    const t = setTimeout(() => setGain(undefined), feedbackMotion(settings.feedback, reduce).durationMs + 600);
    return () => clearTimeout(t);
  }, [gain, reduce, settings.feedback]);
  const rise = gain && feedbackMotion(settings.feedback, reduce).animate ? gain.id : undefined;
  const inner = (
    <>
      <View style={[StyleSheet.absoluteFill, LEAN, styles.hudPlate]} />
      <ResourceIcon kind={r.kind} size={tight && digits > 5 ? 20 : tight || digits > 5 ? 25 : 31} />
      <Pop event={rise} style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
        <Text style={[styles.hudNum, f]} numberOfLines={1} adjustsFontSizeToFit>
          {r.value}
        </Text>
      </Pop>
      {r.onPress ? (
        <Text allowFontScaling={false} accessible={false} style={styles.hudPlus}>
          ＋
        </Text>
      ) : null}
      {gain ? (
        <Text
          style={styles.hudGain}
          accessibilityLiveRegion="polite"
          accessibilityLabel={`${r.label}增加 ${gain.amount}`}
        >
          +{gain.amount}
        </Text>
      ) : null}
    </>
  );
  return r.onPress ? (
    <Pressable
      onPress={r.onPress}
      accessibilityRole="button"
      accessibilityLabel={`${r.label} ${r.value}`}
      hitSlop={6}
      style={({ pressed }) => [styles.hudCounter, pressed && { opacity: 0.8 }]}
    >
      {inner}
    </Pressable>
  ) : (
    <View style={styles.hudCounter} accessible accessibilityLabel={`${r.label} ${r.value}`}>
      {inner}
    </View>
  );
}

/**
 * The player HUD that opens the home screen: avatar ring with level, nickname, XP ruler, and the three resources.
 * Navy like the uniform, so the player's own things always sit on navy.
 */
export function PlayerHud({
  nickname,
  level,
  xpFraction,
  xpLabel,
  resources,
  onPressPlayer,
  onPressAvatar,
  note,
  trailing,
  outfit,
}: {
  nickname: string;
  level: number;
  /** the look the player wears, so the lobby shows it too */
  outfit?: EquipmentArt;
  xpFraction: number;
  xpLabel: string;
  resources: HudResource[];
  onPressPlayer?: () => void;
  /** V7 §10: the avatar opens the wardrobe to try on and change the look */
  onPressAvatar?: () => void;
  note?: ReactNode;
  /** a small control at the right of the player row (the mailbox envelope) */
  trailing?: ReactNode;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const split = splitHomeWallet(
    width,
    fontScale * useTextScale(),
    resources.map((r) => r.value),
  );
  const rows = split ? [resources.slice(0, 1), resources.slice(1)] : [resources];
  const face = outfit?.frame ? (
    <CosmeticAvatar size={62} outfit={outfit} fallback={<AvatarRing size={62} />} />
  ) : (
    <LeanAvatar size={56} outfit={outfit} />
  );
  return (
    <View style={[styles.hud, { paddingTop: insets.top + space.sm }]}>
      <View style={styles.hudTop}>
        {/* two keys side by side: the face opens the wardrobe, the name the player's page */}
        <Pressable
          onPress={onPressAvatar ?? onPressPlayer}
          disabled={!onPressAvatar && !onPressPlayer}
          accessibilityRole="button"
          accessibilityLabel="打開衣櫃，試穿和更換造型"
          hitSlop={4}
        >
          {face}
        </Pressable>
        <Pressable
          onPress={onPressPlayer}
          disabled={!onPressPlayer}
          accessibilityRole="button"
          accessibilityLabel={`${nickname}，等級 ${level}，${xpLabel}，查看個人頁`}
          style={{ flex: 1, gap: 4, marginLeft: 6 }}
        >
          <Display size={nameFont(nickname, 20).fontSize} numberOfLines={2}>
            {nickname}
          </Display>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text allowFontScaling={false} numberOfLines={1} style={styles.hudLevel}>
              {level} 級
            </Text>
            <LeanBar fraction={xpFraction} label={xpLabel} style={{ width: 92, flexShrink: 1 }} />
          </View>
        </Pressable>
        {trailing}
      </View>
      {rows.map(
        (row) =>
          row.length > 0 && (
            <View key={row[0]!.kind} style={styles.hudRow}>
              {row.map((r) => (
                <HudCounter key={r.kind} r={r} tight={split} />
              ))}
            </View>
          ),
      )}
      {note}
    </View>
  );
}

/** A bare avatar as a leaning gold tile. A player who wears a frame is drawn round, inside that frame. */
export function LeanAvatar({ size, outfit }: { size: number; outfit?: EquipmentArt }) {
  const styles = useStyles();
  return (
    <View style={{ width: size + 8, height: size + 12 }}>
      <View style={[LEAN, styles.leanEdge, { width: size + 6, height: size + 6, top: 5 }]} />
      <View style={[LEAN, styles.leanRim, { width: size + 6, height: size + 6 }]}>
        {/* the art is a round picture that fills its square: at this size the lean cuts no ear and no chin */}
        <View style={{ transform: [{ skewX: '9deg' }], alignSelf: 'center' }}>
          <CosmeticAvatar
            size={size - 2}
            outfit={outfit}
            fallback={
              <Image
                source={AVATAR_DEFAULT}
                style={{ width: size - 2, height: size - 2 }}
                contentFit="contain"
                accessible={false}
              />
            }
          />
        </View>
      </View>
    </View>
  );
}

/** A picture button beside the player with an optional red count (missions, the mailbox envelope). */
export function HudIconButton({
  label,
  icon,
  badge,
  onPress,
}: {
  label: string;
  icon: IconName;
  badge: string | null;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      onPressIn={tapFeedback}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}，${badge} 則新訊息` : label}
      hitSlop={6}
      style={({ pressed }) => [styles.hudIconButton, pressed && { transform: [{ scale: 0.92 }] }]}
    >
      <Icon name={icon} size={41} />
      {badge ? <CountDot text={badge} /> : null}
    </Pressable>
  );
}

/** Round avatar with an optional equipped frame and a level marker. */
export function AvatarRing({
  level,
  size = 48,
  frame: inputframe,
  outfit,
}: {
  level?: number;
  size?: number;
  frame?: string;
  outfit?: EquipmentArt;
}) {
  const styles = useStyles();
  if (outfit?.avatar || outfit?.frame)
    return (
      <View>
        <CosmeticAvatar size={size} outfit={outfit} fallback={<AvatarRing size={size} />} />
        {level !== undefined ? (
          <View style={styles.levelPatch}>
            <Text style={styles.levelText}>{level}</Text>
          </View>
        ) : null}
      </View>
    );
  return (
    <View style={{ width: size, height: size }}>
      <View
        style={[
          styles.avatar,
          { width: size, height: size, borderRadius: size / 2 },
          inputframe ? { borderColor: inputframe, borderWidth: size > 44 ? 2.5 : 2 } : null,
        ]}
      >
        <Image
          source={AVATAR_DEFAULT}
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
          accessible={false}
        />
      </View>
      {level !== undefined ? (
        <View style={styles.levelPatch}>
          <Text style={styles.levelText}>{level}</Text>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- player card

/**
 * 玩家名片: the player's own card on 我的. A night-blue header with the avatar, the nickname, the public alias
 * (never the user id) and the XP bar. Only the player sees their own card; the public card is {@link PlayerCard}.
 * (Named StudentId for history; it no longer looks like a school ID.)
 */
export function StudentId({
  name,
  alias,
  level,
  xpFraction,
  xpLabel,
  tags,
  onEdit,
  onAvatarPress,
  outfit,
}: {
  name: string;
  /** a line under the name, for a player who has no account yet */
  alias?: string;
  level: number;
  xpFraction: number;
  xpLabel: string;
  tags?: ReactNode;
  /** the pencil beside the nickname (V7 §9: opens the rename sheet) */
  onEdit?: () => void;
  /** tapping the avatar opens the wardrobe (V7 §10) */
  onAvatarPress?: () => void;
  outfit?: EquipmentArt;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const avatar = (
    <CosmeticAvatar
      size={112}
      outfit={outfit}
      fallback={<AvatarRing level={level} size={112} frame={palette.chalk} />}
    />
  );
  const letters = nameFont(name, 27);
  return (
    <View style={styles.sid}>
      <PlateStrip outfit={outfit} side="blue" height={104} style={styles.sidPlate}>
        {onAvatarPress ? (
          <Pressable
            onPress={onAvatarPress}
            accessibilityRole="button"
            accessibilityLabel="打開衣櫃，試穿和更換造型"
            style={({ pressed }) => pressed && { opacity: 0.7 }}
          >
            {avatar}
          </Pressable>
        ) : (
          avatar
        )}
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text allowFontScaling={false} style={[styles.sidName, letters]} numberOfLines={2}>
            {name}
          </Text>
          {outfit?.title?.name ? (
            <TitlePlate assetId={outfit.title.assetId} name={outfit.title.name} height={21} />
          ) : null}
          {alias ? (
            <Text style={styles.aliasDark} numberOfLines={1}>
              {alias}
            </Text>
          ) : null}
        </View>
        {onEdit ? (
          <Pressable
            onPress={onEdit}
            accessibilityRole="button"
            accessibilityLabel="修改暱稱"
            hitSlop={8}
            style={({ pressed }) => [styles.sidEdit, pressed && { opacity: 0.6 }]}
          >
            <Icon name="pencil" size={20} color={palette.white} />
          </Pressable>
        ) : null}
      </PlateStrip>
      <View style={styles.sidXp}>
        {tags ? <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>{tags}</View> : null}
        <Text style={styles.sidXpText}>{xpLabel}</Text>
        <LeanBar fraction={xpFraction} label={xpLabel} />
      </View>
    </View>
  );
}

/** A list of navigation rows on one panel. */
export function MenuGroup({ children }: { children: ReactNode }) {
  return (
    <CutPanel tone="deep" style={{ paddingVertical: 4, gap: 0 }}>
      {children}
    </CutPanel>
  );
}

/** One navigation row: icon, label, an optional value, and a chevron. The whole row is the touch target. */
export function MenuRow({
  label,
  value,
  onPress,
  first,
  danger,
}: {
  label: string;
  value?: string;
  onPress: () => void;
  first?: boolean;
  /** destructive actions (刪除帳號): red label, no chevron */
  danger?: boolean;
}) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}，${value}` : label}
      style={({ pressed }) => [
        styles.menuRow,
        !first && styles.menuRule,
        pressed && { backgroundColor: palette.navySoft },
      ]}
    >
      <Text style={[styles.menuLabel, danger && { color: palette.buzzerDeep }]}>{label}</Text>
      {value ? <Text style={styles.menuValue}>{value}</Text> : null}
      {danger ? null : <Icon name="chevron" size={18} color={palette.inkSoft} />}
    </Pressable>
  );
}

// ---------------------------------------------------------------- settings controls

/** A row on a settings panel: what it is, one line on what it changes, and a switch. */
export function SwitchRow({
  label,
  effect,
  value,
  disabled,
  onChange,
  first,
}: {
  label: string;
  effect: string;
  value: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  first?: boolean;
}) {
  const styles = useStyles();
  return (
    <View style={[styles.switchRow, !first && styles.menuRule, disabled && { opacity: 0.5 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.menuLabel}>{label}</Text>
        <Text style={styles.switchEffect}>{effect}</Text>
      </View>
      <GameSwitch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        accessibilityLabel={label}
        accessibilityHint={effect}
      />
    </View>
  );
}

/** Leaning tabs with an optional heading: the chosen one is the gold key. */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled,
  hideLabel,
}: {
  label: string;
  options: readonly { value: T; label: string; badge?: string | null }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  /** the label is always spoken; hide it when the choices explain themselves */
  hideLabel?: boolean;
}) {
  const styles = useStyles();
  return (
    <View style={{ gap: space.xs }}>
      {hideLabel ? null : <Text style={styles.menuLabel}>{label}</Text>}
      <LeanTabs label={label} options={options} value={value} onChange={onChange} disabled={disabled} />
    </View>
  );
}

export function Tag({
  text,
  tone = 'navy',
  icon,
}: {
  text: string;
  tone?: 'navy' | 'corgi' | 'green' | 'red' | 'gold';
  /** a small picture before the text, such as the equipped title's icon */
  icon?: ReactNode;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const map = {
    navy: [palette.navySoft, palette.navy],
    corgi: [palette.corgiSoft, palette.corgiDeep],
    green: [palette.correctSoft, palette.correct],
    red: [palette.wrongSoft, palette.wrong],
    gold: [palette.goldSoft, palette.chalkDeep],
  }[tone];
  return (
    <View style={[styles.tag, icon ? { flexDirection: 'row', alignItems: 'center', gap: 4 } : null]}>
      <View style={[StyleSheet.absoluteFill, LEAN, { borderRadius: 5, backgroundColor: map[0] }]} />
      {icon}
      <Text style={[styles.tagText, { color: map[1] }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- sheet & dialog

/** Bottom sheet for confirmations that keep the screen in view (entry cost, item preview). */
export function Sheet({
  visible,
  onClose,
  onDismiss,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  title: string;
  children: ReactNode;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduce = useGameplayReduceMotion();
  const move = useRef(new Animated.Value(0)).current;
  const [open, setOpen] = useState(visible);
  if (visible && !open) setOpen(true);
  // what the player saw stays on the panel while it leaves, also when the page has already cleared it
  const last = useRef({ title, children });
  if (visible) last.current = { title, children };
  const shown = last.current;
  useEffect(() => {
    if (!open) return;
    // the shade fades where it stands and only the panel moves; the system's own slide drags the shade along
    const a = Animated.timing(move, {
      toValue: visible ? 1 : 0,
      duration: reduce ? 0 : visible ? 260 : 170,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    a.start(({ finished }) => {
      if (finished && !visible) setOpen(false);
    });
    return () => a.stop();
  }, [move, open, reduce, visible]);
  return (
    <Modal
      visible={open}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <Animated.View style={[styles.shade, { opacity: move }]} pointerEvents="none" />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        pointerEvents={visible ? 'auto' : 'none'}
      >
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="關閉" accessibilityRole="button" />
        <Animated.View
          style={{
            maxHeight: '88%',
            marginBottom: -30,
            transform: [{ translateY: move.interpolate({ inputRange: [0, 1], outputRange: [height * 0.88, 0] }) }],
          }}
        >
          <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled" accessibilityViewIsModal>
            {/* the lower corner is cut below the edge of the screen */}
            <CutPanel
              gold
              cut={26}
              lip={0}
              style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 18) + 30 + space.md }]}
            >
              <Display size={font.title + 2} header style={{ textAlign: 'center' }}>
                {shown.title}
              </Display>
              {shown.children}
            </CutPanel>
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Centered dialog for interruptions (link reminder, leave a match, update required). */
export function Dialog({
  visible,
  title,
  children,
  onClose,
}: {
  visible: boolean;
  title: string;
  children: ReactNode;
  onClose?: () => void;
}) {
  const styles = useStyles();
  const reduce = useGameplayReduceMotion();
  return (
    <Modal visible={visible} transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={styles.dialogScrim}>
        <ScrollView
          style={{ maxHeight: '100%', flexGrow: 0 }}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          <View accessibilityViewIsModal>
            <CutPanel gold cut={24} style={styles.dialog}>
              <Display size={font.title + 2} header style={{ textAlign: 'center' }}>
                {title}
              </Display>
              {children}
            </CutPanel>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

/** Cost line used in entry confirmations: "消耗 [hand] 1　剩 4". */
export function CostLine({
  kind,
  label,
  cost,
  left,
  leftLabel = '開始後剩',
}: {
  kind: ResourceKind;
  label: string;
  cost: number;
  left?: number;
  /** what "left" means here: 開始後剩 for entries, 買完剩 for purchases */
  leftLabel?: string;
}) {
  const styles = useStyles();
  return (
    <View
      style={styles.cost}
      accessible
      accessibilityLabel={`消耗 ${cost} 個${label}${left !== undefined ? `，剩下 ${left} 個` : ''}`}
    >
      <Text style={styles.costText}>消耗</Text>
      <ResourceIcon kind={kind} size={22} />
      <Text style={[styles.costText, { fontFamily: DISPLAY_FONT, fontSize: font.lead }]}>{cost}</Text>
      {left !== undefined ? (
        <Text style={styles.costLeft}>
          {leftLabel} {left}
        </Text>
      ) : null}
    </View>
  );
}

export { Button };

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    hud: { paddingHorizontal: space.lg, gap: space.md },
    hudTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    hudIconButton: { width: 50, height: 50, alignItems: 'center', justifyContent: 'center' },
    hudLevel: { flexShrink: 0, color: broadcast.gold, fontFamily: DISPLAY_FONT, fontSize: 16 },
    hudRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 5 },
    hudCounter: {
      flex: 1,
      minWidth: 0,
      height: 36,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingLeft: 1,
      paddingRight: 7,
    },
    hudPlate: {
      borderRadius: 6,
      backgroundColor: broadcast.panelInset,
      borderBottomWidth: 3,
      borderBottomColor: broadcast.selected,
    },
    hudNum: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'], textAlign: 'right' },
    hudGain: {
      position: 'absolute',
      right: 6,
      top: -16,
      color: '#8BF5C2',
      fontFamily: DISPLAY_FONT,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
    },
    hudPlus: { color: broadcast.gold, fontFamily: DISPLAY_FONT, fontSize: 13, marginLeft: -2 },
    leanEdge: { position: 'absolute', left: 1, borderRadius: 11, backgroundColor: GOLD_LIP },
    leanRim: {
      position: 'absolute',
      left: 1,
      top: 0,
      borderRadius: 11,
      borderWidth: 4,
      borderColor: '#FFD24A',
      overflow: 'hidden',
      backgroundColor: '#FFF1CC',
    },
    avatar: { backgroundColor: palette.corgiSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    levelPatch: {
      position: 'absolute',
      bottom: -4,
      right: -6,
      minWidth: 24,
      height: 22,
      paddingHorizontal: 4,
      borderRadius: radius.pill,
      backgroundColor: broadcast.gold,
      borderWidth: 2,
      borderColor: broadcast.panelInset,
      alignItems: 'center',
      justifyContent: 'center',
    },
    levelText: { fontFamily: DISPLAY_FONT, color: broadcast.panelInset, fontSize: 12 },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.sm,
      minHeight: touch + 8,
    },
    switchEffect: {
      fontFamily: DISPLAY_FONT,
      color: palette.inkSoft,
      fontSize: font.small,
      lineHeight: font.small * 1.45,
    },
    // the whole plate from edge to edge; the frame may reach a little past it
    sid: { marginHorizontal: -space.lg, marginTop: 4 },
    sidPlate: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingLeft: 10,
      paddingRight: space.sm,
      zIndex: 1,
    },
    sidName: {
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      textShadowColor: 'rgba(8, 12, 40, 0.8)',
      textShadowRadius: 4,
      textShadowOffset: { width: 0, height: 2 },
    },
    sidEdit: {
      width: touch,
      height: touch,
      alignItems: 'center',
      justifyContent: 'center',
      alignSelf: 'flex-start',
      marginTop: -space.xs,
      marginRight: -space.xs,
    },
    sidXp: {
      paddingHorizontal: space.lg,
      paddingTop: space.md,
      paddingBottom: space.md,
      gap: 6,
      backgroundColor: 'rgba(11, 27, 94, 0.72)',
    },
    sidXpText: { color: broadcast.soft, fontSize: font.caption, fontFamily: DISPLAY_FONT },
    aliasDark: { fontFamily: DISPLAY_FONT, color: broadcast.soft, fontSize: font.small, letterSpacing: 0.5 },
    menuRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      minHeight: touch + 8,
      paddingHorizontal: space.md,
    },
    menuRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    menuLabel: { flex: 1, color: palette.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    menuValue: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small },
    tag: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 2 },
    tagText: { fontSize: font.caption, fontFamily: DISPLAY_FONT },
    shade: { ...StyleSheet.absoluteFill, backgroundColor: palette.scrim },
    sheet: { paddingHorizontal: space.xl, paddingTop: space.lg, gap: space.md },
    dialogScrim: { flex: 1, backgroundColor: palette.scrim, justifyContent: 'center', padding: space.xl },
    dialog: { paddingHorizontal: space.xl, paddingVertical: space.lg, gap: space.md },
    cost: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
      justifyContent: 'center',
      alignSelf: 'center',
      minHeight: touch - 8,
    },
    costText: { color: palette.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    costLeft: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small, marginLeft: space.sm },
  }),
);
