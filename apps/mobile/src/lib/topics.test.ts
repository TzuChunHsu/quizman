import { topicCoverName } from './topic-display';
import { describe, expect, it } from 'vitest';
import {
  applyFilters,
  formatLabel,
  masteredModes,
  modeFormats,
  playersText,
  sortTopics,
  topicCategories,
  type Topic,
  type TopicTier,
} from './topics.logic';

const tier = (o: Partial<TopicTier>): TopicTier => ({
  answerMode: 'MULTIPLE_CHOICE',
  difficulty: 'EASY',
  available: true,
  stars: 0,
  bestCorrect: 0,
  plays: 0,
  ...o,
});
const topic = (o: Partial<Topic>): Topic => ({
  topicId: 't',
  name: '夜市',
  description: '',
  category: 'life',
  tags: [],
  tiers: [tier({})],
  availability: 'AVAILABLE',
  supportedAnswerModes: ['MULTIPLE_CHOICE'],
  supportedMediaTypes: ['TEXT'],
  availableGameFormats: [{ answerMode: 'MULTIPLE_CHOICE', mediaType: 'TEXT', families: 30 }],
  ...o,
});

describe('topic formats', () => {
  it('names the six formats and mixed pools', () => {
    expect(formatLabel('MULTIPLE_CHOICE', 'IMAGE')).toBe('看圖選擇');
    expect(formatLabel('TEXT_ENTRY', 'IMAGE')).toBe('看圖打字');
    expect(formatLabel('TEXT_ENTRY', 'TEXT')).toBe('文字問答');
    expect(formatLabel('MULTIPLE_CHOICE', 'IMAGE_TEXT')).toBe('圖文選擇');
    const t = topic({
      supportedAnswerModes: ['MULTIPLE_CHOICE', 'TEXT_ENTRY'],
      availableGameFormats: [
        { answerMode: 'MULTIPLE_CHOICE', mediaType: 'TEXT', families: 10 },
        { answerMode: 'MULTIPLE_CHOICE', mediaType: 'IMAGE', families: 10 },
        { answerMode: 'TEXT_ENTRY', mediaType: 'TEXT', families: 10 },
      ],
    });
    expect(modeFormats(t).map((m) => m.label)).toEqual(['混合選擇', '文字問答']);
  });

  it('reads mastery from the server and falls back to nine stars for older servers', () => {
    expect(masteredModes(topic({ masteryStatus: { MULTIPLE_CHOICE: true, TEXT_ENTRY: false } }))).toEqual([
      'MULTIPLE_CHOICE',
    ]);
    const old = topic({
      masteryStatus: undefined,
      tiers: (['EASY', 'NORMAL', 'HARD'] as const).map((d) => tier({ difficulty: d, stars: 3 })),
    });
    expect(masteredModes(old)).toEqual(['MULTIPLE_CHOICE']);
  });
});

describe('topic list', () => {
  const a = topic({
    topicId: 'a',
    name: '夜市小吃',
    supportedMediaTypes: ['IMAGE_TEXT'],
    publicPopularityStats: { players: 50 },
  });
  const b = topic({
    topicId: 'b',
    name: '捷運站名',
    supportedAnswerModes: ['TEXT_ENTRY'],
    featuredRank: 1,
    firstPublishedAt: '2026-12-10T00:00:00Z',
    playerProgress: { stars: 9, maxStars: 9, plays: 3, completed: true, started: true },
  });
  const c = topic({
    topicId: 'c',
    name: '準備中',
    availability: 'PREPARING',
    featuredRank: 0.5,
    publicPopularityStats: { players: 900 },
  });

  it('filters with OR inside a group and AND across groups', () => {
    expect(applyFilters([a, b, c], '', null, ['image']).map((t) => t.topicId)).toEqual(['a']);
    expect(applyFilters([a, b, c], '', null, ['image', 'text']).map((t) => t.topicId)).toEqual(['a', 'b', 'c']);
    expect(applyFilters([a, b, c], '', null, ['typing', 'done']).map((t) => t.topicId)).toEqual(['b']);
    expect(applyFilters([a, b, c], '', null, ['todo']).map((t) => t.topicId)).toEqual(['a']); // c is not playable
    expect(applyFilters([a, b, c], '捷運', null, []).map((t) => t.topicId)).toEqual(['b']);
  });

  it('sorts playable topics first, then by featured rank, players or publish date', () => {
    expect(sortTopics([a, b, c], 'recommended').map((t) => t.topicId)).toEqual(['b', 'a', 'c']);
    expect(sortTopics([a, b, c], 'popular').map((t) => t.topicId)).toEqual(['a', 'b', 'c']);
    expect(sortTopics([a, b, c], 'newest').map((t) => t.topicId)).toEqual(['b', 'a', 'c']);
  });

  it('words play counts and keeps small counts private', () => {
    expect(playersText(topic({ publicPopularityStats: { players: 1234 } }))).toBe('1,234 人玩過');
    expect(playersText(topic({ publicPopularityStats: { players: 12_300 } }))).toBe('1.2 萬人玩過');
    expect(playersText(topic({ publicPopularityStats: { players: null }, isNew: true }))).toBe('新主題');
    expect(playersText(topic({ publicPopularityStats: null }))).toBeNull();
    expect(playersText(topic({ publicPopularityStats: null, isNew: true }))).toBe('新主題');
  });
});

describe('catalog discovery', () => {
  it('groups hundreds of topics into a small, searchable list of counted categories', () => {
    const topics = Array.from({ length: 120 }, (_, i) =>
      topic({ topicId: String(i), category: i % 3 === 0 ? 'science' : 'life' }),
    );
    expect(topicCategories(topics)).toEqual([
      { value: null, label: '全部分類', count: 120 },
      { value: 'life', label: '生活', count: 80 },
      { value: 'science', label: '科學', count: 40 },
    ]);
    expect(topicCategories(topics, 'ＳＣＩ')).toEqual([{ value: 'science', label: '科學', count: 40 }]);
  });

  it('uses latest as the fallback before public popularity counts are available', () => {
    const old = topic({ topicId: 'old', sort: 0, firstPublishedAt: '2026-12-01T00:00:00Z' });
    const fresh = topic({ topicId: 'new', sort: 1, firstPublishedAt: '2026-12-10T00:00:00Z' });
    const hot = topic({ topicId: 'hot', publicPopularityStats: { players: 25 } });
    expect(sortTopics([old, fresh, hot], 'popular').map((t) => t.topicId)).toEqual(['hot', 'new', 'old']);
    expect(sortTopics([old, fresh, hot], 'newest').map((t) => t.topicId)).toEqual(['new', 'old', 'hot']);
  });

  it('does not call an older topic new just because its play count is private', () => {
    expect(playersText(topic({ publicPopularityStats: { players: null }, isNew: false }))).toBeNull();
  });
});

describe('bundled covers', () => {
  it('finds a topic by name, then by category, and never leaves one without a picture', () => {
    expect(topicCoverName({ name: '棒球戰情室', category: 'sports' })).toBe('sports');
    expect(topicCoverName({ name: '臺灣史話' })).toBe('temple');
    expect(topicCoverName({ name: 'AI 前線', category: 'technology' })).toBe('ai-frontier');
    expect(topicCoverName({ name: '全新主題', category: 'geography' })).toBe('geography');
    expect(topicCoverName({ name: '全新主題', category: null })).toBe('trivia');
  });
});
