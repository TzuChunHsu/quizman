/** 編輯個人資料 (NEW-UI-03): nickname for now; avatar, frame and title are equipped from the shop collection. */
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { SectionTitle } from '../src/components/campus';
import { MenuGroup, MenuRow } from '../src/components/game';
import { Banner, Button, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import type { Me } from '../src/lib/types';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space } from '../src/theme';

const MAX = 16;

export default function ProfileEdit() {
  const styles = useStyles();
  const qc = useQueryClient();
  const router = useRouter();
  const { me, setMe } = useSession();
  const [nick, setNick] = useState(me?.nickname ?? '');
  const [touched, setTouched] = useState(false);
  // the profile can arrive after this screen opens (deep link, reload): fill the field until the player types
  useEffect(() => {
    if (!touched && me?.nickname) setNick(me.nickname);
  }, [me?.nickname, touched]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const changed = nick.trim().length > 0 && nick !== me?.nickname;

  const save = async () => {
    setBusy(true);
    try {
      await api('/v1/me/nickname', { method: 'POST', body: { nickname: nick } });
      setMe(await api<Me>('/v1/me'));
      await qc.invalidateQueries({ queryKey: ['me'] });
      setMsg({ kind: 'success', text: '暱稱已更新。' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      footer={<Button label="更新暱稱" icon="check" busy={busy} disabled={!changed} onPress={() => void save()} />}
    >
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      <SectionTitle>暱稱</SectionTitle>
      <View style={styles.tag}>
        <Text style={styles.tagLabel}>名牌</Text>
        <TextInput
          value={nick}
          onChangeText={(t) => (setTouched(true), setNick(t))}
          maxLength={MAX}
          accessibilityLabel="暱稱"
          autoCorrect={false}
          style={styles.input}
        />
        <Text style={styles.counter}>
          {nick.length} / {MAX}
        </Text>
      </View>
      <Text style={styles.note}>
        {me?.nicknameFreeChange ? '第一次修改免費。' : ''}
        暱稱會出現在對戰、好友房和排行榜（排行榜可以在設定改用匿名代號）。
      </Text>
      {me?.publicAlias ? <Text style={styles.note}>公開代號 {me.publicAlias} 不能修改。</Text> : null}

      <SectionTitle>造型</SectionTitle>
      <MenuGroup>
        <MenuRow
          first
          icon="store"
          label="頭像、頭像框與稱號"
          value="到造型館裝備"
          onPress={() => router.push('/shop')}
        />
      </MenuGroup>
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    tag: {
      backgroundColor: palette.plaster,
      borderRadius: radius.md,
      borderWidth: 2,
      borderColor: palette.navy,
      borderBottomWidth: 2 + lip.sm,
      overflow: 'hidden',
    },
    tagLabel: {
      backgroundColor: palette.navyFill,
      color: palette.white,
      fontSize: font.caption,
      fontWeight: '800',
      letterSpacing: 4,
      paddingHorizontal: space.md,
      paddingVertical: 4,
    },
    input: {
      fontFamily: DISPLAY_FONT,
      fontSize: font.title,
      color: palette.ink,
      paddingHorizontal: space.md,
      paddingTop: space.sm,
      minHeight: 56,
    },
    counter: {
      alignSelf: 'flex-end',
      color: palette.inkSoft,
      fontSize: font.caption,
      paddingHorizontal: space.md,
      paddingBottom: space.xs,
    },
    note: { color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.5 },
  }),
);
