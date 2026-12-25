/**
 * Browser CSV import (KI-QB-01, T02A-03): the CMS posts a pasted CSV sheet to the API, which runs this check and
 * returns DRAFT questions only. Same conversion and validator as `pnpm qb:import-csv`. Image questions name their
 * picture in `media_file`; the CMS uploads the pictures to one folder and sends each file name with the sha256 of its
 * bytes (`images`), which is how two image questions are told apart (their words are usually just 「這是什麼？」).
 * Pictures must be public domain, Creative Commons or the Owner's own (Owner, 2026-12-18); the licence is checked here.
 * Reviewer and verification date are dropped, because only a reviewer sets them in the CMS. All or nothing: any error
 * returns no questions.
 */
import { csvToAuthoring, lineOfKey } from './csv';
import { isImagePrompt, validateBank, type AuthoringQuestion } from './validate';

export const MAX_IMPORT_ROWS = 500;

/**
 * Picture licences an import accepts (Owner, 2026-12-18: public domain or Creative Commons libraries, or the Owner's
 * own photos; no generated or drawn pictures). `attribution`: the holder and the source page must be named.
 */
export const IMAGE_LICENSES: Record<string, { attribution: boolean }> = {
  PD: { attribution: false },
  'CC0-1.0': { attribution: false },
  'CC-BY-2.0': { attribution: true },
  'CC-BY-2.5': { attribution: true },
  'CC-BY-3.0': { attribution: true },
  'CC-BY-4.0': { attribution: true },
  'CC-BY-SA-2.0': { attribution: true },
  'CC-BY-SA-2.5': { attribution: true },
  'CC-BY-SA-3.0': { attribution: true },
  'CC-BY-SA-4.0': { attribution: true },
  /** a photo the Owner took or holds every right to */
  OWN: { attribution: false },
};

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

/**
 * images: the uploaded pictures by file name with the sha256 of their bytes. An image question whose `media_file` is
 * not among them is refused.
 */
export function checkDraftCsv(csv: string, now: number, images: Record<string, string> = {}): DraftCheck {
  const conv = csvToAuthoring(csv);
  for (const r of conv.records as AuthoringQuestion[]) {
    const sha = r.media?.file ? images[r.media.file] : undefined;
    if (sha && r.media) r.media.sha256 = sha;
  }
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
    if (isImagePrompt(q)) {
      const problem = imageProblem(q, images);
      if (problem) {
        problems.push({ line, key: q.key, level: 'error', message: problem });
        continue;
      }
    } else if (q.media) {
      problems.push({ line, key: q.key, level: 'error', message: 'a TEXT question has no picture: clear media_file' });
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

function imageProblem(q: AuthoringQuestion, images: Record<string, string>): string | null {
  if (!q.media) return 'an image question needs media_file, media_alt, media_license and media_holder';
  if (!images[q.media.file])
    return `picture ${q.media.file} is not in the uploaded folder: upload it with exactly this file name`;
  const licence = IMAGE_LICENSES[q.media.license];
  if (!licence)
    return `media_license ${q.media.license} is not accepted: use ${Object.keys(IMAGE_LICENSES).join(', ')}`;
  if (licence.attribution && !q.media.sourceUrl)
    return `${q.media.license} needs attribution: fill media_holder (the author) and media_source_url (the source page)`;
  return null;
}
