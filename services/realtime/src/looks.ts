/**
 * Public cosmetics forwarded from a signed ticket (opponent cosmetic sync, flags.opponentCosmetics). The Worker entry
 * sets X-KA-Looks only from verified claims; this parses it again defensively, because decoration never fails a join.
 */
import { cleanLooks, type PlayerLooks } from '@ka/shared';

export function headerLooks(raw: string | null): PlayerLooks | undefined {
  if (!raw) return undefined;
  try {
    return cleanLooks(JSON.parse(decodeURIComponent(raw)));
  } catch {
    return undefined;
  }
}
