/**
 * Topic list and detail logic (NEW-TOPIC-03/04). The server computes which formats are playable from the published
 * pool; this file only names, filters and orders them.
 */
import { CATEGORY_LABELS } from './campus.logic';
import type { AnswerMode, Difficulty } from './types';

export type MediaType = 'TEXT' | 'IMAGE' | 'IMAGE_TEXT';

export interface TopicImage {
  url: string;
  alt: string;
  width: number;
  height: number;
}

export interface TopicTier {
  answerMode: AnswerMode;
  difficulty: Difficulty;
  available: boolean;
  stars: number;
  bestCorrect: number;
  plays: number;
  rewards?: {
    secondCoins?: number;
    secondClaimed?: boolean;
    repeats?: number[];
    firstClearCoins: number;
    firstClearClaimed: boolean;
    firstThreeStarCoins: number;
    firstThreeStarClaimed: boolean;
  };
}

export interface Topic {
  topicId: string;
  slug?: string;
  name: string;
  description: string;
  category: string;
  tags: string[];
  sort?: number;
  coverImage?: TopicImage | null;
  thumbnail?: TopicImage | null;
  featuredRank?: number | null;
  firstPublishedAt?: string | null;
  isNew?: boolean;
  supportedAnswerModes?: AnswerMode[];
  supportedMediaTypes?: MediaType[];
  availableGameFormats?: { answerMode: AnswerMode; mediaType: MediaType; families: number }[];
  availability?: 'AVAILABLE' | 'PREPARING';
  publicPopularityStats?: { players: number | null } | null;
  playerProgress?: { stars: number; maxStars: number; plays: number; completed: boolean; started: boolean };
  masteryStatus?: Partial<Record<AnswerMode, boolean>>;
  tiers: TopicTier[];
}

export interface TopicCatalog {
  questionCount: number;
  entryCost?: number;
  topics: Topic[];
}

export const DIFF_LABEL: Record<Difficulty, string> = { EASY: '簡單', NORMAL: '普通', HARD: '困難' };
export const MODE_SHORT: Record<AnswerMode, string> = { MULTIPLE_CHOICE: '選擇', TEXT_ENTRY: '打字' };

/** The six formats of the Owner addendum (§2): what the prompt shows × how the player answers. */
const FORMAT: Record<AnswerMode, Record<MediaType, string>> = {
  MULTIPLE_CHOICE: { TEXT: '文字選擇', IMAGE: '看圖選擇', IMAGE_TEXT: '圖文選擇' },
  TEXT_ENTRY: { TEXT: '文字問答', IMAGE: '看圖打字', IMAGE_TEXT: '圖文問答' },
};
export const formatLabel = (am: AnswerMode, mt: MediaType) => FORMAT[am][mt];

/** Per answer mode: one format name, or 混合題型 when the pool mixes media types. */
export function modeFormats(t: Topic): { answerMode: AnswerMode; label: string; formats: string[] }[] {
  const modes = t.supportedAnswerModes ?? playableModes(t);
  return modes.map((am) => {
    const fs = (t.availableGameFormats ?? []).filter((f) => f.answerMode === am);
    const formats = fs.map((f) => formatLabel(am, f.mediaType));
    const label = fs.length > 1 ? `混合${MODE_SHORT[am] === '選擇' ? '選擇' : '問答'}` : (formats[0] ?? MODE_SHORT[am]);
    return { answerMode: am, label, formats };
  });
}

export function playableModes(t: Topic): AnswerMode[] {
  return (['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).filter((am) =>
    t.tiers.some((x) => x.answerMode === am && x.available),
  );
}

export const hasImages = (t: Topic) => (t.supportedMediaTypes ?? []).some((m) => m === 'IMAGE' || m === 'IMAGE_TEXT');
export const hasText = (t: Topic) =>
  (t.supportedMediaTypes ?? ['TEXT']).some((m) => m === 'TEXT' || m === 'IMAGE_TEXT');
export const isAvailable = (t: Topic) =>
  (t.availability ?? (playableModes(t).length ? 'AVAILABLE' : 'PREPARING')) === 'AVAILABLE';

export function starsOf(t: Topic): { stars: number; max: number } {
  if (t.playerProgress) return { stars: t.playerProgress.stars, max: t.playerProgress.maxStars };
  return { stars: t.tiers.reduce((n, x) => n + x.stars, 0), max: t.tiers.length * 3 };
}

export function masteredModes(t: Topic): AnswerMode[] {
  if (t.masteryStatus)
    return (Object.entries(t.masteryStatus) as [AnswerMode, boolean][]).filter(([, v]) => v).map(([k]) => k);
  return (['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).filter((am) => {
    const tiers = t.tiers.filter((x) => x.answerMode === am);
    return tiers.length === 3 && tiers.every((x) => x.stars >= 3);
  });
}

/** Show privacy-filtered counts, or a new-topic marker based on publication time (never the player count). */
export function playersText(t: Topic): string | null {
  const p = t.publicPopularityStats;
  if (p?.players == null) return t.isNew ? '新主題' : null;
  if (p.players >= 10_000) return `${(p.players / 10_000).toFixed(p.players >= 100_000 ? 0 : 1)} 萬人玩過`;
  return `${p.players.toLocaleString('zh-TW')} 人玩過`;
}

export type SortKey = 'recommended' | 'popular' | 'newest';
export type FilterKey = 'image' | 'text' | 'choice' | 'typing' | 'todo' | 'done';

export const SORTS: { value: SortKey; label: string }[] = [
  { value: 'recommended', label: '推薦' },
  { value: 'popular', label: '熱門' },
  { value: 'newest', label: '最新' },
];

export const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'image', label: '看圖題' },
  { key: 'text', label: '文字題' },
  { key: 'choice', label: '選擇題' },
  { key: 'typing', label: '打字題' },
  { key: 'todo', label: '未完成' },
  { key: 'done', label: '已完成' },
];

const normalizeSearch = (value: string) => value.normalize('NFKC').trim().toLowerCase();

export const topicCategoryLabel = (category: string) =>
  Object.hasOwn(CATEGORY_LABELS, category) ? CATEGORY_LABELS[category]! : category;

export function topicCategories(topics: Topic[], search = '') {
  const counts = new Map<string, number>();
  for (const { category } of topics) counts.set(category, (counts.get(category) ?? 0) + 1);
  const q = normalizeSearch(search);
  const categories: { value: string | null; label: string; count: number }[] = [...counts]
    .map(([value, count]) => ({ value, label: topicCategoryLabel(value), count }))
    .filter(({ value, label }) => !q || [value, label].some((s) => normalizeSearch(s).includes(q)))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-TW'));
  if (!q || normalizeSearch('全部分類').includes(q)) {
    categories.unshift({ value: null, label: '全部分類', count: topics.length });
  }
  return categories;
}

const matches = (t: Topic, f: FilterKey) => {
  const modes = t.supportedAnswerModes ?? playableModes(t);
  switch (f) {
    case 'image':
      return hasImages(t);
    case 'text':
      return hasText(t);
    case 'choice':
      return modes.includes('MULTIPLE_CHOICE');
    case 'typing':
      return modes.includes('TEXT_ENTRY');
    case 'done':
      return !!t.playerProgress?.completed;
    case 'todo':
      return isAvailable(t) && !t.playerProgress?.completed;
  }
};

/**
 * Filters combine with AND across groups and OR inside a group (看圖題 + 文字題 = either), so picking both media
 * types never empties the list. Search covers name, description and tags.
 */
export function applyFilters(topics: Topic[], query: string, category: string | null, filters: FilterKey[]): Topic[] {
  const q = normalizeSearch(query);
  const groups: FilterKey[][] = [
    filters.filter((f) => f === 'image' || f === 'text'),
    filters.filter((f) => f === 'choice' || f === 'typing'),
    filters.filter((f) => f === 'todo' || f === 'done'),
  ];
  return topics.filter(
    (t) =>
      (!category || t.category === category) &&
      (!q || [t.name, t.description ?? '', ...(t.tags ?? [])].some((s) => normalizeSearch(s).includes(q))) &&
      groups.every((g) => g.length === 0 || g.some((f) => matches(t, f))),
  );
}

/** Playable topics first in every order, so 題庫準備中 never pushes real choices off the first screen. */
export function sortTopics(topics: Topic[], key: SortKey): Topic[] {
  const players = (t: Topic) => t.publicPopularityStats?.players ?? 0;
  const published = (t: Topic) => Date.parse(t.firstPublishedAt ?? '') || 0;
  const rank = (t: Topic) => t.featuredRank ?? Number.POSITIVE_INFINITY;
  const recommended = (a: Topic, b: Topic) => rank(a) - rank(b) || (a.sort ?? 0) - (b.sort ?? 0);
  const newest = (a: Topic, b: Topic) => published(b) - published(a);
  const cmp: Record<SortKey, (a: Topic, b: Topic) => number> = {
    recommended,
    popular: (a, b) => players(b) - players(a) || newest(a, b) || recommended(a, b),
    newest: (a, b) => newest(a, b) || recommended(a, b),
  };
  return topics
    .map((t, i) => ({ t, i }))
    .sort((a, b) => Number(isAvailable(b.t)) - Number(isAvailable(a.t)) || cmp[key](a.t, b.t) || a.i - b.i)
    .map((x) => x.t);
}

/**
 * The drawn cover used when a topic has no picture (or it failed to load, or 省流量模式 is on): a station sign with a
 * line colour and a code like 「G07」, stable per topic, so topics without art still look different from each other.
 */
export function signFor(topicId: string, category: string): { line: number; code: string } {
  let h = 2166136261;
  for (const ch of topicId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const letter =
    (
      {
        life: 'L',
        geography: 'G',
        science: 'S',
        history_culture: 'H',
        entertainment: 'E',
        sports: 'P',
        technology: 'T',
      } as Record<string, string>
    )[category] ?? 'Q';
  return { line: h % 6, code: `${letter}${String((h % 29) + 1).padStart(2, '0')}` };
}
