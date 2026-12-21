import { stageChrome as broadcast } from '../lib/stage-chrome';
/**
 * Game kit (docs/DESIGN_SYSTEM.md): the player HUD (學生證 strip), classroom door plates for mode entries, the
 * player card with its embroidered student number, sports-day VS banner, bottom sheet and dialog. Presentation only.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Image } from 'expo-image';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space, touch } from '../theme';
import { CosmeticAvatar, CosmeticNameplate, CosmeticTitleIcon, hasNameplate } from './cosmetics';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { Icon, ResourceIcon, type IconName, type ResourceKind } from './icons';
import { ProgressBar } from './campus';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { Button, Display } from './ui';
import { Pop, useGameplayReduceMotion } from './play-feedback';
import { feedbackMotion } from '../lib/experience';
import { useExperience } from '../lib/experience-query';
import { useFeedback } from '../state/feedback';

// ---------------------------------------------------------------- HUD

export interface HudResource {
  kind: ResourceKind;
  label: string;
  value: string;
  balance?: number;
  onPress?: () => void;
}

/** One resource counter in the HUD: item mark, tabular number, and a small "+" when it leads somewhere to get more. */
export function HudCounter({ r, dark }: { r: HudResource; dark?: boolean }) {
  const palette = usePalette();
  const styles = useStyles();
  const f = useFont(font.body);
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
    const t = setTimeout(() => setGain(undefined), motion.durationMs + 600);
    return () => clearTimeout(t);
  }, [pending, r.kind, reduce, settings.feedback]);
  const rise = gain && feedbackMotion(settings.feedback, reduce).animate ? gain.id : undefined;
  const inner = (
    <>
      <View style={styles.hudResourceLabel}>
        <ResourceIcon kind={r.kind} size={18} />
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.hudUnit, { color: dark ? broadcast.soft : palette.inkSoft }]}
        >
          {r.label}
        </Text>
      </View>
      <View style={styles.hudValueRow}>
        <Pop event={rise} style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
          <Text
            style={[styles.hudNum, f, { color: dark ? broadcast.ink : palette.ink }]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {r.value}
          </Text>
        </Pop>
        {r.onPress ? (
          <View style={styles.hudPlus}>
            <Icon name="plus" size={11} color={broadcast.panelInset} strokeWidth={3.5} />
          </View>
        ) : null}
      </View>
      {gain ? (
        <Text
          style={[styles.hudGain, dark && { color: broadcast.ice }]}
          accessibilityLiveRegion="polite"
          accessibilityLabel={`${r.label}增加 ${gain.amount}`}
        >
          +{gain.amount}
        </Text>
      ) : null}
    </>
  );
  const style = [styles.hudCounter, dark ? styles.hudCounterDark : styles.hudCounterLight];
  return r.onPress ? (
    <Pressable
      onPress={r.onPress}
      accessibilityRole="button"
      accessibilityLabel={`${r.label} ${r.value}`}
      hitSlop={6}
      style={({ pressed }) => [...style, pressed && { opacity: 0.8 }]}
    >
      {inner}
    </Pressable>
  ) : (
    <View style={style} accessible accessibilityLabel={`${r.label} ${r.value}`}>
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
}: {
  nickname: string;
  level: number;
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
  const palette = usePalette();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.hud, { paddingTop: insets.top + space.sm }]}>
      <View style={styles.hudTop}>
        <Pressable
          onPress={onPressPlayer}
          disabled={!onPressPlayer}
          accessibilityRole="button"
          accessibilityLabel={`${nickname}，等級 ${level}，${xpLabel}，查看個人頁`}
          style={[styles.hudPlayer, { flex: 1 }]}
        >
          {onPressAvatar ? (
            <Pressable
              onPress={onPressAvatar}
              accessibilityRole="button"
              accessibilityLabel="打開衣櫃，試穿和更換造型"
              hitSlop={4}
            >
              <AvatarRing level={level} size={52} />
            </Pressable>
          ) : (
            <AvatarRing level={level} size={52} />
          )}
          <View style={{ flex: 1, gap: 5 }}>
            <Display size={font.lead} color={palette.white} numberOfLines={1}>
              {nickname}
            </Display>
            <ProgressBar fraction={xpFraction} label={xpLabel} tone="chalk" />
            <Text style={styles.hudXp} numberOfLines={1}>
              {xpLabel}
            </Text>
          </View>
        </Pressable>
        {trailing}
      </View>
      {resources.length > 0 ? (
        <View style={styles.hudRow}>
          {resources.map((r) => (
            <HudCounter key={r.kind} r={r} dark />
          ))}
        </View>
      ) : null}
      {note}
    </View>
  );
}

/** A round icon button on the navy HUD with an optional red count badge (the mailbox envelope). */
export function HudIconButton({
  icon,
  label,
  badge,
  onPress,
}: {
  icon: IconName;
  label: string;
  badge: string | null;
  onPress: () => void;
}) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}，${badge} 則新訊息` : label}
      hitSlop={6}
      style={({ pressed }) => [styles.hudIconButton, pressed && { opacity: 0.7 }]}
    >
      <Icon name={icon} size={26} color={palette.white} />
      {badge ? (
        <View style={styles.hudBadge}>
          <Text style={styles.hudBadgeText}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Round avatar with an optional equipped frame and a level marker. */
export function AvatarRing({ level, size = 48, frame: inputframe }: { level?: number; size?: number; frame?: string }) {
  const styles = useStyles();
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

// ---------------------------------------------------------------- mode tiles

/**
 * Mode entry as a line tile (路線牌): a white tile with a coloured line roundel and stripe, the way transit lines
 * are told apart. Tiles sit in a row under the buzzer, which stays the one primary action. (Named DoorPlate for
 * history; `band` is the line colour.)
 */
export function DoorPlate({
  title,
  caption,
  icon,
  band,
  onPress,
  badge,
  disabled,
  style,
}: {
  title: string;
  caption: string;
  icon: IconName;
  band: string;
  onPress: () => void;
  badge?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const fCap = useFont(font.caption, 16);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityLabel={`${title}：${caption}${badge ? `，${badge}` : ''}`}
      style={({ pressed }) => [styles.plate, pressed && styles.platePressed, disabled && { opacity: 0.5 }, style]}
    >
      <View style={[styles.plateStripe, { backgroundColor: band }]} />
      <View style={styles.plateTop}>
        <View style={[styles.plateRoundel, { backgroundColor: band }]}>
          <Icon name={icon} size={20} color={palette.white} />
        </View>
        {badge ? (
          <View style={styles.plateBadge}>
            <Text style={styles.plateBadgeText}>{badge}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.plateBody}>
        <Display size={font.body + 1} color={palette.ink} numberOfLines={1}>
          {title}
        </Display>
        <Text style={[styles.plateCaption, fCap]} numberOfLines={2}>
          {caption}
        </Text>
      </View>
    </Pressable>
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
  alias: string;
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
    <CosmeticAvatar size={76} outfit={outfit} fallback={<AvatarRing level={level} size={76} frame={palette.chalk} />} />
  );
  return (
    <View style={styles.sid}>
      <View style={styles.sidBody}>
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
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          {hasNameplate(outfit?.nameplate?.art, outfit?.cdn) ? (
            <CosmeticNameplate
              name={name}
              art={outfit?.nameplate?.art}
              cdn={outfit?.cdn}
              title={outfit?.title?.name}
              titleIcon={<CosmeticTitleIcon slot={outfit?.title} cdn={outfit?.cdn} size={12} />}
            />
          ) : (
            <>
              <Display size={font.title} color={palette.white} numberOfLines={1}>
                {name}
              </Display>
              {outfit?.title?.name ? (
                <Text style={styles.embroideryDark} numberOfLines={1}>
                  {outfit.title.name}
                </Text>
              ) : null}
            </>
          )}
          <Text style={styles.aliasDark} numberOfLines={1} accessibilityLabel={`公開代號 ${alias}`}>
            {alias}
          </Text>
          {tags ? <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>{tags}</View> : null}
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
      </View>
      <View style={styles.sidXp}>
        <Text style={styles.sidXpText}>{xpLabel}</Text>
        <ProgressBar fraction={xpFraction} label={xpLabel} tone="chalk" />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- report numbers and menu rows

/** One figure on a report card: a big number with a small label under it. */
export function StatTile({ value, label, accent }: { value: string; label: string; accent?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.tile} accessible accessibilityLabel={`${label} ${value}`}>
      <Text style={[styles.tileValue, accent ? { color: accent } : null]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </View>
  );
}

/** A list of navigation rows on one panel, separated by hairlines. */
export function MenuGroup({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.menu}>{children}</View>;
}

/** One navigation row: icon, label, an optional value, and a chevron. The whole row is the touch target. */
export function MenuRow({
  icon,
  label,
  value,
  onPress,
  first,
  danger,
}: {
  icon: IconName;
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
      <View style={[styles.menuIcon, danger && { backgroundColor: palette.buzzerSoft }]}>
        <Icon name={icon} size={20} color={danger ? palette.buzzerDeep : palette.navy} />
      </View>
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
  const palette = usePalette();
  const styles = useStyles();
  return (
    <View style={[styles.switchRow, !first && styles.menuRule, disabled && { opacity: 0.5 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.menuLabel}>{label}</Text>
        <Text style={styles.switchEffect}>{effect}</Text>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        accessibilityLabel={label}
        accessibilityHint={effect}
        trackColor={{ false: palette.line, true: palette.navyFill }}
        thumbColor={palette.white}
        ios_backgroundColor={palette.line}
      />
    </View>
  );
}

/** Pick one of a few steps (text size, volume): a navy plate slides between printed labels. */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.menuLabel}>{label}</Text>
      <View
        style={[styles.seg, disabled && { opacity: 0.5 }]}
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
      >
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={String(o.value)}
              onPress={() => onChange(o.value)}
              disabled={disabled}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled }}
              accessibilityLabel={o.label}
              style={[styles.segItem, on && styles.segOn]}
            >
              <Text style={[styles.segText, on && { color: palette.white }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- player card

/**
 * Player card (公開名片). Shows only public fields: nickname or alias, level, tier, equipped title. The student
 * number line is the public alias embroidered like the name on a school uniform (繡學號), never the user id.
 */
export function PlayerCard({
  name,
  alias,
  level,
  title,
  tier,
  compact,
  right,
  side,
}: {
  name: string;
  alias?: string;
  level?: number;
  title?: string | null;
  tier?: string | null;
  compact?: boolean;
  right?: ReactNode;
  side?: 'red' | 'white' | 'none';
}) {
  const palette = usePalette();
  const styles = useStyles();
  const stripe = side === 'red' ? palette.teamRed : side === 'white' ? palette.navy : palette.corgi;
  return (
    <View style={[styles.card, compact && { padding: space.sm }]}>
      <View style={[styles.cardStripe, { backgroundColor: stripe }]} />
      <AvatarRing
        level={level}
        size={compact ? 40 : 52}
        frame={side === 'red' || side === 'white' ? stripe : undefined}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Display size={compact ? font.body : font.lead} color={palette.ink} numberOfLines={1}>
          {name}
        </Display>
        {alias ? (
          <Text style={styles.embroidery} numberOfLines={1}>
            {alias}
          </Text>
        ) : null}
        {title || tier ? (
          <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
            {tier ? <Tag text={tier} tone="navy" /> : null}
            {title ? <Tag text={title} tone="corgi" /> : null}
          </View>
        ) : null}
      </View>
      {right}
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
    <View
      style={[
        styles.tag,
        { backgroundColor: map[0] },
        icon ? { flexDirection: 'row', alignItems: 'center', gap: 4 } : null,
      ]}
    >
      {icon}
      <Text style={[styles.tagText, { color: map[1] }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- sports-day VS

/** 運動會紅白對抗: the VS banner for ranked and room matches. Red team left, white team right. */
export function VsBanner({ left, right, caption }: { left: ReactNode; right: ReactNode; caption?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.vs}>
      <Image
        source={require('../../assets/battle/vs-stage.webp')}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        accessible={false}
      />
      <View style={[styles.vsSide, { backgroundColor: 'rgba(58,12,9,0.50)' }]}>{left}</View>
      <View style={styles.vsMid}>
        <Display size={font.display} color={broadcast.gold}>
          VS
        </Display>
        {caption ? <Text style={styles.vsCaption}>{caption}</Text> : null}
      </View>
      <View style={[styles.vsSide, { backgroundColor: 'rgba(8,25,60,0.50)' }]}>{right}</View>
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
  const reduce = useGameplayReduceMotion();
  return (
    <Modal
      visible={visible}
      transparent
      animationType={reduce ? 'none' : 'slide'}
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="關閉" accessibilityRole="button" />
        <ScrollView
          style={{ maxHeight: '88%', flexGrow: 0 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.sheet, { paddingBottom: insets.bottom + space.lg }]}
          accessibilityViewIsModal
        >
          <View style={styles.grabber} />
          <Display size={font.title} header>
            {title}
          </Display>
          {children}
        </ScrollView>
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
          style={{ maxHeight: '100%', flexGrow: 0, borderRadius: radius.lg }}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          <View style={styles.dialog} accessibilityViewIsModal>
            <Display size={font.title} header>
              {title}
            </Display>
            {children}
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
    hud: {
      backgroundColor: broadcast.panel,
      paddingHorizontal: space.lg,
      paddingBottom: space.md,
      gap: space.md,
      borderBottomLeftRadius: radius.sheet,
      borderBottomRightRadius: radius.sheet,
      borderBottomWidth: 1,
      borderBottomColor: broadcast.seam,
    },
    hudTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    hudPlayer: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    hudIconButton: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(255,255,255,0.12)',
    },
    hudBadge: {
      position: 'absolute',
      top: 2,
      right: 0,
      minWidth: 20,
      height: 20,
      paddingHorizontal: 5,
      borderRadius: 10,
      backgroundColor: palette.buzzer,
      borderWidth: 2,
      borderColor: broadcast.panel,
      alignItems: 'center',
      justifyContent: 'center',
    },
    hudBadgeText: { color: palette.white, fontSize: 11, fontWeight: '900' },
    hudXp: { color: broadcast.soft, fontSize: font.caption },
    hudRow: { flexDirection: 'row', gap: space.sm },
    hudCounter: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
      gap: 4,
      borderRadius: 10,
      paddingHorizontal: 7,
      paddingVertical: 5,
      minHeight: 54,
    },
    hudResourceLabel: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    hudUnit: { flex: 1, minWidth: 0, fontSize: 11, fontWeight: '700' },
    hudValueRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    hudCounterDark: { backgroundColor: broadcast.panelInset, borderColor: broadcast.seam, borderWidth: 1 },
    hudCounterLight: { backgroundColor: palette.plaster, borderWidth: 1.5, borderColor: palette.line },
    hudNum: {
      textAlignVertical: 'center',
      includeFontPadding: false,
      fontFamily: DISPLAY_FONT,
      fontVariant: ['tabular-nums'],
    },
    hudGain: { color: palette.correctFill, fontWeight: '800', fontSize: font.small, fontVariant: ['tabular-nums'] },
    hudPlus: {
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: broadcast.gold,
      alignItems: 'center',
      justifyContent: 'center',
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
    plate: {
      flex: 1,
      minHeight: 124,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.md,
      overflow: 'hidden',
    },
    platePressed: { transform: [{ translateY: 1 }], opacity: 0.9 },
    plateStripe: { height: 5 },
    plateTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', padding: space.sm },
    plateRoundel: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 3,
      borderColor: palette.white,
    },
    plateBadge: {
      backgroundColor: palette.chalk,
      borderRadius: radius.pill,
      paddingHorizontal: 6,
      paddingVertical: 1,
    },
    plateBadgeText: { color: broadcast.panelInset, fontSize: 11, fontWeight: '900' },
    plateBody: { paddingHorizontal: space.sm, paddingBottom: space.sm, gap: 2 },
    plateCaption: { color: palette.inkSoft },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.sm,
      minHeight: touch + 8,
    },
    switchEffect: { color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.45 },
    seg: {
      flexDirection: 'row',
      backgroundColor: palette.navySoft,
      borderRadius: radius.md,
      padding: 3,
      gap: 3,
    },
    segItem: {
      flex: 1,
      minHeight: touch - 6,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.md - 3,
    },
    segOn: { backgroundColor: palette.navyFill },
    segText: { color: palette.navy, fontWeight: '800', fontSize: font.body },
    sid: {
      backgroundColor: broadcast.panel,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: broadcast.seam,
      overflow: 'hidden',
    },
    sidBody: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, paddingBottom: space.md },
    sidEdit: {
      width: touch,
      height: touch,
      alignItems: 'center',
      justifyContent: 'center',
      alignSelf: 'flex-start',
      marginTop: -space.xs,
      marginRight: -space.xs,
    },
    sidXp: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: 6 },
    sidXpText: { color: broadcast.soft, fontSize: font.caption, fontWeight: '700' },
    embroideryDark: { color: broadcast.gold, fontSize: font.small, fontWeight: '700', letterSpacing: 0.5 },
    aliasDark: { color: broadcast.soft, fontSize: font.small, fontWeight: '600', letterSpacing: 0.5 },
    tile: { flex: 1, alignItems: 'center', paddingVertical: space.sm, gap: 2, minWidth: 64 },
    tileValue: {
      fontFamily: DISPLAY_FONT,
      fontSize: font.title,
      color: palette.ink,
      fontVariant: ['tabular-nums'],
    },
    tileLabel: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    menu: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      overflow: 'hidden',
    },
    menuRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      minHeight: touch + 8,
      paddingHorizontal: space.md,
    },
    menuRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    menuIcon: {
      width: 34,
      height: 34,
      borderRadius: radius.sm + 4,
      backgroundColor: palette.navySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    menuLabel: { flex: 1, color: palette.ink, fontSize: font.body, fontWeight: '700' },
    menuValue: { color: palette.inkSoft, fontSize: font.small },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      padding: space.md,
      paddingLeft: space.md + 4,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      overflow: 'hidden',
    },
    cardStripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
    embroidery: {
      color: palette.inkSoft,
      fontSize: font.small,
      fontWeight: '600',
      letterSpacing: 0.5,
    },
    tag: { borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 1 },
    tagText: { fontSize: font.caption, fontWeight: '800' },
    vs: { flexDirection: 'row', alignItems: 'stretch', minHeight: 120, borderRadius: radius.lg, overflow: 'hidden' },
    vsSide: {
      flex: 1,
      borderRadius: radius.tile,
      padding: space.md,
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.xs,
    },
    vsMid: {
      backgroundColor: broadcast.shell,
      width: 52,
      alignItems: 'center',
      justifyContent: 'center',
    },
    vsCaption: { color: broadcast.soft, fontSize: font.caption, textAlign: 'center' },
    scrim: { flex: 1, backgroundColor: palette.scrim },
    sheet: {
      backgroundColor: palette.plaster,
      borderTopLeftRadius: radius.sheet,
      borderTopRightRadius: radius.sheet,
      padding: space.xl,
      paddingTop: space.md,
      gap: space.md,
    },
    grabber: {
      alignSelf: 'center',
      width: 44,
      height: 5,
      borderRadius: 3,
      backgroundColor: palette.line,
      marginBottom: space.xs,
    },
    dialogScrim: { flex: 1, backgroundColor: palette.scrim, justifyContent: 'center', padding: space.xl },
    dialog: {
      backgroundColor: palette.plaster,
      borderRadius: radius.lg,
      padding: space.xl,
      gap: space.md,
      borderBottomWidth: lip.lg,
      borderBottomColor: palette.navy,
    },
    cost: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
      justifyContent: 'center',
      alignSelf: 'center',
      minHeight: touch - 8,
    },
    costText: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    costLeft: { color: palette.inkSoft, fontSize: font.small, marginLeft: space.sm },
  }),
);
