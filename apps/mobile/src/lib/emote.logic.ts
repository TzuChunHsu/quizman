/**
 * Client-side emote filter (plan §05.1 / T04-09: 表情靜音、關閉他人特效). Purely presentational: muting never
 * changes game state and is not sent to the server.
 */
export interface EmoteFilterSettings {
  muteEmotes?: boolean;
  hideOthersEffects?: boolean;
}

export function shouldShowEmote(
  settings: EmoteFilterSettings,
  mutedUserIds: ReadonlySet<string>,
  fromUserId: string,
  myUserId: string | null | undefined,
): boolean {
  if (fromUserId === myUserId) return true; // always see your own
  if (settings.muteEmotes || settings.hideOthersEffects) return false;
  return !mutedUserIds.has(fromUserId);
}
