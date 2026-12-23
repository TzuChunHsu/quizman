/**
 * A tug-of-war animal at ease (Owner 2026-12-23): in the shop and the wardrobe it stands on the stage without a rope.
 * Its still picture is used; the strip of poses holding the rope belongs to the match (tug-of-war.tsx).
 */
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { PET_STILL_CORGI } from '../lib/tug-pets';
import { CosmeticImage } from './cosmetics';

const STAGE = require('../../assets/p0/shop-featured-stage.webp') as number;

export function petOutfit(
  item: { itemId: string; assetId?: string | null; name: string; art?: unknown },
  art: unknown,
  cdn?: string,
): EquipmentArt {
  return {
    cdn,
    ...(item.assetId && { tug_pet: { assetId: item.assetId, name: item.name, art: (art ?? item.art) as never } }),
  };
}

export function PetStill({ outfit, size }: { outfit?: EquipmentArt; size: number }) {
  const pet = outfit?.tug_pet;
  return (
    <View style={{ width: size, height: size }}>
      {pet ? (
        <CosmeticImage type="tug_pet" assetId={pet.assetId} art={pet.art} cdn={outfit?.cdn} />
      ) : (
        <Image source={PET_STILL_CORGI} style={StyleSheet.absoluteFill} contentFit="contain" accessible={false} />
      )}
    </View>
  );
}

export function PetStage({
  outfit,
  height,
  label,
  bare,
}: {
  outfit?: EquipmentArt;
  height: number;
  label?: string;
  /** the caller already drew a stage */
  bare?: boolean;
}) {
  return (
    <View
      style={[s.stage, { height }]}
      accessible
      accessibilityLabel={`${label ?? outfit?.tug_pet?.name ?? '柯基'}的樣子`}
    >
      {bare ? null : <Image source={STAGE} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />}
      <PetStill outfit={outfit} size={Math.round(height * 0.78)} />
    </View>
  );
}

const s = StyleSheet.create({
  stage: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
    borderRadius: 16,
    overflow: 'hidden',
    paddingBottom: 14,
  },
});
