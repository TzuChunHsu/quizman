/** Arena lobby. Queue entry and live availability remain on /ranked. */
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { ArenaBackdrop, ArenaTile } from '../../src/components/arena-stage';
import { RankPlaceBadge } from '../../src/components/rating-change';
import { SeasonRewardClaim, SeasonRewardStrip } from '../../src/components/season-rewards';
import { Screen } from '../../src/components/ui';
import { earnedRankings } from '../../src/lib/leaderboard.logic';
import { seasonRemaining } from '../../src/lib/lobby.logic';
import { rankName } from '../../src/lib/ranked-result.logic';
import { rankedModeLabels } from '../../src/lib/remote-config.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT } from '../../src/theme';

export default function Battle() {
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const d = useDisplay((x) => x.display);
  const me = useSession((s) => s.me);
  const guest = !!me?.isGuest;
  const labels = rankedModeLabels(d.ui.answerModeLabels, d.quizDuel);
  // /me provides current-season ratings; this hub does not fetch history or poll queues.
  const ranks = earnedRankings(me?.ratings, guest);
  const ranked = ranks.length > 0;
  const top = [...ranks].sort((a, b) => b.rating - a.rating)[0];
  const remaining = seasonRemaining(me?.rankedSeason?.endsAt, Date.now());
  const stacked = width < 340 || fontScale > 1.25;
  return (
    <Screen edges={[]} backdrop={<ArenaBackdrop />}>
      <View style={styles.column}>
        <View style={styles.season}>
          {top ? (
            <RankPlaceBadge tier={top.tier} division={top.division} size={92} />
          ) : (
            <Image
              source={require('../../assets/stage/emblem-unranked.webp')}
              style={styles.unranked}
              contentFit="contain"
              accessible={false}
            />
          )}
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.seasonHead}>
              <Text style={styles.title} accessibilityRole="header">
                {me?.rankedSeason?.name ?? '本季段位'}
              </Text>
              {remaining && <Text style={styles.remaining}>{remaining}</Text>}
            </View>
            {ranked ? (
              ranks.map((r) => (
                <Text key={r.answerMode} style={styles.caption}>
                  {labels[r.answerMode]}　{rankName(r.tier, r.division)}
                </Text>
              ))
            ) : (
              <Text style={styles.caption}>打完定級賽就有段位</Text>
            )}
          </View>
        </View>
        <SeasonRewardClaim />
        <SeasonRewardStrip />
        <ArenaTile
          hero
          variant="ranked"
          title="排位競技"
          caption={guest ? '綁定帳號後即可參賽' : '1 對 1 即時對決'}
          onPress={() => router.push(guest ? '/settings?section=account' : '/ranked')}
          style={styles.mainEntry}
        />
        <View style={[styles.sideEntries, stacked && styles.stacked]}>
          {d.roomsEnabled && (
            <ArenaTile
              variant="room"
              title="好友房"
              caption="開房或加入"
              onPress={() => router.push('/room')}
              style={styles.sideEntry}
            />
          )}
          <ArenaTile
            variant="board"
            title="排行榜"
            caption="本季前 100 名"
            onPress={() => router.push('/leaderboard')}
            style={styles.sideEntry}
          />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  column: { flexGrow: 1, gap: 12 },
  season: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 100 },
  seasonHead: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 30, lineHeight: 40 },
  remaining: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 17 },
  caption: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 24 },
  unranked: { width: 84, height: 84 },
  mainEntry: { flexGrow: 3 },
  sideEntries: { flexDirection: 'row', flexGrow: 2, gap: 4 },
  sideEntry: { flex: 1, minWidth: 0 },
  stacked: { flexDirection: 'column' },
});
