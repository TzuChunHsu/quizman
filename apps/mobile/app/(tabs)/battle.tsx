import { Image } from 'expo-image';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../src/lib/api';
import type { RankedSeasonView } from '../../src/lib/history.logic';
import { seasonRemaining } from '../../src/lib/lobby.logic';
import { ModeCard } from '../../src/components/lobby';
import { useRankedAvailability } from '../../src/lib/use-ranked-availability';
/**
 * 對戰 tab (運動會): the player's ranked standing, one entry per ranked queue with its opening hours, friend rooms
 * and leaderboards. Queueing itself happens on /ranked; rooms are created or joined on /room.
 */
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Screen } from '../../src/components/ui';
import { rankTierLabel } from '../../src/lib/leaderboard.logic';
import { RankBadge } from '../../src/components/rank-badge';
import { queueOpenNow } from '../../src/lib/remote-config.logic';
import type { AnswerMode } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT } from '../../src/theme';

const MODES: AnswerMode[] = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'];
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
  const router = useRouter();
  const d = useDisplay((x) => x.display);
  const me = useSession((s) => s.me);
  const guest = !!me?.isGuest;
  const now = useMinute();
  const availability = useRankedAvailability();
  const seasons = useQuery({
    queryKey: ['me', 'ranked'],
    queryFn: ({ signal }) => api<{ seasons: RankedSeasonView[] }>('/v1/me/ranked', { signal }),
    enabled: !!me && !guest,
    staleTime: 60000,
  });
  const current = seasons.data?.seasons.find((s) => s.current);
  const placed = me?.ratings.some((r) => r.games > 0);
  const remaining = seasonRemaining(current?.endsAt, now);
  return (
    <Screen edges={[]}>
      <View
        style={{
          aspectRatio: 1600 / 680,
          minHeight: 126,
          borderRadius: 18,
          overflow: 'hidden',
          justifyContent: 'center',
          backgroundColor: '#182844',
        }}
      >
        <Image
          source={
            placed
              ? require('../../assets/p0/ranked-season-arena.webp')
              : require('../../assets/stage/season-placement.webp')
          }
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
        <View style={{ width: '45%', marginLeft: '5%', gap: 5 }}>
          <Text
            style={{ color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 19 }}
            adjustsFontSizeToFit
            numberOfLines={2}
          >
            {current?.seasonName ?? '本季排位'}
          </Text>
          {remaining && (
            <Text style={{ color: '#F5B942', fontWeight: '700', fontSize: 13 }} numberOfLines={1} adjustsFontSizeToFit>
              {remaining}
            </Text>
          )}
          {!placed || !me ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Image
                source={require('../../assets/stage/emblem-unranked.webp')}
                style={{ width: 32, height: 32 }}
                contentFit="contain"
                accessible={false}
              />
              <Text adjustsFontSizeToFit numberOfLines={1} style={{ flexShrink: 1, color: '#FFE7B4' }}>
                尚未定級
              </Text>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {me.ratings
                .filter((r) => r.games > 0)
                .map((r) => (
                  <RankBadge key={r.answerMode} tier={r.tier} size={28} />
                ))}
            </View>
          )}
        </View>
      </View>
      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {MODES.map((m) => {
            const r = me?.ratings.find((x) => x.answerMode === m && x.games > 0);
            const open =
              (m !== 'TEXT_ENTRY' || d.quizDuel.ranked) &&
              availability?.[m] === true &&
              queueOpenNow(d.rankedSchedule[m], now);
            return (
              <ModeCard
                key={m}
                mode={m === 'TEXT_ENTRY' ? 'duel' : 'ranked'}
                title={m === 'TEXT_ENTRY' ? '極限攻防' : '選擇題'}
                caption={guest ? '需綁定帳號' : !open ? '目前休賽' : r ? (rankTierLabel(r.tier) ?? '排位') : '尚未定級'}
                onPress={() => {
                  if (guest) router.push('/settings');
                  else if (m !== 'TEXT_ENTRY' || d.quizDuel.ranked)
                    router.push({ pathname: '/ranked', params: { mode: m } });
                }}
              />
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {d.roomsEnabled && (
            <ModeCard mode="room" title="好友房" caption="開房或加入" onPress={() => router.push('/room')} />
          )}
          <ModeCard mode="board" title="排行榜" caption="前 100 名" onPress={() => router.push('/leaderboard')} />
        </View>
      </View>
    </Screen>
  );
}
