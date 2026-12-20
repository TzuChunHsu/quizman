/**
 * Local development seed: apply migrations and publish + activate a SYNTHETIC release (placeholder questions
 * "代號N", option A always correct). Refuses to run unless ENVIRONMENT is unset or "development".
 *
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/knowledge_arena pnpm --filter @ka/api seed:dev
 *
 * Synthetic content is for exercising flows only; it is never valid for staging or production.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { canonicalJson, sha256 } from '@ka/shared';
import { connect } from '@ka/db';
import { migrate } from '@ka/db/tooling';
import { devUuid, loadDevArtCatalog } from '../src/dev/art-catalog';
import { syntheticPublishBody, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { publish, type Manifest } from '../src/services/releases';

/** Stable uuid-shaped id per media file, so re-seeding reuses the same media version. */
const mediaId = (sha: string) =>
  createHash('sha256')
    .update(`dev-media:${sha}`)
    .digest('hex')
    .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/, '$1-$2-4$3-8$4-$5');

const env = process.env.ENVIRONMENT ?? 'development';
if (env !== 'development') {
  console.error(`seed:dev refuses to run with ENVIRONMENT=${env}`);
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to the local dev database (infra/dev/docker-compose.yml).');
  process.exit(1);
}
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('seed:dev requires a loopback database');
}
const app = JSON.parse(readFileSync(new URL('../../../apps/mobile/app.json', import.meta.url), 'utf8'));
const repo = new URL('../../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
// relative folders are taken from where the command was started, not this package (pnpm --filter changes directory)
const fromCaller = (d: string | undefined) => (d ? resolve(process.env.INIT_CWD ?? process.cwd(), d) : undefined);
const mediaDir = fromCaller(process.env.DEV_MEDIA_DIR);
const cosmeticDir = fromCaller(process.env.DEV_COSMETIC_DIR);
/**
 * Features that ship off by default but should be visible on a local stack, so the emulator shows the current game
 * rather than the launch defaults. Only this local synthetic release turns them on.
 */
const LOCAL_FLAGS = {
  friends: true,
  referrals: true,
  missions: true,
  achievementRewards: true,
  paidRename: true,
  wardrobe: true,
  shopRotation: true,
  opponentCosmetics: true,
  accountCenter: true,
  categorySurvival: true,
  dynamicHomeThemes: true,
  cosmeticCollections: true,
  dynamicLoadingThemes: true,
  ...(cosmeticDir ? { cosmeticAssets: true } : {}),
};
const config = {
  ...TEST_CONFIG_LAYER,
  global: { ...TEST_CONFIG_LAYER.global, minClientVersion: app.expo.version },
  flags: LOCAL_FLAGS,
  user: { nicknameChangeCooldownMs: 0, freeNicknameChanges: 1 },
};
const art = cosmeticDir || mediaDir ? loadDevArtCatalog(repo) : null;
/** Copies catalogue files into a local stand-in bucket as `<sha256>.webp`. */
function stage(dir: string, shas: Iterable<string>) {
  mkdirSync(dir, { recursive: true });
  let n = 0;
  for (const sha of shas) {
    const path = art!.files.get(sha);
    if (!path) continue;
    const to = join(dir, `${sha}.webp`);
    if (!existsSync(to)) copyFileSync(join(repo, path), to);
    n++;
  }
  return n;
}

const sql = connect({ url, max: 1 });
try {
  const applied = await migrate(sql);
  console.log(applied.length ? `migrations applied: ${applied.join(', ')}` : 'migrations up to date');

  const [active] = await sql<{ release_id: string }[]>`SELECT release_id FROM content.active_release`;
  const [latest] = await sql<{ seq: string | null }[]>`SELECT MAX(seq) AS seq FROM content.releases`;
  const seq = Number(latest?.seq ?? 0) + 1;
  const releaseId = `dev-synthetic-${seq}`;
  const expectedActive = active?.release_id ?? null;
  const body = await syntheticPublishBody(
    {
      releaseId,
      seq,
      topics: 6,
      perTier: 40,
      shop: true,
      duelTopics: true,
      imagePrompts: !!art?.pictures.length && !!mediaDir,
      config,
    },
    { expectedActive },
    'seed-dev',
  );
  // original dev covers (tools/brand/dev_covers.py), when the dev media folder has them and the art catalogue has none
  const dir = mediaDir;
  if (dir && !art?.topicCovers.length && existsSync(join(dir, 'covers.json'))) {
    const covers = JSON.parse(readFileSync(join(dir, 'covers.json'), 'utf8')) as {
      cover: Omit<Manifest['media'][number], 'mediaVersionId'>;
      thumb: Omit<Manifest['media'][number], 'mediaVersionId'>;
    }[];
    const dm = body.manifest as Manifest;
    dm.topics.forEach((t, i) => {
      const c = covers[i % covers.length]!;
      const cover = { mediaVersionId: mediaId(c.cover.sha256), ...c.cover };
      const thumb = { mediaVersionId: mediaId(c.thumb.sha256), ...c.thumb };
      for (const md of [cover, thumb])
        if (!dm.media.some((x) => x.mediaVersionId === md.mediaVersionId)) dm.media.push(md);
      t.coverMediaVersionId = cover.mediaVersionId;
      t.coverThumbMediaVersionId = thumb.mediaVersionId;
      if (i === 0) t.featuredRank = 1;
    });
  }
  const m = body.manifest as Manifest;
  // real topic names and covers from the art catalogue (tools/art/build.py)
  if (art && mediaDir && art.topicCovers.length) {
    stage(
      mediaDir,
      art.topicCovers.flatMap((c) => [c.cover.sha256, c.thumb.sha256]),
    );
    m.topics.forEach((t, i) => {
      const c = art.topicCovers[i % art.topicCovers.length]!;
      const media = (f: typeof c.cover, kind: string) => ({
        mediaVersionId: devUuid(`dev-media:${f.sha256}`),
        objectKey: `${f.sha256}.webp`,
        sha256: f.sha256,
        mime: 'image/webp' as const,
        width: f.width,
        height: f.height,
        bytes: f.bytes,
        alt: `${c.name}${kind}`,
        rightsRef: `art/manifest.json ${art.manifestVersion}`,
      });
      const cover = media(c.cover, '封面');
      const thumb = media(c.thumb, '縮圖');
      for (const md of [cover, thumb])
        if (!m.media.some((x) => x.mediaVersionId === md.mediaVersionId)) m.media.push(md);
      t.name = c.name;
      t.coverMediaVersionId = cover.mediaVersionId;
      t.coverThumbMediaVersionId = thumb.mediaVersionId;
      t.featuredRank = i < 3 ? i + 1 : undefined;
      if (t.featuredRank === undefined) delete t.featuredRank;
    });
  }
  // 極限攻防 plays picture questions only: give each synthetic picture prompt a real picture whose name is the answer
  if (art && mediaDir && art.pictures.length) {
    stage(
      mediaDir,
      art.pictures.map((p) => p.file.sha256),
    );
    const fake = new Set<string>();
    let k = 0;
    for (const q of m.questions) {
      const prompt = q.prompts.find((p) => p.type === 'IMAGE_TEXT');
      if (!prompt || !('mediaVersionId' in prompt) || !prompt.mediaVersionId) continue;
      const pic = art.pictures[k++ % art.pictures.length]!;
      // one media version per file: the object key is unique, so prompts with the same picture share it
      const id = devUuid(`dev-media:${pic.file.sha256}`);
      fake.add(prompt.mediaVersionId);
      prompt.mediaVersionId = id;
      if (!m.media.some((x) => x.mediaVersionId === id))
        m.media.push({
          mediaVersionId: id,
          objectKey: `${pic.file.sha256}.webp`,
          sha256: pic.file.sha256,
          mime: 'image/webp',
          width: pic.file.width,
          height: pic.file.height,
          bytes: pic.file.bytes,
          alt: '題目圖片',
          rightsRef: `art/manifest.json ${art.manifestVersion}`,
        });
      for (const v of q.variants)
        if (v.promptVersionId === prompt.promptVersionId && v.answerMode === 'TEXT_ENTRY' && v.text)
          v.text = { ...v.text, canonical: pic.name, aliases: [...(v.text.aliases ?? [])], categoryLabel: '圖片' };
    }
    m.media = m.media.filter((x) => !fake.has(x.mediaVersionId));
  }
  // cosmetic art: the shop sells the catalogue's items and the local server serves their files
  if (art && cosmeticDir) {
    const staged = stage(cosmeticDir, art.files.keys());
    const versions = new Map(art.cosmeticAssets.map((v) => [v.assetVersionId, v]));
    // a version id already stored keeps its number; a new id for an asset id seen before gets the next number
    const stored = await sql<{ asset_version_id: string; asset_id: string; version: number }[]>`
      SELECT asset_version_id, asset_id, version FROM content.cosmetic_asset_versions`;
    const byId = new Map(stored.map((r) => [r.asset_version_id, r.version]));
    const top = new Map<string, number>();
    for (const r of stored) top.set(r.asset_id, Math.max(top.get(r.asset_id) ?? 0, r.version));
    for (const v of versions.values()) v.version = byId.get(v.assetVersionId) ?? (top.get(v.assetId) ?? 0) + 1;
    m.cosmeticAssets = [...versions.values()];
    m.shopItems = art.shopItems as unknown as Manifest['shopItems'];
    console.log(
      `cosmetic art: ${art.cosmeticAssets.length} items, ${staged} files in ${cosmeticDir}` +
        (art.skipped.length ? `; skipped ${art.skipped.length}: ${art.skipped.slice(0, 3).join(' | ')}` : ''),
    );
  }
  // Exercise the published score-chest schedule locally without enabling unrelated random drops.
  const preset = JSON.parse(readFileSync(resolve(repo, 'infra/directus/classic-v2.example.json'), 'utf8')).rewards
    .classicV2;
  const general = m.topics[0]!;
  general.slug = 'classic-general';
  m.config = {
    ...m.config,
    rewards: {
      ...((m.config as Record<string, unknown>).rewards as object),
      classicV2: {
        ...preset,
        topicId: general.topicId,
        items: [],
        tiers: preset.tiers.map((tier: { from: number; name: string; base: number }) => ({
          ...tier,
          rates: [0, 0, 0],
        })),
      },
    },
  };
  body.manifestHash = await sha256(canonicalJson(m));
  const r = await publish(sql, body, { poolGate: 'warn', activate: { expectedActive }, actor: 'seed-dev' });
  console.log(`published + activated ${releaseId}`, JSON.stringify(r).slice(0, 300));
} finally {
  await sql.end();
}
