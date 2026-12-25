/** 編輯個人資料 (NEW-UI-03, V7 §9/§10): the pencil opens the rename sheet; the wardrobe changes the look. */
import { CutPanel } from '../src/components/block';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SectionTitle } from '../src/components/campus';
import { MenuGroup, MenuRow } from '../src/components/game';
import { Icon } from '../src/components/icons';
import { RenameSheet } from '../src/components/RenameSheet';
import { Screen } from '../src/components/ui';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../src/theme';

export default function ProfileEdit() {
  const styles = useStyles();
  const router = useRouter();
  const { me } = useSession();
  // V7 §9: the name is not an open field any more; the pencil opens the rename sheet, which shows the price
  const [renaming, setRenaming] = useState(false);

  return (
    <Screen>
      <SectionTitle>暱稱</SectionTitle>
      <CutPanel
        gold
        onPress={() => setRenaming(true)}
        label={`暱稱 ${me?.nickname ?? ''}，修改暱稱`}
        style={styles.row}
      >
        <Text style={styles.name} numberOfLines={1}>
          {me?.nickname ?? ''}
        </Text>
        <Icon name="pencil" size={30} color="#FFE27A" />
      </CutPanel>
      <Text style={styles.note}>
        暱稱會出現在對戰、好友房和排行榜（排行榜可以在設定改用匿名代號）。點鉛筆就能修改。
      </Text>
      {me?.publicAlias ? <Text style={styles.note}>公開代號 {me.publicAlias} 不能修改。</Text> : null}

      <SectionTitle>造型</SectionTitle>
      <MenuGroup>
        <MenuRow first label="衣櫃" value="試穿和更換造型" onPress={() => router.push('/wardrobe')} />
        <MenuRow label="造型館" value="買新造型" onPress={() => router.push('/shop')} />
      </MenuGroup>
      <RenameSheet visible={renaming} onClose={() => setRenaming(false)} />
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    name: { flex: 1, fontFamily: DISPLAY_FONT, fontSize: 28, lineHeight: 38, color: '#FFFFFF' },
    note: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.5 },
  }),
);
