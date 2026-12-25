/**
 * One item on a shop shelf: a cut-corner plate in the colour of its rarity with the item standing out over its top
 * edge, its name and its price. The plates are pictures (assets/block/item-*.webp), so a long shelf scrolls without
 * drawing a single gradient.
 */
import { Image } from 'expo-image';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { isArtType, type CosmeticArt } from '../lib/cosmetics.logic';
import type { Shop } from '../lib/shop-catalog-query';
import { acquisitionText, type PriceState } from '../lib/shop-sections.logic';
import { tapFeedback } from '../lib/tap';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT } from '../theme';
import { LeanTag } from './block';
import { CosmeticImage } from './cosmetics';
import { ResourceIcon } from './icons';
import { TitlePlate } from './title-plate';

/** Cosmetic slots (DB item_type) → zh-TW label. */
export const ITEM_TYPE: Readonly<Record<string, string>> = {
  avatar: '頭像',
  frame: '頭像框',
  nameplate: '名牌',
  tug_pet: '拔河動物',
  emote_pack: '表情包',
  title: '稱號',
  profile_background: '玩家頁背景',
  battle_background: '對戰背景',
  vs_banner: 'VS 橫幅',
  answer_effect: '答題特效',
  victory_animation: '勝利動畫',
  bundle: '組合包',
};
export const ITEM_RARITY: Readonly<Record<string, string>> = {
  common: '一般',
  rare: '稀有',
  epic: '史詩',
  legendary: '傳說',
  limited: '限定',
};
const PLATE: Readonly<Record<string, number>> = {
  common: require('../../assets/block/item-common.webp') as number,
  rare: require('../../assets/block/item-rare.webp') as number,
  epic: require('../../assets/block/item-epic.webp') as number,
  legendary: require('../../assets/block/item-legendary.webp') as number,
};
export const rarityPlate = (rarity: string) => PLATE[rarity.toLowerCase()] ?? PLATE.common!;

/** The item's list picture in the shape it is worn in: round, wide or free-standing. */
export function ItemArt({
  item,
  art,
  cdn,
  size,
}: {
  item: { type: string; assetId?: string; name: string; art?: CosmeticArt };
  art?: CosmeticArt;
  cdn?: string;
  /** height of the free-standing picture; the others follow from it */
  size: number;
}) {
  const picture = isArtType(item.type) ? (
    <CosmeticImage
      type={item.type}
      assetId={item.assetId}
      art={art ?? item.art}
      cdn={cdn}
      fit={/avatar|background|banner|emote/.test(item.type) ? 'cover' : 'contain'}
      missing={item.type === 'frame' ? undefined : <Text style={s.missing}>{item.name}</Text>}
    />
  ) : (
    <Text style={s.missing}>{item.name}</Text>
  );
  if (item.type === 'title') return <TitlePlate assetId={item.assetId} name={item.name} height={28} />;
  if (item.type === 'avatar') {
    const d = Math.round(size * 0.9);
    return (
      <View style={[s.round, { width: d, height: d, borderRadius: d / 2 }]}>
        <View style={{ flex: 1, borderRadius: d / 2, overflow: 'hidden' }}>{picture}</View>
      </View>
    );
  }
  if (item.type === 'frame')
    // a frame is empty in the middle: it is sold around a face
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Image
          source={AVATAR_DEFAULT}
          style={{ width: size * 0.66, height: size * 0.66, borderRadius: size }}
          contentFit="cover"
          accessible={false}
        />
        {picture}
      </View>
    );
  if (/nameplate|background|banner|emote/.test(item.type))
    return (
      <View style={[s.wide, { height: Math.round(size * (/profile_background|emote/.test(item.type) ? 0.95 : 0.74)) }]}>
        {picture}
      </View>
    );
  return <View style={{ width: size * 1.1, height: size }}>{picture}</View>;
}

export const ShopCard = memo(function ShopCard({
  item,
  art,
  cdn,
  state,
  onOpen,
}: {
  item: Shop['items'][number];
  art?: CosmeticArt;
  cdn?: string;
  state: PriceState;
  onOpen: (itemId: string) => void;
}) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const price =
    state.kind === 'price'
      ? `${state.price} ${names[state.currency]}`
      : state.kind === 'owned'
        ? '已擁有'
        : acquisitionText(item.acquisition) || '非賣品';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.name}，${ITEM_TYPE[item.type] ?? ''}，${ITEM_RARITY[item.rarity.toLowerCase()] ?? ''}，${price}`}
      onPressIn={tapFeedback}
      onPress={() => onOpen(item.itemId)}
      style={({ pressed }) => [s.card, pressed && { transform: [{ translateY: 3 }], opacity: 0.94 }]}
    >
      <Image source={rarityPlate(item.rarity)} style={s.plate} contentFit="fill" transition={0} accessible={false} />
      <View style={s.art}>
        <ItemArt item={item} art={art} cdn={cdn} size={112} />
      </View>
      <Text style={s.name} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
        {item.name}
      </Text>
      <View style={s.price}>
        {state.kind === 'price' ? <ResourceIcon kind={state.currency} size={26} /> : null}
        <Text style={state.kind === 'price' ? s.amount : s.note} numberOfLines={1} adjustsFontSizeToFit>
          {state.kind === 'price' ? state.price.toLocaleString('zh-TW') : price}
        </Text>
        {state.kind === 'price' && state.originalPrice ? <Text style={s.was}>{state.originalPrice}</Text> : null}
      </View>
      {state.kind === 'price' && state.originalPrice ? (
        <LeanTag text={`-${state.pct}%`} tone="red" size={16} style={s.sale} />
      ) : null}
    </Pressable>
  );
});

/** height of a card and of the part of the item that stands out over the plate */
export const CARD_HEIGHT = 202;
const OVER = 24;
const shadow = {
  textShadowColor: 'rgba(8, 12, 40, 0.75)',
  textShadowRadius: 2,
  textShadowOffset: { width: 0, height: 1 },
} as const;

const s = StyleSheet.create({
  card: { flex: 1, maxWidth: '49%', height: CARD_HEIGHT },
  plate: { position: 'absolute', left: 0, right: 0, top: OVER, bottom: 0 },
  art: { height: 122, alignItems: 'center', justifyContent: 'flex-end' },
  round: { borderWidth: 4, borderColor: '#FFD04A', backgroundColor: '#FFFFFF' },
  wide: {
    width: '86%',
    marginBottom: 6,
    borderRadius: 6,
    borderWidth: 3,
    borderColor: '#FFD04A',
    overflow: 'hidden',
    backgroundColor: '#0B1B5E',
  },
  missing: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 18, textAlign: 'center' },
  name: {
    marginTop: 4,
    paddingHorizontal: 14,
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 18,
    lineHeight: 25,
    textAlign: 'center',
    ...shadow,
  },
  price: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 14,
  },
  amount: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 22,
    lineHeight: 29,
    fontVariant: ['tabular-nums'],
    ...shadow,
  },
  note: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22, ...shadow },
  was: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15, textDecorationLine: 'line-through', opacity: 0.85 },
  sale: { position: 'absolute', right: 2, top: OVER + 8 },
});
