/**
 * Friend-room lobby pieces: the room code sign, the settings everyone is about to play with, and the friend list that
 * invites with one tap. The server decides who can be invited; a refusal is shown on that friend's row.
 */
import { CutPanel } from './block';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, errorText } from '../lib/api';
import { presenceText, sentText, socialErrorText, type Presence } from '../lib/social.logic';
import { stageChrome as ink } from '../lib/stage-chrome';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font } from '../theme';
import { Sheet } from './game';
import { Button } from './ui';

/** The settings straight on the stage: a quiet label over a large value; long lists (topics) take a full row. */
export function RoomSettings({ rows }: { rows: readonly { label: string; value: string; wide?: boolean }[] }) {
  return (
    <View style={s.settings}>
      {rows.map((r) => (
        <View
          key={r.label}
          style={[s.cell, r.wide && s.cellWide]}
          accessible
          accessibilityLabel={`${r.label} ${r.value}`}
        >
          <Text style={s.cellLabel}>{r.label}</Text>
          <Text
            style={[s.cellValue, r.wide && s.cellValueWide]}
            numberOfLines={r.wide ? 3 : 1}
            adjustsFontSizeToFit={!r.wide}
          >
            {r.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

interface Friend {
  userId: string;
  nickname: string;
  level: number;
  presence: Presence;
  acceptsInvites: boolean;
}

export function InviteFriends({
  visible,
  onClose,
  roomCode,
  inRoom,
  onShare,
  onAddFriend,
}: {
  visible: boolean;
  onClose: () => void;
  roomCode: string;
  inRoom: ReadonlySet<string>;
  onShare?: () => void;
  onAddFriend: () => void;
}) {
  const me = useSession((x) => x.me);
  const q = useQuery({
    queryKey: ['friends', me?.userId, 'invite'],
    queryFn: ({ signal }) => api<{ friends: Friend[] }>('/v1/friends', { signal }),
    enabled: visible && !!me && !me.isGuest,
    staleTime: 10_000,
  });
  const [sent, setSent] = useState<Record<string, 'busy' | 'sent' | string>>({});
  const invite = async (f: Friend) => {
    setSent((x) => ({ ...x, [f.userId]: 'busy' }));
    let result = 'sent';
    try {
      await api(`/v1/friends/${f.userId}/invite`, { method: 'POST', body: { roomCode } });
    } catch (e) {
      result = e instanceof ApiError ? socialErrorText(e.code, e.details, errorText(e)) : errorText(e);
    }
    setSent((x) => ({ ...x, [f.userId]: result }));
  };
  const order: Record<Presence, number> = { ONLINE: 0, IN_GAME: 1, OFFLINE: 2 };
  const friends = [...(q.data?.friends ?? [])]
    .filter((f) => !inRoom.has(f.userId))
    .sort((a, b) => order[a.presence] - order[b.presence]);
  return (
    <Sheet visible={visible} onClose={onClose} title="邀請好友">
      {me?.isGuest ? <Text style={s.empty}>綁定帳號後就能直接邀請好友，現在可以先傳房號。</Text> : null}
      {q.isLoading ? <ActivityIndicator color={ink.gold} /> : null}
      {q.data && !friends.length ? <Text style={s.empty}>沒有可以邀請的好友，把房號傳給朋友吧。</Text> : null}
      {friends.map((f) => {
        const state = sent[f.userId];
        const failed = state && state !== 'busy' && state !== 'sent';
        return (
          <CutPanel tone="deep" cut={14} lip={5} key={f.userId} style={s.friend}>
            <View style={[s.dot, { backgroundColor: f.presence === 'OFFLINE' ? '#5A6B86' : '#3FD07F' }]} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.friendName} numberOfLines={1}>
                {f.nickname}
              </Text>
              <Text style={s.friendNote}>
                {failed
                  ? state
                  : state === 'sent'
                    ? sentText(f.presence)
                    : `等級 ${f.level}　${presenceText(f.presence)}`}
              </Text>
            </View>
            <Button
              label={state === 'sent' ? '已邀請' : f.acceptsInvites ? '邀請' : '不收邀請'}
              compact
              kind={state === 'sent' ? 'quiet' : 'primary'}
              busy={state === 'busy'}
              disabled={!f.acceptsInvites || state === 'sent'}
              accessibilityHint={`邀請 ${f.nickname} 進房`}
              onPress={() => void invite(f)}
              style={{ alignSelf: 'center' }}
            />
          </CutPanel>
        );
      })}
      {onShare ? <Button label="傳房號給朋友" kind="secondary" onPress={onShare} /> : null}
      {me && !me.isGuest ? <Button label="加新好友" kind="quiet" onPress={onAddFriend} /> : null}
    </Sheet>
  );
}

const s = StyleSheet.create({
  settings: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10, columnGap: 6 },
  cell: { flexGrow: 1, flexBasis: '30%', paddingHorizontal: 4 },
  cellWide: { flexBasis: '100%' },
  cellLabel: { color: '#A9BEFF', fontSize: 15, lineHeight: 21, fontFamily: DISPLAY_FONT },
  cellValue: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 22, lineHeight: 30 },
  cellValueWide: { fontSize: 19, lineHeight: 27 },
  empty: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.body, textAlign: 'center' },
  friend: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10 },
  dot: { width: 11, height: 11, borderRadius: 6 },
  friendName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.lead },
  friendNote: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.small },
});
