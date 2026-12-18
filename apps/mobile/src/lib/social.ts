/** Friends queries and sharing shared by the friends, referral and profile screens (ADR 0033). */
import { useQuery } from '@tanstack/react-query';
import { Alert, Share } from 'react-native';
import { useSession } from '../state/session';
import { api } from './api';
import { APP_CONFIG } from './config';
import { friendLink, friendShareText } from './social.logic';

export interface SocialMe {
  code: string;
  display: string;
  linked: boolean;
  settings: { allowRequests: boolean; allowRoomInvites: boolean; showPresence: boolean };
  counts: { friends: number; incoming: number; outgoing: number };
  limits: { maxFriends: number; maxPendingOutgoing: number };
  presenceIntervalS: number;
}

export function useSocialMe(enabled = true) {
  const userId = useSession((x) => x.me?.userId);
  return useQuery({
    queryKey: ['social-me', userId],
    queryFn: ({ signal }) => api<SocialMe>('/v1/social/me', { signal }),
    enabled: enabled && !!userId,
    staleTime: 60_000,
  });
}

/** The system share sheet (it includes 複製 on iOS and Android, so no clipboard dependency is needed). */
export function shareFriendCode(code: string) {
  return Share.share({ message: friendShareText(code, friendLink(APP_CONFIG.inviteHost, code)) }).catch(() =>
    Alert.alert('目前無法分享'),
  );
}
