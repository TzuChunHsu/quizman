import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CreateSurvivalRoomReqZ, DEFAULT_CONFIG, validateStoredConfig, type GameConfig } from '@ka/shared';
import { syntheticPublishBody } from '../src/dev/synthetic';
import { loadActiveConfig } from '../src/services/config-provider';
import { assertRetentionV5Enabled, loadPublishedHomeThemes } from '../src/services/cosmetic-collections';
import { SECRETS, setup, signedCall, type Harness } from './helpers';

const flags = [
  'csConsensus',
  'csCustomCategories',
  'csCommunityCollection',
  'csCoopMode',
  'csWordChainMode',
  'longTermExposure',
  'dynamicHomeThemes',
  'cosmeticCollections',
  'dynamicLoadingThemes',
  'retentionV5',
] as const satisfies readonly (keyof GameConfig['flags'])[];

it('defaults all ten V5 flags to OFF, including when loading an older signed config', () => {
  const stored = structuredClone(DEFAULT_CONFIG);
  for (const flag of flags) Reflect.deleteProperty(stored.flags, flag);
  for (const flag of flags) {
    expect(DEFAULT_CONFIG.flags[flag], flag).toBe(false);
    expect(validateStoredConfig(stored).flags[flag], flag).toBe(false);
  }
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('isolated V5 flag rollout', () => {
  let h: Harness;
  let previous: string;
  beforeAll(async () => {
    h = await setup('v5_feature_flags');
    previous = 'v5-flags-off';
    await publishFlags(previous, 1, null);
  }, 60_000);
  afterAll(async () => h?.close());

  async function publishFlags(
    releaseId: string,
    seq: number,
    expectedActive: string | null,
    flag?: (typeof flags)[number],
  ) {
    const body = await syntheticPublishBody(
      { releaseId, seq, ...(flag && { config: { flags: { [flag]: true } } }) },
      { expectedActive },
    );
    const result = await signedCall(h, 'POST', '/internal/releases/publish', body, SECRETS.publishSigning);
    expect(result.status, JSON.stringify(result.body.error)).toBe(201);
  }

  it('persists each flag in a signed test release without implicitly enabling any of the other nine', async () => {
    const saved = await loadActiveConfig(h.api, h.clock.now(), { fresh: true });
    const catalog = await loadPublishedHomeThemes(h.api, saved.releaseId, saved.config, '1.0.0');
    expect(catalog).toMatchObject({ enabled: false, dynamicLoadingEnabled: false });
    expect(() => assertRetentionV5Enabled(saved.config)).toThrow(/cleanup is disabled/);
    for (const [index, flag] of flags.entries()) {
      const releaseId = `v5-flags-case-${index}`;
      await publishFlags(releaseId, index + 2, previous, flag);
      previous = releaseId;
      const { config } = await loadActiveConfig(h.api, h.clock.now(), { fresh: true });
      expect(
        flags.filter((key) => config.flags[key]),
        flag,
      ).toEqual([flag]);

      if (flag === 'dynamicHomeThemes' || flag === 'dynamicLoadingThemes') {
        expect(await loadPublishedHomeThemes(h.api, releaseId, config, '1.0.0')).toMatchObject({
          enabled: flag === 'dynamicHomeThemes',
          dynamicLoadingEnabled: flag === 'dynamicLoadingThemes',
        });
        expect(await loadPublishedHomeThemes(h.api, releaseId, config, undefined)).toMatchObject({
          enabled: false,
          dynamicLoadingEnabled: false,
        });
      }

      if (flag === 'csCoopMode' || flag === 'csWordChainMode') {
        // These deferred modes have engine support but cannot be started through the public room API.
        expect(
          CreateSurvivalRoomReqZ.safeParse({
            mode: 'CATEGORY_SURVIVAL',
            categoryId: 'fruits',
            maxPlayers: 2,
            outcome: 'LAST_SURVIVOR',
            subMode: flag === 'csCoopMode' ? 'COOP' : 'WORD_CHAIN',
          }).success,
        ).toBe(false);
      }

      if (flag === 'retentionV5') {
        // This is only the opt-in guard, not authorization or a scheduled receipt deletion path.
        expect(() => assertRetentionV5Enabled(config)).not.toThrow();
      }
    }
  }, 30_000);
});
