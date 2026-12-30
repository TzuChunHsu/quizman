/** 復盤: joins what the server explains after a match with what this player did in it. Pure. */
export interface ReviewQuestion {
  questionIndex: number;
  questionId: string;
  promptText: string | null;
  categoryLabel?: string | null;
  media: { url: string; width: number; height: number; alt: string } | null;
  options: { id: string; text: string }[];
  correctOptionId: string | null;
  answer: string;
  explanation: string;
  source: { text: string; url: string | null };
}

export interface RecapPage extends ReviewQuestion {
  moment?: import('./battle-focus.logic').RoundMoment;
  /** null when nobody kept score per question (極限攻防 counts legs) */
  mine: boolean | null;
  theirs: boolean | null;
  /** my wrong choice in words; null when I was right, or it is not known */
  picked: string | null;
  /** I let the time run out or skipped */
  blank: boolean;
}

export function recapPages(
  questions: readonly ReviewQuestion[],
  play: {
    mine?: readonly boolean[] | null;
    theirs?: readonly boolean[] | null;
    /** my option of each question; null means I did not answer it */
    picks: ReadonlyMap<number, string | null>;
  },
): RecapPage[] {
  return questions.map((q) => {
    const mine = play.mine?.[q.questionIndex] ?? null;
    const pick = play.picks.get(q.questionIndex);
    const wrong = mine === false;
    return {
      ...q,
      mine,
      theirs: play.theirs?.[q.questionIndex] ?? null,
      picked: wrong && pick ? (q.options.find((o) => o.id === pick)?.text ?? null) : null,
      blank: wrong && pick === null && q.options.length > 0,
    };
  });
}

/** A solo run's review already says what I did (GET /v1/me/runs/:id/review). */
export interface RunReviewQuestion extends ReviewQuestion {
  mine: boolean;
  optionId: string | null;
  typed: string | null;
}

export function runRecapPages(questions: readonly RunReviewQuestion[]): RecapPage[] {
  return questions.map(({ optionId, typed, ...q }) => {
    const picked = q.mine ? null : (q.options.find((o) => o.id === optionId)?.text ?? (typed?.trim() || null));
    return { ...q, theirs: null, picked, blank: !q.mine && !picked };
  });
}

/** The line that invites into the recap. */
export function recapInvite(mine: readonly boolean[] | null | undefined): string {
  if (!mine?.length) return '每題的答案和解析';
  const missed = mine.filter((ok) => !ok).length;
  return missed ? `${missed} 題沒答對，來看解析` : '全部答對，看看每題背後的故事';
}

/** Empty results are expected during settlement. Count failed fetches too and leave permanent errors to the player. */
export function reviewInterval(count: number, errors: number, questions: number, status?: number) {
  if (questions || count + errors >= 7 || errors >= 3 || (status !== undefined && status >= 400 && status < 500))
    return false;
  return errors ? 3000 : 1500;
}

export function recapScore(pages: readonly RecapPage[]) {
  const scored = pages.filter((p) => p.mine !== null);
  return { total: scored.length, correct: scored.filter((p) => p.mine).length };
}

/** A short, unranked second chance using only already revealed, objectively gradable questions. */
export function retryDeck(pages: readonly RecapPage[]) {
  const seen = new Set<string>();
  const deck: RecapPage[] = [];
  for (const p of pages) {
    if (
      p.mine !== false ||
      seen.has(p.questionId) ||
      !p.correctOptionId ||
      p.options.length < 2 ||
      (!p.promptText?.trim() && !p.media)
    )
      continue;
    if (
      !p.options.some((o) => o.id === p.correctOptionId) ||
      new Set(p.options.map((o) => o.id)).size !== p.options.length
    )
      continue;
    seen.add(p.questionId);
    // Reorder choices so the player has to recall the answer, not its position.
    const offset = 1 + (p.questionIndex % (p.options.length - 1));
    deck.push({ ...p, options: [...p.options.slice(offset), ...p.options.slice(0, offset)] });
    if (deck.length === 3) break;
  }
  return deck;
}
