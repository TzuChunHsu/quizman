/**
 * The question while it is being played: one page that never scrolls. lib/stage-fit.logic.ts divides the free height
 * between the question card and the answers and picks letter sizes that keep every answer whole. The reveal colours
 * the same keys in place, so nothing moves; what the answer means is told afterwards (match-recap.tsx).
 */
import type { ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { battleLayout, OPTION_GAP, type PromptFit } from '../lib/stage-fit.logic';
import type { PublicQuestion } from '../lib/types';
import { DISPLAY_FONT } from '../theme';
import { CorrectBurst } from './correct-burst';
import { GradeMark } from './icons';
import { Pop } from './play-feedback';
import { QuestionPicture } from './question-picture';
import { StagePrompt } from './stage-prompt';

export type Voter = { userId: string; nickname: string; color: string };
const KEYS = 'ABCD';
const GAP = 9;

export function QuestionCard({
  question: q,
  position,
  height,
  width,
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
  width: number;
  picture: number;
  prompt: PromptFit;
  /** shown from the fever threshold on */
  streak?: number;
  accent?: string;
  graded?: boolean | null;
  live: boolean;
  /** typed questions: give this one up */
  onSkip?: () => void;
}) {
  const judged = graded === true || graded === false;
  return (
    <View style={[s.board, { height }, accent ? { borderColor: accent } : null]}>
      {q.media ? <QuestionPicture media={q.media} height={picture} live={live} /> : null}
      {q.promptText ? (
        <View style={[s.promptBox, q.media ? s.caption : s.promptAlone]}>
          <StagePrompt fit={prompt} width={width - 28} balance={!q.media} />
        </View>
      ) : null}
      {graded === true ? <CorrectBurst key={q.questionId} size={Math.min(260, height, width)} /> : null}
      {/* the verdict takes the number's corner, so it never lies on the words or the picture */}
      <Pop
        event={judged ? `${q.questionId}:${graded}` : undefined}
        style={[s.corner, judged && { backgroundColor: graded ? '#1E8A4C' : '#B7331F' }]}
      >
        <Text style={s.position} allowFontScaling={false}>
          {position}
        </Text>
        {judged ? <GradeMark ok={graded} size={22} /> : null}
      </Pop>
      <View style={s.meta} pointerEvents="box-none">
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
        {onSkip ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="跳過這題"
            hitSlop={12}
            onPress={onSkip}
            style={({ pressed }) => [s.skip, pressed && { opacity: 0.7 }]}
          >
            <Text allowFontScaling={false} style={s.skipText}>
              跳過
            </Text>
          </Pressable>
        ) : null}
      </View>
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
        width={width}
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
                { height: fit.optionHeight, width },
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
                <View style={[s.letter, mine && s.letterOn]}>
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
                <View style={s.mark}>
                  {right ? <GradeMark ok size={24} /> : revealed && mine ? <GradeMark ok={false} size={22} /> : null}
                  {mine && !revealed ? (
                    <Text allowFontScaling={false} style={s.locked}>
                      鎖定
                    </Text>
                  ) : null}
                </View>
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
  promptAlone: { paddingTop: 32 },
  caption: { backgroundColor: '#14294F' },
  corner: {
    position: 'absolute',
    left: 0,
    top: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
  skip: {
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: '#3D5C96',
  },
  skipText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14 },
  options: { gap: OPTION_GAP },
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
