/**
 * Hook around the feedback copy deck: returns a stable line per (category, salt) and avoids showing the same line
 * twice in a row within a screen. Display only (see feedback-copy.logic.ts).
 */
import { useCallback, useRef } from 'react';
import { useDisplay } from '../state/display';
import { pickLine, type FeedbackCategory } from './feedback-copy.logic';

export function useReaction(): (category: FeedbackCategory, salt: string) => string {
  const deck = useDisplay((x) => x.display.copy);
  const last = useRef<Partial<Record<FeedbackCategory, { salt: string; line: string }>>>({});
  return useCallback(
    (category, salt) => {
      const prev = last.current[category];
      if (prev && prev.salt === salt) return prev.line;
      const line = pickLine(deck, category, salt, prev?.line);
      last.current[category] = { salt, line };
      return line;
    },
    [deck],
  );
}
