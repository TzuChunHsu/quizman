/** 音樂授權: the attribution the soundtrack's CC BY 4.0 licence requires (docs/ASSET_RIGHTS.md MU-01). */
import { Linking, StyleSheet, Text, View } from 'react-native';
import { SectionTitle } from '../src/components/campus';
import { MenuGroup, MenuRow } from '../src/components/game';
import { Body, Screen } from '../src/components/ui';
import { MUSIC_AUTHOR, MUSIC_CREDITS, MUSIC_LICENSE, MUSIC_SOURCE_URL } from '../src/lib/music-credits.logic';
import { font, lip, makeThemedStyles, radius, space } from '../src/theme';

export default function MusicCreditsScreen() {
  const styles = useStyles();
  return (
    <Screen>
      <SectionTitle>遊戲配樂</SectionTitle>
      <View style={styles.panel}>
        {MUSIC_CREDITS.map((track) => (
          <View key={track.id} accessible>
            <Text style={styles.title}>“{track.title}”</Text>
            <Text style={styles.scene}>
              {track.scene}｜{MUSIC_AUTHOR}
            </Text>
          </View>
        ))}
        <Body muted small>
          Licensed under {MUSIC_LICENSE.label}。配樂經過剪輯、循環與音量調整。
        </Body>
      </View>
      <MenuGroup>
        <MenuRow first label="查看授權條款" onPress={() => void Linking.openURL(MUSIC_LICENSE.url)} />
        <MenuRow label="前往作者網站" onPress={() => void Linking.openURL(MUSIC_SOURCE_URL)} />
      </MenuGroup>
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    panel: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.md,
    },
    title: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    scene: { color: palette.inkSoft, fontSize: font.small },
  }),
);
