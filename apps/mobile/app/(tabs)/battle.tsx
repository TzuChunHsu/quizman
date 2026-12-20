/** A single competitive entry. Queue selection and live availability are checked on /ranked. */
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { ModeCard } from '../../src/components/lobby';
import { RankBadge } from '../../src/components/rank-badge';
import { Screen } from '../../src/components/ui';
import { earnedRankings, rankTierLabel } from '../../src/lib/leaderboard.logic';
import { seasonRemaining } from '../../src/lib/lobby.logic';
import { rankedModeLabels } from '../../src/lib/remote-config.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT } from '../../src/theme';

export default function Battle() {
  const router = useRouter();
  const d = useDisplay((x) => x.display);
  const me = useSession((s) => s.me);
  const guest = !!me?.isGuest;
  const labels = rankedModeLabels(d.ui.answerModeLabels, d.quizDuel);
  // /me provides current-season ratings; do not fetch season history or poll queue availability for this hub.
  const ranks = earnedRankings(me?.ratings, guest);
  const ranked = ranks.length > 0;
  const remaining = seasonRemaining(me?.rankedSeason?.endsAt, Date.now());
  return (
    <Screen edges={[]}>
      <View style={styles.season}>
        <Image
          source={
            ranked
              ? require('../../assets/p0/ranked-season-arena.webp')
              : require('../../assets/stage/season-placement.webp')
          }
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
        <View style={styles.seasonCopy}>
          <Text style={styles.title} accessibilityRole="header" numberOfLines={2} adjustsFontSizeToFit>
            {me?.rankedSeason?.name ?? '本季段位'}
          </Text>
          {remaining && <Text style={styles.remaining}>{remaining}</Text>}
          {ranked ? (
            ranks.map((r) => (
              <View
                key={r.answerMode}
                style={styles.rank}
                accessible
                accessibilityLabel={`${labels[r.answerMode]}，${rankTierLabel(r.tier)}段位`}
              >
                <RankBadge tier={r.tier} size={26} />
                <Text style={styles.caption} numberOfLines={1} adjustsFontSizeToFit>
                  {labels[r.answerMode]} · {rankTierLabel(r.tier)}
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
              <Text style={styles.caption} numberOfLines={1} adjustsFontSizeToFit>
                尚未定級
              </Text>
            </View>
          )}
        </View>
      </View>
      <View style={styles.entries}>
        <ModeCard
          mode="ranked"
          title="競技"
          caption={guest ? '需綁定帳號' : '與對手較量'}
          onPress={() => router.push(guest ? '/settings' : '/ranked')}
        />
        {d.roomsEnabled && (
          <ModeCard mode="room" title="好友房" caption="開房或加入" onPress={() => router.push('/room')} />
        )}
        <ModeCard mode="board" title="榜單" caption="前 100 名" onPress={() => router.push('/leaderboard')} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  season: {
    aspectRatio: 1600 / 680,
    minHeight: 140,
    borderRadius: 18,
    overflow: 'hidden',
    justifyContent: 'center',
    backgroundColor: '#182844',
  },
  seasonCopy: { width: '45%', marginLeft: '5%', gap: 4 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 19 },
  remaining: { color: '#F5B942', fontWeight: '700', fontSize: 13 },
  rank: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  caption: { flexShrink: 1, color: '#FFE7B4', fontWeight: '700' },
  unranked: { width: 32, height: 32 },
  entries: { flexDirection: 'row', gap: 8 },
});
