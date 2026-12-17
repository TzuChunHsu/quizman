/** 編輯個人資料 (NEW-UI-03, V7 §9/§10): the pencil opens the rename sheet; the wardrobe changes the look. */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SectionTitle } from '../src/components/campus';
import { MenuGroup, MenuRow } from '../src/components/game';
import { Icon } from '../src/components/icons';
import { RenameSheet } from '../src/components/RenameSheet';
import { Screen } from '../src/components/ui';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space, usePalette } from '../src/theme';

export default function ProfileEdit() {
  const styles = useStyles();
  const router = useRouter();
  const palette = usePalette();
  const { me } = useSession();
  // V7 §9: the name is not an open field any more; the pencil opens the rename sheet, which shows the price
  const [renaming, setRenaming] = useState(false);

  return (
    <Screen>
      <SectionTitle>暱稱</SectionTitle>
      <Pressable
        style={styles.tag}
        onPress={() => setRenaming(true)}
        accessibilityRole="button"
        accessibilityLabel={`暱稱 ${me?.nickname ?? ''}，修改暱稱`}
      >
        <Text style={styles.tagLabel}>名牌</Text>
        <View style={styles.row}>
          <Text style={styles.name} numberOfLines={1}>
            {me?.nickname ?? ''}
          </Text>
          <View style={styles.pencil}>
            <Icon name="pencil" size={18} color={palette.white} />
          </View>
        </View>
      </Pressable>
      <Text style={styles.note}>
        暱稱會出現在對戰、好友房和排行榜（排行榜可以在設定改用匿名代號）。點鉛筆修改。
      </Text>
      {me?.publicAlias ? <Text style={styles.note}>公開代號 {me.publicAlias} 不能修改。</Text> : null}

      <SectionTitle>造型</SectionTitle>
      <MenuGroup>
        <MenuRow
          first
          icon="store"
          label="衣櫃"
          value="試穿和更換造型"
          onPress={() => router.push('/wardrobe')}
        />
        <MenuRow icon="store" label="造型館" value="買新造型" onPress={() => router.push('/shop')} />
      </MenuGroup>
      <RenameSheet visible={renaming} onClose={() => setRenaming(false)} />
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
    row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, minHeight: 56, gap: space.sm },
    name: { flex: 1, fontFamily: DISPLAY_FONT, fontSize: font.title, color: palette.ink },
    pencil: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: palette.navyFill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    note: { color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.5 },
  }),
);
