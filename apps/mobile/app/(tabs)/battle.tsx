import { useRankedAvailability } from '../../src/lib/use-ranked-availability';
/**
 * 對戰 tab (運動會): the player's ranked standing, one entry per ranked queue with its opening hours, friend rooms
 * and leaderboards. Queueing itself happens on /ranked; rooms are created or joined on /room.
 */
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SectionTitle } from '../../src/components/campus';
import { MenuGroup, MenuRow, Tag } from '../../src/components/game';
import { Icon } from '../../src/components/icons';
import { Banner, Button, Screen } from '../../src/components/ui';
import { rankTierLabel } from '../../src/lib/leaderboard.logic';
import { RankBadge } from '../../src/components/rank-badge';
import { queueOpenNow, rankedModeLabels, scheduleText } from '../../src/lib/remote-config.logic';
import type { AnswerMode } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../../src/theme';

const MODES: AnswerMode[] = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'];
const BLURB: Record<AnswerMode, string> = {
  MULTIPLE_CHOICE: '四選一，越快答對加分越多。',
  TEXT_ENTRY: '自己打出答案，可以跳過；別名、注音轉換與繁簡寫法都算。',
};
/** 極限攻防 takes the typed ranked queue when the release turns on quizDuel.ranked (same rule as /ranked). */
const DUEL_BLURB = '一對一看圖搶答，各有棋鐘倒數，講到關鍵字就算對。';

/** re-render once a minute so the open/closed hint follows the clock */
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export default function Battle() {
  const palette = usePalette();
  const styles = useStyles();
  const router = useRouter();
  const d = useDisplay((x) => x.display);
  const labels = rankedModeLabels(d.ui.answerModeLabels, d.quizDuel);
  const blurb = (m: AnswerMode) => (m === 'TEXT_ENTRY' && d.quizDuel.ranked ? DUEL_BLURB : BLURB[m]);
  const me = useSession((s) => s.me);
  const guest = !!me?.isGuest;
  const now = useMinute();
  const availability = useRankedAvailability();

  return (
    <Screen edges={[]}>
      <View style={styles.field}>
        <View style={styles.fieldHead}>
          <Icon name="flag" size={18} color={palette.chalk} />
          <Text style={styles.fieldTitle}>本季排位</Text>
        </View>
        <View style={styles.ratings}>
          {MODES.map((m) => {
            const r = me?.ratings.find((x) => x.answerMode === m);
            return (
              <View key={m} style={styles.rating}>
                <Text style={styles.ratingMode}>{labels[m]}</Text>
                {r ? <RankBadge tier={r.tier} size={56} /> : null}
                <Text style={styles.ratingNum}>{r ? r.rating : '—'}</Text>
                <Text style={styles.ratingNote}>
                  {r ? `${rankTierLabel(r.tier) ?? r.tier}・${r.wins} 勝 ${r.losses} 敗 ${r.draws} 和` : '還沒比過'}
                </Text>
              </View>
            );
          })}
        </View>
        <Text style={styles.fieldNote}>同時出題、伺服器計時；同分就是和局，不比毫秒。</Text>
      </View>
      {guest && d.roomsEnabled && (
        <Banner
          kind="info"
          text="訪客可以開好友房和朋友玩；排位賽要先綁定帳號。"
          action={{ label: '去綁定', onPress: () => router.push('/settings') }}
        />
      )}

      <SectionTitle>排位賽</SectionTitle>
      {MODES.map((m) => {
        const open = availability?.[m] === true && queueOpenNow(d.rankedSchedule[m], now);
        return (
          <View key={m} style={styles.lane}>
            <View
              style={[
                styles.laneBand,
                { backgroundColor: m === 'MULTIPLE_CHOICE' ? palette.teamRed : palette.navyFill },
              ]}
            />
            <View style={{ flex: 1, gap: space.xs }}>
              <View style={styles.laneHead}>
                <Text style={styles.laneTitle}>{labels[m]}排位</Text>
                <Tag
                  text={guest ? '需綁定' : !availability ? '待確認' : open ? '開放中' : '暫停開放'}
                  tone={open ? 'green' : 'navy'}
                />
              </View>
              <Text style={styles.laneBody}>{blurb(m)}兩種排位各自計分、各自排行。</Text>
              <View style={styles.laneTime}>
                <Icon name="clock" size={14} color={palette.inkSoft} />
                <Text style={styles.laneTimeText}>{scheduleText(d.rankedSchedule[m])}</Text>
              </View>
              <Button
                label={guest ? '綁定帳號後開放' : open ? '進入排位' : '目前未開放'}
                kind="secondary"
                icon={open && !guest ? 'chevron' : undefined}
                compact
                disabled={!open}
                onPress={() => router.push({ pathname: '/ranked', params: { mode: m } })}
              />
            </View>
          </View>
        );
      })}

      {d.roomsEnabled && (
        <>
          <SectionTitle>好友房</SectionTitle>
          <View style={styles.lane}>
            <View style={[styles.laneBand, { backgroundColor: palette.corgiDeep }]} />
            <View style={{ flex: 1, gap: space.xs }}>
              <Text style={styles.laneTitle}>和朋友一起考</Text>
              <Text style={styles.laneBody}>2–{d.room.maxPlayers} 人，同一局固定一種作答方式，不計排位積分。</Text>
              <Button
                label="開房或輸入房號"
                kind="secondary"
                icon="users"
                compact
                onPress={() => router.push('/room')}
              />
            </View>
          </View>
        </>
      )}
      <SectionTitle>榜單</SectionTitle>
      <MenuGroup>
        <MenuRow
          first
          icon="trophy"
          label="排行榜"
          value="排位、經典、主題"
          onPress={() => router.push('/leaderboard')}
        />
      </MenuGroup>
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    field: {
      backgroundColor: palette.navyFill,
      borderRadius: radius.lg,
      padding: space.md,
      gap: space.sm,
      borderBottomWidth: lip.md,
      borderBottomColor: palette.navyDeep,
    },
    fieldHead: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    fieldTitle: { color: palette.chalk, fontFamily: DISPLAY_FONT, fontSize: font.lead },
    ratings: { flexDirection: 'row', gap: space.sm },
    rating: {
      flex: 1,
      backgroundColor: palette.navyFill,
      borderRadius: radius.md,
      borderTopWidth: 3,
      borderTopColor: palette.chalk,
      paddingVertical: space.sm,
      paddingHorizontal: space.md,
    },
    ratingMode: { color: palette.chalk, fontSize: font.small, fontWeight: '800' },
    ratingNum: {
      color: palette.white,
      fontFamily: DISPLAY_FONT,
      fontSize: font.display - 6,
      fontVariant: ['tabular-nums'],
    },
    ratingNote: { color: palette.navySoft, fontSize: font.caption, fontWeight: '700' },
    fieldNote: { color: palette.navySoft, fontSize: font.small },
    lane: {
      flexDirection: 'row',
      gap: space.md,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      paddingLeft: space.md + 6,
      overflow: 'hidden',
    },
    laneBand: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 8 },
    laneHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    laneTitle: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.ink },
    laneBody: { color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.5 },
    laneTime: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    laneTimeText: { color: palette.inkSoft, fontSize: font.small, fontWeight: '700' },
  }),
);
