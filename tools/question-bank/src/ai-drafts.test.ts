import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildManifest, checkAiDrafts, DraftManifestZ, DraftTopicZ, sha256, type DraftTopic } from './ai-drafts';

const now = Date.parse('2026-12-12T00:00:00Z');
const topics: DraftTopic[] = [
  { slug: 'geo', nameZhTW: '地理', nameEn: 'Geography', descriptionZhTW: '地理', coverAssetId: null, status: 'DRAFT' },
];
const row = (over: Record<string, unknown> = {}) => ({
  key: 'd1',
  factFamily: 'f1',
  category: 'geography',
  topics: ['geo'],
  difficulty: 'EASY',
  prompt: '台灣最高的山是哪一座？',
  explanation: '玉山主峰是台灣最高峰。',
  source: { text: '待查證' },
  license: 'TBD-ai-draft',
  origin: 'AI_DRAFT',
  mc: { options: ['玉山', '雪山', '合歡山', '阿里山'], correctIndex: 0 },
  text: { canonical: '玉山', aliases: [], negatives: ['雪山'] },
  ...over,
});
const file = (rows: unknown[], name = 'geo.json') => ({ file: name, text: JSON.stringify(rows) });

describe('AI draft checks', () => {
  it('accepts a proper AI draft', () => {
    const r = checkAiDrafts([file([row()])], topics, null, { now });
    expect(r.errors).toBe(0);
    expect(r.perTopic.geo).toEqual({ EASY: 1, NORMAL: 0, HARD: 0, total: 1 });
  });

  it('refuses HUMAN rows, invented reviewers, ranked rows, real licences and unknown topics', () => {
    const r = checkAiDrafts(
      [
        file([
          row({ key: 'a', origin: 'HUMAN', factFamily: 'a', prompt: '問題甲是什麼呢？' }),
          row({ key: 'b', reviewer: 'AI', verifiedAt: '2026-12-01', factFamily: 'b', prompt: '問題乙是什麼呢？' }),
          row({ key: 'c', license: 'CC-BY-4.0', factFamily: 'c', prompt: '問題丙是什麼呢？' }),
          row({ key: 'd', topics: ['nope'], factFamily: 'd', prompt: '問題丁是什麼呢？' }),
        ]),
      ],
      topics,
      null,
      { now },
    );
    const err = (k: string) => r.issues.filter((i) => i.key === k && i.level === 'error').map((i) => i.message);
    expect(err('a').join()).toContain('AI_DRAFT rows only');
    expect(err('b').join()).toContain('must not carry verifiedAt');
    expect(err('c').join()).toContain('must start with TBD');
    expect(err('d').join()).toContain('unknown topic nope');
  });

  it('finds duplicates across files and against reference samples', () => {
    const r = checkAiDrafts(
      [file([row()], 'a.json'), file([row({ key: 'd2', factFamily: 'f2' })], 'b.json')],
      topics,
      null,
      {
        now,
        reference: [row({ key: 'sample', factFamily: 'f9', origin: 'HUMAN', license: 'TBD' })],
      },
    );
    expect(r.issues.filter((i) => i.message.startsWith('duplicate prompt')).length).toBe(2);
  });

  it('detects files changed since the manifest, ignoring CRLF', () => {
    const f = file([row()]);
    const m = buildManifest([f], 1);
    expect(checkAiDrafts([{ ...f, text: f.text.replace(/\n/g, '\r\n') }], topics, m, { now }).errors).toBe(0);
    const changed = { ...f, text: JSON.stringify([row({ explanation: '改過了。' })]) };
    expect(checkAiDrafts([changed], topics, m, { now }).issues.some((i) => i.message.includes('changed since'))).toBe(
      true,
    );
    expect(sha256('a\r\nb')).toBe(sha256('a\nb'));
  });
});

describe('committed AI draft bank', () => {
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../content/question-bank');
  const dir = join(root, 'ai-drafts');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && f !== 'manifest.json')
    .sort()
    .map((f) => ({ file: f, text: readFileSync(join(dir, f), 'utf8') }));
  const topicList = DraftTopicZ.array().parse(JSON.parse(readFileSync(join(root, 'topics.json'), 'utf8')));
  const manifest = DraftManifestZ.parse(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')));
  const samples = JSON.parse(
    readFileSync(resolve(fileURLToPath(new URL('.', import.meta.url)), '../samples/sample-questions.json'), 'utf8'),
  ) as unknown[];

  it('links every draft topic to a real topic cover', () => {
    const art = JSON.parse(readFileSync(join(root, '../../art/manifest.json'), 'utf8')) as {
      items: { id: string; type: string }[];
    };
    const covers = new Set(art.items.filter((i) => i.type === 'topic_cover').map((i) => i.id));
    for (const topic of topicList) expect(covers.has(topic.coverAssetId ?? '')).toBe(true);
  });
  it('holds at least 100 AI drafts across at least 5 topics with no errors', () => {
    const r = checkAiDrafts(files, topicList, manifest, { now, reference: samples });
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(r.drafts.length).toBeGreaterThanOrEqual(100);
    expect(Object.keys(r.perTopic).length).toBeGreaterThanOrEqual(5);
    for (const t of Object.values(r.perTopic)) expect(t.EASY && t.NORMAL && t.HARD).toBeTruthy();
  });
});
