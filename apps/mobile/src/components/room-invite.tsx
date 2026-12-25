/**
 * A friend calls the player into their room: a card that drops in from the top of any page outside a game, with the
 * two answers on it. It goes by itself when the invitation runs out.
 */
import { useRouter, useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, errorText, serverClock } from '../lib/api';
import { cue } from '../lib/feedback';
import { currentInvite, inviteGame, inviteKey, invitesWelcome, type RoomInvite } from '../lib/room-invite.logic';
import { useRoomInvites } from '../state/room-invite';
import { DISPLAY_FONT } from '../theme';
import { CutPanel } from './block';
import { CorgiArt } from './campus';
import { useGameplayReduceMotion } from './play-feedback';
import { Button } from './ui';

export function RoomInviteCard() {
  const segments = useSegments();
  const invites = useRoomInvites((x) => x.invites);
  const answered = useRoomInvites((x) => x.answered);
  const [now, setNow] = useState(() => serverClock.now());
  const invite = currentInvite(invites, answered, now);
  useEffect(() => setNow(serverClock.now()), [invites]);
  useEffect(() => {
    if (!invite) return;
    const timer = setTimeout(
      () => setNow(serverClock.now()),
      Math.max(0, Date.parse(invite.expiresAt) - serverClock.now() - 5_000) + 50,
    );
    return () => clearTimeout(timer);
  }, [invite]);
  if (!invite || !invitesWelcome(segments[0])) return null;
  return <Card key={inviteKey(invite)} invite={invite} />;
}

function Card({ invite }: { invite: RoomInvite }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const reduce = useGameplayReduceMotion();
  const drop = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const answer = useRoomInvites((x) => x.answer);
  const game = inviteGame(invite.mode);
  useEffect(() => {
    cue('match_found');
    AccessibilityInfo.announceForAccessibility?.(`${invite.from} 邀你進房，玩${game}`);
  }, [game, invite.from]);
  useEffect(() => {
    if (reduce) return;
    const a = Animated.spring(drop, { toValue: 1, friction: 7, tension: 70, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [drop, reduce]);
  const path = `/v1/friends/invitations/${invite.invitationId}`;
  const join = async () => {
    setBusy(true);
    try {
      const r = await api<{ roomCode?: string }>(`${path}/accept`, { method: 'POST', body: {} });
      answer(invite);
      router.push(`/r/${r.roomCode ?? invite.roomCode}`);
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };
  const skip = () => {
    answer(invite);
    void api(`${path}/decline`, { method: 'POST', body: {} }).catch(() => undefined);
  };
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        s.place,
        { top: insets.top + 34 },
        { transform: [{ translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [-260, 0] }) }] },
      ]}
    >
      <CutPanel gold cut={20} lip={6} style={s.card}>
        <View style={s.head}>
          <View style={s.words}>
            <Text style={s.from} numberOfLines={1} adjustsFontSizeToFit>
              {invite.from}
            </Text>
            <Text style={s.call}>邀你進房，玩{game}</Text>
          </View>
        </View>
        {err ? (
          <Text accessibilityLiveRegion="polite" style={s.err}>
            {err}
          </Text>
        ) : null}
        <View style={s.keys}>
          <Button
            label={err ? '知道了' : '先不要'}
            kind="secondary"
            compact
            onPress={skip}
            disabled={busy}
            style={{ flex: 1 }}
          />
          {err ? null : (
            <Button label="馬上加入" compact onPress={() => void join()} busy={busy} style={{ flex: 1.6 }} />
          )}
        </View>
      </CutPanel>
      <View style={s.corgi} pointerEvents="none">
        <CorgiArt pose="tutorialWelcome" size={112} />
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  place: { position: 'absolute', left: 10, right: 10, maxWidth: 460, alignSelf: 'center', zIndex: 20 },
  card: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12, gap: 12 },
  head: { flexDirection: 'row', minHeight: 62, alignItems: 'center' },
  /** beside the corgi, who stands on the card and looks out over its edge */
  words: { flex: 1, minWidth: 0, marginLeft: 112, gap: 2 },
  corgi: { position: 'absolute', left: 6, top: -32 },
  from: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 23, lineHeight: 31 },
  call: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 18, lineHeight: 26 },
  err: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 23 },
  keys: { flexDirection: 'row', gap: 10 },
});
