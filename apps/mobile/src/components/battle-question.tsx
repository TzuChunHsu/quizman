/**
 * The question while it is being played (docs/DESIGN_SYSTEM.md §Battle): the words stand straight on the stage, and four
 * thick keys run from one edge of the screen to the other. The page never scrolls: lib/stage-fit.logic.ts divides the
 * free height and picks letter sizes that keep every answer whole. The reveal colours the same keys in place, so
 * nothing moves; what the answer means is told afterwards (match-recap.tsx).
 */
import type { ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import {
  battleLayout,
  CORNER,
  LETTER_WIDTH,
  OPTION_GAP,
  OPTION_LIP,
  PROMPT_SIDE,
  type PromptFit,
} from '../lib/stage-fit.logic';
import { answerCategory, reactionLine } from '../lib/feedback-copy.logic';
import type { PublicQuestion } from '../lib/types';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT } from '../theme';
import { LeanTag, TONE, type Tone } from './block';
import { CorrectBurst } from './correct-burst';
import { Pop } from './play-feedback';
import { PlayerFace } from './player-card';
import { QuestionPicture } from './question-picture';
import { StagePrompt } from './stage-prompt';

export type Voter = { userId: string; nickname: string; color: string; outfit?: EquipmentArt };
const KEYS = 'ABCD';

/** The question's part of the page: its number and topic in the corner, the picture, the words. */
export function QuestionBoard({
  question: q,
  position,
  missed,
  multiplier,
  height,
  width,
  picture,
  prompt,
  streak,
  graded,
  showBurst = true,
  live,
  onSkip,
}: {
  question: PublicQuestion;
  position: string;
  missed?: 'PASS' | 'TIMEOUT';
  multiplier?: number;
  height: number;
  width: number;
  picture: number;
  prompt: PromptFit;
  /** shown from the fever threshold on */
  streak?: number;
  graded?: boolean | null;
  showBurst?: boolean;
  live: boolean;
  /** typed questions: give this one up */
  onSkip?: () => void;
}) {
  const judged = graded === true || graded === false;
  const deck = useDisplay((x) => x.display.copy);
  const feverFrom = useDisplay((x) => x.display.presentation.feverTiers[1]);
  const verdict =
    missed === 'TIMEOUT'
      ? '時間到'
      : missed === 'PASS'
        ? '已跳過'
        : judged
          ? reactionLine(deck, answerCategory(graded, streak ?? 0, feverFrom), q.questionId) ||
            (graded ? '答對了' : '答錯了')
          : '';
  return (
    <View style={{ height, width }}>
      {q.media ? <QuestionPicture media={q.media} height={picture} live={live} deadline={q.deadlineAt} /> : null}
      {q.promptText ? (
        <View style={[s.promptBox, !q.media && { paddingTop: CORNER }]}>
          <StagePrompt fit={prompt} width={width - 2 * PROMPT_SIDE} balance={!q.media} />
        </View>
      ) : null}
      {showBurst && graded === true ? <CorrectBurst key={q.questionId} size={Math.min(260, height, width)} /> : null}
      {multiplier && multiplier > 10 ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { borderWidth: 2, borderColor: multiplier >= 20 ? '#FC6545' : '#FFD35A' }]}
        />
      ) : null}
      <View style={[s.corner, q.media && s.imageCorner]} pointerEvents="box-none">
        {/* the verdict takes the number's corner, so it never lies on the words or the picture */}
        <Pop event={judged ? `${q.questionId}:${graded}` : undefined}>
          {judged ? (
            <View accessible accessibilityLabel={missed ? verdict : `${graded ? '答對了' : '答錯了'}，${verdict}`}>
              <LeanTag text={`${graded ? '✓' : '✕'} ${verdict}`} tone={graded ? 'green' : 'red'} size={17} />
            </View>
          ) : (
            <Text style={[s.position, q.media && s.onPicture]} allowFontScaling={false}>
              {position}
            </Text>
          )}
        </Pop>
        {q.categoryLabel ? (
          <Text style={[s.category, q.media && s.onPicture]} allowFontScaling={false} numberOfLines={1}>
            {q.categoryLabel}
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {streak ? <LeanTag text={`連對 ${streak} 題`} tone="gold" size={15} /> : null}
        {onSkip ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="跳過這題"
            hitSlop={12}
            onPress={onSkip}
            style={({ pressed }) => pressed && { opacity: 0.7 }}
          >
            <LeanTag text="跳過" tone="blue" size={16} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** Who chose this answer, as faces on the key's corner. */
function Voters({ people }: { people: readonly Voter[] }) {
  return (
    <View style={s.voters} pointerEvents="none">
      {people.slice(0, 2).map((p) => (
        <View key={p.userId} style={[s.voter, { borderColor: p.color }]}>
          <PlayerFace outfit={p.outfit} size={20} />
        </View>
      ))}
      {people.length > 2 ? <LeanTag text={`＋${people.length - 2}`} tone="deep" /> : null}
    </View>
  );
}

export function BattleQuestion({
  question: q,
  height,
  width,
  scale,
  position,
  missed,
  multiplier,
  streak,
  graded,
  answerBurst,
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
  missed?: 'PASS' | 'TIMEOUT';
  multiplier?: number;
  streak?: number;
  graded?: boolean | null;
  answerBurst?: boolean;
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
  });
  const revealed = correctOptionId !== undefined;
  return (
    <View testID="quiz-stage">
      <QuestionBoard
        question={q}
        position={position}
        missed={missed}
        multiplier={multiplier}
        height={fit.board}
        width={width}
        picture={fit.picture}
        prompt={fit.prompt}
        streak={streak}
        graded={graded}
        showBurst={answerBurst === undefined}
        live={!revealed}
      />
      <View style={{ gap: OPTION_GAP }} accessibilityLabel="答案選項">
        {options.map((o, i) => {
          const right = revealed && correctOptionId === o.id;
          const mine = myOptionId === o.id;
          const people = revealed ? (voters?.get(o.id) ?? []) : [];
          const tone: Tone | 'dim' = revealed ? (right ? 'green' : mine ? 'red' : 'dim') : mine ? 'gold' : 'blue';
          const t = tone === 'dim' ? DIM : TONE[tone];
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
                style={[s.key, { backgroundColor: t.lip }]}
              >
                {({ pressed }) => (
                  <View
                    style={[
                      s.face,
                      { backgroundColor: t.bottom, backgroundImage: `linear-gradient(180deg, ${t.top}, ${t.bottom})` },
                      pressed && !disabled && { transform: [{ translateY: OPTION_LIP - 2 }] },
                    ]}
                  >
                    <View style={s.plate}>
                      <View style={[s.plateFace, mine && !revealed && s.plateMine]} />
                      <Text
                        allowFontScaling={false}
                        style={[
                          s.letter,
                          revealed && (right || mine) && { fontSize: 21 },
                          mine && !revealed && { color: '#FFD24A' },
                        ]}
                      >
                        {KEYS[i]}
                        {right ? '✓' : revealed && mine ? '✕' : ''}
                      </Text>
                    </View>
                    <Text
                      allowFontScaling={false}
                      style={[
                        s.text,
                        { color: t.text, fontSize: fit.option.size * scale, lineHeight: fit.option.line },
                      ]}
                    >
                      {fit.answers[i]}
                    </Text>
                  </View>
                )}
              </Pressable>
              {answerBurst === true && right && mine && graded === true ? (
                <View pointerEvents="none" style={{ position: 'absolute', top: -12, left: 36, width: 32, height: 32 }}>
                  <CorrectBurst size={32} placement="middle" />
                </View>
              ) : null}
              {people.length ? <Voters people={people} /> : null}
            </Animated.View>
          );
        })}
      </View>
    </View>
  );
}

/** A typed question on the same page: the board takes everything the answer area leaves. */
export function TypedQuestion({ board, children }: { board: ReactNode; children: ReactNode }) {
  return (
    <View style={{ flex: 1 }} testID="quiz-stage">
      {board}
      <View style={s.typed}>{children}</View>
    </View>
  );
}

/** an answer nobody needs any more: quieter, still easy to read */
const DIM = { top: '#34549F', bottom: '#274487', lip: '#132A62', text: '#DBE5FF' };

const s = StyleSheet.create({
  promptBox: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: PROMPT_SIDE },
  corner: {
    position: 'absolute',
    left: PROMPT_SIDE - 2,
    right: PROMPT_SIDE - 2,
    top: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  position: { color: '#FFD24A', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 24 },
  category: { flex: 1, color: '#CEDAFF', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 24 },
  imageCorner: { backgroundColor: '#071637CF', paddingHorizontal: 6, borderRadius: 6 },
  onPicture: { textShadowColor: '#081652', textShadowRadius: 5, textShadowOffset: { width: 0, height: 1 } },
  key: { flex: 1, paddingBottom: OPTION_LIP },
  face: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 3,
    borderTopColor: 'rgba(255,255,255,0.34)',
  },
  plate: { width: LETTER_WIDTH, height: '100%', overflow: 'hidden', justifyContent: 'center' },
  plateFace: {
    position: 'absolute',
    left: -20,
    right: 7,
    top: -3,
    bottom: 0,
    backgroundColor: '#F0A81F',
    backgroundImage: 'linear-gradient(180deg, #FFE99A, #F0A81F)',
    transform: [{ skewX: '-11deg' }],
  },
  plateMine: { backgroundColor: '#5A2B00', backgroundImage: 'none' },
  letter: {
    width: LETTER_WIDTH - 10,
    textAlign: 'center',
    fontFamily: DISPLAY_FONT,
    color: '#5A2B00',
    fontSize: 27,
    lineHeight: 34,
  },
  text: { flex: 1, fontFamily: DISPLAY_FONT, textAlign: 'center', paddingLeft: 8, paddingRight: 18 },
  voters: { position: 'absolute', right: 5, top: -10, flexDirection: 'row', alignItems: 'center', gap: 4, zIndex: 3 },
  voter: { borderWidth: 3, borderRadius: 17, backgroundColor: '#FFFFFF' },
  typed: { paddingHorizontal: 14 },
});
