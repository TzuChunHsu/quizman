/**
 * AI draft question sets (owner spec §12). Drafts live in content/question-bank/ai-drafts as authoring JSON, one file
 * per topic, and go through the same validator as editor-written questions plus rules that keep them unpublishable:
 * every row is origin AI_DRAFT, unverified, not ranked-eligible and carries a `TBD` licence so the API's placeholder
 * gate refuses it even if the origin field were lost. A human rewrites and fact-checks each row in Directus, which is
 * the only way a question becomes HUMAN and publishable (docs/QUESTION_IMPORT_SPEC.md).
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { validateBank, type AuthoringQuestion, type Issue } from './validate';

export const DraftTopicZ = z.strictObject({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  nameZhTW: z.string().min(1).max(20),
  nameEn: z.string().min(1).max(40),
  descriptionZhTW: z.string().min(1).max(200),
  /** cover art is produced separately; asset id once approved */
  coverAssetId: z.string().nullable(),
  status: z.literal('DRAFT'),
});
export type DraftTopic = z.infer<typeof DraftTopicZ>;

export const DraftManifestZ = z.strictObject({
  schemaVersion: z.literal(1),
  /** bump when any draft file changes, so an import can tell which batch it holds */
  bankVersion: z.number().int().min(1),
  origin: z.literal('AI_DRAFT'),
  files: z.array(z.strictObject({ file: z.string().min(1), questions: z.number().int().min(0), sha256: z.string() })),
});
export type DraftManifest = z.infer<typeof DraftManifestZ>;

/** Hash of the file text with line endings normalised, so a Windows checkout (CRLF) matches. */
export function sha256(text: string): string {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

export interface DraftFile {
  file: string;
  text: string;
}

export function checkAiDrafts(
  files: DraftFile[],
  topics: DraftTopic[],
  manifest: DraftManifest | null,
  opts: { now: number; reference?: unknown[] },
) {
  const issues: Issue[] = [];
  const all: unknown[] = [];
  const fileOf = new Map<string, string>();
  for (const f of files) {
    let rows: unknown;
    try {
      rows = JSON.parse(f.text);
    } catch (e) {
      issues.push({ key: f.file, level: 'error', message: `not valid JSON: ${(e as Error).message}` });
      continue;
    }
    if (!Array.isArray(rows)) {
      issues.push({ key: f.file, level: 'error', message: 'draft file must be a JSON array' });
      continue;
    }
    for (const r of rows) {
      all.push(r);
      fileOf.set((r as { key?: string })?.key ?? '', f.file);
    }
  }
  // Reference rows (existing samples) take part in duplicate detection only.
  const reference = opts.reference ?? [];
  const r = validateBank([...all, ...reference], { now: opts.now, volatileDays: 30, stableDays: 365 });
  const refKeys = new Set(reference.map((x) => (x as { key?: string }).key));
  for (const i of r.issues) {
    if (i.message.startsWith('UNVERIFIED')) continue; // expected for every draft; reported once below
    if (refKeys.has(i.key) && !i.message.includes('duplicate')) continue;
    issues.push(i);
  }
  const drafts = r.questions.filter((q) => !refKeys.has(q.key));
  const topicSlugs = new Set(topics.map((t) => t.slug));
  for (const q of drafts) {
    const e = (message: string) => issues.push({ key: q.key, level: 'error', message });
    if (q.origin !== 'AI_DRAFT') e(`draft files hold AI_DRAFT rows only (found ${q.origin})`);
    if (q.verifiedAt || q.reviewer) e('AI drafts must not carry verifiedAt or reviewer');
    if (q.rankedEligible) e('AI drafts are never ranked-eligible');
    if (!/^TBD/i.test(q.license)) e('AI draft licence must start with TBD so the publication gate refuses it');
    if (q.topics.length === 0) e('draft needs at least one topic');
    for (const t of q.topics) if (!topicSlugs.has(t)) e(`unknown topic ${t}: add it to topics.json`);
    if (!q.source.url)
      issues.push({ key: q.key, level: 'warning', message: 'no source URL yet: the reviewer adds the checked source' });
  }
  if (manifest) {
    const listed = new Map(manifest.files.map((m) => [m.file, m]));
    for (const f of files) {
      const m = listed.get(f.file);
      if (!m) issues.push({ key: f.file, level: 'error', message: 'file missing from manifest.json' });
      else if (m.sha256 !== sha256(f.text))
        issues.push({
          key: f.file,
          level: 'error',
          message: 'file changed since manifest.json: bump bankVersion and run with --write-manifest',
        });
    }
    for (const m of manifest.files)
      if (!files.some((f) => f.file === m.file))
        issues.push({ key: m.file, level: 'error', message: 'manifest lists a file that does not exist' });
  }
  const perTopic: Record<string, Record<string, number>> = {};
  for (const q of drafts)
    for (const t of q.topics) {
      perTopic[t] ??= { EASY: 0, NORMAL: 0, HARD: 0, total: 0 };
      perTopic[t]![q.difficulty]!++;
      perTopic[t]!.total!++;
    }
  return {
    drafts: drafts as AuthoringQuestion[],
    issues,
    errors: issues.filter((i) => i.level === 'error').length,
    perTopic,
    balance: r.balance,
    fileOf,
  };
}

export function buildManifest(files: DraftFile[], bankVersion: number): DraftManifest {
  return {
    schemaVersion: 1,
    bankVersion,
    origin: 'AI_DRAFT',
    files: files.map((f) => ({
      file: f.file,
      questions: (JSON.parse(f.text) as unknown[]).length,
      sha256: sha256(f.text),
    })),
  };
}
