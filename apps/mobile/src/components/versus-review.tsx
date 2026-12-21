/**
 * 1v1 review: both fighters side by side. Every line compares the same number for the two of them and lights the
 * better one, and the pips show who got which question. All numbers come from MATCH_END; nothing is recomputed.
 */
import { StyleSheet, Text, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { reviewRows, type ReviewStanding } from '../lib/versus-review.logic';
import { stageChrome as ink } from '../lib/stage-chrome';
import { DISPLAY_FONT, font } from '../theme';
import { AnimatedNumber } from './play-feedback';
import { PlayerFace } from './player-card';
import { Pressable } from 'react-native';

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
  const side = (p: ReviewStanding, outfit: EquipmentArt | undefined, me: boolean) => (
    <View style={[s.side, me ? s.red : s.blue, p.rank === 1 && mine.rank !== rival.rank && s.lit]}>
      <PlayerFace outfit={outfit} size={64} />
      <Text style={s.name} numberOfLines={1}>
        {me ? '你' : p.nickname}
      </Text>
      <Text style={s.score} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${p.total} ${unit}`}>
        <AnimatedNumber value={p.total} skip={false} />
      </Text>
    </View>
  );
  return (
    <View style={{ gap: 12 }}>
      <View style={s.sides}>
        {side(mine, mineOutfit, true)}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`查看 ${rival.nickname} 的玩家檔案`}
          onPress={onOpenRival}
          style={{ flex: 1 }}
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
  sides: { flexDirection: 'row', gap: 10 },
  side: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 20,
    borderWidth: 2,
    borderBottomWidth: 7,
  },
  red: { backgroundColor: '#8E2A16', borderColor: '#C9543A', borderBottomColor: '#4E1206' },
  blue: { backgroundColor: '#1E4A9C', borderColor: '#4479D6', borderBottomColor: '#0C2351' },
  lit: { borderColor: '#FFC93C' },
  name: { color: '#FFFFFF', fontWeight: '800', fontSize: font.body, maxWidth: '100%' },
  score: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 38, lineHeight: 46, fontVariant: ['tabular-nums'] },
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
