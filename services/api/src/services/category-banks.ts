/**
 * Category Survival answer banks (spec §23.5, §25). The Room Durable Object asks for a bank when a survival room
 * starts; the API picks it (a named category or a random playable one), checks the publication gate and the room
 * size, and returns the whole bank so the DO can judge every answer locally for the rest of the game. The bank is
 * pinned by id and version at start, so a later publish never changes a running game. It is never sent to a client.
 *
 * Banks come from content.category_banks, published from the CMS (ADR 0042). The opted-in private R2 source, controlled
 * by the Worker approval manifest, takes its place when configured; with neither, the bundled list is used.
 */
import type { AnySql, Sql } from '@ka/db';
import {
  bankPlayable,
  buildCategoryIndex,
  randomInt,
  selectCategory,
  type BankHead,
  type BankPolicy,
  type CategoryBank,
  type Rng,
} from '@ka/game-engine';
import { z } from 'zod';
import { loadPrivateCategoryBankFromR2, type PrivateBankBucket } from './cs-candidates';
import { ApiError, sha256, type GameConfig } from '@ka/shared';
import { SharedCache } from './shared-cache';
import { PUBLISHED_CATEGORY_BANKS } from '../content/category-banks.generated';

export interface PinnedBank {
  categoryId: string;
  version: number;
  bank: CategoryBank;
}

/** AI-drafted banks play while flags.aiQuestionsLive is on, like AI questions; turning it off takes them out. */
export const bankPolicy = (cfg: GameConfig): BankPolicy => ({ aiDrafts: cfg.flags.aiQuestionsLive });

export function pinCategoryBank(
  cfg: GameConfig,
  req: { categoryId: string; playerCount: number },
  rng: Rng,
  banks: readonly CategoryBank[] = PUBLISHED_CATEGORY_BANKS,
): PinnedBank {
  if (!cfg.flags.categorySurvival) throw new ApiError('MODE_DISABLED', 'category survival is disabled');
  const bank = selectCategory(banks, req.categoryId, req.playerCount, rng, bankPolicy(cfg));
  if (!bank) throw new ApiError('POOL_UNAVAILABLE', 'no published category fits this room');
  return { categoryId: bank.id, version: bank.version, bank };
}

/** Room creation: the chosen category must be "random" or a published, enabled bank. */
export function assertCategoryListed(categoryId: string, banks: readonly CategoryBank[] = PUBLISHED_CATEGORY_BANKS) {
  if (categoryId === 'random') {
    if (!banks.length) throw new ApiError('POOL_UNAVAILABLE', 'no published category yet');
    return;
  }
  if (!banks.some((b) => b.id === categoryId))
    throw new ApiError('VALIDATION_FAILED', 'unknown or unpublished category');
}

/**
 * Category picker for the room host (spec §23.3). Names, art ids and the largest room each bank can serve; never an
 * answer, an alias or the answer count. Empty while no bank is published.
 */
export function survivalCatalog(cfg: GameConfig, banks: readonly BankHead[] = PUBLISHED_CATEGORY_BANKS) {
  if (!cfg.flags.categorySurvival) return { enabled: false, categories: [] };
  const cap = Math.min(cfg.room.maxPlayers, cfg.survival.maxPlayers);
  const categories = banks
    .map((b) => {
      let maxPlayers = 0;
      for (let n = cap; n >= cfg.room.minPlayers; n--)
        if (bankPlayable(b, n, bankPolicy(cfg)).ok) {
          maxPlayers = n;
          break;
        }
      return {
        id: b.id,
        nameZhTW: b.nameZhTW,
        nameEn: b.nameEn,
        difficulty: b.difficulty,
        ageRating: b.ageRating,
        coverAssetId: b.coverAssetId,
        iconAssetId: b.iconAssetId,
        maxPlayers,
      };
    })
    .filter((c) => c.maxPlayers > 0);
  return {
    enabled: true,
    turnSecondsOptions: cfg.survival.turnSecondsOptions,
    defaultTurnSeconds: cfg.survival.defaultTurnSeconds,
    categories,
    consensusEnabled: cfg.flags.csConsensus,
    customEnabled: cfg.flags.csCustomCategories,
    challengeEnabled: cfg.flags.csChallenge,
    defaultValidationMode: survivalDefaultMode(cfg),
    challengeSeconds: cfg.survival.challengeSeconds,
    voteSeconds: cfg.survival.voteSeconds,
  };
}

/** The room creator's default mode: the configured default when its flag is on, else the strict mode (V7 §6). */
export function survivalDefaultMode(cfg: GameConfig): 'SYSTEM_STRICT' | 'SYSTEM_CONSENSUS' | 'SYSTEM_CHALLENGE' {
  const m = cfg.survival.defaultValidationMode;
  if (m === 'SYSTEM_CHALLENGE' && cfg.flags.csChallenge) return m;
  if (m === 'SYSTEM_CONSENSUS' && cfg.flags.csConsensus) return m;
  return 'SYSTEM_STRICT';
}

/** Resolve only an exact, approved published bank version; never substitute the current version. */
export function resolvePublishedCategoryBank(categoryId: string, version: number): CategoryBank | null {
  return PUBLISHED_CATEGORY_BANKS.find((b) => b.id === categoryId && b.version === version) ?? null;
}

const ApprovalZ = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
  version: z.number().int().min(1).max(2_147_483_647),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  current: z.boolean(),
});

/** The bank new rooms start with for one category: the private source when configured, else the bundle. */
export async function currentCategoryBank(
  source: CategoryBankSource | undefined,
  categoryId: string,
): Promise<CategoryBank | undefined> {
  const banks = await source?.current(categoryId);
  if (banks) return banks[0];
  return PUBLISHED_CATEGORY_BANKS.find((b) => b.id === categoryId && b.publishStatus === 'PUBLISHED' && b.enabled);
}

export interface CategoryBankSource {
  /**
   * The banks new rooms may start with; undefined: this source has none, use the bundle. For 'random' the source may
   * answer with one bank it drew itself, so a room does not load every bank to use one.
   */
  current(categoryId?: string, policy?: BankPolicy): Promise<readonly CategoryBank[] | undefined>;
  /** The same list without the answers, for the category picker. */
  heads?(): Promise<readonly BankHead[] | undefined>;
  exact(categoryId: string, version: number): Promise<CategoryBank | null>;
}

/** Worker config is the approval source; never trust an object or caller to supply its own hash. */
export function createCategoryBankSource(
  raw: string | undefined,
  bucket: PrivateBankBucket | undefined,
  manifestSha?: string,
): CategoryBankSource | undefined {
  if (raw === undefined && bucket === undefined && manifestSha === undefined) return undefined;
  if (!bucket || (!raw && !manifestSha) || (raw && manifestSha))
    throw new Error('configure CATEGORY_BANK_BUCKET and exactly one category-bank approval source');
  if (manifestSha && !/^[0-9a-f]{64}$/.test(manifestSha)) throw new Error('invalid category-bank manifest SHA-256');
  function parseApprovals(json: string) {
    const approvals = z.array(ApprovalZ).max(128).parse(JSON.parse(json));
    const byCoordinate = new Map<string, z.infer<typeof ApprovalZ>>();
    const current = new Map<string, z.infer<typeof ApprovalZ>>();
    for (const entry of approvals) {
      const key = `${entry.id}:${entry.version}`;
      if (byCoordinate.has(key) || (entry.current && current.has(entry.id)))
        throw new Error('duplicate private category-bank approval');
      byCoordinate.set(key, entry);
      if (entry.current) current.set(entry.id, entry);
    }
    // At most 41 private reads per call (one manifest plus forty banks), leaving room below 50.
    if (current.size > 40) throw new Error('too many active private category banks');
    return { byCoordinate, current };
  }
  const inline = raw ? parseApprovals(raw) : undefined;
  let reading: Promise<ReturnType<typeof parseApprovals>> | undefined;
  async function approvalMaps() {
    if (inline) return inline;
    reading ??= (async () => {
      try {
        const maxBytes = 32 * 1024;
        const obj = await bucket!.get(`category-banks/manifests/${manifestSha}.json`);
        if (!obj || (obj.size !== undefined && obj.size > maxBytes)) throw new Error('manifest missing or oversized');
        const json = await obj.text();
        if (new TextEncoder().encode(json).byteLength > maxBytes || (await sha256(json)) !== manifestSha)
          throw new Error('manifest failed integrity check');
        return parseApprovals(json);
      } catch {
        throw new ApiError('TEMPORARY_UNAVAILABLE', 'approved category-bank manifest cannot be loaded');
      }
    })();
    return reading;
  }
  async function load(entry: z.infer<typeof ApprovalZ>) {
    try {
      const bank = await loadPrivateCategoryBankFromR2(bucket!, entry.id, entry.version, entry.sha256, 128 * 1024);
      if (
        bank.origin !== 'HUMAN' ||
        bank.isTestData !== false ||
        bank.review?.status !== 'APPROVED' ||
        !bank.review.reviewer ||
        !bank.review.reviewedAt ||
        bank.publishStatus !== 'PUBLISHED' ||
        !bank.enabled
      )
        throw new Error('bank not approved');
      if (!bankPlayable(bank, 2).ok) throw new Error('bank not playable');
      buildCategoryIndex(bank);
      return bank;
    } catch {
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'approved category bank cannot be loaded');
    }
  }
  return {
    async current(id) {
      const { current } = await approvalMaps();
      if (id && id !== 'random') {
        const entry = current.get(id);
        return entry ? [await load(entry)] : [];
      }
      const banks: CategoryBank[] = [];
      for (const entry of current.values()) banks.push(await load(entry));
      return banks;
    },
    async exact(id, version) {
      const { byCoordinate } = await approvalMaps();
      const entry = byCoordinate.get(`${id}:${version}`);
      return entry ? load(entry) : null;
    },
  };
}

// ---------------------------------------------------------------- published from the CMS (ADR 0042, migration 0067)

/** content.category_banks arrives with migration 0067; until then the mode has no categories, as before. */
const tableMissing = (e: unknown) => (e as { code?: string } | null)?.code === '42P01';

/** One bank as the CMS sends it. Unknown keys are kept: the judge index and the CMS own the format. */
const BankZ = z.looseObject({
  schemaVersion: z.literal(1),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,47}$/)
    .refine((id) => id !== 'random' && id !== 'custom'),
  version: z.number().int().min(1).max(2_147_483_647),
  nameZhTW: z.string().trim().min(1).max(20),
  nameEn: z.string().max(40),
  boundaryZhTW: z.string().max(300),
  difficulty: z.enum(['EASY', 'NORMAL', 'HARD']),
  ageRating: z.enum(['ALL', '12+', '16+']),
  profile: z.string().max(64),
  origin: z.enum(['HUMAN', 'AI_DRAFT']),
  isTestData: z.literal(false),
  closedSet: z.object({ expectedTotal: z.number().int(), asOf: z.string() }).nullable(),
  answers: z
    .array(z.looseObject({ id: z.string().max(64), canonical: z.string().trim().min(1).max(64) }))
    .min(1)
    .max(2000),
});

export const BANKS_PER_CALL = 20;
export const PublishBanksZ = z.array(BankZ).min(1).max(BANKS_PER_CALL);

/**
 * Makes each bank the current version of its category, on the Owner's order. All of the call or none of it. A version
 * already stored with the same content only becomes current again, so a repeat changes nothing; the same version with
 * other content is refused, because rooms and candidate answers name versions.
 */
export async function publishCategoryBanks(
  sql: Sql,
  banks: z.infer<typeof PublishBanksZ>,
  by: { staffId: string; now: number },
): Promise<{ published: string[]; unchanged: string[] }> {
  const rows: { bank: CategoryBank; head: object; answers: number; sha: string }[] = [];
  for (const input of banks) {
    const name = input.nameZhTW;
    const refuse = (why: string) => new ApiError('VALIDATION_FAILED', `${name} (${input.id}): ${why}`);
    const bank = {
      ...input,
      confusables: input.confusables ?? [],
      banned: input.banned ?? [],
      review: {
        status: 'APPROVED',
        reviewer: input.origin === 'AI_DRAFT' ? 'AI 自動上架' : `staff:${by.staffId}`,
        reviewedAt: new Date(by.now).toISOString(),
      },
      publishStatus: 'PUBLISHED',
      enabled: true,
    } as unknown as CategoryBank;
    // stored whatever flags.aiQuestionsLive says now; the flag decides whether AI banks play (bankPolicy)
    const ready = bankPlayable(bank, 2, { aiDrafts: true });
    if (!ready.ok) throw refuse(ready.reason);
    try {
      buildCategoryIndex(bank);
    } catch (e) {
      throw refuse((e as Error).message);
    }
    const { answers, confusables: _c, banned: _b, ...head } = bank;
    rows.push({ bank, head, answers: answers.length, sha: await sha256(JSON.stringify(input)) });
  }
  const result = await sql.begin(async (tx) => {
    const published: string[] = [];
    const unchanged: string[] = [];
    for (const r of rows) {
      const { id, version } = r.bank;
      await tx`
        INSERT INTO content.category_banks (category_id, version, sha256, head, answers, bank, published_by, published_at)
        VALUES (${id}, ${version}, ${r.sha}, ${tx.json(r.head as never)}, ${r.answers}, ${tx.json(r.bank as never)},
                ${by.staffId}, ${new Date(by.now)})
        ON CONFLICT (category_id, version) DO NOTHING`;
      const [stored] = await tx<{ sha256: string; current: boolean }[]>`
        SELECT sha256, current FROM content.category_banks WHERE category_id = ${id} AND version = ${version}`;
      if (stored!.sha256 !== r.sha)
        throw new ApiError('VALIDATION_FAILED', `${id}: version ${version} is already published with other content`);
      if (stored!.current) {
        unchanged.push(id);
        continue;
      }
      await tx`UPDATE content.category_banks SET current = false WHERE category_id = ${id} AND current`;
      await tx`UPDATE content.category_banks SET current = true WHERE category_id = ${id} AND version = ${version}`;
      published.push(id);
    }
    return { published, unchanged };
  });
  headsCache.clear();
  return result;
}

/** What the picker shows of the published banks: 100 KB for about 100 categories, and the same for every player. */
const headsCache = new SharedCache<{ heads: BankHead[] | undefined }>(60_000, 1);

/** Takes categories out of the picker. Rooms that already started keep the version they pinned. */
export async function retireCategoryBanks(sql: AnySql, ids: readonly string[]): Promise<string[]> {
  const rows = await sql<{ category_id: string }[]>`
    UPDATE content.category_banks SET current = false WHERE current AND category_id = ANY(${[...ids]}::text[])
    RETURNING category_id`;
  headsCache.clear();
  return rows.map((r) => r.category_id);
}

/** The published banks in the game database. Answers undefined (use the bundle) while nothing was ever published. */
export function createDbCategoryBankSource(sql: Sql, rng: Rng): CategoryBankSource {
  const none = (e: unknown) => {
    if (tableMissing(e)) return undefined;
    throw e;
  };
  const readHeads = async (): Promise<BankHead[] | undefined> => {
    const rows = await sql<{ head: Omit<BankHead, 'answers'>; answers: number }[]>`
      SELECT head, answers FROM content.category_banks WHERE current ORDER BY category_id`.catch(none);
    if (rows?.length) return rows.map((r) => ({ ...r.head, answers: { length: r.answers } }));
    return undefined;
  };
  const heads = async () =>
    (await headsCache.get('current', Date.now(), async () => ({ heads: await readHeads() }))).heads;
  const load = async (id: string) => {
    const rows = await sql<{ bank: CategoryBank }[]>`
      SELECT bank FROM content.category_banks WHERE current AND category_id = ${id}`.catch(none);
    return rows?.map((r) => r.bank);
  };
  return {
    heads,
    async current(id, policy = {}) {
      if (id && id !== 'random') {
        const banks = await load(id);
        return banks?.length ? banks : undefined;
      }
      if (id === 'random') {
        const open = (await heads())?.filter((h) => bankPlayable(h, 2, policy).ok);
        return open?.length ? load(open[randomInt(rng, open.length)]!.id) : undefined;
      }
      const rows = await sql<{ bank: CategoryBank }[]>`
        SELECT bank FROM content.category_banks WHERE current ORDER BY category_id`.catch(none);
      return rows?.length ? rows.map((r) => r.bank) : undefined;
    },
    async exact(id, version) {
      const rows = await sql<{ bank: CategoryBank }[]>`
        SELECT bank FROM content.category_banks WHERE category_id = ${id} AND version = ${version}`.catch(none);
      return rows?.[0]?.bank ?? resolvePublishedCategoryBank(id, version);
    },
  };
}
