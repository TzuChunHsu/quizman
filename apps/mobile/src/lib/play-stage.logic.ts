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

/** Settlement is authoritative; only the summary waits, so the last answer is seen before the score. */
export function keepFinalReveal(state: string | undefined, hasAnswer: boolean) {
  return state === 'FINISHED' && hasAnswer;
}
