import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { cosmeticUrl, FRAME_OPENING, type ArtType, type EquipmentArt } from '../lib/cosmetics.logic';
import { cosmeticCdnRoot } from '../lib/cosmetics';

export function CosmeticImage({ type, assetId, full = false }: { type: ArtType; assetId?: string; full?: boolean }) {
  const uri = cosmeticUrl(cosmeticCdnRoot, type, assetId, full);
  if (!uri) return null;
  return (
    <Image
      source={{ uri, cacheKey: uri }}
      style={StyleSheet.absoluteFill}
      recyclingKey={uri}
      cachePolicy="memory-disk"
      contentFit={full && type === 'nameplate' ? 'cover' : 'contain'}
      contentPosition={full && type === 'nameplate' ? 'left center' : 'center'}
      transition={0}
    />
  );
}

export function CosmeticAvatar({
  outfit,
  size,
  fallback,
}: {
  outfit?: EquipmentArt;
  size: number;
  fallback: ReactNode;
}) {
  const frame = outfit?.frame?.assetId;
  const avatar = outfit?.avatar?.assetId;
  const framed = !!cosmeticUrl(cosmeticCdnRoot, 'frame', frame);
  const opening = framed ? FRAME_OPENING * size : size;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: opening,
          height: opening,
          borderRadius: opening / 2,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {fallback}
        <CosmeticImage type="avatar" assetId={avatar} />
      </View>
      <CosmeticImage type="frame" assetId={frame} />
    </View>
  );
}

export function CosmeticNameplate({
  assetId,
  name,
  title,
  compact,
}: {
  assetId?: string;
  name: string;
  title?: string;
  compact?: boolean;
}) {
  if (!cosmeticUrl(cosmeticCdnRoot, 'nameplate', assetId)) return null;
  const height = compact ? 17 : 53;
  return (
    <View
      style={{
        width: '100%',
        height,
        paddingHorizontal: compact ? 4 : 10,
        borderRadius: compact ? 4 : 8,
        overflow: 'hidden',
        justifyContent: 'center',
        backgroundColor: '#192337',
      }}
    >
      <CosmeticImage type="nameplate" assetId={assetId} full={!compact} />
      <Text style={{ color: '#F8FAFC', fontSize: compact ? 10 : 15, fontWeight: '800' }} numberOfLines={1}>
        {name}
      </Text>
      {!compact && title ? (
        <Text style={{ color: '#F8FAFC', fontSize: 10 }} numberOfLines={1}>
          {title}
        </Text>
      ) : null}
    </View>
  );
}
