/** Invite deep link: https://<invite-domain>/r/<CODE>?t=<inviteToken> → join the room after sign-in. */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { ErrorView } from '../../src/components/campus';
import { LoadingScene } from '../../src/components/loading-scene';
import { Button, Screen } from '../../src/components/ui';
import { api, errorText } from '../../src/lib/api';
import { useMatchTicket } from '../../src/state/match';

export default function InviteJoin() {
  const { code, t } = useLocalSearchParams<{ code: string; t?: string }>();
  const router = useRouter();
  const setTicket = useMatchTicket((s) => s.set);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!code || !/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
      setErr('邀請連結無效');
      return;
    }
    api<{ roomId: string; ws: { url: string; ticket: string } }>('/v1/rooms/join', {
      method: 'POST',
      body: { code, ...(t ? { inviteToken: t } : {}) },
    })
      .then((r) => {
        setTicket({ kind: 'ROOM', roomId: r.roomId, url: r.ws.url, ticket: r.ws.ticket });
        router.replace(`/match/${r.roomId}`);
      })
      .catch((e) => setErr(errorText(e)));
  }, [code, t, router, setTicket]);
  if (!err)
    return (
      <View style={{ flex: 1 }}>
        <LoadingScene
          title={`正在進入 ${code ?? ''} 房間…`}
          onCancel={() => router.replace('/room')}
          cancelLabel="改用房號加入"
        />
      </View>
    );
  return (
    <Screen>
      {err ? (
        <>
          <ErrorView text={err} />
          <Button label="改用房號加入" kind="secondary" icon="door" onPress={() => router.replace('/room')} />
        </>
      ) : null}
    </Screen>
  );
}
