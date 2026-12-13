/**
 * Match kit (docs/DESIGN_SYSTEM.md §Battle): the room number printed like a classroom door plate, the seating
 * chart (座位表) for the lobby, the sports-day scoreboard for live play, and the standings list on the certificate.
 * Presentation only: every name, mark and number comes from server envelopes.
 */
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space, touch } from '../theme';
import { AvatarRing, Tag } from './game';
import { Icon } from './icons';

export interface SeatPlayer {
  userId: string;
  nickname: string;
  ready: boolean;
  connected: boolean;
  total: number;
}

/** The six-character room code, one letter per tile, big enough to read across a table. */
export function RoomCode({ code }: { code: string }) {
  const styles = useStyles();
  return (
    <View
      style={styles.code}
      accessible
      accessibilityLabel={`房號 ${code.split('').join(' ')}`}
      accessibilityRole="text"
    >
      {code.split('').map((ch, i) => (
        <View key={i} style={styles.codeTile}>
          <Text style={styles.codeChar}>{ch}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Seating chart: one desk per player in join order. The host wears the 房主 tag, ready players get a green check,
 * disconnected players are dimmed. Muting another player's emotes is a per-desk switch that only affects this phone.
 */
export function SeatChart({
  players,
  hostId,
  meId,
  muted,
  onToggleMute,
  showReady,
}: {
  players: SeatPlayer[];
  hostId: string | null;
  meId?: string;
  muted: ReadonlySet<string>;
  onToggleMute: (userId: string) => void;
  showReady: boolean;
}) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <View style={styles.seats}>
      {players.map((p, i) => {
        const me = p.userId === meId;
        const host = p.userId === hostId;
        const quiet = muted.has(p.userId);
        return (
          <View
            key={p.userId}
            style={[styles.desk, me && styles.deskMe, !p.connected && { opacity: 0.55 }]}
            accessible={false}
          >
            <Text style={styles.seatNo}>{String(i + 1).padStart(2, '0')}</Text>
            <AvatarRing size={40} frame={me ? palette.navy : host ? palette.corgi : palette.line} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.deskName} numberOfLines={1}>
                {p.nickname}
                {me ? '（你）' : ''}
              </Text>
              <View style={{ flexDirection: 'row', gap: 4, flexWrap: 'wrap' }}>
                {host ? <Tag text="房主" tone="corgi" /> : null}
                {!p.connected ? <Tag text="離線" tone="red" /> : null}
                {showReady && !host && p.connected ? (
                  <Tag text={p.ready ? '已準備' : '還沒準備'} tone={p.ready ? 'green' : 'navy'} />
                ) : null}
              </View>
            </View>
            {!me ? (
              <Pressable
                onPress={() => onToggleMute(p.userId)}
                accessibilityRole="switch"
                accessibilityState={{ checked: quiet }}
                accessibilityLabel={`${quiet ? '已靜音' : '靜音'} ${p.nickname} 的表情`}
                accessibilityHint={`只影響你的畫面，不影響 ${p.nickname} 的比賽`}
                hitSlop={4}
                style={({ pressed }) => [styles.mute, quiet && styles.muteOn, pressed && { opacity: 0.7 }]}
              >
                <Icon name={quiet ? 'cross' : 'chat'} size={18} color={quiet ? palette.white : palette.navy} />
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * Live scoreboard. Two players: a red/white sports-day bar with both totals. More: a row of name plates in join
 * order (it never reorders mid-question), each with its total and a one-time "已作答" tick before the reveal.
 */
export function ScoreStrip({
  players,
  meId,
  answered,
  revealed,
}: {
  players: SeatPlayer[];
  meId?: string;
  answered: ReadonlySet<string>;
  revealed: boolean;
}) {
  const palette = usePalette();
  const styles = useStyles();
  if (players.length === 2) {
    const [a, b] = players as [SeatPlayer, SeatPlayer];
    return (
      <View style={styles.duel} accessibilityLabel={`${a.nickname} ${a.total} 分，${b.nickname} ${b.total} 分`}>
        <DuelSide p={a} side="red" me={a.userId === meId} tick={!revealed && answered.has(a.userId)} />
        <View style={styles.duelMid}>
          <Text style={styles.duelVs}>VS</Text>
        </View>
        <DuelSide p={b} side="white" me={b.userId === meId} tick={!revealed && answered.has(b.userId)} />
      </View>
    );
  }
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.plates}>
      {players.map((p) => {
        const me = p.userId === meId;
        const tick = !revealed && answered.has(p.userId);
        return (
          <View
            key={p.userId}
            style={[styles.plate, me && styles.plateMe, !p.connected && { opacity: 0.5 }]}
            accessible
            accessibilityLabel={`${p.nickname}${me ? '（你）' : ''} ${p.total} 分${tick ? '，已作答' : ''}${p.connected ? '' : '，離線'}`}
          >
            <Text style={[styles.plateName, me && { color: palette.white }]} numberOfLines={1}>
              {p.nickname}
            </Text>
            <Text style={[styles.plateScore, me && { color: palette.chalk }]}>{p.total}</Text>
            {tick ? (
              <View style={styles.tick}>
                <Icon name="check" size={11} color={palette.white} strokeWidth={3.5} />
              </View>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

function DuelSide({ p, side, me, tick }: { p: SeatPlayer; side: 'red' | 'white'; me: boolean; tick: boolean }) {
  const palette = usePalette();
  const styles = useStyles();
  const red = side === 'red';
  return (
    <View style={[styles.duelSide, red ? styles.duelRed : styles.duelWhite, !p.connected && { opacity: 0.6 }]}>
      <Text style={[styles.duelName, { color: palette.white }]} numberOfLines={1}>
        {p.nickname}
        {me ? '（你）' : ''}
      </Text>
      <Text style={[styles.duelScore, { color: palette.white }]}>{p.total}</Text>
      <Text style={[styles.duelNote, { color: red ? palette.buzzerSoft : palette.navySoft }]}>
        {!p.connected ? '離線' : tick ? '已作答' : ' '}
      </Text>
    </View>
  );
}

/** Final standings, best first. Ties share a rank; the player's own row is set in navy like the uniform. */
export function Standings({
  rows,
  meId,
  unit = '分',
}: {
  rows: { userId: string; nickname: string; total: number; rank: number }[];
  meId?: string;
  /** spoken unit for the right-hand number (survival counts answers, not points) */
  unit?: string;
}) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <View style={{ gap: 0 }}>
      {rows.map((s) => {
        const me = s.userId === meId;
        return (
          <View
            key={s.userId}
            style={[styles.stand, me && styles.standMe]}
            accessible
            accessibilityLabel={`第 ${s.rank} 名 ${s.nickname}${me ? '（你）' : ''} ${s.total} ${unit}`}
          >
            <View style={[styles.rankDisc, s.rank === 1 && { backgroundColor: palette.gold }]}>
              <Text style={[styles.rankText, s.rank === 1 && { color: palette.white }]}>{s.rank}</Text>
            </View>
            <Text style={[styles.standName, me && { color: palette.white }]} numberOfLines={1}>
              {s.nickname}
              {me ? '（你）' : ''}
            </Text>
            <Text style={[styles.standScore, me && { color: palette.chalk }]}>{s.total}</Text>
          </View>
        );
      })}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    code: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
    codeTile: {
      width: 44,
      height: 56,
      borderRadius: radius.sm + 2,
      backgroundColor: palette.plaster,
      borderWidth: 2,
      borderColor: palette.navy,
      borderBottomWidth: 2 + lip.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    codeChar: { fontFamily: DISPLAY_FONT, fontSize: font.display - 4, color: palette.navy },
    seats: { gap: space.sm },
    desk: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      minHeight: touch + 16,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
      backgroundColor: palette.plaster,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
    },
    deskMe: { borderColor: palette.navy, backgroundColor: palette.navySoft },
    seatNo: { width: 22, color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.small, textAlign: 'center' },
    deskName: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    mute: {
      width: touch,
      height: touch,
      borderRadius: touch / 2,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: palette.line,
      backgroundColor: palette.plaster,
    },
    muteOn: { backgroundColor: palette.inkSoft, borderColor: palette.inkSoft },
    duel: {
      flexDirection: 'row',
      borderRadius: radius.tile,
      overflow: 'hidden',
      borderBottomWidth: lip.md,
      borderBottomColor: palette.navyDeep,
    },
    duelSide: { flex: 1, paddingVertical: space.sm, paddingHorizontal: space.md, gap: 0 },
    duelRed: { backgroundColor: palette.teamRed },
    duelWhite: { backgroundColor: palette.teamWhite, alignItems: 'flex-end' },
    duelMid: { width: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.navyFill },
    duelVs: { fontFamily: DISPLAY_FONT, color: palette.chalk, fontSize: font.body },
    duelName: { fontSize: font.small, fontWeight: '800' },
    duelScore: { fontFamily: DISPLAY_FONT, fontSize: font.display - 4, fontVariant: ['tabular-nums'] },
    duelNote: { fontSize: font.caption, fontWeight: '700' },
    plates: { gap: space.xs, paddingVertical: 2 },
    plate: {
      minWidth: 76,
      maxWidth: 120,
      paddingHorizontal: space.sm,
      paddingVertical: 6,
      borderRadius: radius.md,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      alignItems: 'center',
    },
    plateMe: { backgroundColor: palette.navyFill, borderColor: palette.navyDeep },
    plateName: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    plateScore: { fontFamily: DISPLAY_FONT, color: palette.ink, fontSize: font.lead, fontVariant: ['tabular-nums'] },
    tick: {
      position: 'absolute',
      top: -5,
      right: -5,
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: palette.correctFill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stand: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      paddingVertical: space.xs + 2,
      paddingHorizontal: space.sm,
      borderRadius: radius.sm + 2,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.line,
    },
    standMe: { backgroundColor: palette.navyFill, borderBottomColor: palette.navy },
    rankDisc: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: palette.navySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rankText: { fontFamily: DISPLAY_FONT, color: palette.navy, fontSize: font.body },
    standName: { flex: 1, color: palette.ink, fontSize: font.body, fontWeight: '700' },
    standScore: { fontFamily: DISPLAY_FONT, color: palette.ink, fontSize: font.lead, fontVariant: ['tabular-nums'] },
  }),
);
