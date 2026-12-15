import { DEFAULT_CONFIG, sha256 } from '@ka/shared';
import { describe, expect, it, vi } from 'vitest';
import { createCategoryBankSource, survivalCatalog } from '../src/services/category-banks';

describe('private category bank approval manifest', () => {
  const digest = 'a'.repeat(64);
  const current = { id: 'fruit', version: 2, sha256: digest, current: true };
  const previous = { ...current, version: 1, current: false };

  it('requests exactly the approved historical version and never reads an unlisted coordinate', async () => {
    const bucket = { get: vi.fn(async () => null) };
    const src = createCategoryBankSource(JSON.stringify([current, previous]), bucket)!;
    await expect(src.exact('fruit', 3)).resolves.toBeNull();
    expect(bucket.get).not.toHaveBeenCalled();
    await expect(src.exact('fruit', 1)).rejects.toMatchObject({ code: 'TEMPORARY_UNAVAILABLE' });
    expect(bucket.get).toHaveBeenCalledWith('category-banks/v1/fruit.json');
  });

  it('only exposes picker metadata from a verified current object', async () => {
    const bank = {
      schemaVersion: 1,
      id: 'fruit',
      version: 2,
      nameZhTW: '水果',
      nameEn: 'Fruit',
      profile: 'default-v1',
      difficulty: 'EASY',
      ageRating: 'ALL',
      closedSet: null,
      origin: 'HUMAN',
      isTestData: false,
      review: { status: 'APPROVED', reviewer: 'test', reviewedAt: '2026-12-01' },
      publishStatus: 'PUBLISHED',
      enabled: true,
      answers: [{ id: 'fruit.0001', canonical: '蘋果' }],
      confusables: [],
      banned: [],
    };
    const object = JSON.stringify(bank);
    const bucket = { get: vi.fn(async () => ({ text: async () => object })) };
    const src = createCategoryBankSource(
      JSON.stringify([{ ...current, sha256: await sha256(object) }, previous]),
      bucket,
    )!;
    const cfg = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, categorySurvival: true } };
    expect(JSON.stringify(survivalCatalog(cfg, await src.current()))).not.toContain('蘋果');
    expect(bucket.get).toHaveBeenCalledExactlyOnceWith('category-banks/v2/fruit.json');
    await expect(src.exact('fruit', 1)).rejects.toMatchObject({ code: 'TEMPORARY_UNAVAILABLE' });
  });

  it('fetches a digest-pinned manifest once and never reads unapproved objects', async () => {
    const manifest = JSON.stringify([current, previous]);
    const digest = await sha256(manifest);
    const key = `category-banks/manifests/${digest}.json`;
    const get = vi.fn(async (requested: string) => (requested === key ? { text: async () => manifest } : null));
    const source = createCategoryBankSource(undefined, { get }, digest)!;
    await expect(source.exact('fruit', 3)).resolves.toBeNull();
    await expect(source.exact('unknown', 2)).resolves.toBeNull();
    expect(get).toHaveBeenCalledExactlyOnceWith(key);
    await expect(source.exact('fruit', 1)).rejects.toMatchObject({ code: 'TEMPORARY_UNAVAILABLE' });
    expect(get).toHaveBeenLastCalledWith('category-banks/v1/fruit.json');
  });

  it('rejects changed manifest bytes and bounds external reads below 50', async () => {
    const manifest = JSON.stringify([current]);
    const digest = await sha256(manifest);
    const get = vi.fn(async () => ({ text: async () => manifest + ' ' }));
    await expect(createCategoryBankSource(undefined, { get }, digest)!.current()).rejects.toMatchObject({
      code: 'TEMPORARY_UNAVAILABLE',
    });
    expect(get).toHaveBeenCalledTimes(1);
    const many = JSON.stringify(Array.from({ length: 41 }, (_, i) => ({ ...current, id: `fruit-${i}` })));
    expect(() => createCategoryBankSource(many, { get })).toThrow('too many active');
  });

  it('rejects duplicate approvals and never silently falls back for partial configuration', () => {
    expect(createCategoryBankSource(undefined, undefined)).toBeUndefined();
    expect(() => createCategoryBankSource(JSON.stringify([current]), undefined)).toThrow();
    expect(() =>
      createCategoryBankSource(JSON.stringify([current, { ...current, version: 3 }]), { get: async () => null }),
    ).toThrow();
  });
});
