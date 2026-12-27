/**
 * 1v1 review: the winner's plate on top and larger, the loser's under it, both as wide as the screen. The table below
 * compares the same number for the two and lights the better one, and the pips show who got which question. All numbers
 * come from MATCH_END; nothing is recomputed.
 */
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { reviewOrder, reviewRows, type ReviewStanding } from '../lib/versus-review.logic';
import { stageChrome as ink } from '../lib/stage-chrome';
import { spriteOf } from '../lib/cosmetic-scenes.logic';
import { fitName, textEm } from '../lib/stage-fit.logic';
import { DISPLAY_FONT, font, space } from '../theme';
import { CutPanel, LEAN, LeanTag } from './block';
import { PlateStrip } from './plate-strip';
import { AnimatedNumber, PlaySprite, Pop } from './play-feedback';
import { Button } from './ui';
import { useSession } from '../state/session';
import { PlayerFace, TitleChip } from './player-card';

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
  onOpenRival?: () => void;
}) {
  const { width } = useWindowDimensions();
  const rows = reviewRows(mine, rival);
  const decided = mine.rank !== rival.rank;
  const [replay, setReplay] = useState(false);
  const hideRival = useSession((s) => s.settings.hideOthersEffects);
  const won = decided && !(hideRival && mine.rank !== 1) ? (mine.rank === 1 ? mineOutfit : rivalOutfit) : undefined;
  const custom = spriteOf('victory_animation', won?.victory_animation, won?.cdn);
  // the animation takes the winner's place first, then the winner steps in
  const [finished, setFinished] = useState<string | null>(null);
  const effectKey = custom?.sheet ?? 'default';
  const playing = finished !== effectKey && (!won?.victory_animation || !!custom) && !(hideRival && mine.rank !== 1);
  const strip = (p: ReviewStanding) => {
    const me = p === mine;
    const outfit = me ? mineOutfit : rivalOutfit;
    const first = decided && p.rank === 1;
    // a narrow phone gives the name its room back
    const narrow = width < 380;
    const height = first ? (narrow ? 90 : 98) : narrow ? 72 : 78;
    const size = height + 6;
    // the name keeps to one line in what the face and the score leave
    const digits = first ? (narrow ? 35 : 40) : narrow ? 29 : 32;
    const score = Math.max(100, textEm(p.total.toLocaleString('zh-TW')) * digits + (narrow ? 48 : 54));
    const room = width - 8 - size - 16 - score;
    const letters = fitName(p.nickname, room, first ? 27 : 23);
    return (
      <PlateStrip
        key={p.userId}
        outfit={outfit}
        side={me ? 'red' : 'blue'}
        height={height}
        covered={score}
        style={s.strip}
      >
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          {first && playing ? (
            <PlaySprite kind="victory" size={size} custom={custom} onDone={() => setFinished(effectKey)} />
          ) : (
            <Pop event={first ? 'winner' : undefined}>
              <PlayerFace outfit={outfit} size={size} />
            </Pop>
          )}
        </View>
        <View style={s.who}>
          <Text allowFontScaling={false} numberOfLines={letters.numberOfLines} style={[s.name, letters.font]}>
            {p.nickname}
          </Text>
          <TitleChip outfit={outfit} />
        </View>
        <View
          style={[s.points, { width: score }]}
          accessible
          accessibilityLabel={`${first ? '本場勝者，' : ''}${p.total} ${unit}`}
        >
          <View style={[StyleSheet.absoluteFill, LEAN, s.pointsFace]} />
          {first ? <LeanTag text="本場勝者" tone="gold" size={14} style={{ alignSelf: 'flex-end' }} /> : null}
          <View style={s.pointsRow}>
            <AnimatedNumber
              value={p.total}
              skip={false}
              style={[
                s.score,
                { fontSize: digits, lineHeight: Math.ceil(digits * 1.22) },
                (first || !decided) && { color: '#FFE27A' },
              ]}
            />
            <Text allowFontScaling={false} style={s.unit}>
              {unit}
            </Text>
          </View>
        </View>
      </PlateStrip>
    );
  };
  return (
    <View style={{ gap: 14 }}>
      <View style={s.board}>
        {reviewOrder(mine, rival).map((p) =>
          p === mine || !onOpenRival ? (
            strip(p)
          ) : (
            <Pressable
              key={p.userId}
              accessibilityRole="button"
              accessibilityLabel={`查看 ${rival.nickname} 的玩家檔案`}
              onPress={onOpenRival}
            >
              {strip(p)}
            </Pressable>
          ),
        )}
      </View>
      {custom && (
        <>
          <Button
            kind="quiet"
            compact
            label={`看勝利特效・${won?.victory_animation?.name ?? '本場勝者'}`}
            onPress={() => setReplay(true)}
          />
          {replay && (
            <Modal transparent visible animationType="none" onRequestClose={() => setReplay(false)}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="關閉勝利特效"
                style={{
                  flex: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'rgba(6,14,35,0.94)',
                }}
                onPress={() => setReplay(false)}
              >
                <PlaySprite size={Math.min(width - 32, 360)} kind="victory" custom={custom} holdStill />
                <Text style={s.unit}>輕觸關閉</Text>
              </Pressable>
            </Modal>
          )}
        </>
      )}
      {rows.length ? (
        <CutPanel tone="deep" cut={14} lip={5} style={s.table}>
          {/* the strips stand one above the other, so the columns say whose they are */}
          <View style={s.row}>
            <View style={s.head}>
              <LeanTag text="你" tone="red" size={15} style={{ alignSelf: 'center' }} />
            </View>
            <View style={{ width: s.label.width }} />
            <View style={s.head}>
              <LeanTag text="對手" tone="blue" size={15} style={{ alignSelf: 'center' }} />
            </View>
          </View>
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

const shadow = {
  textShadowColor: 'rgba(8, 12, 40, 0.75)',
  textShadowRadius: 3,
  textShadowOffset: { width: 0, height: 2 },
} as const;

const s = StyleSheet.create({
  // edge to edge; a frame may reach a little past its strip
  board: { marginHorizontal: -space.lg, gap: 10 },
  strip: { flexDirection: 'row', alignItems: 'center', paddingLeft: 8, gap: 8 },
  who: { flex: 1, minWidth: 0, gap: 2 },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, ...shadow },
  points: {
    alignSelf: 'stretch',
    marginVertical: 3,
    paddingLeft: 20,
    paddingRight: 14,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  // past the screen's edge, so only its near side leans
  pointsFace: { left: 4, right: -24, backgroundColor: 'rgba(9, 17, 60, 0.9)' },
  pointsRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  score: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'], ...shadow },
  unit: { color: '#FFFFFF', fontSize: 16, fontFamily: DISPLAY_FONT, ...shadow },
  table: { paddingHorizontal: 14, paddingVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 33 },
  head: { flex: 1, alignItems: 'center' },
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
