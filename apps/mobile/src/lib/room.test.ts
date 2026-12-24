import { describe, expect, it } from 'vitest';
import {
  isRoomCode,
  keyName,
  normalizeRoomCode,
  playerSteps,
  roomSettingsRequest,
  roomTopics,
  secondsText,
  searchRoomTopics,
} from './room.logic';

describe('friend-room form', () => {
  it('upper-cases room codes and drops characters the server never issues', () => {
    expect(normalizeRoomCode('ab c2d9')).toBe('ABC2D9');
    expect(normalizeRoomCode('io01xyzw7')).toBe('XYZW7');
    expect(normalizeRoomCode('abcdefgh')).toBe('ABCDEF');
    expect(isRoomCode('ABC2D9')).toBe(true);
    expect(isRoomCode('ABC1D9')).toBe(false);
  });

  it('offers seat limits from 2 to the published maximum', () => {
    expect(playerSteps(12)).toEqual([2, 4, 6, 8, 10, 12]);
    expect(playerSteps(7)).toEqual([2, 4, 6, 7]);
    expect(playerSteps(2)).toEqual([2]);
    expect(playerSteps(40)).toEqual([2, 4, 6, 8, 10, 12]);
  });

  it('prints times in whole seconds', () => {
    expect(secondsText(15_000)).toBe('15 秒');
  });
});

describe('searchRoomTopics', () => {
  const topics = [
    { name: '台灣小吃', category: 'FOOD' },
    { name: 'NBA 籃球', category: 'SPORTS' },
    { name: '世界地理', category: null },
  ];
  it('matches part of a name without caring about case or full-width letters', () => {
    expect(searchRoomTopics(topics, 'ｎｂａ').map((t) => t.name)).toEqual(['NBA 籃球']);
    expect(searchRoomTopics(topics, '小吃').map((t) => t.name)).toEqual(['台灣小吃']);
  });
  it('needs every word, and an empty search lists everything', () => {
    expect(searchRoomTopics(topics, '台灣 地理')).toEqual([]);
    expect(searchRoomTopics(topics, '  ')).toHaveLength(3);
  });
});

describe('極限攻防 rooms and 回到房間', () => {
  const topic = (id: string, tags: string[], modes: string[]) =>
    ({ topicId: id, tags, supportedAnswerModes: modes }) as never;
  it('offers only the duel bank for 極限攻防', () => {
    const all = [topic('a', [], ['MULTIPLE_CHOICE', 'TEXT_ENTRY']), topic('b', ['duel'], ['TEXT_ENTRY'])];
    expect(roomTopics(all, 'DUEL').map((t: { topicId: string }) => t.topicId)).toEqual(['b']);
    expect(roomTopics(all, 'TEXT_ENTRY')).toHaveLength(2);
    expect(roomTopics(all, 'MULTIPLE_CHOICE')).toHaveLength(1);
  });
  it('reopens a room with what the server accepts for its game', () => {
    expect(roomSettingsRequest({ mode: 'QUIZ_DUEL', topicIds: ['t'], maxPlayers: 2, timeLimitMs: 60_000 })).toEqual({
      mode: 'QUIZ_DUEL',
      topicIds: ['t'],
    });
    expect(roomSettingsRequest({ mode: 'CATEGORY_SURVIVAL', maxPlayers: 4, survival: { turnSeconds: 10 } })).toEqual({
      mode: 'CATEGORY_SURVIVAL',
      maxPlayers: 4,
      turnSeconds: 10,
    });
    expect(roomSettingsRequest({ answerMode: 'MULTIPLE_CHOICE', topicIds: ['t'], questionCount: 10, junk: 1 })).toEqual(
      {
        answerMode: 'MULTIPLE_CHOICE',
        topicIds: ['t'],
        questionCount: 10,
      },
    );
  });
});

describe('names in the topic grid', () => {
  it('keeps a short name on one line and breaks a long one in the middle', () => {
    expect(keyName('海鮮', 100)).toEqual({ text: '海鮮', size: 16 });
    expect(keyName('漫威電影角色', 100)).toEqual({ text: '漫威電影角色', size: 16 });
    expect(keyName('我的英雄學院角色', 100)).toEqual({ text: '我的英雄\n學院角色', size: 14 });
    expect(keyName('遊樂園與主題樂園', 100).text).toBe('遊樂園與\n主題樂園');
  });
  it('never breaks inside a Latin word', () => {
    expect(keyName('Minecraft 生物', 80).text).toBe('Minecraft\n生物');
  });
});
