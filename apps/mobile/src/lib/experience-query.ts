/** The V7 experience settings from the live-ops status; everything stays off until the server says otherwise. */
import { useLiveOps } from './liveops';
import { EXPERIENCE_OFF, parseExperience, type ExperienceSettings } from './experience';

export function useExperience(): ExperienceSettings {
  const liveops = useLiveOps();
  const raw = (liveops.data as { experience?: unknown } | undefined)?.experience;
  return raw ? parseExperience(raw) : EXPERIENCE_OFF;
}
