import { describe, expect, it } from 'vitest';
import { publicTopicDescription, round2TopicArt, usesLegacyTopicArt } from './topic-display';

describe('topic presentation', () => {
  it('omits the known unpublished fixture description rather than showing it to players', () => {
    expect(publicTopicDescription(' Synthetic ')).toBeNull();
  });

  it('preserves substantive descriptions, even if they mention the same word', () => {
    expect(publicTopicDescription(' 認識 synthetic 材料與常見用途。 ')).toBe('認識 synthetic 材料與常見用途。');
    expect(publicTopicDescription('')).toBeNull();
  });
});

describe('approved topic artwork', () => {
  it('addresses the known topic without matching similar names', () => {
    expect(round2TopicArt({ name: '臺灣美食？' })).toBe('taiwan-food');
    expect(round2TopicArt({ name: '臺灣美食製作大賽' })).toBeUndefined();
    expect(round2TopicArt({ name: '臺灣的文化', slug: 'taiwan-culture' })).toBe('taiwan-culture');
  });
  it('only substitutes the matching legacy media, not authored CMS art', () => {
    const previous =
      'https://example.test/v1/media/8b2b09f1d0a4df41f12e4e5627fe8cbc29fec3b4b2c9f4813bef41f0926a8aff.webp?signature=fixture';
    expect(usesLegacyTopicArt('taiwan-food', previous)).toBe(true);
    expect(usesLegacyTopicArt('science', previous)).toBe(false);
    expect(usesLegacyTopicArt('taiwan-food', 'https://example.test/custom.webp')).toBe(false);
  });
});
