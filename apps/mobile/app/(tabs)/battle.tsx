/** 對戰 tab: ranked (per-mode schedule), friend rooms and leaderboards. Queueing itself happens on /ranked. */
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Chalk, Chalkboard, SectionTitle } from '../../src/components/campus';
import { Body, Button, Card, Screen } from '../../src/components/ui';
import { scheduleText } from '../../src/lib/remote-config.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { colors, font, space } from '../../src/theme';

const TIER: Record<string, string> = {
  BRONZE: '銅',
  SILVER: '銀',
  GOLD: '金',
  PLATINUM: '白金',
  DIAMOND: '鑽石',
  MASTER: '大師',
  GRANDMASTER: '宗師',
  LEGEND: '傳奇',
};

export default function Battle() {
  const router = useRouter();
  const d = useDisplay((x) => x.display);
  const me = useSession((s) => s.me);
  const guest = !!me?.isGuest;
  return (
    <Screen edges={[]}>
      <Chalkboard title="對戰教室" subtitle="同時出題、伺服器計時；同分為和局，不以毫秒分勝負。">
        {me?.ratings.length ? (
          <View style={styles.ratingRow}>
            {me.ratings.map((r) => (
              <Chalk key={r.answerMode} yellow>
                {d.ui.answerModeLabels[r.answerMode]} {r.rating}（{TIER[r.tier] ?? r.tier}）
              </Chalk>
            ))}
          </View>
        ) : (
          <Chalk>{guest ? '綁定帳號後即可參加排位賽。' : '本季尚未參加排位。'}</Chalk>
        )}
      </Chalkboard>

      <SectionTitle>排位賽</SectionTitle>
      {(['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).map((m) => (
        <Card key={m}>
          <View style={styles.modeHead}>
            <Text style={styles.modeTitle}>{d.ui.answerModeLabels[m]}排位</Text>
            <Text style={styles.schedule}>🕘 {scheduleText(d.rankedSchedule[m])}</Text>
          </View>
          <Body muted>
            {m === 'MULTIPLE_CHOICE' ? '四選一，越快答對加分越多。' : '輸入答案，可略過；別名與繁簡寫法皆可。'}
            兩種排位各自計分、各自排行。
          </Body>
          <Button
            label={guest ? '綁定帳號後開放' : '進入排位'}
            disabled={guest}
            onPress={() => router.push({ pathname: '/ranked', params: { mode: m } })}
          />
        </Card>
      ))}

      <SectionTitle>好友房</SectionTitle>
      <Card>
        <Body>開房邀請 2–12 位朋友，同一局固定一種作答方式；不計排位積分。</Body>
        <Button label="開房／輸入房號" onPress={() => router.push('/room')} />
      </Card>

      <SectionTitle>排行榜</SectionTitle>
      <Card onPress={() => router.push('/leaderboard')} label="排行榜">
        <Body>排位、經典與主題排行（訪客不列入排行）</Body>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  ratingRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  modeHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  modeTitle: { fontSize: font.title - 2, fontWeight: '800', color: colors.ink },
  schedule: { fontSize: font.small, color: colors.inkMuted },
});
