/** Feature/mode guards — consumers of config.global and config.flags (plan §07.2 flags.*, global.*). */
import type { AnswerMode } from '@ka/game-engine';
import { ApiError, type GameConfig } from '@ka/shared';

export type GuardMode = 'CLASSIC' | 'TOPIC' | 'ROOM' | 'RANKED';

export function assertNotMaintenance(cfg: GameConfig) {
  if (cfg.global.maintenance) throw new ApiError('MAINTENANCE', 'service under maintenance');
}

function semverLt(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return true;
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return false;
  }
  return false;
}

export function assertClientSupported(
  cfg: GameConfig,
  clientVersion: string | undefined,
  protocol: number | undefined,
) {
  if (clientVersion && /^\d+\.\d+\.\d+$/.test(clientVersion) && semverLt(clientVersion, cfg.global.minClientVersion)) {
    throw new ApiError('CLIENT_TOO_OLD', 'please update the app', { minClientVersion: cfg.global.minClientVersion });
  }
  if (protocol !== undefined && protocol < cfg.global.minProtocol)
    throw new ApiError('CLIENT_TOO_OLD', 'protocol too old');
}

export function assertModeEnabled(cfg: GameConfig, mode: GuardMode, answerMode: AnswerMode) {
  assertNotMaintenance(cfg);
  if (!cfg.global.modeEnabled[mode]) throw new ApiError('MODE_DISABLED', `${mode} is disabled`);
  if (!cfg.global.answerModeAvailability[mode][answerMode])
    throw new ApiError('MODE_DISABLED', `${mode}/${answerMode} is disabled`);
  if (mode === 'RANKED') {
    if (!cfg.flags.ranked) throw new ApiError('MODE_DISABLED', 'ranked is disabled');
    if (answerMode === 'TEXT_ENTRY' && !cfg.flags.rankedText)
      throw new ApiError('MODE_DISABLED', 'text ranked is disabled');
  }
  if (mode === 'ROOM' && !cfg.flags.rooms) throw new ApiError('MODE_DISABLED', 'rooms are disabled');
}

export function assertFlag(cfg: GameConfig, flag: keyof GameConfig['flags']) {
  assertNotMaintenance(cfg);
  if (!cfg.flags[flag]) throw new ApiError('MODE_DISABLED', `${flag} is disabled`);
}
