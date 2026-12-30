/**
 * 復盤 (Owner 2026-12-22): a game explains nothing while it is played; afterwards every question can be turned over
 * like a deck of cards. The number row shows at a glance what went wrong, each card gives the answer, what I chose and
 * who got it, and the explanation is a sheet of paper the corgi leans on. Data: GET /v1/me/matches/:id/review and
 * GET /v1/me/runs/:id/review.
 */
import { roundDetail, type RoundMoment } from '../lib/battle-focus.logic';
import { roundBonusLabel } from '../lib/campus.logic';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '../lib/api';
import { ARENA } from '../lib/battle-art';
import { cue } from '../lib/feedback';
import {
  recapInvite,
  recapScore,
  reviewInterval,
  retryDeck,
  recapPages,
  runRecapPages,
  type RecapPage,
  type ReviewQuestion,
  type RunReviewQuestion,
} from '../lib/match-recap.logic';
import { textEm } from '../lib/stage-fit.logic';
import { GOLD_LIP } from '../lib/stage-chrome';
import { DISPLAY_FONT } from '../theme';
import { CutPanel, LEAN, LeanChip } from './block';
import { GradeMark, Icon } from './icons';
import { ReportSheet, type ReportTarget } from './QuestionReport';
import { QuestionPicture } from './question-picture';
import { Button, CloseButton } from './ui';

const RECAP_CORGI = require('../../assets/r6/recap-corgi.webp') as number;
/** a taped sheet in three pieces, so it grows with the explanation without stretching the tape */
const PAPER = {
  top: require('../../assets/r6/recap-paper-top.webp') as number,
  mid: require('../../assets/r6/recap-paper-mid.webp') as number,
  foot: require('../../assets/r6/recap-paper-foot.webp') as number,
};

/** The sheet of paper behind the explanation. */
function PaperBack() {
  const [w, setW] = useState(0);
  const top = Math.round(w * (280 / 1200));
  const foot = Math.round(w * (240 / 1200));
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}
    >
      {w > 0 ? (
        <>
          <Image source={PAPER.top} style={{ width: w, height: top }} contentFit="fill" accessible={false} />
          <Image
            source={PAPER.mid}
            style={{ width: w, flex: 1, marginVertical: -1 }}
            contentFit="fill"
            accessible={false}
          />
          <Image source={PAPER.foot} style={{ width: w, height: foot }} contentFit="fill" accessible={false} />
        </>
      ) : null}
    </View>
  );
}

export function MatchRecap({
  matchId,
  mine,
  theirs,
  rivalName,
  picks,
  moments,
}: {
  moments?: ReadonlyMap<number, RoundMoment>;
  matchId?: string;
  mine?: readonly boolean[] | null;
  theirs?: readonly boolean[] | null;
  rivalName?: string;
  picks: ReadonlyMap<number, string | null>;
}) {
  // the review exists once settlement has committed, a moment after the result is shown
  const review = useQuery({
    queryKey: ['match-review', matchId],
    queryFn: ({ signal }) =>
      api<{ questions: ReviewQuestion[] }>(`/v1/me/matches/${matchId}/review`, { signal }).then((r) => r.questions),
    enabled: !!matchId,
    staleTime: 10 * 60_000,
    retry: false,
    refetchInterval: ({ state }) =>
      reviewInterval(
        state.dataUpdateCount,
        state.errorUpdateCount,
        state.data?.length ?? 0,
        state.error instanceof ApiError ? state.error.status : undefined,
      ),
  });
  const pages = useMemo(
    () =>
      recapPages(review.data ?? [], { mine, theirs, picks }).map((page) => ({
        ...page,
        moment: moments?.get(page.questionIndex),
      })),
    [mine, picks, review.data, theirs, moments],
  );
  if (matchId && !pages.length && (review.isError || (review.isSuccess && !review.isFetching)))
    return (
      <Button
        label="重新載入復盤"
        compact
        kind="quiet"
        busy={review.isFetching}
        onPress={() => void review.refetch()}
      />
    );
  return <RecapEntry pages={pages} rivalName={rivalName} contextId={matchId} />;
}

/** The same deck for a finished solo run. */
export function RunRecap({ runId }: { runId: string }) {
  const review = useQuery({
    queryKey: ['run-review', runId],
    queryFn: ({ signal }) =>
      api<{ questions: RunReviewQuestion[] }>(`/v1/me/runs/${runId}/review`, { signal }).then((r) => r.questions),
    staleTime: 10 * 60_000,
  });
  const pages = useMemo(() => runRecapPages(review.data ?? []), [review.data]);
  if (review.isError && !pages.length)
    return (
      <Button
        label="重新載入復盤"
        compact
        kind="quiet"
        busy={review.isFetching}
        onPress={() => void review.refetch()}
      />
    );
  return <RecapEntry pages={pages} contextId={runId} />;
}

/** Opens the deck; draws nothing until there is something to look back on. */
export function RecapEntry({
  pages,
  rivalName,
  contextId,
  reportable = true,
}: {
  pages: readonly RecapPage[];
  rivalName?: string;
  contextId?: string;
  reportable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [practice, setPractice] = useState<RecapPage[] | null>(null);
  const retries = useMemo(() => retryDeck(pages), [pages]);
  const mine = pages.every((p) => p.mine !== null) ? pages.map((p) => !!p.mine) : null;
  if (!pages.length) return null;
  return (
    <>
      <CutPanel
        label={`復盤，${recapInvite(mine)}`}
        onPress={() => {
          cue('ui_tap');
          setOpen(true);
        }}
        style={s.entry}
      >
        <Image source={RECAP_CORGI} style={s.entryArt} contentFit="contain" accessible={false} />
        <View style={{ flex: 1 }}>
          <Text style={s.entryTitle}>復盤</Text>
          <Text style={s.entryNote}>{recapInvite(mine)}</Text>
        </View>
        <Icon name="chevron" size={26} color="#FFE27A" />
      </CutPanel>
      {retries.length > 0 ? (
        <Button
          label={`錯題再戰・${retries.length} 題`}
          kind="secondary"
          compact
          onPress={() => setPractice(retries)}
        />
      ) : null}
      {practice && <RetryMistakes pages={practice} onClose={() => setPractice(null)} />}
      {open && contextId ? (
        <RecapDeck
          pages={pages}
          rivalName={rivalName}
          matchId={contextId}
          reportable={reportable}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function RetryMistakes({ pages, onClose }: { pages: readonly RecapPage[]; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [answers, setAnswers] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  const page = pages[at];
  const picked = answers[at];
  const score = answers.filter((id, i) => pages[i]?.correctOptionId === id).length;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.page, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
        <Image source={ARENA} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
        <View style={[s.head, { width: '100%', maxWidth: 640 }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>錯題再戰</Text>
            <Text style={s.sub}>練習不扣資源，不影響戰績</Text>
          </View>
          <CloseButton label="結束練習" onPress={onClose} />
        </View>
        {page ? (
          <>
            <ScrollView
              key={page.questionId}
              style={{ width: '100%', maxWidth: 640 }}
              contentContainerStyle={{ gap: 10, paddingHorizontal: 14, paddingBottom: 12 }}
            >
              <Text style={s.cornerText}>
                第 {at + 1} / {pages.length} 題
              </Text>
              {page.media && <QuestionPicture media={page.media} live={false} height={160} />}
              {page.promptText && <Text style={s.prompt}>{page.promptText}</Text>}
              {page.options.map((o) => {
                const right = picked !== undefined && o.id === page.correctOptionId;
                const wrong = picked === o.id && !right;
                return (
                  <Pressable
                    key={o.id}
                    accessibilityRole="button"
                    disabled={picked !== undefined}
                    style={({ pressed }) => [
                      s.practiceKey,
                      right && s.dotRight,
                      wrong && s.dotWrong,
                      pressed && { opacity: 0.8 },
                    ]}
                    onPress={() => setAnswers((old) => (old.length === at ? [...old, o.id] : old))}
                  >
                    <Text style={s.practiceLabel}>
                      {right ? '✓ 正解　' : wrong ? '✕ 你的選擇　' : ''}
                      {o.text}
                    </Text>
                  </Pressable>
                );
              })}
              {picked !== undefined && !!page.explanation && <Text style={s.sub}>{page.explanation}</Text>}
            </ScrollView>
            {picked !== undefined && (
              <View style={{ width: '100%', maxWidth: 640, paddingHorizontal: 14, gap: 6 }}>
                <Text accessibilityLiveRegion="polite" style={s.sub}>
                  {picked === page.correctOptionId ? '答對了！' : '再記一次，綠色選項是正解。'}
                </Text>
                <Button label={at + 1 === pages.length ? '看練習結果' : '下一題'} onPress={() => setAt(at + 1)} />
              </View>
            )}
          </>
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 20 }}>
            <Text style={s.title}>
              {score === pages.length ? '全部答對！' : `這次答對 ${score} / ${pages.length} 題`}
            </Text>
            <Button label="回到戰報" onPress={onClose} />
          </View>
        )}
      </View>
    </Modal>
  );
}

export function RecapDeck({
  pages: all,
  rivalName,
  matchId,
  reportable = true,
  onClose,
}: {
  pages: readonly RecapPage[];
  rivalName?: string;
  matchId: string;
  reportable?: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: window } = useWindowDimensions();
  const width = Math.min(window, 640);
  const missed = all.filter((p) => p.mine === false);
  const [onlyMissed, setOnlyMissed] = useState(false);
  const pages = onlyMissed ? missed : all;
  const first = Math.max(
    0,
    all.findIndex((p) => p.mine === false),
  );
  const [at, setAt] = useState(first);
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  const [reported, setReported] = useState<string[]>([]);
  const deck = useRef<ComponentRef<typeof ScrollView>>(null);
  const go = (index: number, animated = true) => {
    const next = Math.max(0, Math.min(pages.length - 1, index));
    setAt(next);
    deck.current?.scrollTo({ x: next * width, animated });
  };
  const scored = recapScore(all);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.page, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
        <Image source={ARENA} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
        <View style={[s.head, { width }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.title} accessibilityRole="header">
              復盤
            </Text>
            {scored.total ? (
              <Text style={s.sub}>
                {scored.total} 題答對 {scored.correct} 題
              </Text>
            ) : (
              <Text style={s.sub}>這場出現過 {all.length} 題</Text>
            )}
          </View>
          {missed.length && missed.length < all.length ? (
            <LeanChip
              label="只看答錯"
              selected={onlyMissed}
              onPress={() => {
                setOnlyMissed(!onlyMissed);
                setAt(0);
                deck.current?.scrollTo({ x: 0, animated: false });
              }}
            />
          ) : null}
          <CloseButton label="關閉復盤" onPress={onClose} />
        </View>
        <View style={{ width }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
            {pages.map((p, i) => (
              <Pressable
                key={p.questionIndex}
                accessibilityRole="button"
                accessibilityState={{ selected: i === at }}
                accessibilityLabel={`第 ${p.questionIndex + 1} 題${p.mine === null ? '' : p.mine ? '，答對' : '，答錯'}`}
                onPress={() => go(i)}
                style={s.dot}
              >
                <View
                  style={[
                    StyleSheet.absoluteFill,
                    LEAN,
                    s.dotFace,
                    p.mine === true && s.dotRight,
                    p.mine === false && s.dotWrong,
                    i === at && s.dotOn,
                  ]}
                />
                <Text allowFontScaling={false} style={s.dotText}>
                  {p.questionIndex + 1}
                  {(p.moment?.tenths ?? 10) > 10 || (p.moment?.finalBonus ?? 0) > 0 ? '★' : ''}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
        <ScrollView
          ref={deck}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          contentOffset={{ x: first * width, y: 0 }}
          onLayout={() => deck.current?.scrollTo({ x: at * width, animated: false })}
          onMomentumScrollEnd={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / width))}
          style={{ width, flex: 1 }}
        >
          {pages.map((p, i) => (
            <View key={p.questionIndex} style={{ width }}>
              {Math.abs(i - at) <= 1 ? (
                <RecapCard
                  page={p}
                  rivalName={rivalName}
                  reported={reported.includes(p.questionId)}
                  onReport={reportable ? () => setReporting(p) : undefined}
                />
              ) : null}
            </View>
          ))}
        </ScrollView>
        <View style={[s.foot, { width }]}>
          <Button
            label="上一題"
            kind="secondary"
            compact
            style={{ flex: 1 }}
            disabled={at === 0}
            onPress={() => go(at - 1)}
          />
          {at < pages.length - 1 ? (
            <Button label="下一題" compact style={{ flex: 1 }} onPress={() => go(at + 1)} />
          ) : (
            <Button label="看完了" compact style={{ flex: 1 }} onPress={onClose} />
          )}
        </View>
        <ReportSheet
          target={reporting}
          context={matchId}
          onClose={() => setReporting(null)}
          onSent={(id) => setReported((x) => [...x, id])}
        />
      </View>
    </Modal>
  );
}

function RecapCard({
  page: p,
  rivalName,
  reported,
  onReport,
}: {
  page: RecapPage;
  rivalName?: string;
  reported: boolean;
  onReport?: () => void;
}) {
  const given =
    p.moment?.mine.missed === 'PASS'
      ? '主動跳過'
      : p.moment?.mine.missed === 'TIMEOUT'
        ? '逾時未答'
        : (p.moment?.typed ?? p.picked ?? (p.blank ? '沒有作答' : null));
  // short answers sit side by side, so the explanation starts higher up
  const longest = Math.max(textEm(p.answer), given ? textEm(given) : 0);
  const beside = !!given && longest <= 6;
  // half a screen, less the mark and the edges: a six-character answer still stays on one line
  const half = (useWindowDimensions().width - 5) / 2 - 62;
  const answerSize = beside ? Math.min(23, Math.floor(half / Math.max(1, longest))) : 23;
  return (
    <ScrollView contentContainerStyle={s.card} showsVerticalScrollIndicator={false}>
      <View style={s.board}>
        {p.media ? <QuestionPicture media={p.media} height={212} live={false} /> : null}
        <View style={s.corner}>
          <Text style={s.cornerText}>
            第 {p.questionIndex + 1} 題 {roundBonusLabel(p.moment?.tenths, p.moment?.finalBonus, p.moment?.baseScore)}
          </Text>
        </View>
        {p.promptText ? <Text style={[s.prompt, !p.media && s.promptAlone]}>{p.promptText}</Text> : null}
      </View>

      {p.moment ? (
        <Text
          style={{
            fontFamily: DISPLAY_FONT,
            paddingHorizontal: 14,
            paddingVertical: 8,
            backgroundColor: '#142451',
            fontSize: 16,
            lineHeight: 24,
            color: '#FFE080',
          }}
        >
          {roundDetail(p.moment)}
        </Text>
      ) : null}
      <View style={[s.plates, beside && { flexDirection: 'row' }]}>
        <View style={[s.answer, s.answerRight, beside && s.answerHalf]}>
          <GradeMark ok size={28} />
          <View style={{ flex: 1 }}>
            <Text style={s.answerLabel}>正解</Text>
            <Text style={[s.answerText, { fontSize: answerSize }]}>{p.answer}</Text>
          </View>
        </View>
        {given ? (
          <View style={[s.answer, p.moment?.mine.correct ? s.answerRight : s.answerWrong, beside && s.answerHalf]}>
            <GradeMark ok={!!p.moment?.mine.correct} size={28} />
            <View style={{ flex: 1 }}>
              <Text style={s.answerLabel}>你的答案</Text>
              <Text style={[s.answerText, { fontSize: answerSize }]}>{given}</Text>
            </View>
          </View>
        ) : null}
      </View>

      <View style={s.paperWrap}>
        <Image source={RECAP_CORGI} style={s.peek} contentFit="contain" accessible={false} />
        {p.mine !== null && p.theirs !== null ? (
          <Text style={s.both} numberOfLines={1}>
            {p.mine && p.theirs
              ? `你和${rivalName ?? '對手'}都答對`
              : p.mine
                ? '這題只有你答對'
                : p.theirs
                  ? `${rivalName ?? '對手'}答對了這題`
                  : '兩個人都沒答對'}
          </Text>
        ) : null}
        <View style={s.paper}>
          <PaperBack />
          <Text style={s.paperTitle}>解析</Text>
          <Text style={s.paperText} selectable>
            {p.explanation}
          </Text>
          {p.source.text ? <Text style={s.source}>資料來源：{p.source.text}</Text> : null}
          {onReport ? (
            <Pressable
              accessibilityRole="button"
              disabled={reported}
              hitSlop={8}
              onPress={onReport}
              style={({ pressed }) => [s.report, pressed && { opacity: 0.6 }]}
            >
              <Text style={s.reportText}>{reported ? '已收到你的回報' : '這題有錯？回報領汪鑽'}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  practiceKey: { backgroundColor: '#224CB5', borderRadius: 12, padding: 14, minHeight: 52 },
  practiceLabel: { color: '#FFFFFF', fontSize: 19, lineHeight: 26, fontFamily: DISPLAY_FONT },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  entryArt: { width: 88, height: 76 },
  entryTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 25, lineHeight: 32 },
  entryNote: { color: '#DCE6FF', fontSize: 16, lineHeight: 22, fontFamily: DISPLAY_FONT },
  page: { flex: 1, alignItems: 'center', gap: 10, backgroundColor: '#0B1B5E' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 28, lineHeight: 36 },
  sub: { color: '#DCE6FF', fontSize: 17, fontFamily: DISPLAY_FONT },
  strip: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 48 },
  dot: { width: 34, height: 40, alignItems: 'center', justifyContent: 'center' },
  dotFace: { borderRadius: 5, backgroundColor: '#2C5CD0' },
  dotRight: { backgroundColor: '#15894C' },
  dotWrong: { backgroundColor: '#CB2238' },
  dotOn: { borderWidth: 3, borderColor: '#FFE27A' },
  dotText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15 },
  card: { gap: 0, paddingBottom: 12 },
  board: { borderBottomWidth: 5, borderBottomColor: GOLD_LIP },
  corner: { paddingHorizontal: 18, paddingTop: 6 },
  cornerText: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 24 },
  prompt: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 21,
    lineHeight: 30,
    textAlign: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  promptAlone: { fontFamily: DISPLAY_FONT, fontSize: 25, lineHeight: 36, paddingTop: 8, paddingBottom: 18 },
  answer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderBottomWidth: 6,
  },
  answerHalf: { flex: 1, gap: 8, paddingHorizontal: 12 },
  answerRight: {
    backgroundColor: '#0F7A44',
    backgroundImage: 'linear-gradient(180deg, #22A35F, #0F7A44)',
    borderBottomColor: '#07482A',
  },
  answerWrong: {
    backgroundColor: '#CB2238',
    backgroundImage: 'linear-gradient(180deg, #F0505C, #CB2238)',
    borderBottomColor: '#7A0E20',
  },
  answerLabel: { color: '#FFFFFF', fontSize: 14, fontFamily: DISPLAY_FONT },
  answerText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 23, lineHeight: 31 },
  plates: { gap: 5 },
  both: {
    position: 'absolute',
    left: 20,
    right: 176,
    top: 24,
    color: '#DCE6FF',
    fontSize: 15,
    fontFamily: DISPLAY_FONT,
  },
  paperWrap: { paddingTop: 62, paddingHorizontal: 14 },
  peek: { position: 'absolute', right: 62, top: 0, width: 96, height: 84 },
  paper: { minHeight: 230, paddingHorizontal: 40, paddingTop: 48, paddingBottom: 52, gap: 8 },
  paperTitle: { color: '#C4243A', fontFamily: DISPLAY_FONT, fontSize: 20 },
  paperText: { fontFamily: DISPLAY_FONT, color: '#33281A', fontSize: 17, lineHeight: 28 },
  source: { fontFamily: DISPLAY_FONT, color: '#7A6A52', fontSize: 13, lineHeight: 19 },
  report: {
    alignSelf: 'flex-start',
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 14,
    marginTop: 4,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#C4243A',
  },
  reportText: { color: '#9C3F29', fontFamily: DISPLAY_FONT, fontSize: 14 },
  foot: { flexDirection: 'row', gap: 10, paddingHorizontal: 14 },
});
