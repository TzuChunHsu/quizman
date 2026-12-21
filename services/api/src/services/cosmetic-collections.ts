/** Retention gate for the V5 cleanup jobs. */
import { ApiError, type GameConfig } from '@ka/shared';

export function assertRetentionV5Enabled(cfg: GameConfig): void {
  if (!cfg.flags.retentionV5) {
    throw new ApiError('MODE_DISABLED', 'retention V5 cleanup is disabled until backup and restore gates pass');
  }
}
