/**
 * Category Survival answer banks (spec §23.5, §25). The Room Durable Object asks for a bank when a survival room
 * starts; the API picks it (a named category or a random playable one), checks the publication gate and the room
 * size, and returns the whole bank so the DO can judge every answer locally for the rest of the game. The bank is
 * pinned by id and version at start, so a later publish never changes a running game. It is never sent to a client.
 *
 * The opted-in private R2 source is controlled by the Worker approval manifest. Environments without those
 * settings retain the bundled PUBLISHED_CATEGORY_BANKS fallback.
 */
import { bankPlayable, buildCategoryIndex, selectCategory, type CategoryBank, type Rng } from '@ka/game-engine';
import { z } from 'zod';
import { loadPrivateCategoryBankFromR2, type PrivateBankBucket } from './cs-candidates';
import { ApiError, sha256, type GameConfig } from '@ka/shared';
import { PUBLISHED_CATEGORY_BANKS } from '../content/category-banks.generated';

export interface PinnedBank {
  categoryId: string;
  version: number;
  bank: CategoryBank;
}

export function pinCategoryBank(
  cfg: GameConfig,
  req: { categoryId: string; playerCount: number },
  rng: Rng,
  banks: readonly CategoryBank[] = PUBLISHED_CATEGORY_BANKS,
): PinnedBank {
  if (!cfg.flags.categorySurvival) throw new ApiError('MODE_DISABLED', 'category survival is disabled');
  const bank = selectCategory(banks, req.categoryId, req.playerCount, rng);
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
 * answer, an alias or the answer count. Empty while no bank has passed human review.
 */
export function survivalCatalog(cfg: GameConfig, banks: readonly CategoryBank[] = PUBLISHED_CATEGORY_BANKS) {
  if (!cfg.flags.categorySurvival) return { enabled: false, categories: [] };
  const cap = Math.min(cfg.room.maxPlayers, cfg.survival.maxPlayers);
  const categories = banks
    .map((b) => {
      let maxPlayers = 0;
      for (let n = cap; n >= cfg.room.minPlayers; n--)
        if (bankPlayable(b, n).ok) {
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
  if (source) return (await source.current(categoryId))[0];
  return PUBLISHED_CATEGORY_BANKS.find((b) => b.id === categoryId && b.publishStatus === 'PUBLISHED' && b.enabled);
}

export interface CategoryBankSource {
  current(categoryId?: string): Promise<readonly CategoryBank[]>;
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
