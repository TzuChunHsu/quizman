/** Seasonal ranked leaderboards per answer mode. The server remains authoritative for tier and position. */
import { useQuery } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ArenaBackdrop } from '../src/components/arena-stage';
import { CutPanel } from '../src/components/block';
import { EmptyView } from '../src/components/campus';
import { Segmented } from '../src/components/game';
import { BoardRow, MyPlace, ROW_STEP, SlideIn, TopPlace } from '../src/components/rank-board';
import { Button, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { useCosmeticEquipment } from '../src/lib/cosmetics';
import { outfitsFromLooks, type LooksResponse, type PlayerLooks } from '../src/lib/cosmetics.logic';
import { chaseText, ownStanding, playersOn, smallBoard, type Ladder } from '../src/lib/leaderboard.logic';
import { seasonRemaining } from '../src/lib/lobby.logic';
import { rankedModeLabels } from '../src/lib/remote-config.logic';
import { stageChrome as ink } from '../src/lib/stage-chrome';
import type { AnswerMode } from '../src/lib/types';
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

interface Board {
  entries: Entry[];
  /** missing only from a server older than this page */
  ladder?: Ladder;
  cosmetics?: LooksResponse | null;
}

const TOP = [1, 2, 3] as const;

export default function Leaderboard() {
  const router = useRouter();
  const baseLabels = useDisplay((x) => x.display.ui.answerModeLabels);
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  const me = useSession((x) => x.me);
  const lowData = useSession((s) => !!s.settings.lowDataMode);
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  // one answer for everybody, read by the server about once a minute; the own place comes out of it below
  const path = `/v1/leaderboards/ranked?answerMode=${mode}&top=100`;
  const q = useQuery({
    queryKey: ['board', path],
    staleTime: lowData ? 300_000 : 60_000,
    queryFn: ({ signal }) => api<Board>(path, { auth: false, signal }),
  });
  const entries = q.data?.entries ?? [];
  const ladder = q.data?.ladder;
  const labels = rankedModeLabels(baseLabels, quizDuel);
  // the board never names a user id, so the place on it is the key
  const worn = useMemo(
    () =>
      outfitsFromLooks(
        (q.data?.entries ?? []).map((e) => ({ userId: String(e.rank), looks: e.looks })),
        q.data?.cosmetics ?? undefined,
      ),
    [q.data],
  );
  const outfit = useCosmeticEquipment();
  const name = me ? (me.settings.leaderboardAlias === true ? me.publicAlias : me.nickname) : '';
  const own = me?.isGuest
    ? null
    : ownStanding(
        me?.ratings.find((r) => r.answerMode === mode),
        name,
        q.data,
      );
  const isMine = (e?: Entry) => !!own && e?.rank === own.rank && e.rating === own.rating && e.name === name;
  const left = seasonRemaining(me?.rankedSeason?.endsAt, Date.now());
  const list = useRef<FlatList<Entry>>(null);
  const header = useRef(0);
  const { width, height } = useWindowDimensions();
  const small = smallBoard(width, height);
  /** their own row in the middle of the page, or the top for the first three */
  const toMine = (rank: number) =>
    list.current?.scrollToOffset({
      offset: rank <= 3 ? 0 : Math.max(0, header.current + (rank - 4) * ROW_STEP - height * 0.32),
      animated: true,
    });
  return (
    <Screen scroll={false} backdrop={<ArenaBackdrop />}>
      <Stack.Screen
        options={{
          headerRight: () =>
            left ? <Text style={styles.season}>{left.startsWith('剩') ? `本季${left}` : left}</Text> : null,
        }}
      />
      <FlatList
        key={mode}
        ref={list}
        data={entries.filter((e) => e.rank > 3)}
        keyExtractor={(e) => String(e.rank)}
        // every row has one height, so a jump to a place far down lands on it
        getItemLayout={(_, index) => ({ length: ROW_STEP, offset: header.current + index * ROW_STEP, index })}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={7}
        style={styles.list}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View
            onLayout={(e) => {
              header.current = e.nativeEvent.layout.height;
            }}
          >
            <View style={styles.tabs}>
              <Segmented
                label="作答方式"
                hideLabel
                options={(['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).map((key) => ({
                  value: key,
                  label: labels[key],
                }))}
                value={mode}
                onChange={setMode}
              />
            </View>
            {q.isLoading ? (
              <View style={styles.state} accessibilityLiveRegion="polite">
                <ActivityIndicator color={ink.gold} />
                <Text style={styles.stateDetail}>正在更新本季排名</Text>
              </View>
            ) : q.error ? (
              <CutPanel cut={14} lip={5} style={styles.panel}>
                <Text style={styles.stateTitle}>暫時讀不到榜單</Text>
                <Text style={styles.stateDetail}>{errorText(q.error)}</Text>
                <Button label="重新讀取" compact kind="secondary" onPress={() => void q.refetch()} />
              </CutPanel>
            ) : entries.length === 0 ? (
              <EmptyView text="本季還沒有人上榜，榜首席位等你！" />
            ) : (
              <View style={[styles.top, small && styles.topSmall]}>
                {/* drawn from the third up, so each face lies over the plate under it */}
                {TOP.map((place) => {
                  const e = entries.find((x) => x.rank === place);
                  return (
                    <SlideIn key={place} delay={(3 - place) * 90} style={{ zIndex: 4 - place }}>
                      <TopPlace
                        place={place}
                        player={e}
                        outfit={worn.get(String(place)) ?? (isMine(e) ? outfit.data : undefined)}
                        mine={isMine(e)}
                      />
                    </SlideIn>
                  );
                })}
              </View>
            )}
          </View>
        }
        renderItem={({ item: e }) => (
          <BoardRow
            player={e}
            outfit={worn.get(String(e.rank)) ?? (isMine(e) ? outfit.data : undefined)}
            mine={isMine(e)}
          />
        )}
        ListFooterComponent={
          entries.length > 3 ? (
            <Text style={styles.foot}>
              {ladder ? `本季 ${playersOn(ladder).toLocaleString('zh-TW')} 人上榜，` : ''}每分鐘更新
            </Text>
          ) : undefined
        }
      />
      {ladder && me && !me.isGuest ? (
        <View style={styles.mine}>
          {own ? (
            <MyPlace
              place={own.rank.toLocaleString('zh-TW')}
              name={me.nickname}
              note={chaseText(own, ladder)}
              rating={own.rating}
              outfit={outfit.data}
              onPress={entries.some(isMine) ? () => toMine(own.rank) : undefined}
            />
          ) : (
            <MyPlace
              place={null}
              name={me.nickname}
              note="打一場排位就能上榜"
              outfit={outfit.data}
              right={<Button label="去排位" compact onPress={() => router.push('/ranked')} />}
            />
          )}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  season: { color: '#BFD2FF', fontFamily: DISPLAY_FONT, fontSize: font.body, marginRight: 4 },
  list: { flex: 1, marginHorizontal: -space.lg, marginTop: -space.lg },
  content: { paddingBottom: space.md },
  tabs: { paddingHorizontal: space.lg, paddingTop: space.md },
  // the crown stands between the tabs and the first plate
  top: { marginTop: 42, marginBottom: 14, gap: 12 },
  topSmall: { marginTop: 36, marginBottom: 10, gap: 10 },
  state: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 40 },
  panel: { gap: 6, margin: space.lg },
  stateTitle: { color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: font.title },
  stateDetail: { color: ink.soft, fontFamily: DISPLAY_FONT, fontSize: font.body },
  foot: {
    marginTop: space.sm,
    marginHorizontal: space.lg,
    textAlign: 'center',
    color: ink.soft,
    fontFamily: DISPLAY_FONT,
    fontSize: font.small,
  },
  // clear of the raised key of the menu under it
  mine: { marginHorizontal: -space.lg, marginBottom: 14 },
});
