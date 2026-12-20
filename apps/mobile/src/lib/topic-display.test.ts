import { describe, expect, it } from 'vitest';
import { publicTopicDescription } from './topic-display';

describe('topic presentation', () => {
  it('omits the known unpublished fixture description rather than showing it to players', () => {
    expect(publicTopicDescription(' Synthetic ')).toBeNull();
  });

  it('preserves substantive descriptions, even if they mention the same word', () => {
    expect(publicTopicDescription(' 認識 synthetic 材料與常見用途。 ')).toBe('認識 synthetic 材料與常見用途。');
    expect(publicTopicDescription('')).toBeNull();
  });
});
