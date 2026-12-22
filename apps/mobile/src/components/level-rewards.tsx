/**
 * Level rewards (GET /v1/me/level-rewards). Every level has a reward the player opens, and every fifth level is a big
 * one with 汪鑽. Nothing is shown until the server lists it, and the server pays each level once.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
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
  /** `quiet` when the caller shows the reward itself */
  const claim = async (quiet = false) => {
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
      if (!quiet && (r.levels.length || r.items?.length))
        showPrize(
          r.items?.length ? `新造型「${r.items.join('」「')}」，到衣櫃換上` : '',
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

const KIND: Record<string, string> = { tug_pet: '夥伴', title: '稱號' };

/** The picture of a cosmetic a level pays; its art ships with the app. */
export function PetThumb({ item, size }: { item: LevelItem; size: number }) {
  return (
    <View style={{ width: size, height: size }}>
      {item.type === 'tug_pet' ? (
        <CosmeticImage type="tug_pet" assetId={item.itemId.replace('tug-pet-', 'tug_pet-')} />
      ) : (
        <View style={s.titleGift}>
          <Text allowFontScaling={false} style={[s.titleGiftText, { fontSize: size * 0.36, lineHeight: size * 0.5 }]}>
            稱號
          </Text>
        </View>
      )}
    </View>
  );
}

const MEDAL = {
  now: { source: require('../../assets/r6/level-node-now.webp') as number, size: 46 },
  next: { source: require('../../assets/r6/level-node-next.webp') as number, size: 42 },
  big: { source: require('../../assets/r6/level-node-big.webp') as number, size: 54 },
};

/** One stop on the road: the level number in the middle of its painted medal. */
function Medal({ level, kind }: { level: number; kind: keyof typeof MEDAL }) {
  const { source, size } = MEDAL[kind];
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Image source={source} style={StyleSheet.absoluteFill} transition={0} accessible={false} />
      <Text allowFontScaling={false} style={[s.nodeText, { fontSize: size * (level > 99 ? 0.29 : 0.36) }]}>
        {level}
      </Text>
    </View>
  );
}

/** The road ahead: one path from the level just reached through the next ones, each with what it pays. */
export function LevelRoad({ track }: { track: LevelTrack }) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const next = track.nextItem;
  return (
    <View style={{ gap: 8 }}>
      <View style={s.road}>
        <View style={s.stop} accessible accessibilityLabel={`目前等級 ${track.level}`}>
          <View style={[s.line, { left: '50%' }]} />
          <View style={s.nodeRow}>
            <Medal level={track.level} kind="now" />
          </View>
          <Text style={s.now}>現在</Text>
        </View>
        {track.upcoming.map((r, i) => (
          <View
            key={r.level}
            style={s.stop}
            accessible
            accessibilityLabel={`等級 ${r.level}：${r.coins} ${names.coins}${r.gems ? `、${r.gems} ${names.gems}` : ''}${r.item ? `、${r.item.name}` : ''}`}
          >
            <View style={[s.line, i === track.upcoming.length - 1 && { right: '50%' }]} />
            <View style={s.nodeRow}>
              <Medal level={r.level} kind={r.milestone ? 'big' : 'next'} />
            </View>
            {r.item ? <PetThumb item={r.item} size={34} /> : null}
            <View style={s.pay}>
              <ResourceIcon kind="coins" size={15} />
              <Text style={s.payText}>{r.coins}</Text>
            </View>
            {r.gems ? (
              <View style={s.pay}>
                <ResourceIcon kind="gems" size={15} />
                <Text style={s.payText}>{r.gems}</Text>
              </View>
            ) : null}
          </View>
        ))}
      </View>
      {next ? (
        <View style={s.next}>
          <PetThumb item={next} size={44} />
          <Text style={s.nextText}>
            再升 {next.level - track.level} 級送{KIND[next.type] ?? '造型'}「{next.name}」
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
  titleGift: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '22%',
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#FFF1C2',
    backgroundColor: '#C98A1C',
    alignItems: 'center',
  },
  titleGiftText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT },
  road: { flexDirection: 'row' },
  stop: { flex: 1, alignItems: 'center', gap: 1 },
  line: { position: 'absolute', left: 0, right: 0, top: 24, height: 6, backgroundColor: '#3E5F9C' },
  nodeRow: { height: 54, alignItems: 'center', justifyContent: 'center' },
  nodeText: { color: '#4A2300', fontFamily: DISPLAY_FONT, textAlign: 'center', includeFontPadding: false },
  now: { color: '#FFD0C4', fontSize: 13, fontWeight: '800' },
  pay: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  payText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 19 },
  next: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  nextText: { flexShrink: 1, color: '#EDE3FF', fontWeight: '800', fontSize: font.small + 1 },
});
