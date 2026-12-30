/**
 * Ranked season rewards (GET /v1/me/season-rewards): the higher the tier reached in a season, the bigger the reward
 * at its end. The strip shows what the player has secured so far and opens the whole ladder; the claim card shows
 * once a finished season has something to open.
 */
import { useClaimGate } from '../lib/use-claim-gate';
import { CutPanel } from './block';
import { Image } from 'expo-image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { api, errorText, newKey } from '../lib/api';
import { cue } from '../lib/feedback';
import { rankTierLabel } from '../lib/leaderboard.logic';
import { refreshGrant } from '../lib/reward-refresh';
import { seasonRemaining } from '../lib/lobby.logic';
import { stageChrome as ink } from '../lib/stage-chrome';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font } from '../theme';
import { Sheet } from './game';
import { ResourceIcon } from './icons';
import { RankBadge } from './rank-badge';
import { showPrize } from './RewardChest';
import { Button } from './ui';

const SEASON_FRAME = require('../../assets/r4/ranked-season-frame.webp') as number;
const SEASON_PLATE = require('../../assets/r4/ranked-season-nameplate.webp') as number;

interface Prize {
  coins: number;
  gems: number;
  items: string[];
}
interface SeasonRewards {
  ready: (Prize & { seasonId: string; seasonName: string; tier: string; games: number; wins: number })[];
  season: { name: string; endsAt: string } | null;
  minGames: number;
  current: { tier: string; games: number; qualified: boolean } | null;
  legendTopN: number;
  legendMinGames: number;
  legendFloor: number;
  resetPct: number;
  initial: number;
  resetCap: number;
  tiers: (Prize & { tier: string; from: number | null })[];
}

export function useSeasonRewards() {
  const me = useSession((x) => x.me);
  return useQuery({
    queryKey: ['me', 'season-rewards', me?.userId],
    queryFn: ({ signal }) => api<SeasonRewards>('/v1/me/season-rewards', { signal }),
    enabled: !!me && !me.isGuest,
    staleTime: 60_000,
  });
}

function PrizeLine({ p }: { p: Prize }) {
  return (
    <View style={s.prize}>
      <ResourceIcon kind="coins" size={19} />
      <Text style={s.amount}>{p.coins}</Text>
      {p.gems ? (
        <>
          <ResourceIcon kind="gems" size={19} />
          <Text style={s.amount}>{p.gems}</Text>
        </>
      ) : null}
    </View>
  );
}

/** What the season pays right now, and the ladder behind it. */
export function SeasonRewardStrip() {
  const { data } = useSeasonRewards();
  const [open, setOpen] = useState(false);
  if (!data?.season) return null;
  const now = data.current;
  const reached = now ? data.tiers.findIndex((t) => t.tier === now.tier) : -1;
  const next = data.tiers[reached + 1];
  const shown = data.tiers[Math.max(0, reached)]!;
  const missing = Math.max(0, data.minGames - (now?.games ?? 0));
  const line = missing ? `再打 ${missing} 場就能領` : `已確定拿到${rankTierLabel(shown.tier)}獎勵`;
  return (
    <>
      <CutPanel
        cut={14}
        lip={5}
        label={`賽季獎勵：${line}，查看全部段位`}
        onPress={() => setOpen(true)}
        style={s.strip}
      >
        <RankBadge tier={shown.tier} size={54} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.title} numberOfLines={1}>
            賽季獎勵
          </Text>
          <Text style={s.note} numberOfLines={2}>
            {line}
          </Text>
        </View>
        <PrizeLine p={shown} />
      </CutPanel>
      <Sheet visible={open} title="賽季獎勵" onClose={() => setOpen(false)}>
        <Text style={s.lead}>
          {[seasonRemaining(data.season.endsAt, Date.now()), next ? `下一段：${rankTierLabel(next.tier)}` : null]
            .filter(Boolean)
            .join('　')}
        </Text>
        {data.tiers.some((t) => t.items.length) ? (
          <View style={s.looks} accessible={false}>
            <Image source={SEASON_FRAME} style={{ width: 92, height: 92 }} contentFit="contain" />
            <Image source={SEASON_PLATE} style={{ flex: 1, height: 64 }} contentFit="contain" />
          </View>
        ) : null}
        {[...data.tiers].reverse().map((t) => {
          const i = data.tiers.indexOf(t);
          const mine = i === reached;
          return (
            <CutPanel key={t.tier} cut={14} lip={5} gold={mine} tone={i > reached ? 'deep' : 'panel'} style={s.row}>
              <RankBadge tier={t.tier} size={48} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.title}>{rankTierLabel(t.tier)}</Text>
                <Text style={s.note}>
                  {t.tier === 'LEGEND'
                    ? `季末 ${data.legendFloor ?? 1900} 分以上、滿 ${data.legendMinGames ?? 30} 場者前 ${data.legendTopN} 名`
                    : i === 0
                      ? `滿 ${data.minGames} 場`
                      : `${t.from} 分`}
                  {t.items.length ? `　${t.items.join('、')}` : ''}
                </Text>
              </View>
              <PrizeLine p={t} />
            </CutPanel>
          );
        })}
        <Text style={s.note}>
          同一模式滿 {data.minGames}{' '}
          場，依本季最高段位發獎，兩種模式擇優領一次。傳奇以季末排名為準，另獲個人檔案專屬賽季傳奇徽章。
          {'\n'}換季時，保留結算積分與 {data.initial ?? 1000} 分差距的 {data.resetPct ?? 65}%，最高從{' '}
          {data.resetCap ?? 1799} 分開始。前五場基礎升降分為 1.5 倍。
        </Text>
        <Button label="知道了" kind="secondary" onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

/** The reward of a finished season, until it is opened. */
export function SeasonRewardClaim() {
  const { data } = useSeasonRewards();
  const qc = useQueryClient();
  const key = useRef(newKey());
  const { busy, begin, finish } = useClaimGate(false);
  const [error, setError] = useState<string | null>(null);
  const r = data?.ready[0];
  if (!r) return null;
  const claim = async () => {
    if (!begin(true)) return;
    setError(null);
    try {
      const paid = await api<Prize & { alreadyClaimed: boolean }>(`/v1/me/season-rewards/${r.seasonId}/claim`, {
        method: 'POST',
        idempotencyKey: key.current,
      });
      key.current = newKey();
      if (!paid.alreadyClaimed) {
        cue('rank_up');
        showPrize(
          paid.items.length ? `獲得造型：${paid.items.join('、')}` : '',
          { coins: paid.coins, gems: paid.gems },
          '賽季獎勵',
          undefined,
          { chest: 'gold', mood: 'win' },
        );
      }
      await refreshGrant(qc, 'season-rewards', !!paid.items?.length);
    } catch (e) {
      setError(errorText(e));
    } finally {
      finish();
    }
  };
  return (
    <CutPanel gold style={{ gap: 12 }}>
      <View style={s.claimHead}>
        <RankBadge tier={r.tier} size={76} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={s.claimTitle}>{r.seasonName}結算</Text>
          <Text style={s.note}>
            最高{rankTierLabel(r.tier)}段位　打 {r.games} 場贏 {r.wins} 場
          </Text>
          <PrizeLine p={r} />
        </View>
      </View>
      <Button label="打開賽季獎勵" busy={busy} onPress={() => void claim()} />
      {error ? <Text style={s.error}>{error}</Text> : null}
    </CutPanel>
  );
}

const s = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 6 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.body },
  looks: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lead: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: font.body },
  note: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.small, lineHeight: 20 },
  prize: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  amount: { color: '#FFE9A3', fontFamily: DISPLAY_FONT, fontSize: font.body },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  claimHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  claimTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.title },
  error: { fontFamily: DISPLAY_FONT, color: ink.flame, fontSize: font.small },
});
