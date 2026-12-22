import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { VS_STAGE } from '../lib/battle-art';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { SceneBackdrop } from './cosmetic-scenes';
import { CosmeticAvatar, CosmeticNameplate, CosmeticTitleIcon, hasNameplate } from './cosmetics';
import { Pop } from './play-feedback';
import { DISPLAY_FONT, font, space } from '../theme';

const opponent = '柯基隊長';
const opponentAvatar = require('../../assets/feedback/onboarding_corgi_buzzer.webp');

export function BannerPreview({
  uri,
  outfit,
  name,
  opponentSource,
}: {
  uri: string | null | undefined;
  outfit: EquipmentArt | undefined;
  name: string;
  opponentSource?: number;
}) {
  return (
    <View style={styles.panel}>
      <View style={styles.stage} accessible accessibilityLabel={`${name} 對 ${opponent}`}>
        <SceneBackdrop uri={uri ?? VS_STAGE} scrim={0.12} />
        <View style={styles.faces}>
          {[true, false].map((mine) => (
            <Pop style={styles.avatar} key={String(mine)} event={uri ?? 'default'} delay={mine ? 0 : 50}>
              <CosmeticAvatar
                size={56}
                outfit={mine ? outfit : undefined}
                fallback={
                  <Image
                    source={mine ? AVATAR_DEFAULT : (opponentSource ?? opponentAvatar)}
                    style={[styles.fallback, !mine && opponentSource !== undefined && styles.rivalFallback]}
                    contentFit={!mine && opponentSource !== undefined ? 'contain' : 'cover'}
                    accessible={false}
                  />
                }
              />
            </Pop>
          ))}
        </View>
      </View>
      <View style={styles.identityRow}>
        <View style={styles.player}>
          {hasNameplate(outfit?.nameplate?.art, outfit?.cdn, outfit?.nameplate?.assetId) ? (
            <CosmeticNameplate
              assetId={outfit?.nameplate?.assetId}
              art={outfit?.nameplate?.art}
              cdn={outfit?.cdn}
              name={name}
              title={outfit?.title?.name}
              titleIcon={<CosmeticTitleIcon slot={outfit?.title} cdn={outfit?.cdn} size={12} />}
            />
          ) : (
            <View style={styles.identity}>
              <Text numberOfLines={1} style={styles.name}>
                {name}
              </Text>
              {outfit?.title?.name ? (
                <View style={styles.titleRow}>
                  <CosmeticTitleIcon slot={outfit.title} cdn={outfit.cdn} size={12} />
                  <Text numberOfLines={1} style={styles.caption}>
                    {outfit.title.name}
                  </Text>
                </View>
              ) : null}
            </View>
          )}
        </View>
        <Text style={styles.versus}>VS</Text>
        <View style={[styles.player, styles.opponent]}>
          <Text numberOfLines={1} style={styles.name}>
            {opponent}
          </Text>
          <Text numberOfLines={1} style={styles.caption}>
            預覽對手
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { width: '100%', borderRadius: 14, overflow: 'hidden', backgroundColor: '#11233E' },
  stage: { width: '100%', aspectRatio: 2.5, overflow: 'hidden' },
  faces: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  avatar: { width: '36%', alignItems: 'center' },
  fallback: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#FFF1D9' },
  rivalFallback: { backgroundColor: '#172945' },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, padding: space.sm },
  player: { flex: 1, minWidth: 0, justifyContent: 'center', minHeight: 48 },
  identity: { paddingHorizontal: space.xs, gap: 2 },
  opponent: { alignItems: 'flex-end', paddingHorizontal: space.xs, gap: 2 },
  versus: { color: '#FFD28A', fontFamily: DISPLAY_FONT, fontSize: font.body },
  name: { color: '#FFF7EC', fontWeight: '800', fontSize: font.body },
  caption: { flexShrink: 1, color: '#E3D2B5', fontSize: font.small },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
