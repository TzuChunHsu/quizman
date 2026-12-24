/**
 * 1v1 review: both fighters side by side. Every line compares the same number for the two of them and lights the
 * better one, and the pips show who got which question. All numbers come from MATCH_END; nothing is recomputed.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { reviewRows, type ReviewStanding } from '../lib/versus-review.logic';
import { GOLD_LIP, stageChrome as ink } from '../lib/stage-chrome';
import { spriteOf } from '../lib/cosmetic-scenes.logic';
import { seamGap } from '../lib/seam.logic';
import { nameFont } from '../lib/stage-fit.logic';
import { DISPLAY_FONT, font, space } from '../theme';
import { CutPanel, LeanTag } from './block';
import { ClashFloor } from './clash-floor';
import { PlateFill } from './cosmetics';
import { AnimatedNumber, PlaySprite, Pop } from './play-feedback';
import { PlayerFace } from './player-card';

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
  /** 極限攻防 counts rounds and 逛三園 answers, not points */
  unit: '分' | '局' | '個';
  onOpenRival: () => void;
}) {
  const { width } = useWindowDimensions();
  const inner = seamGap(PLATE, width) / 2;
  const rows = reviewRows(mine, rival);
  const decided = mine.rank !== rival.rank;
  const won = decided ? (mine.rank === 1 ? mineOutfit : rivalOutfit) : undefined;
  const custom = spriteOf('victory_animation', won?.victory_animation, won?.cdn);
  // the animation takes the winner's place first, then the winner steps in
  const [playing, setPlaying] = useState(!won?.victory_animation || !!custom);
  const side = (p: ReviewStanding, outfit: EquipmentArt | undefined, mirror: boolean) => {
    const first = decided && p.rank === 1;
    return (
      <View style={[s.side, mirror ? { paddingLeft: inner } : { paddingRight: inner }]}>
        <View style={s.stand}>
          {first && playing ? (
            <PlaySprite kind="victory" size={STAND} custom={custom} onDone={() => setPlaying(false)} />
          ) : (
            <Pop event={first ? 'winner' : undefined}>
              <PlayerFace outfit={outfit} size={92} />
            </Pop>
          )}
          {first ? <LeanTag text="本場勝者" tone="gold" size={14} style={s.crown} /> : null}
        </View>
        <View style={s.who}>
          <PlateFill outfit={outfit} height={PLATE} shade={0.3} mirror={mirror} />
          <Text allowFontScaling={false} numberOfLines={2} style={[s.name, nameFont(p.nickname, 22)]}>
            {p.nickname}
          </Text>
        </View>
        <View style={s.points} accessible accessibilityLabel={`${p.total} ${unit}`}>
          <AnimatedNumber
            value={p.total}
            skip={false}
            style={[
              s.score,
              decided && !first && { color: '#FFFFFF' },
              p.total > (width < 380 ? 999 : 9_999) && s.scoreLong,
            ]}
          />
          <Text allowFontScaling={false} style={s.unit}>
            {unit}
          </Text>
        </View>
      </View>
    );
  };
  return (
    <View style={{ gap: 12 }}>
      <View style={s.board}>
        <ClashFloor y={PLATE_MIDDLE} />
        {/* in a box of its own: padding on a flex child itself would make this half wider than the other */}
        <View style={{ flex: 1 }}>{side(mine, mineOutfit, false)}</View>
        <Pressable
          style={{ flex: 1 }}
          accessibilityRole="button"
          accessibilityLabel={`查看 ${rival.nickname} 的玩家檔案`}
          onPress={onOpenRival}
        >
          {side(rival, rivalOutfit, true)}
        </Pressable>
      </View>
      {rows.length ? (
        <CutPanel tone="deep" cut={14} lip={5} style={s.table}>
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
        </CutPanel>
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
          <Text allowFontScaling={false} style={[s.pipText, !ok && { color: '#9DB4FF' }]}>
            {ok ? '✓' : '✕'}
          </Text>
        </View>
      ))}
    </View>
  );
}

const STAND = 104;
const PLATE = 52;
/** board padding, the stand, two gaps, half a plate */
const PLATE_MIDDLE = 10 + STAND + 12 + PLATE / 2;
const shadow = {
  textShadowColor: 'rgba(8, 12, 40, 0.75)',
  textShadowRadius: 3,
  textShadowOffset: { width: 0, height: 2 },
} as const;

const s = StyleSheet.create({
  // edge to edge, like the scoreboard of the match that just ended
  board: {
    flexDirection: 'row',
    marginHorizontal: -space.lg,
    paddingTop: 10,
    paddingBottom: 6,
    overflow: 'hidden',
    borderBottomWidth: 5,
    borderBottomColor: GOLD_LIP,
  },
  side: { flex: 1, alignItems: 'center', gap: 6, paddingHorizontal: 10 },
  stand: { width: STAND, height: STAND, alignItems: 'center', justifyContent: 'center' },
  crown: { position: 'absolute', bottom: -7, alignSelf: 'center' },
  who: {
    alignSelf: 'stretch',
    minHeight: PLATE,
    marginTop: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    overflow: 'hidden',
    paddingHorizontal: 6,
  },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 19, lineHeight: 24, textAlign: 'center', ...shadow },
  points: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 4 },
  score: {
    color: '#FFE27A',
    fontFamily: DISPLAY_FONT,
    fontSize: 42,
    lineHeight: 50,
    fontVariant: ['tabular-nums'],
    ...shadow,
  },
  scoreLong: { fontSize: 34, lineHeight: 50 },
  unit: { color: '#FFFFFF', fontSize: 16, fontFamily: DISPLAY_FONT, ...shadow },
  table: { paddingHorizontal: 14, paddingVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 33 },
  value: {
    flex: 1,
    textAlign: 'center',
    color: ink.soft,
    fontFamily: DISPLAY_FONT,
    fontSize: font.title,
    fontVariant: ['tabular-nums'],
  },
  better: { color: '#FFD04F' },
  label: { width: 96, textAlign: 'center', color: ink.ink, fontSize: font.small + 1, fontFamily: DISPLAY_FONT },
  pips: { flexDirection: 'row', gap: 4 },
  pip: {
    flex: 1,
    aspectRatio: 1,
    maxHeight: 24,
    borderRadius: 7,
    backgroundColor: '#0B1B5E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pipRed: { backgroundColor: '#C4243A' },
  pipBlue: { backgroundColor: '#3F7BFF' },
  pipText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 12 },
});
