/**
 * 今日寶箱 on a result page: how far today's chest is, right when a game has moved it. It says what is still missing in
 * the words of the mission that is closest to done, and turns into a key once there is something to collect.
 */
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CHEST_ART, chestState } from '../lib/brand-art';
import { completedCount, missionFraction, missionState, nextMission } from '../lib/missions.logic';
import { missionsQuery } from '../lib/missions-query';
import { DISPLAY_FONT } from '../theme';
import { CutPanel, LeanBar, LeanTag } from './block';
import { Pop } from './play-feedback';

export function TodayChest() {
  const router = useRouter();
  const view = useQuery(missionsQuery).data;
  const board = view?.enabled ? view.daily : null;
  if (!board) return null;
  const { chest } = board;
  const collect = chest.claimable || board.missions.some((m) => m.claimable);
  const left = Math.max(0, chest.needs - completedCount(board));
  const next = nextMission(board);
  if (chest.claimed && !collect) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="打開任務頁"
      onPress={() => router.push('/missions' as never)}
      style={({ pressed }) => pressed && { opacity: 0.8 }}
    >
      <CutPanel tone={collect ? 'green' : 'deep'} gold={collect} cut={16} style={s.row}>
        <Pop event={chest.claimable ? board.periodKey : undefined}>
          <Image source={CHEST_ART.daily[chestState(chest)]} style={s.chest} contentFit="contain" accessible={false} />
        </Pop>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text style={s.title}>
            {chest.claimable
              ? '今日寶箱可以開了！'
              : collect
                ? '有任務獎勵可以領'
                : `再完成 ${left} 個任務，開今日寶箱`}
          </Text>
          {collect || !next ? null : (
            <>
              <Text style={s.next} numberOfLines={1}>
                {next.title}　{missionState(next)}
              </Text>
              <LeanBar fraction={missionFraction(next)} label={`${next.title} ${missionState(next)}`} />
            </>
          )}
        </View>
        {collect ? <LeanTag text="去領" tone="gold" size={18} style={{ alignSelf: 'center' }} /> : null}
      </CutPanel>
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 84 },
  chest: { width: 62, height: 62 },
  title: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 18, lineHeight: 25 },
  next: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22 },
});
