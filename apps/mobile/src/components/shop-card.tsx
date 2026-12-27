/**
 * One item on a shop shelf: a cut-corner plate in the colour of its rarity with the item standing out over its top
 * edge, its name and its price. The plates are pictures (assets/block/item-*.webp), so a long shelf scrolls without
 * drawing a single gradient.
 */
import { Image } from 'expo-image';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { isArtType, type CosmeticArt, type EquipmentArt } from '../lib/cosmetics.logic';
import type { SetItem, Shop } from '../lib/shop-catalog-query';
import { acquisitionText, type PriceState } from '../lib/shop-sections.logic';
import { tapFeedback } from '../lib/tap';
import { useSession } from '../state/session';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT } from '../theme';
import { LeanTag } from './block';
import { CosmeticAvatar, CosmeticImage, PlateFill } from './cosmetics';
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

/** What a set puts on a player, in the shape the game keeps an outfit in; the first of a kind is the one worn. */
function setOutfit(contents: readonly SetItem[], cdn?: string): EquipmentArt {
  const outfit: Record<string, unknown> = { cdn };
  for (const i of contents)
    if (i.assetId && !outfit[i.type])
      outfit[i.type] = { itemId: i.itemId, assetId: i.assetId, name: i.name, art: i.art };
  return outfit as EquipmentArt;
}

/**
 * A theme (nothing in it is worn on a plate): its battle scene with the VS banner across it, as in a match, and the
 * win picture standing out over the top edge.
 */
function ThemeArt({ contents, cdn, size }: { contents: readonly SetItem[]; cdn?: string; size: number }) {
  const of = (type: string) => contents.find((i) => i.type === type);
  const picture = (i: SetItem | undefined, fit: 'cover' | 'contain') =>
    i && isArtType(i.type) ? (
      <CosmeticImage type={i.type} assetId={i.assetId} art={i.art} cdn={cdn} fit={fit} missing={null} />
    ) : null;
  const win = Math.round(size * 0.74);
  return (
    <View style={{ width: Math.round(size * 1.36), height: size, justifyContent: 'flex-end' }}>
      <View style={[s.theme, { height: Math.round(size * 0.86) }]}>
        {picture(of('battle_background') ?? of('profile_background'), 'cover')}
        <View style={s.themeBanner}>{picture(of('vs_banner'), 'cover')}</View>
      </View>
      <View style={[s.themeWin, { width: win, height: win }]}>
        {picture(of('victory_animation') ?? of('answer_effect'), 'contain')}
      </View>
    </View>
  );
}

const WORN_ON_PLATE = ['avatar', 'frame', 'nameplate'];

/**
 * A set as the game shows it: a player's plate with the face in its frame at the left end and the name beside it. What
 * is not worn on the plate (stickers, a second face) stands on its upper edge at the right.
 */
function SetArt({ contents, cdn, size }: { contents: readonly SetItem[]; cdn?: string; size: number }) {
  const nickname = useSession((x) => x.me?.nickname) ?? '玩家';
  if (contents.length && !contents.some((i) => WORN_ON_PLATE.includes(i.type)))
    return <ThemeArt contents={contents} cdn={cdn} size={size} />;
  const outfit = setOutfit(contents, cdn);
  const worn = new Set(WORN_ON_PLATE.map((t) => contents.find((i) => i.type === t)?.itemId));
  const beside = contents.filter((i) => !worn.has(i.itemId) && i.type !== 'title').slice(0, 2);
  const plate = Math.round(size * 0.46);
  const face = Math.round(size * 0.6);
  const extra = Math.round(size * 0.44);
  return (
    <View style={{ width: Math.round(size * 1.36), height: size, justifyContent: 'flex-end' }}>
      <View style={[s.setBeside, { bottom: plate + 1 }]}>
        {beside.map((i) => (
          <View
            key={i.itemId}
            style={[s.setExtra, { width: extra, height: extra, borderRadius: i.type === 'avatar' ? extra / 2 : 6 }]}
          >
            {isArtType(i.type) ? (
              <CosmeticImage type={i.type} assetId={i.assetId} art={i.art} cdn={cdn} fit="cover" />
            ) : null}
          </View>
        ))}
      </View>
      <View style={[s.setPlate, { height: plate }]}>
        <View style={s.setScene}>
          <PlateFill outfit={outfit} height={plate} shade={0.08} />
        </View>
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[s.setPlayer, { marginLeft: face + 6, fontSize: Math.round(size * 0.13) }]}
        >
          {nickname}
        </Text>
      </View>
      <View style={{ position: 'absolute', left: 1, bottom: Math.round((plate - face) / 2) + 6 }}>
        <CosmeticAvatar
          outfit={outfit}
          size={face}
          use="list"
          fallback={
            <Image
              source={AVATAR_DEFAULT}
              style={{ width: '100%', height: '100%' }}
              contentFit="cover"
              accessible={false}
            />
          }
        />
      </View>
    </View>
  );
}

/** What the buyer gets, piece by piece, before paying for a set. */
export function SetContents({ contents, cdn }: { contents: readonly SetItem[]; cdn?: string }) {
  // the key to buy stays on the page of a small phone
  const low = useWindowDimensions().height < 700;
  return (
    <View style={{ gap: 8 }}>
      {/* on the player first, the way everybody will see it, then what it is made of */}
      <View style={{ alignItems: 'center' }}>
        <SetArt contents={contents} cdn={cdn} size={low ? 104 : 150} />
      </View>
      <View style={s.set}>
        {contents.map((i) => (
          <View
            key={i.itemId}
            style={s.setItem}
            accessible
            accessibilityLabel={`${ITEM_TYPE[i.type] ?? '造型'}，${i.name}`}
          >
            <View style={s.setArt}>
              <ItemArt item={i} cdn={cdn} size={68} />
            </View>
            <Text style={s.setName} numberOfLines={2}>
              {i.name}
            </Text>
            <Text style={s.setKind}>
              {ITEM_TYPE[i.type] ?? '造型'}
              {i.owned ? '（已擁有）' : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** The item's list picture in the shape it is worn in: round, wide or free-standing. */
export function ItemArt({
  item,
  art,
  cdn,
  size,
}: {
  item: { type: string; assetId?: string; name: string; art?: CosmeticArt; contents?: readonly SetItem[] };
  art?: CosmeticArt;
  cdn?: string;
  /** height of the free-standing picture; the others follow from it */
  size: number;
}) {
  if (item.type === 'bundle') return <SetArt contents={item.contents ?? []} cdn={cdn} size={size} />;
  const picture = isArtType(item.type) ? (
    <CosmeticImage
      type={item.type}
      assetId={item.assetId}
      art={art ?? item.art}
      cdn={cdn}
      fit={/avatar|background|banner|emote|nameplate/.test(item.type) ? 'cover' : 'contain'}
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
  if (item.type === 'battle_background' || item.type === 'profile_background') {
    const h = Math.round(size * 1.1);
    // These are portrait backgrounds, not landscape illustrations. The list shows the entire portrait scene.
    return <View style={[s.wide, { width: Math.round((h * 9) / 16), height: h, marginBottom: 0 }]}>{picture}</View>;
  }
  if (/nameplate|banner|emote/.test(item.type))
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
      <Text
        style={[s.name, item.name.length > 6 && s.nameLong]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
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
  set: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', rowGap: 6 },
  setPlate: {
    justifyContent: 'center',
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#FFD04A',
    backgroundColor: '#1F43B4',
  },
  setScene: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: 4, overflow: 'hidden' },
  setPlayer: { marginRight: 5, color: '#FFFFFF', fontFamily: DISPLAY_FONT, ...shadow },
  setBeside: { position: 'absolute', right: 4, flexDirection: 'row', gap: 4 },
  setExtra: { overflow: 'hidden', borderWidth: 2, borderColor: '#FFD04A', backgroundColor: '#0B1B5E' },
  theme: {
    borderRadius: 6,
    borderWidth: 3,
    borderColor: '#FFD04A',
    overflow: 'hidden',
    backgroundColor: '#0B1B5E',
  },
  themeBanner: {
    position: 'absolute',
    left: '-6%',
    right: '-6%',
    bottom: '12%',
    height: '42%',
    borderTopWidth: 2,
    borderBottomWidth: 2,
    borderColor: '#FFD04A',
    overflow: 'hidden',
    transform: [{ rotate: '-7deg' }],
  },
  themeWin: { position: 'absolute', top: 0, alignSelf: 'center' },
  setItem: { width: '50%', paddingHorizontal: 6, alignItems: 'center' },
  setArt: { width: '100%', height: 70, alignItems: 'center', justifyContent: 'center' },
  setName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22, textAlign: 'center' },
  setKind: { color: '#C9D8FF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 19, textAlign: 'center' },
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
  nameLong: { fontSize: 16, paddingHorizontal: 8 },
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
