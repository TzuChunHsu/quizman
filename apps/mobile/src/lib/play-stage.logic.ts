import type { RunDto } from './types';

type ExitRun = Pick<RunDto, 'mode' | 'state' | 'questionIndex'>;

export function shouldConfirmTopicExit(signedIn: boolean, run: ExitRun | null): boolean {
  return signedIn && run?.mode === 'TOPIC' && run.state !== 'FINISHED' && run.state !== 'CANCELLED';
}

/** The server independently verifies question one was never opened before returning the original credit. */
export function canRefundUnopenedTopic(run: ExitRun | null): boolean {
  return run?.mode === 'TOPIC' && run.state === 'NEXT_READY' && run.questionIndex === 0;
}

/** An input lock is not a pause. The absolute deadline keeps running until the server closes the question. */
export function stageTimerPolicy({ open, locked, revealed }: { open: boolean; locked: boolean; revealed: boolean }) {
  const running = open && !revealed;
  return { running, acceptsAnswer: running && !locked };
}

export function questionPosition(index: number, position?: number, total?: number) {
  const current = position ?? index + 1;
  return total ? `第 ${current} / ${total} 題` : `第 ${current} 題`;
}

/** A tall screen may give the picture this much; past it the options would leave the thumb's reach. */
const MAX_IMAGE = 380;

export function playableQuestionLayout({
  height,
  width,
  fontScale,
  answerLengths,
  media,
  withPrompt,
}: {
  height: number;
  width: number;
  fontScale: number;
  answerLengths: readonly number[];
  media?: { width: number; height: number };
  withPrompt?: boolean;
}) {
  const tight = height < 490;
  const line = tight ? 25 : 29;
  // Use a conservative CJK character budget. Long choices stay full width even on a short screen.
  // A picture question pairs its options up on any screen, so the picture gets the room.
  const columnSize = height < 390 ? 14 : 17;
  const columnBudget = Math.max(0, Math.floor((width / 2 - 60) / (columnSize * fontScale)) * 2);
  const twoColumns =
    (height < 390 || !!media) &&
    fontScale <= 1.3 &&
    answerLengths.length === 4 &&
    answerLengths.every((n) => n <= columnBudget);
  const rows = answerLengths.length ? (twoColumns ? 2 : answerLengths.length) : 2;
  // Reserve the intrinsic two-line height so a scrolling stage can grow past the viewport.
  const lineHeight = twoColumns ? (columnSize === 14 ? 19 : 22) : tight ? 21 : 23;
  const rowHeight = Math.max(
    twoColumns ? 52 : media ? 58 : 72,
    Math.ceil(2 * lineHeight * fontScale) + (twoColumns ? 13 : 29),
  );
  const sheetMinimum = rows * rowHeight + (rows - 1) * 10 + 8;
  const answerRoom = answerLengths.length ? sheetMinimum : rows * (Math.max(48, 21 * fontScale + 18) + 6);
  const promptRoom = withPrompt ? Math.ceil(line * fontScale * 2) + 40 : 30;
  const imageRoom = Math.max(64, Math.min(MAX_IMAGE, height - answerRoom - promptRoom));
  const naturalHeight = media && media.width > 0 ? (width * media.height) / media.width : 0;
  return {
    tight,
    twoColumns,
    sheetMinimum,
    line,
    columnSize,
    boardMinimum: Math.max(78, Math.min(tight ? 114 : 166, height - answerRoom - 10)),
    imageHeight: Math.min(naturalHeight, imageRoom),
  };
}

/** The first finish can race a timeout reconciliation. Do not retry arbitrary conflicts or reuse its key. */
export async function finishAfterReconcile<T>(
  revision: number,
  finish: (revision: number) => Promise<T>,
  read: () => Promise<{ revision: number }>,
  isStale: (error: unknown) => boolean,
): Promise<T> {
  try {
    return await finish(revision);
  } catch (error) {
    if (!isStale(error)) throw error;
    const fresh = await read();
    if (fresh.revision <= revision) throw error;
    return finish(fresh.revision);
  }
}

/** Settlement is authoritative; only defer the summary UI for the last revealed topic answer. */
export function keepFinalTopicReveal(mode: string | undefined, state: string | undefined, hasAnswer: boolean) {
  return mode === 'TOPIC' && state === 'FINISHED' && hasAnswer;
}
