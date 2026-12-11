/** 編輯個人資料 (NEW-UI-03): nickname for now; avatar, frame and title are equipped from the shop collection. */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { TextInput } from 'react-native';
import { Banner, Body, Button, Card, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import type { Me } from '../src/lib/types';
import { useSession } from '../src/state/session';
import { colors } from '../src/theme';

export default function ProfileEdit() {
  const qc = useQueryClient();
  const { me, setMe } = useSession();
  const [nick, setNick] = useState(me?.nickname ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      <Card>
        <Body>暱稱{me?.nicknameFreeChange ? '（首次免費修改）' : ''}</Body>
        <TextInput
          value={nick}
          onChangeText={setNick}
          maxLength={16}
          accessibilityLabel="暱稱"
          style={{ borderWidth: 1, borderColor: colors.rule, borderRadius: 8, padding: 10, fontSize: 16 }}
        />
        <Button
          label="更新暱稱"
          busy={busy}
          disabled={nick.trim().length === 0 || nick === me?.nickname}
          onPress={async () => {
            setBusy(true);
            try {
              await api('/v1/me/nickname', { method: 'POST', body: { nickname: nick } });
              setMe(await api<Me>('/v1/me'));
              await qc.invalidateQueries({ queryKey: ['me'] });
              setMsg({ kind: 'success', text: '已更新' });
            } catch (e) {
              setMsg({ kind: 'error', text: errorText(e) });
            } finally {
              setBusy(false);
            }
          }}
        />
        <Body muted>頭像、邊框與稱號請到福利社的收藏裝備。</Body>
      </Card>
    </Screen>
  );
}
