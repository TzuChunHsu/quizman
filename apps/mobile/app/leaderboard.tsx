import { Segmented } from '../src/components/game';
import { stageChrome as ink } from '../src/lib/stage-chrome';
/** Seasonal ranked leaderboards per answer mode. The server remains authoritative for tier and position. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArenaArtShade, ArenaBackdrop, arenaInk } from '../src/components/arena-stage';
import { Image } from 'expo-image';
import { Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { PlayerBanner, PlayerFace } from '../src/components/player-card';
import { RankBadge } from '../src/components/rank-badge';
import { useCosmeticEquipment, useOpponentOutfits } from '../src/lib/cosmetics';
import type { PlayerLooks } from '../src/lib/cosmetics.logic';
import {
  myRankPath,
  myRankUpdatedText,
  placeLabel,
  rankTierLabel,
  type MyRankEntry,
} from '../src/lib/leaderboard.logic';
import type { AnswerMode } from '../src/lib/types';
import { rankedModeLabels } from '../src/lib/remote-config.logic';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, radius, space } from '../src/theme';

interface Entry {
  rank: number;
  name: string;
  rating?: number;
  tier?: string;
  /** what the player wears; the top rows only, never for a player under an alias */
  looks?: PlayerLooks;
}

export default function Leaderboard() {
  const baseLabels = useDisplay((x) => x.display.ui.answerModeLabels);
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  const me = useSession((x) => x.me);
  const staleTime = useSession((s) => s.settings.lowDataMode) ? 120_000 : 30_000;
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const path = `/v1/leaderboards/ranked?answerMode=${mode}&top=100`;
  const q = useQuery({
    queryKey: ['board', path],
    staleTime,
    queryFn: ({ signal }) => api<{ entries: Entry[] }>(path, { auth: false, signal }),
  });
  const minePath = myRankPath('ranked', mode);
  const mine = useQuery({
    queryKey: ['board-mine', me?.userId, minePath],
    enabled: !!me && !me.isGuest,
    staleTime,
    queryFn: ({ signal }) => api<{ entry: MyRankEntry | null }>(minePath, { signal }),
  });
  const value = (e: Entry) => `${e.rating ?? '—'}`;
  const sub = (e: Entry) => rankTierLabel(e.tier) ?? '';
  const entries = q.data?.entries ?? [];
  const top = entries.filter((e) => e.rank <= 3).slice(0, 3);
  const rest = entries.filter((e) => !top.includes(e));

  const labels = rankedModeLabels(baseLabels, quizDuel);
  // the board never names a user id, so the place on it is the key
  const worn = useOpponentOutfits(
    entries.filter((e) => e.looks).map((e) => ({ userId: String(e.rank), looks: e.looks })),
    undefined,
  );
  const outfit = useCosmeticEquipment();
  const own = mine.data?.entry;
  return (
    <Screen scroll={false} backdrop={<ArenaBackdrop />}>
      <FlatList
        data={rest}
        keyExtractor={(e) => String(e.rank) + ':' + e.name}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <Segmented
              label="作答方式"
              hideLabel
              options={(['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).map((key) => ({ value: key, label: labels[key] }))}
              value={mode}
              onChange={setMode}
            />
            <View style={styles.seasonHeader}>
              <Text accessibilityRole="header" style={styles.season}>
                本季前 100 名
              </Text>
              <Text style={styles.seasonNote}>積分榜</Text>
            </View>

            {mine.data ? (
              own ? (
                <View style={styles.placeRow}>
                  <Place rank={own.rank} floor={own.rankFloor} />
                  <PlayerBanner
                    nickname={me?.nickname ?? '你'}
                    outfit={outfit.data}
                    side="red"
                    faceSize={48}
                    style={{ flex: 1, minHeight: 72, borderColor: '#FFE27A' }}
                    note={own.topPct ? `約前 ${own.topPct}%` : (myRankUpdatedText(own) ?? '你在這裡')}
                    right={<Text style={styles.value}>{own.rating}</Text>}
                  />
                </View>
              ) : (
                <View style={styles.mine}>
                  <Text style={styles.mineText}>打一場排位，你的名字就會出現在這裡</Text>
                </View>
              )
            ) : null}

            {q.isLoading ? (
              <View style={styles.stateRow} accessibilityLiveRegion="polite">
                <ActivityIndicator color={score.gold} />
                <Text style={styles.stateDetail}>正在更新本季排名</Text>
              </View>
            ) : q.error ? (
              <View style={styles.statePanel}>
                <Text style={styles.stateTitle}>暫時讀不到榜單</Text>
                <Text style={styles.stateDetail}>{errorText(q.error)}</Text>
                <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void q.refetch()}>
                  <Text style={styles.tabLabel}>重新讀取</Text>
                </Pressable>
              </View>
            ) : entries.length === 0 ? (
              <View style={[styles.statePanel, styles.empty]}>
                <Image
                  source={require('../assets/round2/arena-leaderboard.webp')}
                  style={styles.emptyArt}
                  contentPosition={{ left: '50%', top: '25%' }}
                  contentFit="cover"
                  accessible={false}
                />
                <ArenaArtShade color={score.surface} />
                <Text accessibilityRole="header" style={styles.stateTitle}>
                  榜首席位等你
                </Text>
                <Text style={styles.stateDetail}>本季還沒有人上榜。</Text>
              </View>
            ) : (
              <View style={styles.podium} accessibilityLabel="前三名">
                <Image source={SHOWCASE} style={styles.showcase} contentFit="cover" accessible={false} />
                <View style={styles.niches}>
                  {[1, 0, 2].map((i) => {
                    const e = top[i];
                    const first = i === 0;
                    return (
                      <View
                        key={i}
                        style={[styles.niche, first && { marginBottom: 18 }]}
                        accessible
                        accessibilityLabel={
                          e ? `第 ${e.rank} 名 ${e.name} ${value(e)} ${sub(e)}` : `第 ${i + 1} 名還沒有人`
                        }
                      >
                        <View
                          style={[styles.medal, { backgroundColor: MEDALS[i]!.face, borderColor: MEDALS[i]!.edge }]}
                        >
                          <Text allowFontScaling={false} style={styles.medalText}>
                            {i + 1}
                          </Text>
                        </View>
                        {e ? (
                          <>
                            <PlayerFace outfit={worn.get(String(e.rank))} size={first ? 84 : 64} />
                            <View style={styles.crest}>
                              <RankBadge tier={e.tier} size={first ? 34 : 28} />
                            </View>
                          </>
                        ) : (
                          <Text style={styles.vacant}>？</Text>
                        )}
                      </View>
                    );
                  })}
                </View>
                <View style={styles.plates}>
                  {[1, 0, 2].map((i) => {
                    const e = top[i];
                    return (
                      <View key={i} style={[styles.plate, i === 0 && styles.plateFirst]}>
                        <Text style={[styles.plateName, i === 0 && { color: '#3E2100' }]} numberOfLines={1}>
                          {e?.name ?? '虛位以待'}
                        </Text>
                        <Text style={[styles.plateValue, i === 0 && { color: '#3E2100' }]}>{e ? value(e) : '—'}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}
          </View>
        }
        renderItem={({ item: e }) => (
          <View
            style={styles.placeRow}
            accessible
            accessibilityLabel={`第 ${e.rank} 名 ${e.name} ${value(e)} ${sub(e)}`}
          >
            <Place rank={e.rank} />
            <PlayerBanner
              nickname={e.name}
              outfit={worn.get(String(e.rank))}
              faceSize={40}
              style={{ flex: 1, minHeight: 60 }}
              right={
                <View style={styles.right}>
                  <RankBadge tier={e.tier} size={34} />
                  <Text style={styles.value}>{value(e)}</Text>
                </View>
              }
            />
          </View>
        )}
      />
    </Screen>
  );
}

/** The place itself, large enough to read while scrolling. */
function Place({ rank, floor }: { rank: number; floor?: boolean }) {
  return (
    <View style={styles.place}>
      <Text style={styles.placeText} allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit>
        {placeLabel(rank, floor)}
      </Text>
    </View>
  );
}

const SHOWCASE = require('../assets/p0/profile-achievement-showcase.webp') as number;
const MEDALS = [
  { face: '#FFC93C', edge: '#FFF1C2' },
  { face: '#D5DEEC', edge: '#FFFFFF' },
  { face: '#E0A070', edge: '#FFD9BC' },
];

const score = {
  surface: ink.panel,
  inset: '#1E2D45',
  line: ink.seam,
  gold: ink.gold,
  text: ink.ink,
  muted: ink.soft,
  ink: ink.shell,
} as const;
const styles = StyleSheet.create({
  content: { paddingBottom: space.md },
  header: { gap: 10, marginBottom: 10 },
  tabLabel: { color: score.text, fontWeight: '800', fontSize: font.small, textAlign: 'center' },
  pressed: { opacity: 0.84 },
  seasonHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 },
  season: { color: arenaInk.text, fontFamily: DISPLAY_FONT, fontSize: font.lead, flex: 1 },
  seasonNote: { color: score.muted, fontSize: font.small, fontWeight: '700' },
  mine: {
    backgroundColor: score.inset,
    borderWidth: 2,
    borderColor: score.gold,
    borderRadius: 16,
    padding: 11,
  },
  mineText: { color: score.text, fontSize: font.body, fontWeight: '800' },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 14,
    backgroundColor: score.surface,
    borderRadius: 10,
  },
  statePanel: {
    gap: 5,
    overflow: 'hidden',
    padding: 16,
    backgroundColor: score.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: score.line,
  },
  stateTitle: { color: score.text, fontFamily: DISPLAY_FONT, fontSize: font.title },
  stateDetail: { color: score.muted, fontSize: font.body },
  empty: { minHeight: 152, justifyContent: 'flex-end' },
  emptyArt: { position: 'absolute', top: 0, height: '100%', width: '61%', right: 0 },
  retry: {
    minHeight: 44,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: score.inset,
  },
  podium: { borderRadius: 22, overflow: 'hidden', borderWidth: 2, borderColor: '#5B86D6', backgroundColor: '#101D36' },
  showcase: { width: '100%', aspectRatio: 2 },
  niches: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    aspectRatio: 2,
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  // the three plinths of the painting stand at 80% of its height
  niche: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: '9%' },
  medal: {
    position: 'absolute',
    top: -6,
    left: '14%',
    zIndex: 2,
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  medalText: { color: '#3E2100', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 22 },
  plates: { flexDirection: 'row', gap: 6, padding: 8 },
  plate: {
    flex: 1,
    alignItems: 'center',
    borderRadius: 14,
    paddingVertical: 6,
    paddingHorizontal: 6,
    backgroundColor: '#28477F',
  },
  plateFirst: { backgroundColor: '#FFC93C' },
  plateName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15, maxWidth: '100%' },
  plateValue: {
    color: '#FFE27A',
    fontFamily: DISPLAY_FONT,
    fontSize: 20,
    lineHeight: 26,
    fontVariant: ['tabular-nums'],
  },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  place: { width: 44, alignItems: 'center' },
  placeText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 32 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  crest: { position: 'absolute', right: '14%', bottom: '14%' },
  vacant: { color: '#6E86AF', fontFamily: DISPLAY_FONT, fontSize: 36, lineHeight: 64 },
  // its own dark ground: some name plates are nearly white
  value: {
    minWidth: 58,
    textAlign: 'center',
    paddingHorizontal: 6,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(9,18,34,0.72)',
    color: score.gold,
    fontFamily: DISPLAY_FONT,
    fontSize: font.lead,
    fontVariant: ['tabular-nums'],
  },
});
