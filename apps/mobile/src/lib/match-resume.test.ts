import { expect, it } from 'vitest';
import { readSavedMatch, SAVED_MATCH_MS, type SavedMatch } from './match-resume.logic';

const saved: SavedMatch = { userId: 'u', roomId: 'r', kind: 'RANKED', url: 'wss://x/rooms/r/ws', at: 1_000_000 };
const raw = JSON.stringify(saved);

it('offers the match of the same player only while it can still be running', () => {
  expect(readSavedMatch(raw, 'u', saved.at + 5000)).toEqual(saved);
  expect(readSavedMatch(raw, 'someone-else', saved.at + 5000)).toBeNull();
  expect(readSavedMatch(raw, 'u', saved.at + SAVED_MATCH_MS + 1)).toBeNull();
});

it('ignores nothing, broken and unknown data', () => {
  for (const bad of [null, '', '{', '[]', 'null', JSON.stringify({ ...saved, kind: 'DUEL' })])
    expect(readSavedMatch(bad, 'u', saved.at)).toBeNull();
});
