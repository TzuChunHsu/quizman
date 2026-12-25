#!/usr/bin/env node
// Writes (or with --check, verifies) apps/mobile/assets/BUNDLED_MANIFEST.json: every file bundled with the app, with
// its sha256, size and where it comes from (docs/COSMETIC_ASSETS.md §9, task ASSET-12). A mobile test checks the
// manifest against the files, so a file cannot be added to or changed in the app bundle without showing up here.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const out = join(root, 'BUNDLED_MANIFEST.json');

/** Where each top-level folder's files come from. A folder not listed here fails the run. */
export const ORIGINS = {
  store:
    'Owner-provided store art: seven 汪鑽 piles and five pack covers, Drive folder 11_shop_visual, 2026-12-18 (docs/ASSET_RIGHTS.md)',
  icons: 'Owner-provided QuizMan icons from the batch 5 Drive delivery, 2026-12-22 (docs/ASSET_RIGHTS.md)',
  r5: 'Owner-provided batch 5 production art: repeat chest, rank steps, promotion burst, season 2 frame and plate, 2026-12-22 (docs/ASSET_RIGHTS.md)',
  r6: 'Owner-provided batch 6 production art: level-up corgi and medals, recap corgi and paper, microphone keys, 2026-12-22 (docs/ASSET_RIGHTS.md)',
  r8: 'Owner-provided 逛三園 host corgi in three poses (made with Gemini), delivered in chat 2026-12-24 (docs/ASSET_RIGHTS.md)',
  badges:
    'Owner-provided round 6 production art: achievement frames, emblems, shine and the club crest, 2026-12-22 (docs/ASSET_RIGHTS.md)',
  r4: 'Owner-provided QuizMan production WebP artwork from Drive folders 39 and 40, 2026-12-21',
  audio:
    'Original sound effects made for QuizMan; music by Kevin MacLeod (incompetech.com), CC BY 4.0 (docs/AUDIO_ASSET_CATALOG.md)',
  brand: 'QuizMan brand icons derived from art/brand/quizman-icon-source.jpg (docs/ASSET_RIGHTS.md BR-01)',
  'cosmetics-default': 'Default cosmetic items bundled for first launch (docs/COSMETIC_ASSETS.md §9)',
  feedback: 'QuizMan production WebP artwork and original gameplay feedback (docs/GAMEPLAY_FEEDBACK_VALIDATION.md)',
  battle:
    'QuizMan production system art for 1v1 battles: default stage bb-01, VS banner vs-01, Climax bars, result ribbon and state art (Owner art Drive, 2026-12-18); tug-of-war corgi strip, its coats and rope derived from the batch 5 sprite (2026-12-22); 34 tug-of-war animals, grounds, ribbon and dust from the batch 6 and round 6 Drive deliveries (2026-12-22)',
  loading:
    'QuizMan production loading screens ls-01, ls-02 and loading_01–04, resized to 720×1280 (Owner art Drive, 2026-12-18)',
  stage:
    'Owner-provided 考考你 production WebP art, Drive folders 25 through 32, 2026-12-20 (docs/STAGE_ART_HANDOFF.md); wordmark-light-glow.webp derived from wordmark-light.webp by tools/art/wordmark_glow.py',
  round2:
    'Owner-approved production WebP and topic thumbnails, Drive folders 33 through 36 (docs/ROUND2_ART_INSTALL.md)',
  round3:
    'Owner-provided competition motion production WebPs, Drive folders 37 and 38 (docs/ARENA_MOTION_ART_BRIEF.md)',
  p0: 'QuizMan P0 production art from Owner Drive folders 16 through 24, including locked badge derivatives',
  ui: 'QuizMan V1 brand UI art: coin, corgi poses, default avatar, rank badges, mission chests, wallet icons and achievement category badges (Owner art Drive, 2026-12-19; bundled by tools/art/ui_v1.py)',
  block:
    'Interface plates (leaning keys, light, clash and room backdrops) baked by tools/art/block_ui.py from the owner-provided stage and battle art already in this bundle (docs/ASSET_RIGHTS.md)',
  fonts:
    'App fonts under the SIL Open Font License: Chiron Hei HK Black subset (QuizMan Block) and jf open-huninn (licence texts beside them, docs/ASSET_RIGHTS.md)',
  topics:
    'Owner-provided topic covers (Drive folder 08_topic_cover, 2026-12-18, and round 7, 2026-12-23) and 16:9 crops of the batch 6 stage and profile backgrounds (docs/ASSET_RIGHTS.md)',
  referral: 'Owner-provided referral campaign painting, round 7, 2026-12-23 (docs/ASSET_RIGHTS.md)',
  titles:
    'Owner-provided title badges, Drive folder 07_title_badge, family_title.zip and round 7, 2026-12-23 (docs/ASSET_RIGHTS.md)',
};

export function listFiles(dir = root) {
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files.push(...listFiles(p));
    else if (name !== '.gitkeep' && p !== out) files.push(p);
  }
  return files;
}

export function buildManifest() {
  const files = listFiles().map((p) => {
    const path = relative(root, p).split('\\').join('/');
    const group = path.split('/')[0];
    if (!(group in ORIGINS)) throw new Error(`no origin for bundled folder "${group}" (${path})`);
    const bytes = readFileSync(p);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, origin: group };
  });
  return { version: 1, origins: ORIGINS, files };
}

const text = (m) => `${JSON.stringify(m, null, 2)}\n`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const want = text(buildManifest());
  if (process.argv.includes('--check')) {
    const have = (() => {
      try {
        return readFileSync(out, 'utf8');
      } catch {
        return '';
      }
    })();
    if (have !== want) {
      console.error('BUNDLED_MANIFEST.json is out of date: run node apps/mobile/scripts/bundled-manifest.mjs');
      process.exit(1);
    }
    console.log('up to date: BUNDLED_MANIFEST.json');
  } else {
    writeFileSync(out, want);
    console.log(`wrote ${relative(process.cwd(), out)}`);
  }
}
