import { expect, it } from 'vitest';
import { changesLeftText, hasMadeUpName } from './first-name.logic';

const fresh = { nickname: '玩家E5ANV', publicAlias: 'Player-E5ANV', nicknameFreeChange: true };

it('asks only a player who still has the made-up name and the free change', () => {
  expect(hasMadeUpName(fresh)).toBe(true);
  expect(hasMadeUpName({ ...fresh, nickname: '柯基大王' })).toBe(false);
  expect(hasMadeUpName({ ...fresh, nicknameFreeChange: false })).toBe(false);
  expect(hasMadeUpName({ ...fresh, publicAlias: 'deleted' })).toBe(false);
});

it('says when naming uses the last free change', () => {
  expect(changesLeftText(1)).toContain('用掉');
  expect(changesLeftText(2)).toBe('之後還可以免費改 1 次。');
});
