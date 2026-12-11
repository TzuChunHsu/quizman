/**
 * Browser CSV import (KI-QB-01, T02A-03): the CMS posts a pasted CSV sheet to the API, which runs this check and
 * returns DRAFT questions only. Same conversion and validator as `pnpm qb:import-csv`, plus the limits of an import
 * that has no file upload: image prompts are refused (their image is uploaded and cropped in the CMS by hand), and
 * reviewer and verification date are dropped, because only a reviewer sets them in the CMS. All or nothing: any error
 * returns no questions.
 */
import { csvToAuthoring, lineOfKey } from './csv';
import { validateBank, type AuthoringQuestion } from './validate';

export const MAX_IMPORT_ROWS = 500;

export interface DraftProblem {
  line: number | null;
  key: string | null;
  level: 'error' | 'warning';
  message: string;
}

export interface DraftCheck {
  ok: boolean;
  rows: number;
  errors: number;
  warnings: number;
  problems: DraftProblem[];
  /** present only when ok: every question as a draft (verifiedAt and reviewer null) */
  questions?: AuthoringQuestion[];
}

export function checkDraftCsv(csv: string, now: number): DraftCheck {
  const conv = csvToAuthoring(csv);
  const problems: DraftProblem[] = conv.errors.map((e) => ({
    line: e.line,
    key: null,
    level: 'error' as const,
    message: e.message,
  }));
  if (conv.records.length > MAX_IMPORT_ROWS)
    problems.push({
      line: null,
      key: null,
      level: 'error',
      message: `${conv.records.length} rows: split the sheet into files of at most ${MAX_IMPORT_ROWS} rows`,
    });
  const r = validateBank(conv.records, { now, volatileDays: 30, stableDays: 365 });
  const lineOf = lineOfKey(conv);
  for (const i of r.issues)
    problems.push({ line: lineOf.get(i.key) ?? null, key: i.key, level: i.level, message: i.message });
  const questions: AuthoringQuestion[] = [];
  for (const q of r.questions) {
    const line = lineOf.get(q.key) ?? null;
    if (q.promptType !== 'TEXT') {
      problems.push({
        line,
        key: q.key,
        level: 'error',
        message:
          'image questions cannot be imported here: create them in ka_questions and upload the image in ka_media',
      });
      continue;
    }
    if (q.verifiedAt || q.reviewer)
      problems.push({
        line,
        key: q.key,
        level: 'warning',
        message: 'verified_at and reviewer are ignored: the reviewer fills them in the CMS',
      });
    questions.push({ ...q, verifiedAt: null, reviewer: null });
  }
  const errors = problems.filter((p) => p.level === 'error').length;
  return {
    ok: errors === 0 && conv.records.length > 0,
    rows: conv.records.length,
    errors,
    warnings: problems.length - errors,
    problems,
    ...(errors === 0 && conv.records.length > 0 ? { questions } : {}),
  };
}
