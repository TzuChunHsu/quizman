/** Content feeds can contain an old single-word fixture description. Do not expose it as player copy. */
export function publicTopicDescription(description: string | null | undefined): string | null {
  const text = description?.trim() ?? '';
  return text && !/^synthetic$/i.test(text) ? text : null;
}

export type Round2TopicArt = 'taiwan-food' | 'taiwan-culture' | 'science' | 'daily-life';
const slugs = new Map<string, Round2TopicArt>([
  ['taiwan-food', 'taiwan-food'],
  ['taiwan-culture', 'taiwan-culture'],
  ['science', 'science'],
  ['natural-science', 'science'],
  ['daily-life', 'daily-life'],
]);
const names = new Map<string, Round2TopicArt>([
  ['台灣美食', 'taiwan-food'],
  ['美食飲品', 'taiwan-food'],
  ['台灣文化', 'taiwan-culture'],
  ['你有多懂台灣', 'taiwan-culture'],
  ['科學', 'science'],
  ['科學冷知識', 'science'],
  ['自然科學', 'science'],
  ['生活常識', 'daily-life'],
]);
// Content-addressed v1 variants (art/manifest.json). Never displace unrelated CMS art.
const legacyHashes: Record<Round2TopicArt, string[]> = {
  'taiwan-food': [
    '8b2b09f1d0a4df41f12e4e5627fe8cbc29fec3b4b2c9f4813bef41f0926a8aff',
    'f7293895435a6b01996e907d4129bd639a40b6659b3029dfc19b83cfbf310e73',
  ],
  'taiwan-culture': [
    'bd52f0dc4ee0c7cc670b2065b010ee4ae1fac81a5d9a0f8d11fe315a32fe2214',
    'e23c63a6d97ac8ae128f865422bed41b77e63c712b56379c46f71266059e6a29',
  ],
  science: [
    'e3ca08968ab8d437c0f5c8e13e36fe1d8c391b0fb8f0596e59878f64f4ebb5a9',
    'ec10cb9dd700cf61e35222444921f03815d4ea009668dc106517943a148e57f0',
  ],
  'daily-life': [
    '0e2b23eb1d27e15552be8896eacc032315ce17978988d543adaf75b10775cf4c',
    'bf93201b5bfd9bdf0b94af152f0f152b7b326f31bb933417d10697f3dfcaa3a0',
  ],
};
export function round2TopicArt(topic: { slug?: string; name: string }): Round2TopicArt | undefined {
  return (
    (topic.slug ? slugs.get(topic.slug) : undefined) ??
    names.get(
      topic.name
        .trim()
        .replaceAll('臺', '台')
        .replace(/[？?]$/, ''),
    )
  );
}
export function usesLegacyTopicArt(key: Round2TopicArt, url: string): boolean {
  const file = url.split(/[?#]/, 1)[0]?.split('/').pop() ?? '';
  return legacyHashes[key].some((hash) => file === `${hash}.webp`);
}
