/**
 * Local development only: turns the generated art catalogue (art/manifest.json, tools/art/build.py) into the pieces a
 * synthetic release needs to show real QuizMan art on a local stack — cosmetic asset versions with shop items, and
 * topic covers. Staging and production get their cosmetics from the CMS (ADR 0029); nothing here is used there.
 *
 * Items the release validator would refuse (missing variants, wrong sizes, budgets) are left out and reported, so a
 * draft art build never blocks the local seed.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_XP_RULES } from '@ka/game-engine';
import { COSMETIC_TYPES, TUG_PETS, type CosmeticType, isCosmeticType, variantSpec } from '@ka/shared';
import { cosmeticManifestProblems, type CosmeticAssetVersion } from '../services/cosmetic-release';

interface ArtFile {
  path: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
}
interface ArtItem {
  id: string;
  type: string;
  name_zh: string;
  rarity?: string;
  desc_zh?: string;
  files: Record<string, ArtFile>;
  stickers?: { id: string; label_zh: string; files: Record<string, ArtFile> }[];
}

export interface DevShopItem {
  itemId: string;
  type: CosmeticType;
  name: string;
  description: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary' | 'limited';
  currency?: 'coins' | 'gems';
  price?: number;
  priceVersion: number;
  assetId: string;
  sort: number;
  isDefault: boolean;
  bundleItems: string[];
  /** absent for art bundled with the app */
  assetVersionId?: string;
}

export interface DevTopicCover {
  slug: string;
  name: string;
  cover: ArtFile;
  thumb: ArtFile;
}

export interface DevArtCatalog {
  manifestVersion: string;
  cosmeticAssets: CosmeticAssetVersion[];
  shopItems: DevShopItem[];
  topicCovers: DevTopicCover[];
  /** named pictures for local 極限攻防 image questions (the name is the answer) */
  pictures: { name: string; file: ArtFile }[];
  /** every file a release built from this catalogue references, by sha256 */
  files: Map<string, string>;
  skipped: string[];
}

const RARITIES = ['common', 'rare', 'epic', 'legendary', 'limited'] as const;
/** Placeholder local prices so the shop has something to buy; real prices come from the CMS. */
const PRICE: Record<(typeof RARITIES)[number], { currency: 'coins' | 'gems'; price: number }> = {
  common: { currency: 'coins', price: 300 },
  rare: { currency: 'coins', price: 1200 },
  epic: { currency: 'gems', price: 60 },
  legendary: { currency: 'gems', price: 150 },
  limited: { currency: 'gems', price: 200 },
};
/** Free items every local player owns, so equipment shows art from the first launch. */
const DEFAULT_IDS = new Set(['avatar-corgi-classic']);
/** Art whose picture shows one nameable thing, usable as a local duel question. */
const PICTURE_TYPES = new Set(['avatar', 'achievement_badge', 'survival_category_cover']);

/** Stable uuid-shaped id from arbitrary text. */
export function devUuid(text: string): string {
  return createHash('sha256')
    .update(text)
    .digest('hex')
    .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/, '$1-$2-4$3-8$4-$5');
}

/** "answer-effect-ring-bloom" → "answer_effect-ring-bloom" (asset ids start with the registry type and a hyphen). */
export function devAssetId(type: CosmeticType, artId: string): string {
  const prefix = `${type.replaceAll('_', '-')}-`;
  const rest = (artId.startsWith(prefix) ? artId.slice(prefix.length) : artId)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .slice(0, 60);
  return `${type}-${rest}`;
}

const stickerId = (packId: string, id: string) =>
  (id.startsWith(`${packId}--`) ? id.slice(packId.length + 2) : id)
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 24);

const fileOf = (f: ArtFile) => ({ sha256: f.sha256, width: f.width, height: f.height, bytes: f.bytes });

export function loadDevArtCatalog(repo: string, now = Date.now()): DevArtCatalog {
  const manifest = JSON.parse(readFileSync(join(repo, 'art/manifest.json'), 'utf8')) as {
    manifest_version: string;
    items: ArtItem[];
  };
  const files = new Map<string, string>();
  const cosmeticAssets: CosmeticAssetVersion[] = [];
  const shopItems: DevShopItem[] = [];
  const topicCovers: DevTopicCover[] = [];
  const pictures: DevArtCatalog['pictures'] = [];
  const skipped: string[] = [];
  const rightsRef = `art/manifest.json ${manifest.manifest_version}`;
  let sort = 0;

  for (const item of manifest.items) {
    const picture = PICTURE_TYPES.has(item.type) ? (item.files.full ?? item.files.cover) : undefined;
    if (picture?.path.endsWith('.webp') && item.name_zh)
      pictures.push({ name: item.name_zh.slice(0, 30), file: picture });
    if (item.type === 'topic_cover') {
      const cover = item.files.cover;
      const thumb = item.files.thumb;
      if (cover && thumb) {
        topicCovers.push({ slug: item.id.replace(/^topic-/, ''), name: item.name_zh.slice(0, 30), cover, thumb });
        files.set(cover.sha256, cover.path);
        files.set(thumb.sha256, thumb.path);
      }
      continue;
    }
    // bundles need curated contents; the other art types are not shop cosmetics
    if (!isCosmeticType(item.type) || item.type === 'bundle') continue;
    const type = item.type;
    const assetId = devAssetId(type, item.id);
    const versionFiles: CosmeticAssetVersion['files'] = {};
    // review-only previews (e.g. a title's chip_preview) are not app variants
    const used = Object.entries(item.files).filter(([name]) => variantSpec(type, name));
    for (const [name, f] of used) versionFiles[name] = fileOf(f);
    const render: Record<string, unknown> = {};
    if (type === 'emote_pack') {
      const stickers = (item.stickers ?? []).slice(0, 24);
      render.stickers = stickers.map((s) => ({ id: stickerId(item.id, s.id), labelZh: s.label_zh.slice(0, 12) }));
      for (const s of stickers)
        for (const [name, f] of Object.entries(s.files))
          versionFiles[`sticker_${stickerId(item.id, s.id)}_${name}`] = fileOf(f);
    }
    const content = { assetId, type, files: versionFiles, render, rightsRef };
    const version: CosmeticAssetVersion = {
      assetVersionId: devUuid(`dev-cosmetic:${JSON.stringify(content)}`),
      assetId,
      version: 1,
      type,
      files: versionFiles,
      render,
      minAppVersion: '0.1.0',
      rightsRef,
    };
    const rarity = (RARITIES as readonly string[]).includes(item.rarity ?? '')
      ? (item.rarity as (typeof RARITIES)[number])
      : 'common';
    const isDefault = DEFAULT_IDS.has(item.id);
    const shop: DevShopItem = {
      itemId: assetId,
      type,
      name: item.name_zh.slice(0, 40),
      description: (item.desc_zh ?? '').slice(0, 200),
      rarity,
      ...(isDefault ? {} : PRICE[rarity]),
      priceVersion: 1,
      assetId,
      sort: (COSMETIC_TYPES.indexOf(type) + 1) * 100 + sort++,
      isDefault,
      bundleItems: [],
      assetVersionId: version.assetVersionId,
    };
    const { errors } = cosmeticManifestProblems(
      { releaseId: 'dev-art-check', cosmeticAssets: [version], shopItems: [shop] },
      null,
      now,
    );
    if (errors.length) {
      skipped.push(`${item.id}: ${errors[0]}`);
      continue;
    }
    cosmeticAssets.push(version);
    shopItems.push(shop);
    for (const [, f] of used) files.set(f.sha256, f.path);
    for (const s of item.stickers ?? []) for (const f of Object.values(s.files)) files.set(f.sha256, f.path);
  }
  // the corgi coats bundled with the app need no uploaded art
  for (const [key, name, description, rarity] of TUG_PETS.filter(([k]) => k.startsWith('coat-')))
    shopItems.push({
      itemId: `tug-pet-${key}`,
      type: 'tug_pet',
      name,
      description,
      rarity,
      // the corgis a level pays are never sold
      ...(DEFAULT_XP_RULES.itemRewards.includes(`tug-pet-${key}`)
        ? { unlockOnly: true, acquisition: ['LEVEL' as const] }
        : PRICE[rarity]),
      priceVersion: 1,
      assetId: `tug_pet-${key}`,
      sort: (COSMETIC_TYPES.indexOf('tug_pet') + 1) * 100 + sort++,
      isDefault: false,
      bundleItems: [],
    });
  for (const p of pictures) files.set(p.file.sha256, p.file.path);
  return {
    manifestVersion: manifest.manifest_version,
    cosmeticAssets,
    shopItems,
    topicCovers,
    pictures,
    files,
    skipped,
  };
}
