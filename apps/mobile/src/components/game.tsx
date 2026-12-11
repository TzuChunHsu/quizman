/**
 * Game kit (docs/DESIGN_SYSTEM.md): the player HUD (學生證 strip), classroom door plates for mode entries, the
 * player card with its embroidered student number, sports-day VS banner, bottom sheet and dialog. Presentation only.
 */
import { type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, lip, palette, radius, space, touch } from '../theme';
import { Icon, PawMark, ResourceIcon, type IconName, type ResourceKind } from './icons';
import { ProgressBar } from './campus';
import { Button, Display } from './ui';

// ---------------------------------------------------------------- HUD

export interface HudResource {
  kind: ResourceKind;
  label: string;
  value: string;
  onPress?: () => void;
}

/** One resource counter in the HUD: item mark, tabular number, and a small "+" when it leads somewhere to get more. */
export function HudCounter({ r, dark }: { r: HudResource; dark?: boolean }) {
  const f = useFont(font.body);
  const inner = (
    <>
      <ResourceIcon kind={r.kind} size={22} />
      <Text
        style={[styles.hudNum, f, { color: dark ? palette.white : palette.ink }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {r.value}
      </Text>
      {r.onPress ? (
        <View style={styles.hudPlus}>
          <Icon name="plus" size={11} color={palette.navy} strokeWidth={3.5} />
        </View>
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
  note,
}: {
  nickname: string;
  level: number;
  xpFraction: number;
  xpLabel: string;
  resources: HudResource[];
  onPressPlayer?: () => void;
  note?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.hud, { paddingTop: insets.top + space.sm }]}>
      <Pressable
        onPress={onPressPlayer}
        disabled={!onPressPlayer}
        accessibilityRole="button"
        accessibilityLabel={`${nickname}，等級 ${level}，${xpLabel}，查看個人頁`}
        style={styles.hudPlayer}
      >
        <AvatarRing level={level} size={52} />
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

/** Round avatar with the level badge sewn on like a uniform patch. */
export function AvatarRing({
  level,
  size = 48,
  frame = palette.corgi,
}: {
  level?: number;
  size?: number;
  frame?: string;
}) {
  return (
    <View style={{ width: size, height: size }}>
      <View
        style={[
          styles.avatar,
          { width: size, height: size, borderRadius: size / 2, borderColor: frame, borderWidth: size > 44 ? 3 : 2 },
        ]}
      >
        <PawMark size={size * 0.52} />
      </View>
      {level !== undefined ? (
        <View style={styles.levelPatch}>
          <Text style={styles.levelText}>{level}</Text>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- door plates

/**
 * Mode entry drawn as a classroom door plate (班級門牌): a printed plate with a coloured class band. Plates sit in
 * a row like doors along a corridor; the buzzer above them is the one primary action.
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
      <View style={styles.plateHanger} />
      <View style={[styles.plateBand, { backgroundColor: band }]}>
        <Icon name={icon} size={22} color={palette.white} />
        {badge ? (
          <View style={styles.plateBadge}>
            <Text style={styles.plateBadgeText}>{badge}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.plateBody}>
        <Display size={font.body + 1} color={palette.navy} numberOfLines={1}>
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
  const stripe = side === 'red' ? palette.teamRed : side === 'white' ? palette.navy : palette.corgi;
  return (
    <View style={[styles.card, compact && { padding: space.sm }]}>
      <View style={[styles.cardStripe, { backgroundColor: stripe }]} />
      <AvatarRing level={level} size={compact ? 40 : 52} frame={stripe} />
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

export function Tag({ text, tone = 'navy' }: { text: string; tone?: 'navy' | 'corgi' | 'green' | 'red' | 'gold' }) {
  const map = {
    navy: [palette.navySoft, palette.navy],
    corgi: [palette.corgiSoft, palette.corgiDeep],
    green: [palette.correctSoft, palette.correct],
    red: [palette.wrongSoft, palette.wrong],
    gold: [palette.goldSoft, palette.chalkDeep],
  }[tone];
  return (
    <View style={[styles.tag, { backgroundColor: map[0] }]}>
      <Text style={[styles.tagText, { color: map[1] }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- sports-day VS

/** 運動會紅白對抗: the VS banner for ranked and room matches. Red team left, white team right. */
export function VsBanner({ left, right, caption }: { left: ReactNode; right: ReactNode; caption?: string }) {
  return (
    <View style={styles.vs}>
      <View style={[styles.vsSide, { backgroundColor: palette.teamRed }]}>{left}</View>
      <View style={styles.vsMid}>
        <Display size={font.display} color={palette.navy}>
          VS
        </Display>
        {caption ? <Text style={styles.vsCaption}>{caption}</Text> : null}
      </View>
      <View style={[styles.vsSide, { backgroundColor: palette.teamWhite }]}>{right}</View>
    </View>
  );
}

// ---------------------------------------------------------------- sheet & dialog

/** Bottom sheet for confirmations that keep the screen in view (entry cost, item preview). */
export function Sheet({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="關閉" accessibilityRole="button" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.lg }]} accessibilityViewIsModal>
        <View style={styles.grabber} />
        <Display size={font.title} header>
          {title}
        </Display>
        {children}
      </View>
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
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.dialogScrim}>
        <View style={styles.dialog} accessibilityViewIsModal>
          <Display size={font.title} header>
            {title}
          </Display>
          {children}
        </View>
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
}: {
  kind: ResourceKind;
  label: string;
  cost: number;
  left?: number;
}) {
  return (
    <View
      style={styles.cost}
      accessible
      accessibilityLabel={`消耗 ${cost} 個${label}${left !== undefined ? `，剩下 ${left} 個` : ''}`}
    >
      <Text style={styles.costText}>消耗</Text>
      <ResourceIcon kind={kind} size={22} />
      <Text style={[styles.costText, { fontFamily: DISPLAY_FONT, fontSize: font.lead }]}>{cost}</Text>
      {left !== undefined ? <Text style={styles.costLeft}>開始後剩 {left}</Text> : null}
    </View>
  );
}

export { Button };

const styles = StyleSheet.create({
  hud: {
    backgroundColor: palette.navy,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
    gap: space.md,
    borderBottomLeftRadius: radius.sheet,
    borderBottomRightRadius: radius.sheet,
  },
  hudPlayer: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  hudXp: { color: palette.navySoft, fontSize: font.caption },
  hudRow: { flexDirection: 'row', gap: space.sm },
  hudCounter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.pill,
    paddingLeft: 6,
    paddingRight: 6,
    minHeight: 38,
  },
  hudCounterDark: { backgroundColor: palette.navyDeep },
  hudCounterLight: { backgroundColor: palette.white, borderWidth: 1.5, borderColor: palette.line },
  hudNum: { flex: 1, fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'] },
  hudPlus: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: palette.chalk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: { backgroundColor: palette.corgiSoft, alignItems: 'center', justifyContent: 'center' },
  levelPatch: {
    position: 'absolute',
    bottom: -4,
    right: -6,
    minWidth: 24,
    height: 22,
    paddingHorizontal: 4,
    borderRadius: 6,
    backgroundColor: palette.chalk,
    borderWidth: 2,
    borderColor: palette.navyDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelText: { fontFamily: DISPLAY_FONT, color: palette.navyDeep, fontSize: 12 },
  plate: {
    flex: 1,
    minHeight: 128,
    backgroundColor: palette.plaster,
    borderRadius: radius.plate,
    borderWidth: 2,
    borderColor: palette.navy,
    borderBottomWidth: 2 + lip.md,
    overflow: 'visible',
  },
  platePressed: { borderBottomWidth: 2, marginTop: lip.md },
  plateHanger: {
    position: 'absolute',
    top: -7,
    alignSelf: 'center',
    width: 26,
    height: 7,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    backgroundColor: palette.navy,
  },
  plateBand: {
    height: 40,
    borderTopLeftRadius: radius.plate - 2,
    borderTopRightRadius: radius.plate - 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plateBadge: {
    position: 'absolute',
    right: 4,
    top: 4,
    backgroundColor: palette.chalk,
    borderRadius: radius.pill,
    paddingHorizontal: 5,
  },
  plateBadgeText: { color: palette.navyDeep, fontSize: 10, fontWeight: '900' },
  plateBody: { padding: space.sm, gap: 2, alignItems: 'center' },
  plateCaption: { color: palette.inkSoft, textAlign: 'center' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    paddingLeft: space.md + 6,
    backgroundColor: palette.plaster,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: palette.line,
    borderBottomWidth: 1 + lip.sm,
    overflow: 'hidden',
  },
  cardStripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 6 },
  embroidery: {
    color: palette.navy,
    fontSize: font.small,
    fontWeight: '700',
    letterSpacing: 1,
    textDecorationLine: 'underline',
    textDecorationStyle: 'dashed',
    textDecorationColor: palette.navySoft,
  },
  tag: { borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 1 },
  tagText: { fontSize: font.caption, fontWeight: '800' },
  vs: { flexDirection: 'row', alignItems: 'stretch', minHeight: 120 },
  vsSide: {
    flex: 1,
    borderRadius: radius.tile,
    padding: space.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
  },
  vsMid: { width: 56, alignItems: 'center', justifyContent: 'center' },
  vsCaption: { color: palette.inkSoft, fontSize: font.caption, textAlign: 'center' },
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
    alignSelf: 'center',
    minHeight: touch - 8,
  },
  costText: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
  costLeft: { color: palette.inkSoft, fontSize: font.small, marginLeft: space.sm },
});
