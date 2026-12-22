/**
 * Level rewards (GET /v1/me/level-rewards). Every level has a reward the player opens, and every fifth level is a big
 * one with 汪鑽. Nothing is shown until the server lists it, and the server pays each level once.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api, errorText, newKey } from '../lib/api';
import { useRefreshRewards } from '../lib/liveops';
import { stageChrome as ink } from '../lib/stage-chrome';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font } from '../theme';
import { CosmeticImage } from './cosmetics';
import { ResourceIcon } from './icons';
import { showPrize } from './RewardChest';
import { Button } from './ui';

export interface LevelReward {
  level: number;
  milestone: boolean;
  coins: number;
  gems: number;
  needsLink?: boolean;
  /** a cosmetic that is never sold; only some levels pay one */
  item?: LevelItem | null;
}
export interface LevelItem {
  itemId: string;
  name: string;
  type: string;
}
export interface LevelTrack {
  level: number;
  ready: LevelReward[];
  upcoming: LevelReward[];
  nextItem?: (LevelItem & { level: number }) | null;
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
      const r = await api<{ levels: number[]; coins: number; gems: number; items?: string[] }>(
        '/v1/me/level-rewards/claim',
        {
          method: 'POST',
          idempotencyKey: key.current,
        },
      );
      key.current = newKey();
      if (r.levels.length || r.items?.length)
        showPrize(
          r.items?.length ? `新的拔河夥伴「${r.items.join('」「')}」，到衣櫃換上` : '',
          { coins: r.coins, gems: r.gems },
          r.levels.length ? `等級 ${Math.max(...r.levels)} 獎勵` : '升級獎勵',
        );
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

/** The picture of a cosmetic a level pays; its art ships with the app. */
export function PetThumb({ item, size }: { item: LevelItem; size: number }) {
  return (
    <View style={{ width: size, height: size }}>
      {item.type === 'tug_pet' ? (
        <CosmeticImage type="tug_pet" assetId={item.itemId.replace('tug-pet-', 'tug_pet-')} />
      ) : null}
    </View>
  );
}

/** The next levels and what each pays, and how far the next free cosmetic is. */
export function LevelRoad({ track }: { track: LevelTrack }) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const next = track.nextItem;
  return (
    <View style={{ gap: 8 }}>
      <View style={s.steps}>
        {track.upcoming.map((r) => (
          <View
            key={r.level}
            style={[s.step, r.milestone && s.stepBig, !!r.item && s.stepItem]}
            accessible
            accessibilityLabel={`等級 ${r.level}：${r.coins} ${names.coins}${r.gems ? `、${r.gems} ${names.gems}` : ''}${r.item ? `、${r.item.name}` : ''}`}
          >
            <Text style={[s.stepLevel, r.milestone && { color: '#FFD04F' }]}>{r.level}</Text>
            {r.item ? <PetThumb item={r.item} size={34} /> : null}
            <Amount r={r} />
          </View>
        ))}
      </View>
      {next ? (
        <View style={s.next}>
          <PetThumb item={next} size={48} />
          <Text style={s.nextText}>
            等級 {next.level} 送「{next.name}」，再升 {next.level - track.level} 級
          </Text>
        </View>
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
      {track ? <LevelRoad track={data} /> : null}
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
  },
  cardReady: { borderColor: '#FFC93C', backgroundColor: '#243C66' },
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
  stepItem: { borderColor: '#B58CFF', backgroundColor: '#3A2C5E' },
  next: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: '#2C2350',
  },
  nextText: { flex: 1, color: '#EDE3FF', fontWeight: '800', fontSize: font.small + 1 },
  stepLevel: { color: ink.soft, fontFamily: DISPLAY_FONT, fontSize: font.lead },
});
