/**
 * CSV → authoring JSON (plan T02A-03; docs/QUESTION_IMPORT_SPEC.md). RFC 4180 parsing without dependencies:
 * quoted fields, doubled quotes, CRLF/LF, UTF-8 BOM. Multi-value cells use `|`.
 *
 * The exporter (`authoringToCsv`) is the inverse: it quotes cells that need it, writes CRLF and a BOM for Excel, and
 * neutralises cells that a spreadsheet would run as a formula (CSV injection) by prefixing a single quote, which the
 * importer strips again.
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
  'audience',
  'familiarity_score',
  'knowledge_depth',
  'editorial_quality_score',
  'niche_tags',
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
  /** CSV line of each record (same order as `records`), for pointing validator issues at a row. */
  lines: number[];
  errors: { line: number; message: string }[];
}

/** Map CSV rows to authoring objects (shape of AuthoringQuestionZ). Structural problems are reported per line. */
export function csvToAuthoring(input: string): CsvConversion {
  const rows = parseCsv(input);
  const errors: CsvConversion['errors'] = [];
  if (rows.length === 0) return { records: [], lines: [], errors: [{ line: 1, message: 'empty file' }] };
  const header = rows[0]!.map((h) => h.trim());
  const unknown = header.filter((h) => !(CSV_COLUMNS as readonly string[]).includes(h));
  if (unknown.length) errors.push({ line: 1, message: `unknown columns: ${unknown.join(', ')}` });
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) errors.push({ line: 1, message: `missing required columns: ${missing.join(', ')}` });
  if (errors.length) return { records: [], lines: [], errors };

  const records: Record<string, unknown>[] = [];
  const lines: number[] = [];
  rows.slice(1).forEach((cells, i) => {
    const line = i + 2;
    if (cells.length !== header.length) {
      errors.push({ line, message: `expected ${header.length} cells, got ${cells.length}` });
      return;
    }
    const c = Object.fromEntries(header.map((h, k) => [h, unguardCell(cells[k]!)])) as Partial<
      Record<CsvColumn, string>
    >;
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
      ...(opt(c.audience) ? { audience: opt(c.audience) } : {}),
      ...(opt(c.niche_tags) ? { niche_tags: list(c.niche_tags) } : {}),
      ...Object.fromEntries(
        ['familiarity_score', 'knowledge_depth', 'editorial_quality_score'].flatMap((k) =>
          opt(c[k as CsvColumn]) ? [[k, Number(c[k as CsvColumn])]] : [],
        ),
      ),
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
    lines.push(line);
  });
  const keys = new Map<string, number>();
  records.forEach((r, i) => {
    const k = String(r.key);
    if (keys.has(k)) errors.push({ line: lines[i]!, message: `duplicate key ${k} (also line ${keys.get(k)!})` });
    else keys.set(k, lines[i]!);
  });
  return { records, lines, errors };
}

/**
 * Characters that make a spreadsheet treat a cell as a formula (OWASP "CSV injection"). An exported cell that starts
 * with one of them gets a leading `'`; the importer removes a `'` only when it is followed by one of them.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
export function guardCell(v: string): string {
  return FORMULA_START.test(v) ? `'${v}` : v;
}
export function unguardCell(v: string): string {
  return v.startsWith("'") && FORMULA_START.test(v.slice(1)) ? v.slice(1) : v;
}
function quoteCell(v: string): string {
  const g = guardCell(v);
  return /[",\r\n]/.test(g) || g !== g.trim() ? `"${g.replace(/"/g, '""')}"` : g;
}

/** Minimal shape the exporter reads; matches AuthoringQuestion after zod defaults. */
export interface ExportableQuestion {
  key: string;
  factFamily: string;
  category: string;
  topics?: string[];
  difficulty: string;
  promptType?: string;
  prompt: string;
  explanation: string;
  source: { text: string; url?: string };
  license: string;
  volatile?: boolean;
  verifiedAt?: string | null;
  reviewer?: string | null;
  origin?: string;
  locale?: string;
  rankedEligible?: boolean;
  audience?: string;
  familiarity_score?: number;
  knowledge_depth?: number;
  editorial_quality_score?: number;
  niche_tags?: string[];
  media?: { file: string; alt: string; license: string; holder: string; sourceUrl?: string };
  mc?: { options: string[]; correctIndex: number };
  text?: { canonical: string; aliases?: string[]; negatives?: string[]; profile?: string };
}

export interface CsvExport {
  csv: string;
  errors: { key: string; message: string }[];
}

/**
 * Authoring objects → CSV with every column in CSV_COLUMNS order, so `csvToAuthoring(authoringToCsv(x).csv)` gives the
 * same questions back. A list value that contains `|` cannot be written (it would split on import) and is reported.
 */
export function authoringToCsv(questions: ExportableQuestion[], opts: { bom?: boolean } = {}): CsvExport {
  const errors: CsvExport['errors'] = [];
  const lines = [CSV_COLUMNS.join(',')];
  for (const q of questions) {
    const joined = (field: string, xs: string[] | undefined) => {
      const bad = (xs ?? []).filter((x) => x.includes('|'));
      if (bad.length) errors.push({ key: q.key, message: `${field} value contains "|": ${bad.join(', ')}` });
      return (xs ?? []).join('|');
    };
    const options = q.mc?.options ?? [];
    const cell: Record<CsvColumn, string> = {
      key: q.key,
      fact_family: q.factFamily,
      category: q.category,
      topics: joined('topics', q.topics),
      difficulty: q.difficulty,
      prompt_type: q.promptType ?? 'TEXT',
      prompt: q.prompt,
      media_file: q.media?.file ?? '',
      media_alt: q.media?.alt ?? '',
      media_license: q.media?.license ?? '',
      media_holder: q.media?.holder ?? '',
      media_source_url: q.media?.sourceUrl ?? '',
      explanation: q.explanation,
      source_text: q.source.text,
      source_url: q.source.url ?? '',
      license: q.license,
      volatile: q.volatile ? 'true' : 'false',
      verified_at: q.verifiedAt ?? '',
      reviewer: q.reviewer ?? '',
      origin: q.origin ?? 'HUMAN',
      locale: q.locale ?? 'zh-TW',
      mc_option_1: options[0] ?? '',
      mc_option_2: options[1] ?? '',
      mc_option_3: options[2] ?? '',
      mc_option_4: options[3] ?? '',
      mc_correct: q.mc ? String(q.mc.correctIndex + 1) : '',
      text_canonical: q.text?.canonical ?? '',
      text_aliases: joined('text.aliases', q.text?.aliases),
      text_negatives: joined('text.negatives', q.text?.negatives),
      text_profile: q.text ? (q.text.profile ?? 'default-v1') : '',
      audience: q.audience ?? '',
      familiarity_score: String(q.familiarity_score ?? ''),
      knowledge_depth: String(q.knowledge_depth ?? ''),
      editorial_quality_score: String(q.editorial_quality_score ?? ''),
      niche_tags: joined('niche_tags', q.niche_tags),
      ranked_eligible: q.rankedEligible ? 'true' : 'false',
    };
    lines.push(CSV_COLUMNS.map((c) => quoteCell(cell[c])).join(','));
  }
  return { csv: `${opts.bom === false ? '' : '\uFEFF'}${lines.join('\r\n')}\r\n`, errors };
}

/** Map each record key to its first CSV line so validator issues (reported by key) can point at a row. */
export function lineOfKey(conv: Pick<CsvConversion, 'records' | 'lines'>): Map<string, number> {
  const m = new Map<string, number>();
  conv.records.forEach((r, i) => {
    const k = String(r.key ?? '');
    if (!m.has(k)) m.set(k, conv.lines[i]!);
  });
  return m;
}
