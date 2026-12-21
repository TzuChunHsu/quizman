/**
 * Level rewards (GET /v1/me/level-rewards). Every level has a reward the player opens, and every fifth level is a big
 * one with 汪鑽. Nothing is shown until the server lists it, and the server pays each level once.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api, errorText, newKey } from '../lib/api';
import { cue } from '../lib/feedback';
import { useRefreshRewards } from '../lib/liveops';
import { stageChrome as ink } from '../lib/stage-chrome';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font } from '../theme';
import { ResourceIcon } from './icons';
import { showPrize } from './RewardChest';
import { Button } from './ui';

export interface LevelReward {
  level: number;
  milestone: boolean;
  coins: number;
  gems: number;
  needsLink?: boolean;
}
export interface LevelTrack {
  level: number;
  ready: LevelReward[];
  upcoming: LevelReward[];
}

export function useLevelRewards() {
  const me = useSession((s) => s.me);
  return useQuery({
    queryKey: ['me', 'level-rewards', me?.userId, me?.xp.level],
    queryFn: ({ signal }) => api<LevelTrack>('/v1/me/level-rewards', { signal }),
    enabled: !!me,
    staleTime: 60_000,
  });
}

/** Opens every reward that is ready; one key per attempt, so a retry never pays twice. */
export function useClaimLevels() {
  const qc = useQueryClient();
  const refresh = useRefreshRewards();
  const key = useRef(newKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const claim = async () => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ levels: number[]; coins: number; gems: number }>('/v1/me/level-rewards/claim', {
        method: 'POST',
        idempotencyKey: key.current,
      });
      key.current = newKey();
      if (r.levels.length) {
        cue('level_up');
        showPrize('', { coins: r.coins, gems: r.gems }, `等級 ${Math.max(...r.levels)} 獎勵`);
      }
      await Promise.all([qc.invalidateQueries({ queryKey: ['me', 'level-rewards'] }), refresh()]);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { claim, busy, error };
}

function Amount({ r }: { r: LevelReward }) {
  return (
    <View style={s.amounts}>
      <ResourceIcon kind="coins" size={18} />
      <Text style={s.amount}>{r.coins}</Text>
      {r.gems ? (
        <>
          <ResourceIcon kind="gems" size={18} />
          <Text style={s.amount}>{r.gems}</Text>
        </>
      ) : null}
    </View>
  );
}

/** `track` also lists the next levels (player page); without it only a ready reward shows (home page). */
export function LevelRewards({ track = false }: { track?: boolean }) {
  const q = useLevelRewards();
  const router = useRouter();
  const names = useDisplay((x) => x.display.resources.displayNames);
  const { claim, busy, error } = useClaimLevels();
  const data = q.data;
  if (!data) return null;
  const open = data.ready.filter((r) => !r.needsLink);
  const held = data.ready.length > 0 && open.length === 0;
  if (!track && !open.length) return null;
  const coins = open.reduce((n, r) => n + r.coins, 0);
  const gems = open.reduce((n, r) => n + r.gems, 0);
  return (
    <View style={[s.card, open.length > 0 && s.cardReady]}>
      <Text accessibilityRole="header" style={s.title}>
        {open.length ? `升到等級 ${data.level}，獎勵等你領` : '升級獎勵'}
      </Text>
      {open.length ? (
        <Button
          label="領取"
          busy={busy}
          accessibilityHint={`${coins} ${names.coins}${gems ? `、${gems} ${names.gems}` : ''}`}
          detail={<Amount r={{ level: 0, milestone: false, coins, gems }} />}
          onPress={() => void claim()}
        />
      ) : null}
      {error ? <Text style={s.error}>{error}</Text> : null}
      {track && held ? (
        <Button
          label="綁定帳號後領取"
          kind="secondary"
          compact
          onPress={() => router.push('/settings?section=account')}
        />
      ) : null}
      {track ? (
        <View style={s.steps}>
          {data.upcoming.map((r) => (
            <View
              key={r.level}
              style={[s.step, r.milestone && s.stepBig]}
              accessible
              accessibilityLabel={`等級 ${r.level}：${r.coins} ${names.coins}${r.gems ? `、${r.gems} ${names.gems}` : ''}`}
            >
              <Text style={[s.stepLevel, r.milestone && { color: '#FFD04F' }]}>{r.level}</Text>
              <Amount r={r} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    gap: 10,
    padding: 14,
    borderRadius: 20,
    backgroundColor: ink.panel,
    borderWidth: 2,
    borderColor: '#324766',
    borderBottomWidth: 6,
    borderBottomColor: '#0D1729',
  },
  cardReady: { borderColor: '#FFC93C', borderBottomColor: '#A95A06', backgroundColor: '#243C66' },
  title: { color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: font.lead },
  error: { color: ink.flame, fontSize: font.small },
  amounts: { flexDirection: 'row', alignItems: 'center', gap: 3, flexWrap: 'wrap', justifyContent: 'center' },
  amount: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.small + 1 },
  steps: { flexDirection: 'row', gap: 6 },
  step: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: ink.panelInset,
    borderWidth: 1.5,
    borderColor: '#2B3E5E',
  },
  stepBig: { borderColor: '#FFC93C', backgroundColor: '#3A2C12' },
  stepLevel: { color: ink.soft, fontFamily: DISPLAY_FONT, fontSize: font.lead },
});
