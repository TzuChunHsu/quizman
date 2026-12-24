import { CutPanel, LeanTag } from '../src/components/block';
import { EmptyView } from '../src/components/campus';
import { Segmented } from '../src/components/game';
import { stageChrome as ink } from '../src/lib/stage-chrome';
/** Seasonal ranked leaderboards per answer mode. The server remains authoritative for tier and position. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { ArenaBackdrop, arenaInk } from '../src/components/arena-stage';
import { Image } from 'expo-image';
import { Button, Screen } from '../src/components/ui';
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
import { DISPLAY_FONT, font, space } from '../src/theme';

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
        style={{ marginHorizontal: -space.lg }}
        contentContainerStyle={[styles.content, { paddingHorizontal: space.lg }]}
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
                    bleed="right"
                    faceSize={48}
                    style={{ flex: 1, minHeight: 72, borderColor: '#FFE27A' }}
                    note={own.topPct ? `約前 ${own.topPct}%` : (myRankUpdatedText(own) ?? '你在這裡')}
                    right={<Text style={styles.value}>{own.rating}</Text>}
                  />
                </View>
              ) : (
                <Text style={styles.mineText}>打一場排位，你的名字就會出現在這裡</Text>
              )
            ) : null}

            {q.isLoading ? (
              <View style={styles.stateRow} accessibilityLiveRegion="polite">
                <ActivityIndicator color={score.gold} />
                <Text style={styles.stateDetail}>正在更新本季排名</Text>
              </View>
            ) : q.error ? (
              <CutPanel cut={14} lip={5} style={styles.statePanel}>
                <Text style={styles.stateTitle}>暫時讀不到榜單</Text>
                <Text style={styles.stateDetail}>{errorText(q.error)}</Text>
                <Button label="重新讀取" compact kind="secondary" onPress={() => void q.refetch()} />
              </CutPanel>
            ) : entries.length === 0 ? (
              <EmptyView text="本季還沒有人上榜，榜首席位等你！" />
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
                        <View style={styles.medal}>
                          <LeanTag
                            text={String(i + 1)}
                            tone={first ? 'gold' : i === 1 ? 'cream' : 'orange'}
                            size={21}
                          />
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
                      <View key={i} style={styles.plate}>
                        <Text style={styles.plateName} numberOfLines={1}>
                          {e?.name ?? '虛位以待'}
                        </Text>
                        <Text style={styles.plateValue}>{e ? value(e) : '—'}</Text>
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
              faceSize={46}
              bleed="right"
              style={{ flex: 1, minHeight: 62 }}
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

const score = { gold: ink.gold, text: ink.ink, muted: ink.soft } as const;
const styles = StyleSheet.create({
  content: { paddingBottom: space.md },
  header: { gap: 10, marginBottom: 10 },
  seasonHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 },
  season: { color: arenaInk.text, fontFamily: DISPLAY_FONT, fontSize: font.lead, flex: 1 },
  seasonNote: { color: score.muted, fontSize: font.small, fontFamily: DISPLAY_FONT },
  mineText: { color: score.text, fontSize: font.body, fontFamily: DISPLAY_FONT },
  stateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 20 },
  statePanel: { gap: 6 },
  stateTitle: { color: score.text, fontFamily: DISPLAY_FONT, fontSize: font.title },
  stateDetail: { fontFamily: DISPLAY_FONT, color: score.muted, fontSize: font.body },
  podium: {},
  showcase: { width: '100%', aspectRatio: 2, borderRadius: 6 },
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
  medal: { position: 'absolute', top: 0, left: '10%', zIndex: 2 },
  plates: { flexDirection: 'row', gap: 6, paddingTop: 8 },
  plate: { flex: 1, alignItems: 'center' },
  plateName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 17, maxWidth: '100%' },
  plateValue: {
    color: '#FFE27A',
    fontFamily: DISPLAY_FONT,
    fontSize: 25,
    lineHeight: 33,
    fontVariant: ['tabular-nums'],
  },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  place: { width: 44, alignItems: 'center' },
  placeText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 32 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  crest: { position: 'absolute', right: '14%', bottom: '14%' },
  vacant: { color: '#6E86AF', fontFamily: DISPLAY_FONT, fontSize: 36, lineHeight: 64 },
  // outlined: some name plates are nearly white
  value: {
    minWidth: 58,
    textAlign: 'right',
    color: '#FFE27A',
    fontFamily: DISPLAY_FONT,
    fontSize: 24,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(8, 12, 40, 0.85)',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 1 },
  },
});
