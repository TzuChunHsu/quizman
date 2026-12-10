import { clampTextScale, scaleFont } from '../lib/text-scale.logic';
import { useSession } from './session';

/** Current in-app text multiplier (profile setting `textScale`). */
export function useTextScale(): number {
  return useSession((s) => clampTextScale(s.settings.textScale));
}

/** `{ fontSize, lineHeight? }` scaled by the user's setting. */
export function useFont(size: number, lineHeight?: number): { fontSize: number; lineHeight?: number } {
  const k = useTextScale();
  return lineHeight === undefined
    ? { fontSize: scaleFont(size, k) }
    : { fontSize: scaleFont(size, k), lineHeight: scaleFont(lineHeight, k) };
}
