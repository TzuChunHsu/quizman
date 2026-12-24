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
  ['元素與分子', 'science'],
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

export type TopicCoverName =
  | 'ai-frontier'
  | 'animals'
  | 'anime-hall'
  | 'arena'
  | 'arts'
  | 'basketball'
  | 'books'
  | 'border-stories'
  | 'brands'
  | 'daily-life'
  | 'digital-tips'
  | 'entertainment'
  | 'football'
  | 'geography'
  | 'history'
  | 'human-body'
  | 'internet-evolution'
  | 'inventions'
  | 'language'
  | 'living-planet'
  | 'lost-civilizations'
  | 'museum-treasures'
  | 'music'
  | 'neon-alley'
  | 'night-market'
  | 'old-street'
  | 'olympics'
  | 'peaks'
  | 'science'
  | 'seaside'
  | 'skyline'
  | 'sports'
  | 'sports-records'
  | 'star-lane'
  | 'sunrise'
  | 'taiwan-food'
  | 'tea-coffee'
  | 'tea-hills'
  | 'technology'
  | 'temple'
  | 'trivia';

/** Which bundled painting stands in for a topic without a cover of its own (topic-covers.ts has the pictures). */
const BY_NAME: Record<TopicCoverName, string> = {
  animals: '野性演化 動物辨識',
  arena: '電玩史詩',
  arts: '造物設計 藝術',
  'museum-treasures': '鎮館之寶',
  books: '經典與典故',
  brands: '消費心機 品牌',
  'living-planet': '行星脈動',
  'daily-life': '生活常識',
  'tea-coffee': '茶咖鑑賞',
  entertainment: '銀幕經典 影視娛樂',
  geography: '世界版圖 地理 世界地理',
  'border-stories': '疆界奇聞',
  history: '歷史轉捩點 歷史',
  'lost-civilizations': '失落古文明',
  language: '生活英語 語言文字',
  'anime-hall': '動漫殿堂',
  music: '華語金曲 音樂',
  'neon-alley': '世界潮流',
  'night-market': '環球餐桌',
  'old-street': '時代風雲錄',
  peaks: '地球之最',
  science: '物理法則',
  'human-body': '人體解密',
  seaside: '旅人實戰',
  skyline: '全球名城',
  sports: '棒球戰情室 運動',
  basketball: '籃壇風雲',
  football: '綠茵足壇',
  olympics: '五環戰史',
  'sports-records': '體壇全紀錄',
  'star-lane': '深空宇宙',
  sunrise: '山川萬象',
  'taiwan-food': '舌尖科學 台灣美食 美食飲品',
  'tea-hills': '台灣地景',
  technology: '手機硬科技 科技',
  'ai-frontier': 'AI前線',
  'internet-evolution': '網際演進',
  inventions: '發明里程碑',
  'digital-tips': '數位攻略',
  temple: '台灣史話',
  trivia: '反直覺常識 冷知識',
};
const NAMES = new Map(
  Object.entries(BY_NAME).flatMap(([cover, list]) => list.split(' ').map((n) => [n, cover as TopicCoverName] as const)),
);
const BY_CATEGORY: Record<string, TopicCoverName> = {
  FOOD: 'taiwan-food',
  LIFE: 'daily-life',
  GEOGRAPHY: 'geography',
  SCIENCE: 'science',
  HISTORY_CULTURE: 'history',
  ENTERTAINMENT: 'entertainment',
  SPORTS: 'sports',
  TECHNOLOGY: 'technology',
};

export function topicCoverName(topic: { name: string; category?: string | null }): TopicCoverName {
  const name = topic.name.replaceAll('臺', '台').replace(/[\s？?]/g, '');
  return NAMES.get(name) ?? BY_CATEGORY[(topic.category ?? '').toUpperCase()] ?? 'trivia';
}
