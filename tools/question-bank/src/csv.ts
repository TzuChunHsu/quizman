/**
 * CSV → authoring JSON (plan T02A-03; docs/QUESTION_IMPORT_SPEC.md). RFC 4180 parsing without dependencies:
 * quoted fields, doubled quotes, CRLF/LF, UTF-8 BOM. Multi-value cells use `|`.
 *
 * The importer only converts and validates. Every row it emits is a DRAFT: it never sets an approval or release
 * state, and the CMS review step is the only place a question becomes APPROVED.
 */

export const CSV_COLUMNS = [
  'key',
  'fact_family',
  'category',
  'topics',
  'difficulty',
  'prompt_type',
  'prompt',
  'media_file',
  'media_alt',
  'media_license',
  'media_holder',
  'media_source_url',
  'explanation',
  'source_text',
  'source_url',
  'license',
  'volatile',
  'verified_at',
  'reviewer',
  'origin',
  'locale',
  'mc_option_1',
  'mc_option_2',
  'mc_option_3',
  'mc_option_4',
  'mc_correct',
  'text_canonical',
  'text_aliases',
  'text_negatives',
  'text_profile',
  'ranked_eligible',
] as const;
export type CsvColumn = (typeof CSV_COLUMNS)[number];
const REQUIRED: CsvColumn[] = [
  'key',
  'fact_family',
  'category',
  'difficulty',
  'prompt',
  'explanation',
  'source_text',
  'license',
];

export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (quoted) throw new Error('CSV: unterminated quoted field');
  row.push(field);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

const list = (v: string | undefined) =>
  (v ?? '')
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean);
const bool = (v: string | undefined) => /^(true|1|yes|y)$/i.test((v ?? '').trim());
const opt = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);

export interface CsvConversion {
  records: Record<string, unknown>[];
  errors: { line: number; message: string }[];
}

/** Map CSV rows to authoring objects (shape of AuthoringQuestionZ). Structural problems are reported per line. */
export function csvToAuthoring(input: string): CsvConversion {
  const rows = parseCsv(input);
  const errors: CsvConversion['errors'] = [];
  if (rows.length === 0) return { records: [], errors: [{ line: 1, message: 'empty file' }] };
  const header = rows[0]!.map((h) => h.trim());
  const unknown = header.filter((h) => !(CSV_COLUMNS as readonly string[]).includes(h));
  if (unknown.length) errors.push({ line: 1, message: `unknown columns: ${unknown.join(', ')}` });
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) errors.push({ line: 1, message: `missing required columns: ${missing.join(', ')}` });
  if (errors.length) return { records: [], errors };

  const records: Record<string, unknown>[] = [];
  rows.slice(1).forEach((cells, i) => {
    const line = i + 2;
    if (cells.length !== header.length) {
      errors.push({ line, message: `expected ${header.length} cells, got ${cells.length}` });
      return;
    }
    const c = Object.fromEntries(header.map((h, k) => [h, cells[k]!])) as Partial<Record<CsvColumn, string>>;
    const options = [c.mc_option_1, c.mc_option_2, c.mc_option_3, c.mc_option_4].map((x) => (x ?? '').trim());
    const hasMc = options.some(Boolean) || !!opt(c.mc_correct);
    const correct = Number(c.mc_correct);
    const rec: Record<string, unknown> = {
      key: (c.key ?? '').trim(),
      factFamily: (c.fact_family ?? '').trim(),
      category: (c.category ?? '').trim(),
      topics: list(c.topics),
      difficulty: (c.difficulty ?? '').trim(),
      promptType: opt(c.prompt_type) ?? 'TEXT',
      prompt: (c.prompt ?? '').trim(),
      explanation: (c.explanation ?? '').trim(),
      source: { text: (c.source_text ?? '').trim(), ...(opt(c.source_url) ? { url: opt(c.source_url) } : {}) },
      license: (c.license ?? '').trim(),
      volatile: bool(c.volatile),
      verifiedAt: opt(c.verified_at) ?? null,
      reviewer: opt(c.reviewer) ?? null,
      origin: opt(c.origin) ?? 'HUMAN',
      locale: opt(c.locale) ?? 'zh-TW',
      rankedEligible: bool(c.ranked_eligible),
    };
    if (opt(c.media_file))
      rec.media = {
        file: opt(c.media_file),
        alt: (c.media_alt ?? '').trim(),
        license: (c.media_license ?? '').trim(),
        holder: (c.media_holder ?? '').trim(),
        ...(opt(c.media_source_url) ? { sourceUrl: opt(c.media_source_url) } : {}),
      };
    if (hasMc) {
      if (!Number.isInteger(correct) || correct < 1 || correct > 4)
        errors.push({ line, message: 'mc_correct must be 1–4' });
      rec.mc = { options, correctIndex: correct - 1 };
    }
    if (opt(c.text_canonical))
      rec.text = {
        canonical: opt(c.text_canonical),
        aliases: list(c.text_aliases),
        negatives: list(c.text_negatives),
        profile: opt(c.text_profile) ?? 'default-v1',
      };
    records.push(rec);
  });
  const keys = new Map<string, number>();
  records.forEach((r, i) => {
    const k = String(r.key);
    if (keys.has(k)) errors.push({ line: i + 2, message: `duplicate key ${k} (also line ${keys.get(k)! + 2})` });
    else keys.set(k, i);
  });
  return { records, errors };
}
