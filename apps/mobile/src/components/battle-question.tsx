/**
 * The question while it is being played: one page that never scrolls. lib/stage-fit.logic.ts divides the free height
 * between the question card and the answers and picks letter sizes that keep every answer whole. The reveal colours
 * the same keys in place, so nothing moves; what the answer means is told after the match (match-recap.tsx).
 */
import type { ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { battleLayout, OPTION_GAP } from '../lib/stage-fit.logic';
import type { PublicQuestion } from '../lib/types';
import { DISPLAY_FONT } from '../theme';
import { GradeMark } from './icons';
import { Pop } from './play-feedback';
import { QuestionPicture } from './question-picture';

export type Voter = { userId: string; nickname: string; color: string };
const KEYS = 'ABCD';
const GAP = 9;

export function QuestionCard({
  question: q,
  position,
  height,
  picture,
  prompt,
  streak,
  accent,
  graded,
  live,
  onSkip,
}: {
  question: PublicQuestion;
  position: string;
  height: number;
  picture: number;
  prompt: { size: number; line: number };
  /** shown from the fever threshold on */
  streak?: number;
  accent?: string;
  graded?: boolean | null;
  live: boolean;
  /** typed questions: give this one up */
  onSkip?: () => void;
}) {
  const caption = q.media ? height - picture : 0;
  return (
    <View style={[s.board, { height }, accent ? { borderColor: accent } : null]}>
      {q.media ? <QuestionPicture media={q.media} height={picture} live={live} /> : null}
      {q.promptText ? (
        <View style={[s.promptBox, q.media ? s.caption : s.promptAlone]}>
          <Text
            accessibilityRole="header"
            allowFontScaling={false}
            style={[s.prompt, { fontSize: prompt.size, lineHeight: prompt.line }]}
          >
            {q.promptText}
          </Text>
        </View>
      ) : null}
      <View style={s.corner} pointerEvents="none">
        <Text style={s.position} allowFontScaling={false}>
          {position}
        </Text>
      </View>
      <View style={s.meta} pointerEvents="none">
        {streak ? (
          <Text style={s.fever} allowFontScaling={false}>
            連對 {streak} 題
          </Text>
        ) : null}
        {q.categoryLabel ? (
          <Text style={s.category} allowFontScaling={false} numberOfLines={1}>
            {q.categoryLabel}
          </Text>
        ) : null}
      </View>
      {onSkip ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="跳過這題"
          hitSlop={10}
          onPress={onSkip}
          style={({ pressed }) => [s.skip, { bottom: caption + 8 }, pressed && { opacity: 0.7 }]}
        >
          <Text allowFontScaling={false} style={s.skipText}>
            跳過
          </Text>
        </Pressable>
      ) : null}
      {graded === true || graded === false ? (
        <Pop event={`${q.questionId}:${graded}`} style={[s.grade, { bottom: caption + 8 }]}>
          <GradeMark ok={graded} size={38} />
        </Pop>
      ) : null}
    </View>
  );
}

export function BattleQuestion({
  question: q,
  height,
  width,
  scale,
  position,
  streak,
  accent,
  graded,
  disabled,
  correctOptionId,
  myOptionId,
  voters,
  shake,
  onPick,
}: {
  question: PublicQuestion;
  height: number;
  width: number;
  scale: number;
  position: string;
  streak?: number;
  accent?: string;
  graded?: boolean | null;
  disabled: boolean;
  /** set from the reveal on */
  correctOptionId?: string | null;
  myOptionId?: string | null;
  voters?: ReadonlyMap<string, readonly Voter[]>;
  shake: Animated.Value;
  onPick(optionId: string): void;
}) {
  const options = q.options ?? [];
  const fit = battleLayout({
    width,
    height,
    prompt: q.promptText ?? '',
    options: options.map((o) => o.text),
    media: q.media,
    scale,
    gap: GAP,
  });
  const revealed = correctOptionId !== undefined;
  return (
    <View style={{ gap: GAP }} testID="quiz-stage">
      <QuestionCard
        question={q}
        position={position}
        height={fit.board}
        picture={fit.picture}
        prompt={fit.prompt}
        streak={streak}
        accent={accent}
        graded={graded}
        live={!revealed}
      />
      <View style={s.options} accessibilityLabel="答案選項">
        {options.map((o, i) => {
          const right = revealed && correctOptionId === o.id;
          const mine = myOptionId === o.id;
          const people = revealed ? (voters?.get(o.id) ?? []) : [];
          const tone: StyleProp<ViewStyle> = revealed
            ? right
              ? s.right
              : mine
                ? s.wrong
                : people.length
                  ? s.picked
                  : s.dim
            : mine
              ? s.mine
              : null;
          return (
            <Animated.View
              key={o.id}
              style={[
                { height: fit.optionHeight, width: fit.columns ? (width - OPTION_GAP) / 2 : width },
                revealed && mine && !right && { transform: [{ translateX: shake }] },
              ]}
            >
              <Pressable
                testID={`answer-option-${i}`}
                accessibilityRole="button"
                accessibilityState={{ disabled, selected: mine }}
                accessibilityLabel={`選項 ${KEYS[i]}：${o.text}${right ? '，正確答案' : ''}${revealed && mine && !right ? '，你的答案' : ''}${people.length ? `，${people.map((p) => p.nickname).join('、')}選的` : ''}`}
                disabled={disabled}
                onPress={() => onPick(o.id)}
                style={({ pressed }) => [s.option, tone, pressed && !disabled && s.pressed]}
              >
                <View style={[s.letter, fit.columns && s.letterSmall, mine && s.letterOn]}>
                  <Text allowFontScaling={false} style={[s.letterText, mine && { color: '#14294F' }]}>
                    {KEYS[i]}
                  </Text>
                </View>
                <Text
                  allowFontScaling={false}
                  style={[s.text, { fontSize: fit.option.size * scale, lineHeight: fit.option.line }]}
                >
                  {o.text}
                </Text>
                {fit.columns && !right && !(revealed && mine) ? null : (
                  <View style={fit.columns ? undefined : s.mark}>
                    {right ? <GradeMark ok size={24} /> : revealed && mine ? <GradeMark ok={false} size={22} /> : null}
                    {mine && !revealed ? (
                      <Text allowFontScaling={false} style={s.locked}>
                        鎖定
                      </Text>
                    ) : null}
                  </View>
                )}
              </Pressable>
              {people.length ? (
                // on the key's lower edge, so naming who picked it never moves a key
                <View style={s.voters} pointerEvents="none">
                  {people.slice(0, 3).map((p) => (
                    <Text
                      key={p.userId}
                      allowFontScaling={false}
                      numberOfLines={1}
                      style={[s.voter, { backgroundColor: p.color }]}
                    >
                      {p.nickname}
                    </Text>
                  ))}
                  {people.length > 3 ? (
                    <Text allowFontScaling={false} style={[s.voter, { backgroundColor: '#48628C' }]}>
                      ＋{people.length - 3}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </Animated.View>
          );
        })}
      </View>
    </View>
  );
}

/** A typed question on the same page: the card takes everything the answer area leaves. */
export function TypedQuestion({ card, children }: { card: ReactNode; children: ReactNode }) {
  return (
    <View style={{ gap: GAP, flex: 1 }} testID="quiz-stage">
      {card}
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  board: {
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#4A6EB0',
    backgroundColor: '#14294F',
  },
  promptBox: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  promptAlone: { paddingTop: 22 },
  caption: { backgroundColor: '#14294F' },
  prompt: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, textAlign: 'center' },
  corner: {
    position: 'absolute',
    left: 0,
    top: 0,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderBottomRightRadius: 14,
    backgroundColor: '#3D5C96',
  },
  position: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 18 },
  meta: { position: 'absolute', right: 8, top: 6, flexDirection: 'row', gap: 6, maxWidth: '62%' },
  fever: {
    color: '#4A2300',
    backgroundColor: '#FFC02E',
    fontFamily: DISPLAY_FONT,
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 9,
    borderRadius: 9,
    overflow: 'hidden',
  },
  category: {
    flexShrink: 1,
    color: '#FFFFFF',
    backgroundColor: '#0D182BC4',
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 19,
    paddingHorizontal: 8,
    borderRadius: 9,
    overflow: 'hidden',
  },
  grade: { position: 'absolute', left: 10 },
  skip: {
    position: 'absolute',
    left: 8,
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 17,
    backgroundColor: '#0D182BD9',
  },
  skipText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: OPTION_GAP },
  option: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 9,
    borderRadius: 17,
    borderWidth: 2,
    borderColor: '#5B86D6',
    backgroundColor: '#28477F',
  },
  pressed: { transform: [{ scale: 0.98 }], backgroundColor: '#35589A' },
  mine: { backgroundColor: '#C98200', borderColor: '#FFE08A' },
  right: { backgroundColor: '#1E8A4C', borderColor: '#7BE6A8' },
  wrong: { backgroundColor: '#B7331F', borderColor: '#FF9A86' },
  picked: { backgroundColor: '#22365A', borderColor: '#5F7DAE' },
  dim: { opacity: 0.42 },
  letter: {
    width: 32,
    height: 32,
    borderRadius: 11,
    backgroundColor: '#122549',
    alignItems: 'center',
    justifyContent: 'center',
  },
  letterSmall: { width: 24, height: 26, borderRadius: 8 },
  letterOn: { backgroundColor: '#FFFFFF' },
  letterText: { fontFamily: DISPLAY_FONT, color: '#FFD04F', fontSize: 15 },
  text: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, textAlign: 'center' },
  mark: { width: 32, alignItems: 'center' },
  locked: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  voters: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: -8,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 4,
    zIndex: 3,
  },
  voter: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: 8,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#FFFFFFD0',
    overflow: 'hidden',
  },
});
