/** 對戰紀錄 on the player's page: the last matches, from the phone. The whole month is one tap away. */
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { matchResult, matchTitle, whenText } from '../lib/history.logic';
import { useMatchLog } from '../lib/match-log';
import { matchLogSummary } from '../lib/match-log.logic';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT } from '../theme';
import { SkeletonRows } from './campus';
import { HistoryEntry } from './history-entry';
import { Button } from './ui';

const LATEST = 3;

export function MatchLog() {
  const router = useRouter();
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const log = useMatchLog();
  const rows = log.data ?? [];
  return (
    <View style={{ gap: 9 }}>
      <View style={s.head}>
        <Text accessibilityRole="header" style={s.title}>
          對戰紀錄
        </Text>
        {rows.length ? <Text style={s.note}>{matchLogSummary(rows)}</Text> : null}
      </View>
      {log.isLoading ? <SkeletonRows rows={2} /> : null}
      {log.data && !rows.length ? (
        <Text style={s.note}>近 30 天沒有對戰。打一場排位或開個好友房，紀錄就會出現在這裡。</Text>
      ) : null}
      {rows.slice(0, LATEST).map((m) => (
        <HistoryEntry
          key={m.match_id}
          when={whenText(m.ended_at)}
          title={matchTitle(m, labels)}
          result={matchResult(m)}
        />
      ))}
      {log.data ? (
        <Button
          label={rows.length ? '看全部對戰紀錄' : '查看或補回紀錄'}
          kind="secondary"
          compact
          onPress={() => router.push({ pathname: '/history', params: { tab: 'MATCH' } })}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 12 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 33, flexGrow: 1 },
  note: { color: '#DCE6FF', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 21 },
});
