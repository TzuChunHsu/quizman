import { Image } from 'expo-image';
import { View, Text } from 'react-native';
import { AVATAR_DEFAULT, CORGI_POSE } from '../lib/brand-art';
import { VS_STAGE } from '../lib/battle-art';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { DISPLAY_FONT } from '../theme';
import { SceneBackdrop } from './cosmetic-scenes';
import { CosmeticAvatar } from './cosmetics';
import { Pop } from './play-feedback';

/** The default opponent shown in every banner preview, so the banner reads as a real match-up. */
const RIVAL = { name: '柯基隊長', art: CORGI_POSE.classicReady };

/**
 * VS banner preview: the banner art behind the player's own current look (avatar and frame) on the left and a fixed
 * default opponent on the right, with name plates and the VS mark, the way the banner shows before a match.
 */
export function BannerPreview({
  uri,
  outfit,
  name,
}: {
  uri: string | null | undefined;
  outfit: EquipmentArt | undefined;
  name: string;
}) {
  const plate = {
    color: '#FFFFFF',
    fontWeight: '900' as const,
    fontSize: 13,
    backgroundColor: 'rgba(6,13,32,0.72)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden' as const,
    maxWidth: '100%' as const,
  };
  const ring = {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 3,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: 'rgba(255,241,217,0.92)',
  };
  return (
    <View style={{ width: '100%', aspectRatio: 2.2, borderRadius: 16, overflow: 'hidden', backgroundColor: '#11233E' }}>
      <SceneBackdrop uri={uri ?? VS_STAGE} scrim={0.12} />
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 14,
        }}
      >
        <View style={{ width: '36%', alignItems: 'center', gap: 6 }}>
          <Pop event={uri ?? 'default'}>
            <View style={[ring, { borderColor: '#4FA3FF' }]}>
              <CosmeticAvatar
                size={72}
                outfit={outfit}
                fallback={<Image source={AVATAR_DEFAULT} style={{ width: 70, height: 70 }} contentFit="cover" />}
              />
            </View>
          </Pop>
          <Text numberOfLines={1} adjustsFontSizeToFit style={plate}>
            {name}
          </Text>
        </View>
        <Text
          style={{
            fontFamily: DISPLAY_FONT,
            fontSize: 30,
            color: '#F5C451',
            textShadowColor: '#3A1A00',
            textShadowRadius: 6,
            textShadowOffset: { width: 0, height: 2 },
          }}
          accessibilityLabel="對戰"
        >
          VS
        </Text>
        <View style={{ width: '36%', alignItems: 'center', gap: 6 }}>
          <Pop event={uri ?? 'default'}>
            <View style={[ring, { borderColor: '#FF6B4A' }]}>
              <Image source={RIVAL.art} style={{ width: 70, height: 70 }} contentFit="contain" accessible={false} />
            </View>
          </Pop>
          <Text numberOfLines={1} adjustsFontSizeToFit style={plate}>
            {RIVAL.name}
          </Text>
        </View>
      </View>
    </View>
  );
}
