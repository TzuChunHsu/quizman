/**
 * SYNTHETIC release generator for tests and local development ONLY.
 * Every question is a placeholder ("測試題 N") with reviewer "synthetic" and license "synthetic-test-data";
 * nothing here is real, verified quiz content and it must never be published to staging/production.
 */
import { randomInt, seededRng, type Rng } from '@ka/game-engine';
import { canonicalJson, sha256, type DeepPartial, type GameConfig } from '@ka/shared';

const CATS = ['life', 'geography', 'science', 'history_culture', 'entertainment', 'sports', 'technology'] as const;
const DIFFS = ['EASY', 'NORMAL', 'HARD'] as const;

export function seededUuid(rng: Rng): string {
  const h = Array.from({ length: 32 }, () => randomInt(rng, 16).toString(16));
  h[12] = '4';
  h[16] = ((randomInt(rng, 4) + 8) as number).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

export interface SyntheticOptions {
  releaseId: string;
  seq: number;
  seed?: number | string;
  topics?: number;
  /** distinct fact families per topic × difficulty */
  perTier?: number;
  config?: DeepPartial<GameConfig>;
  shop?: boolean;
  /** typed prompts are image prompts (IMAGE_TEXT with a synthetic picture), as 極限攻防 draws */
  imagePrompts?: boolean;
  /** topics carry the `duel` tag (ranked 極限攻防 topic pick) */
  duelTopics?: boolean;
}

/** Small-pool config suitable for tests: pool floor 10 → need = max(10, 3×10) = 30 families per tier. */
export const TEST_CONFIG_LAYER: DeepPartial<GameConfig> = {
  // synthetic questions are reviewed 2026-01-01: allow the longest stable age so fixtures stay served until 2029
  pool: { minPerTierFloor: 10, minPerTierFactor: 3, verificationDays: { volatile: 90, stable: 1095 } },
  ranked: {
    minUniquePerMode: 100,
    schedule: { MULTIPLE_CHOICE: { alwaysOpen: true, windows: [] }, TEXT_ENTRY: { alwaysOpen: true, windows: [] } },
  },
  global: {
    answerModeAvailability: {
      CLASSIC: { MULTIPLE_CHOICE: true, TEXT_ENTRY: true },
      TOPIC: { MULTIPLE_CHOICE: true, TEXT_ENTRY: true },
      ROOM: { MULTIPLE_CHOICE: true, TEXT_ENTRY: true },
      RANKED: { MULTIPLE_CHOICE: true, TEXT_ENTRY: true },
    },
  },
};

export function syntheticManifest(o: SyntheticOptions) {
  const rng = seededRng(o.seed ?? o.releaseId);
  const nTopics = o.topics ?? 2;
  const perTier = o.perTier ?? 30;
  const questions = [];
  const topics = [];
  const media: {
    mediaVersionId: string;
    objectKey: string;
    sha256: string;
    mime: 'image/webp';
    width: number;
    height: number;
    bytes: number;
    alt: string;
    rightsRef: string;
  }[] = [];
  const hex64 = () => (seededUuid(rng) + seededUuid(rng)).replaceAll('-', '');
  let n = 0;
  for (let t = 0; t < nTopics; t++) {
    const variantIds: string[] = [];
    for (const d of DIFFS) {
      for (let i = 0; i < perTier; i++) {
        n++;
        const qid = seededUuid(rng);
        const mcPrompt = seededUuid(rng);
        const txPrompt = seededUuid(rng);
        const mcVar = seededUuid(rng);
        const txVar = seededUuid(rng);
        variantIds.push(mcVar, txVar);
        questions.push({
          questionVersionId: seededUuid(rng),
          questionId: qid,
          version: 1,
          factFamilyId: seededUuid(rng),
          category: CATS[n % CATS.length]!,
          locale: 'zh-TW',
          region: 'TW',
          explanation: `這是自動產生的測試題 ${n}，不是真實題目。`,
          source: { text: 'synthetic test data' },
          license: 'synthetic-test-data',
          verifiedAt: '2026-01-01T00:00:00.000Z',
          reviewer: 'synthetic',
          prompts: [
            { promptVersionId: mcPrompt, type: 'TEXT' as const, text: `測試題 ${n}：選出代號 A${n}` },
            o.imagePrompts
              ? (() => {
                  const sha = hex64();
                  const mediaVersionId = seededUuid(rng);
                  media.push({
                    mediaVersionId,
                    objectKey: `${sha}.webp`,
                    sha256: sha,
                    mime: 'image/webp',
                    width: 512,
                    height: 512,
                    bytes: 1_000,
                    alt: `測試圖片 ${n}`,
                    rightsRef: 'synthetic-test-data',
                  });
                  return {
                    promptVersionId: txPrompt,
                    type: 'IMAGE_TEXT' as const,
                    text: '這是什麼？',
                    mediaVersionId,
                    instructionKey: 'type_code',
                  };
                })()
              : {
                  promptVersionId: txPrompt,
                  type: 'TEXT' as const,
                  text: `測試題 ${n}：輸入代號`,
                  instructionKey: 'type_code',
                },
          ],
          variants: [
            {
              variantId: mcVar,
              promptVersionId: mcPrompt,
              answerMode: 'MULTIPLE_CHOICE' as const,
              difficulty: d,
              rankedEligible: true,
              options: [
                { id: 'a', text: `A${n}`, correct: true },
                { id: 'b', text: `B${n}`, correct: false },
                { id: 'c', text: `C${n}`, correct: false },
                { id: 'd', text: `D${n}`, correct: false },
              ],
            },
            {
              variantId: txVar,
              promptVersionId: txPrompt,
              answerMode: 'TEXT_ENTRY' as const,
              difficulty: d,
              rankedEligible: true,
              text: {
                canonical: `代號${n}`,
                aliases: [`code${n}`],
                negatives: [`代號${n + 100000}`],
                profile: 'default-v1',
                categoryLabel: '代號',
              },
            },
          ],
        });
      }
    }
    topics.push({
      topicId: seededUuid(rng),
      slug: t === 0 && o.config?.rewards?.classicV2 ? 'classic-general' : `synthetic-${t + 1}`,
      name: `測試主題 ${t + 1}`,
      description: 'synthetic',
      category: CATS[t % CATS.length]!,
      sort: t,
      answerModes: ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as ('MULTIPLE_CHOICE' | 'TEXT_ENTRY')[],
      tags: o.duelTopics ? ['duel'] : [],
      variantIds,
    });
  }
  const shopItems =
    o.shop === false
      ? []
      : [
          {
            itemId: 'frame_chalk',
            type: 'frame' as const,
            name: '粉筆框',
            description: '',
            rarity: 'common' as const,
            currency: 'coins' as const,
            price: 300,
            priceVersion: 1,
            assetId: 'frame_chalk',
            sort: 1,
            isDefault: false,
            bundleItems: [],
          },
          {
            itemId: 'title_scholar',
            type: 'title' as const,
            name: '小學究',
            description: '',
            rarity: 'rare' as const,
            currency: 'gems' as const,
            price: 50,
            priceVersion: 1,
            assetId: 'title_scholar',
            sort: 2,
            isDefault: false,
            bundleItems: [],
          },
          {
            itemId: 'avatar_default',
            type: 'avatar' as const,
            name: '預設頭像',
            description: '',
            rarity: 'common' as const,
            priceVersion: 1,
            assetId: 'avatar_default',
            sort: 0,
            isDefault: true,
            bundleItems: [],
          },
        ];
  return {
    releaseId: o.releaseId,
    seq: o.seq,
    schemaVersion: 1 as const,
    createdAt: '2026-01-01T00:00:00.000Z',
    approvedBy: ['synthetic-reviewer'],
    config: (o.config ?? TEST_CONFIG_LAYER) as Record<string, unknown>,
    media,
    questions,
    topics,
    shopItems,
    storeSkus: [
      { platform: 'app_store' as const, productId: 'gems_60', gems: 60, visible: true },
      { platform: 'play_store' as const, productId: 'gems_60', gems: 60, visible: true },
    ],
    announcements: [],
    officialOffers: [],
    tutorialVariantIds: [],
  };
}

export async function syntheticPublishBody(
  o: SyntheticOptions,
  activate: { expectedActive: string | null } | undefined,
  actor = 'test',
) {
  const manifest = syntheticManifest(o);
  return { manifest, manifestHash: await sha256(canonicalJson(manifest)), ...(activate ? { activate } : {}), actor };
}
