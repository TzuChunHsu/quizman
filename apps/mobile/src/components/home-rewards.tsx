/** What waits for the player: one strip on the home page, and the rewards themselves on the missions page. */
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLiveOps } from '../lib/liveops';
import type { LiveOps } from '../lib/liveops.logic';
import { missionsQuery } from '../lib/missions-query';
import { tapFeedback } from '../lib/tap';
import { useSession } from '../state/session';
import { DISPLAY_FONT } from '../theme';
import { LeanFace, TONE, type Tone } from './block';
import { LevelRewards, useLevelRewards } from './level-rewards';
import { ClubCard, SupplyCard } from './liveops';
import { SeasonRewardClaim, useSeasonRewards } from './season-rewards';

type Message = (m: { kind: 'error' | 'success'; text: string }) => void;

/** One leaning line of news with something behind it. */
export function Strip({
  text,
  label,
  tone = 'blue',
  onPress,
}: {
  text: string;
  label?: string;
  tone?: Tone;
  onPress?: () => void;
}) {
  return (
    <Pressable
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={label ?? text}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={s.strip}
    >
      {({ pressed }) => (
        <>
          <LeanFace tone={tone} depth={4} pressed={pressed} />
          <Text numberOfLines={1} style={[s.text, { color: TONE[tone].text }]}>
            {text}
          </Text>
        </>
      )}
    </Pressable>
  );
}

/** Which rewards beside the missions can be claimed right now. */
function useWaiting(liveops: LiveOps | undefined) {
  const guest = !!useSession((x) => x.me?.isGuest);
  const levels = useLevelRewards().data?.ready.some((r) => !r.needsLink) ?? false;
  const season = (useSeasonRewards().data?.ready.length ?? 0) > 0;
  const w = liveops?.weeklySupply;
  const supply = !guest && !!w?.nextDay && !w.claimedToday;
  const club = !!liveops?.clubPass?.active && !liveops.clubPass.dailyClaimed;
  return { levels, season, supply, club, count: [levels, season, supply, club].filter(Boolean).length };
}

/** Every reward that waits on the missions page: the missions and chests and what stands above them. One number everywhere. */
export function useRewardCount(liveops: LiveOps | undefined): number {
  const missions = useQuery({ ...missionsQuery, enabled: false }).data;
  return useWaiting(liveops).count + (missions?.enabled ? missions.claimable : 0);
}

/** On the home page: how many rewards wait, which leads to them; with none, whatever the page has to say instead. */
export function HomeRewards({ count, children }: { count: number; children?: ReactNode }) {
  const router = useRouter();
  if (!count) return children;
  return <Strip tone="green" text={`有 ${count} 份獎勵等你領`} onPress={() => router.push('/missions')} />;
}

/** At the top of the missions page: every reward that waits, each with its own key. */
export function WaitingRewards({ onMessage }: { onMessage: Message }) {
  const liveops = useLiveOps().data;
  const w = useWaiting(liveops);
  if (!w.count) return null;
  return (
    <View style={{ gap: 12 }}>
      <SeasonRewardClaim />
      <LevelRewards />
      {w.supply ? <SupplyCard liveops={liveops} onMessage={onMessage} /> : null}
      {w.club ? <ClubCard liveops={liveops} onMessage={onMessage} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  strip: { minHeight: 42, paddingBottom: 4, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 24 },
});
