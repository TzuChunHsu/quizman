/** Arena lobby. Queue entry and live availability remain on /ranked. */
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { ArenaArtShade, ArenaBackdrop, ArenaTile, arenaInk } from '../../src/components/arena-stage';
import { RankBadge } from '../../src/components/rank-badge';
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
  const remaining = seasonRemaining(me?.rankedSeason?.endsAt, Date.now());
  const stacked = width < 340 || fontScale > 1.25;
  return (
    <Screen edges={[]} backdrop={<ArenaBackdrop />}>
      <View style={styles.column}>
        <View style={styles.season}>
          <Image
            source={
              ranked
                ? require('../../assets/round2/arena-season-active.webp')
                : require('../../assets/round2/arena-season-placement.webp')
            }
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            contentPosition={{ left: '100%', top: '50%' }}
            accessible={false}
          />
          <ArenaArtShade />
          <View style={styles.seasonCopy}>
            <Text style={styles.kicker}>競技場 · 賽季看板</Text>
            <Text style={styles.title} accessibilityRole="header">
              {me?.rankedSeason?.name ?? '本季段位'}
            </Text>
            {remaining && <Text style={styles.remaining}>{remaining}</Text>}
            {ranked ? (
              ranks.map((r) => (
                <View
                  key={r.answerMode}
                  style={styles.rank}
                  accessible
                  accessibilityLabel={`${labels[r.answerMode]}，${rankName(r.tier, r.division)}段位`}
                >
                  <RankBadge tier={r.tier} size={24} />
                  <Text style={styles.caption}>
                    {labels[r.answerMode]} · {rankName(r.tier, r.division)}
                  </Text>
                </View>
              ))
            ) : (
              <View style={styles.rank}>
                <Image
                  source={require('../../assets/stage/emblem-unranked.webp')}
                  style={styles.unranked}
                  contentFit="contain"
                  accessible={false}
                />
                <Text style={styles.caption}>尚未定級</Text>
              </View>
            )}
          </View>
        </View>
        <SeasonRewardClaim />
        <SeasonRewardStrip />
        <ArenaTile
          hero
          variant="ranked"
          title="競技"
          caption={guest ? '綁定帳號後即可參賽' : '一對一排位 · 登上擂台'}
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
            title="榜單"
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
  column: { flexGrow: 1, gap: 10 },
  season: {
    minHeight: 134,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#B89751',
    overflow: 'hidden',
    backgroundColor: '#142035',
    justifyContent: 'center',
  },
  seasonCopy: { maxWidth: '76%', padding: 13, gap: 4, alignItems: 'flex-start' },
  kicker: { color: arenaInk.brass, fontSize: 11, fontWeight: '900', letterSpacing: 1.6 },
  title: { color: arenaInk.text, fontFamily: DISPLAY_FONT, fontSize: 26 },
  remaining: { color: arenaInk.soft, fontWeight: '800', fontSize: 13 },
  rank: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  caption: { color: arenaInk.text, flexShrink: 1, fontSize: 13, fontWeight: '800' },
  unranked: { width: 26, height: 26 },
  mainEntry: { flexGrow: 3 },
  sideEntries: { flexDirection: 'row', flexGrow: 2, gap: 10 },
  sideEntry: { flex: 1, minWidth: 0 },
  stacked: { flexDirection: 'column' },
});
