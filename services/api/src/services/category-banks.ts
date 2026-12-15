/**
 * Category Survival answer banks (spec §23.5, §25). The Room Durable Object asks for a bank when a survival room
 * starts; the API picks it (a named category or a random playable one), checks the publication gate and the room
 * size, and returns the whole bank so the DO can judge every answer locally for the rest of the game. The bank is
 * pinned by id and version at start, so a later publish never changes a running game. It is never sent to a client.
 *
 * Source today: PUBLISHED_CATEGORY_BANKS, generated from content/category-bank by `pnpm cs:bundle` and limited to
 * human-reviewed banks. A CMS-managed table can replace this source later without changing the route.
 */
import { bankPlayable, selectCategory, type CategoryBank, type Rng } from '@ka/game-engine';
import { ApiError, type GameConfig } from '@ka/shared';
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
  };
}

/** Resolve only an exact, approved published bank version; never substitute the current version. */
export function resolvePublishedCategoryBank(categoryId: string, version: number): CategoryBank | null {
  return PUBLISHED_CATEGORY_BANKS.find((b) => b.id === categoryId && b.version === version) ?? null;
}
