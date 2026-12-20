import { Image } from 'expo-image';
import { View, Text } from 'react-native';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { VS_STAGE } from '../lib/battle-art';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { SceneBackdrop } from './cosmetic-scenes';
import { CosmeticAvatar } from './cosmetics';
import { Pop } from './play-feedback';

export function BannerPreview({
  uri,
  outfit,
  name,
}: {
  uri: string | null | undefined;
  outfit: EquipmentArt | undefined;
  name: string;
}) {
  const label = { color: 'white', fontWeight: '800' as const, textShadowColor: '#081828', textShadowRadius: 3 };
  return (
    <View style={{ width: '100%', aspectRatio: 2.5, borderRadius: 14, overflow: 'hidden', backgroundColor: '#11233E' }}>
      <SceneBackdrop uri={uri ?? VS_STAGE} scrim={0.12} />
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {[true, false].map((mine) => (
          <View key={String(mine)} style={{ width: '35%', alignItems: 'center' }}>
            <Pop event={uri ?? 'default'}>
              <CosmeticAvatar
                size={54}
                outfit={mine ? outfit : undefined}
                fallback={
                  <Image
                    source={mine ? AVATAR_DEFAULT : require('../../assets/feedback/onboarding_corgi_buzzer.webp')}
                    style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: '#FFF1D9' }}
                  />
                }
              />
            </Pop>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[label, { position: 'absolute', top: '100%' }]}>
              {mine ? name : '柯基隊長'}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
