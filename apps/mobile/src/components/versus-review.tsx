/**
 * 1v1 review: both fighters side by side. Every line compares the same number for the two of them and lights the
 * better one, and the pips show who got which question. All numbers come from MATCH_END; nothing is recomputed.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { reviewRows, type ReviewStanding } from '../lib/versus-review.logic';
import { stageChrome as ink } from '../lib/stage-chrome';
import { DISPLAY_FONT, font } from '../theme';
import { AnimatedNumber } from './play-feedback';
import { PlayerBanner } from './player-card';

export function VersusReview({
  mine,
  rival,
  mineOutfit,
  rivalOutfit,
  unit,
  onOpenRival,
}: {
  mine: ReviewStanding;
  rival: ReviewStanding;
  mineOutfit?: EquipmentArt;
  rivalOutfit?: EquipmentArt;
  /** 極限攻防 counts legs, not points */
  unit: '分' | '局';
  onOpenRival: () => void;
}) {
  const rows = reviewRows(mine, rival);
  const decided = mine.rank !== rival.rank;
  const side = (p: ReviewStanding, outfit: EquipmentArt | undefined, me: boolean) => (
    <View>
      <PlayerBanner
        nickname={p.nickname}
        outfit={outfit}
        side={me ? 'red' : 'blue'}
        faceSize={58}
        style={[{ minHeight: 92 }, decided && p.rank === 1 && s.lit]}
        right={
          <View style={s.points} accessible accessibilityLabel={`${p.total} ${unit}`}>
            <AnimatedNumber value={p.total} skip={false} style={s.score} />
            <Text style={s.unit}>{unit}</Text>
          </View>
        }
      />
      {decided && p.rank === 1 ? <Text style={s.crown}>本場勝者</Text> : null}
    </View>
  );
  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 12 }}>
        {side(mine, mineOutfit, true)}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`查看 ${rival.nickname} 的玩家檔案`}
          onPress={onOpenRival}
        >
          {side(rival, rivalOutfit, false)}
        </Pressable>
      </View>
      {rows.length ? (
        <View style={s.table}>
          {rows.map((r) => (
            <View
              key={r.label}
              style={s.row}
              accessible
              accessibilityLabel={`${r.label}，你 ${r.mine}，對手 ${r.theirs}`}
            >
              <Text style={[s.value, r.better === 'mine' && s.better]}>{r.mine}</Text>
              <Text style={s.label}>{r.label}</Text>
              <Text style={[s.value, r.better === 'theirs' && s.better]}>{r.theirs}</Text>
            </View>
          ))}
          {mine.marks?.length || rival.marks?.length ? (
            <View style={{ gap: 5, paddingTop: 6 }}>
              <Pips marks={mine.marks ?? []} label="你每題的對錯" />
              <Pips marks={rival.marks ?? []} label="對手每題的對錯" rival />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Pips({ marks, label, rival }: { marks: readonly boolean[]; label: string; rival?: boolean }) {
  return (
    <View
      style={s.pips}
      accessible
      accessibilityLabel={`${label}：${marks.map((ok, i) => `第 ${i + 1} 題${ok ? '對' : '錯'}`).join('，')}`}
    >
      {marks.map((ok, i) => (
        <View key={i} style={[s.pip, ok ? (rival ? s.pipBlue : s.pipRed) : null]}>
          <Text allowFontScaling={false} style={[s.pipText, !ok && { color: '#7488A8' }]}>
            {ok ? '✓' : '✕'}
          </Text>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  lit: { borderColor: '#FFD36B', borderWidth: 3 },
  crown: {
    position: 'absolute',
    top: -9,
    left: 18,
    color: '#4A2300',
    backgroundColor: '#FFD36B',
    fontFamily: DISPLAY_FONT,
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 9,
    borderRadius: 8,
    overflow: 'hidden',
  },
  points: { alignItems: 'center', minWidth: 66, paddingHorizontal: 7, borderRadius: 14, backgroundColor: '#0A1428B8' },
  score: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 28, lineHeight: 36, fontVariant: ['tabular-nums'] },
  unit: { color: '#D5E0F2', fontSize: 12, fontWeight: '700', marginTop: -4, paddingBottom: 4 },
  table: {
    borderRadius: 20,
    backgroundColor: '#0D182B',
    borderWidth: 2,
    borderColor: '#2B3E5E',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 38 },
  value: {
    flex: 1,
    textAlign: 'center',
    color: ink.soft,
    fontFamily: DISPLAY_FONT,
    fontSize: font.title,
    fontVariant: ['tabular-nums'],
  },
  better: { color: '#FFD04F' },
  label: { width: 96, textAlign: 'center', color: ink.ink, fontSize: font.small + 1, fontWeight: '700' },
  pips: { flexDirection: 'row', gap: 4 },
  pip: {
    flex: 1,
    aspectRatio: 1,
    maxHeight: 28,
    borderRadius: 7,
    backgroundColor: '#1A2942',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pipRed: { backgroundColor: '#D34B2E' },
  pipBlue: { backgroundColor: '#2F6BDD' },
  pipText: { color: '#FFFFFF', fontWeight: '900', fontSize: 12 },
});
