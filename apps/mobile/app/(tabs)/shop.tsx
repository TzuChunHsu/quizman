/**
 * 造型館 (docs/UI_REBRAND_GUIDE.md §造型館): cosmetics only, never affects winning. Editorial layout: a clean header
 * with the wallet, currently redeemable rewards, 儲值與禮包, then the shelf by
 * category (頭像 / 頭像框 / 個人名牌 / 稱號 / 表情包 / 組合包 first). Item prices come from a server quote and are
 * confirmed before charging. Platform purchases live on the store page (app/store.tsx).
 *
 * Owner 2026-12-21: three small tabs (每日 / 每週 / 常駐, plus 限時 while an event runs) instead of stacked shelves.
 * Tapping a card opens it on the player's current look without changing what is equipped, with the price on the key;
 * after a purchase the player is offered to wear it straight away. The rotating tabs only choose which catalog items
 * to feature; prices, availability and ownership stay the catalog's.
 */
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CosmeticAvatar, CosmeticImage, CosmeticNameplate, hasNameplate } from '../../src/components/cosmetics';
import { BannerPreview } from '../../src/components/BannerPreview';
import { CostLine, Dialog, Segmented, Sheet, Tag } from '../../src/components/game';
import { ResourceIcon } from '../../src/components/icons';
import { LinkAccountButtons } from '../../src/components/LinkAccountButtons';
import { AdRewardButton } from '../../src/components/liveops';
import { Banner, TransientNotice, Body, Button, Screen } from '../../src/components/ui';
import { prefetchListArt, useCosmeticEquipment, useItemArt, usePrefetchSettings } from '../../src/lib/cosmetics';
import { isArtType, pickArt } from '../../src/lib/cosmetics.logic';
import { AVATAR_DEFAULT } from '../../src/lib/brand-art';
import { stageChrome as ink } from '../../src/lib/stage-chrome';
import { bundledArt } from '../../src/lib/cosmetics-bundled';
import { cue } from '../../src/lib/feedback';
import { tapFeedback } from '../../src/lib/tap';
import { endsInText, rotationShelves, type Rotation } from '../../src/lib/experience';
import { api, ApiError, errorText, newKey } from '../../src/lib/api';
import { PURCHASE_OUTCOME_UNKNOWN_TEXT, purchaseOutcomeUnknown } from '../../src/lib/errors.logic';
import { useLiveOps, usePendingAd } from '../../src/lib/liveops';
import { adButton, canPlayAd, placement } from '../../src/lib/liveops.logic';
import { rewardUnit } from '../../src/lib/rewarded';
import { applyShopPurchase, catalogPath, shopCatalogOptions, type Shop } from '../../src/lib/shop-catalog-query';
import { LINK_TO_BUY } from '../../src/lib/link-reminder.logic';
import { SceneBackdrop } from '../../src/components/cosmetic-scenes';
import { PlaySprite, Pop, useGameplayReduceMotion } from '../../src/components/play-feedback';
import { packStickers, previewUri, spriteOf, WHERE_SHOWN } from '../../src/lib/cosmetic-scenes.logic';
import {
  acquisitionText,
  artworkForPreview,
  catalogSections,
  currencyShelf,
  lowBalanceRoute,
  priceState,
  rotationShelfItems,
  shortfall,
} from '../../src/lib/shop-sections.logic';
import { Image } from 'expo-image';
import { petOutfit, PetStage } from '../../src/components/pet-stage';
import { TitlePlate } from '../../src/components/title-plate';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles, radius, space } from '../../src/theme';

/** Cosmetic slots (DB item_type) → zh-TW label. */
const TYPES: Record<string, { label: string }> = {
  avatar: { label: '頭像' },
  frame: { label: '頭像框' },
  nameplate: { label: '個人名牌' },
  profile_background: { label: '個人背景' },
  battle_background: { label: '對戰背景' },
  vs_banner: { label: 'VS 橫幅' },
  answer_effect: { label: '答題演出' },
  victory_animation: { label: '勝利動畫' },
  emote_pack: { label: '表情包' },
  title: { label: '稱號' },
  tug_pet: { label: '拔河動物' },
  bundle: { label: '組合包' },
};
/** The six 造型館 categories come first, in this order; other slots follow. */
const CATEGORY_ORDER = ['avatar', 'frame', 'nameplate', 'title', 'tug_pet', 'emote_pack', 'bundle'];
const byCategory = (a: string, b: string) => {
  const ia = CATEGORY_ORDER.indexOf(a);
  const ib = CATEGORY_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
};
const RARITY: Record<string, { label: string; tone: 'navy' | 'corgi' | 'green' | 'red' | 'gold' }> = {
  common: { label: '一般', tone: 'navy' },
  rare: { label: '稀有', tone: 'green' },
  epic: { label: '史詩', tone: 'red' },
  legendary: { label: '傳說', tone: 'gold' },
};

export default function ShopScreen() {
  const styles = useStyles();
  const disp = useDisplay((x) => x.display);
  const names = disp.resources.displayNames;
  const qc = useQueryClient();
  const router = useRouter();
  const liveops = useLiveOps();
  const pendingGems = usePendingAd('shopDailyGems');
  const pendingCoins = usePendingAd('shopFreeCoins');
  const ads = (
    [
      { which: 'shopDailyGems', pending: pendingGems.data, currency: 'gems' },
      { which: 'shopFreeCoins', pending: pendingCoins.data, currency: 'coins' },
    ] as const
  ).filter(({ which, pending }) => {
    if (pending) return true; // Preserve recovery even when the placement is now disabled.
    return (
      adButton(
        placement(liveops.data, which),
        { coins: names.coins, gems: names.gems, credits: names.play_credit },
        {
          canPlay: canPlayAd(liveops.data?.ads.provider ?? 'none', __DEV__, rewardUnit(which)),
          now: Date.now(),
        },
      ).kind !== 'off'
    );
  });
  const me = useSession((s) => s.me);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{
    quoteId: string;
    name: string;
    type: string;
    price: number;
    currency: 'coins' | 'gems';
    key: string;
    item: Shop['items'][number];
    /** the last confirm got no definite answer; confirming again reuses `key` */
    unsure?: boolean;
  } | null>(null);
  // the "wear it now?" offer after a purchase
  const [bought, setBought] = useState<Shop['items'][number] | null>(null);
  const params = useLocalSearchParams<{ item?: string; category?: string }>();
  const outfit = useCosmeticEquipment();
  const [previewId, setPreview] = useState<string | null>(null);
  const [replay, setReplay] = useState(0);
  const reduceMotion = useGameplayReduceMotion();
  const [busy, setBusy] = useState<string | null>(null);
  const [currencyFilter, setCurrencyFilter] = useState<'coins' | 'gems' | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [shelf, setShelf] = useState<'daily' | 'weekly' | 'permanent' | 'event'>('daily');
  useEffect(() => {
    if (params.category && Object.hasOwn(TYPES, params.category)) {
      setShelf('permanent');
      setType(params.category);
      router.setParams({ category: undefined });
    }
  }, [params.category, router]);
  const [needLink, setNeedLink] = useState(false);
  // Reuse only the next page, including a pending request, for the same player and cursor.
  const ahead = useRef<{ user: string; path: string; expires: number; request: Promise<Shop> } | null>(null);
  const catalogOptions = shopCatalogOptions(me?.userId, type, async (path, signal) => {
    const page = ahead.current;
    if (page && page.user === me?.userId && page.path === path && page.expires > Date.now()) {
      ahead.current = null;
      try {
        return await page.request;
      } catch {
        signal.throwIfAborted?.();
      }
    }
    return api<Shop>(path, { signal });
  });
  const catalogKey = catalogOptions.queryKey;
  const shop = useInfiniteQuery(catalogOptions);
  const firstPage = shop.data?.pages[0];
  // keep the row while another category loads, so it does not jump back to its start
  const [knownTypes, setKnownTypes] = useState<string[]>([]);
  const pageTypes = firstPage?.types;
  useEffect(() => {
    if (pageTypes?.length) setKnownTypes(pageTypes);
  }, [pageTypes]);
  const types = [...(pageTypes ?? knownTypes)].sort(byCategory);
  const items = shop.data?.pages.flatMap((page) => page.items) ?? [];
  const rotation = useQuery({
    queryKey: ['shop', 'rotation', me?.userId],
    queryFn: ({ signal }) => api<Rotation>('/v1/shop/rotation', { signal }),
    enabled: !!me?.userId,
    staleTime: 60_000,
  });
  const shelfItems = rotationShelfItems(items, rotation.data?.items, type);
  const selected = shelfItems.find((item) => item.itemId === previewId);
  const preview =
    selected && !selected.owned && rotation.data?.owned?.includes(selected.itemId)
      ? { ...selected, owned: true }
      : selected;
  const visible = currencyShelf(items, currencyFilter);
  const shelves = rotationShelves(rotation.data, [...currencyShelf(shelfItems, currencyFilter)]);
  const event = catalogSections(shelfItems).find((sec) => sec.key === 'event');
  const dailyShelf = shelves.find((x) => x.key === 'daily');
  const weeklyShelves = shelves.filter((x) => x.key !== 'daily');
  const weeklyEnds = weeklyShelves[0]?.endsAt ?? null;
  const shelfTabs = [
    { value: 'daily' as const, label: '每日' },
    { value: 'weekly' as const, label: '每週' },
    { value: 'permanent' as const, label: '常駐' },
    ...(event ? [{ value: 'event' as const, label: '限時' }] : []),
  ];
  const onShelf: readonly Shop['items'][number][] =
    shelf === 'daily'
      ? (dailyShelf?.items ?? [])
      : shelf === 'weekly'
        ? [...new Map(weeklyShelves.flatMap((x) => x.items).map((i) => [i.itemId, i])).values()]
        : shelf === 'event'
          ? (event?.items ?? [])
          : visible.filter(
              (i) => i.shopSection !== 'EVENT' && (i.shopSection !== 'ROTATION' || !rotation.data?.enabled || i.owned),
            );

  const cdn = shop.data?.pages.find((p) => p.cdn)?.cdn;
  // tapped item: its detail and equipped pictures (ASSET-09), loaded only now
  const previewArt = useItemArt(previewId, !!preview && isArtType(preview.type));
  const rotationArt = previewId ? rotation.data?.art?.[previewId] : undefined;
  const previewCdn = previewArt.data?.cdn ?? (rotationArt ? rotation.data?.cdn : undefined) ?? cdn;
  const tapped = artworkForPreview(previewArt.data?.art ?? undefined, rotationArt ?? preview?.art);
  // fetch the next page's list pictures ahead only when the server and the player allow it (§6.3)
  const prefetch = usePrefetchSettings();
  const lastPage = shop.data?.pages[shop.data.pages.length - 1];
  const nextCursor = lastPage?.nextCursor ?? null;
  useEffect(() => {
    if (!nextCursor || !lastPage || !me?.userId) return;
    const allow = { serverAllows: lastPage.prefetchNextPage === true, ...prefetch };
    if (!allow.serverAllows || !allow.prefetchArt || allow.lowDataMode) return;
    const ctrl = new AbortController();
    const path = catalogPath(type, nextCursor);
    const request = api<Shop>(path, { signal: ctrl.signal });
    ahead.current = { user: me.userId, path, expires: Date.now() + 30000, request };
    request.then((next) => prefetchListArt(next.items, next.cdn, allow)).catch(() => undefined);
    return () => {
      if (ahead.current?.request === request) ahead.current = null;
      ctrl.abort();
    };
  }, [
    me?.userId,
    nextCursor?.releaseId,
    nextCursor?.sort,
    nextCursor?.itemId,
    lastPage?.prefetchNextPage,
    type,
    prefetch.prefetchArt,
    prefetch.lowDataMode,
  ]); // eslint-disable-line react-hooks/exhaustive-deps
  // opened from the wardrobe with an item: show its preview once the catalog has it
  const deepLinkedItemFound = !!params.item && shelfItems.some((i) => i.itemId === params.item);
  const { fetchNextPage } = shop;
  useEffect(() => {
    if (!params.item || params.category) return;
    if (deepLinkedItemFound) {
      setPreview(params.item);
      router.setParams({ item: undefined });
    } else if (shop.hasNextPage && !shop.isFetching && !shop.error) {
      void fetchNextPage();
    }
  }, [
    params.item,
    params.category,
    deepLinkedItemFound,
    shop.hasNextPage,
    shop.isFetching,
    shop.error,
    fetchNextPage,
    router,
  ]);
  const open = !!firstPage?.purchasesEnabled;

  const refreshChangedOffer = (userId?: string) => {
    setPreview(null);
    if (userId) void qc.invalidateQueries({ queryKey: ['shop', 'catalog', userId] });
  };

  const quote = async (i: Shop['items'][number]) => {
    // guests buy with 柯基幣 only; 汪鑽 items need a linked account (Owner guest rules 2 and 6, 2026-12-11)
    if (me?.isGuest && i.currency === 'gems') return setNeedLink(true);
    setBusy(i.itemId);
    try {
      const q = await api<{ quoteId: string; price: number; currency: 'coins' | 'gems' }>('/v1/shop/quotes', {
        method: 'POST',
        body: { itemId: i.itemId },
      });
      setConfirm({ ...q, name: i.name, type: i.type, key: newKey(), item: i });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PRICE_CHANGED') refreshChangedOffer(me?.userId);
      setMsg({
        kind: 'error',
        text:
          e instanceof ApiError && e.code === 'INSUFFICIENT_FUNDS' && i.currency
            ? `${names[i.currency]}不足`
            : errorText(e),
      });
    } finally {
      setBusy(null);
    }
  };

  const purchase = async () => {
    if (!confirm || !me?.userId) return;
    const buyer = me.userId;
    setBusy('confirm');
    try {
      const result = await api<{ granted: string[] }>('/v1/shop/purchases', {
        method: 'POST',
        body: { quoteId: confirm.quoteId },
        idempotencyKey: confirm.key,
      });
      // charged: the key is spent, so the sheet closes whatever happens next
      setConfirm(null);
      if (useSession.getState().me?.userId !== buyer) return;
      cue('purchase');
      setMsg({ kind: 'success', text: `買到了「${confirm.name}」。` });
      ahead.current = null;
      const rotationKey = ['shop', 'rotation', buyer] as const;
      qc.setQueryData<Rotation>(rotationKey, (old) => {
        if (!old?.items) return old;
        const granted = new Set(result.granted);
        const shown = old.items.filter((item) => granted.has(item.itemId)).map((item) => item.itemId);
        return {
          ...old,
          owned: [...new Set([...(old.owned ?? []), ...shown])],
          items: old.items.map((item) => (granted.has(item.itemId) ? { ...item, owned: true } : item)),
        };
      });
      void qc.invalidateQueries({ queryKey: rotationKey, exact: true });
      await applyShopPurchase(qc, buyer, result.granted);
      void qc.invalidateQueries({ queryKey: ['wardrobe', buyer] });
      // a bundle has no slot of its own; anything else can be worn straight away
      if (confirm.type !== 'bundle') setBought({ ...confirm.item, owned: true });
    } catch (e) {
      if (e instanceof ApiError && purchaseOutcomeUnknown(e.code, e.status, e.details)) {
        // keep the quote and its Idempotency-Key: confirming again replays the same purchase, never a second charge
        setConfirm((c) => (c ? { ...c, unsure: true } : c));
        return;
      }
      if (e instanceof ApiError && e.code === 'PRICE_CHANGED') refreshChangedOffer(me?.userId);
      setMsg({
        kind: 'error',
        text:
          e instanceof ApiError && e.code === 'INSUFFICIENT_FUNDS' ? `${names[confirm.currency]}不足` : errorText(e),
      });
      setConfirm(null);
    } finally {
      setBusy(null);
    }
  };

  const equip = async (i: Shop['items'][number]) => {
    const buyer = me?.userId;
    if (!buyer) return;
    setBusy(i.itemId);
    try {
      await api('/v1/me/equipment', {
        method: 'POST',
        body: { slot: i.type, itemId: i.itemId },
      });
      if (useSession.getState().me?.userId !== buyer) return;
      cue('equip');
      await qc.invalidateQueries({ queryKey: ['equipment', buyer], exact: true });
      setMsg({ kind: 'success', text: `已裝備「${i.name}」。` });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const wallet = me?.wallet;
  const balance = confirm ? wallet?.[confirm.currency] : undefined;

  return (
    <Screen edges={[]} backdrop={<View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.floor]} />}>
      <View style={styles.wallet}>
        {(['coins', 'gems'] as const).map((kind) => {
          const value = (wallet?.[kind] ?? 0).toLocaleString('zh-TW');
          return (
            <View key={kind} style={styles.purse} accessible accessibilityLabel={`${names[kind]} ${value}`}>
              <ResourceIcon kind={kind} size={28} />
              <Text style={styles.purseValue} numberOfLines={1} adjustsFontSizeToFit>
                {value}
              </Text>
            </View>
          );
        })}
        <Button label="儲值" compact onPress={() => router.push('/store')} style={{ alignSelf: 'center' }} />
      </View>
      <Segmented
        label="貨架"
        hideLabel
        options={shelfTabs}
        value={shelf}
        onChange={(next) => {
          setShelf(next);
          setCurrencyFilter(null);
          setType(null);
        }}
      />
      <TransientNotice notice={msg} />
      {shop.data && !open && <Banner kind="info" text="購買尚未開放，先逛逛；已擁有的造型可以照常裝備。" />}

      {shelf === 'daily' && ads.length ? (
        <View style={styles.bento}>
          {ads.map(({ which }) => (
            <View key={which} style={styles.tile}>
              <AdRewardButton liveops={liveops.data} which={which} onMessage={setMsg} dark />
            </View>
          ))}
        </View>
      ) : null}
      {shelf === 'permanent' ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipRow}
          contentContainerStyle={styles.chips}
          accessibilityRole="tablist"
        >
          {(['coins', 'gems'] as const).map((kind) => (
            <Pressable
              key={kind}
              accessibilityRole="button"
              accessibilityLabel={`只看${names[kind]}商品`}
              accessibilityState={{ selected: currencyFilter === kind }}
              onPress={() => setCurrencyFilter(currencyFilter === kind ? null : kind)}
              style={[styles.chip, styles.chipCoin, currencyFilter === kind && styles.chipOn]}
            >
              <ResourceIcon kind={kind} size={24} />
            </Pressable>
          ))}
          {[null, ...types].map((t) => (
            <Pressable
              key={t ?? '*'}
              accessibilityRole="tab"
              accessibilityState={{ selected: t === type }}
              onPress={() => setType(t)}
              style={[styles.chip, t === type && styles.chipOn]}
            >
              <Text style={[styles.chipText, t === type && styles.chipTextOn]}>
                {t ? (TYPES[t]?.label ?? t) : '全部'}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {shop.isLoading ? (
        <ShopStatus text="正在更新造型" loading />
      ) : shop.error && !firstPage ? (
        <ShopStatus text={errorText(shop.error)} onRetry={() => void shop.refetch()} />
      ) : (
        <>
          {shelf === 'daily' && dailyShelf ? (
            <Text style={styles.signNote}>{endsInText(dailyShelf.endsAt, Date.now())}換新</Text>
          ) : null}
          {shelf === 'weekly' && weeklyEnds ? (
            <Text style={styles.signNote}>{endsInText(weeklyEnds, Date.now())}換新</Text>
          ) : null}
          {onShelf.length === 0 ? (
            <ShopStatus
              text={
                shelf === 'permanent'
                  ? currencyFilter && shop.hasNextPage
                    ? '這批沒有符合的造型，可以繼續載入。'
                    : '這一格貨架還是空的。'
                  : '這一格今天沒有商品，先逛逛常駐商品。'
              }
            />
          ) : null}
          <View style={styles.shelf}>
            {onShelf.map((i) => (
              <ItemCard
                key={i.itemId}
                item={i}
                art={
                  shelf === 'permanent'
                    ? (i.art ?? rotation.data?.art?.[i.itemId])
                    : (rotation.data?.art?.[i.itemId] ?? i.art)
                }
                cdn={shelf === 'permanent' ? (i.art ? cdn : rotation.data?.cdn) : (rotation.data?.cdn ?? cdn)}
                state={priceState(i, rotation.data?.discounts?.[i.itemId], rotation.data?.owned)}
                onPress={() => setPreview(i.itemId)}
              />
            ))}
          </View>
          {shelf !== 'permanent' ? null : shop.isFetchNextPageError ? (
            <ShopStatus
              text={errorText(shop.error)}
              onRetry={() => void qc.resetQueries({ queryKey: catalogKey, exact: true })}
            />
          ) : shop.hasNextPage ? (
            <Button
              label="看更多造型"
              kind="secondary"
              busy={shop.isFetchingNextPage}
              onPress={() => void shop.fetchNextPage()}
            />
          ) : null}
        </>
      )}

      <Sheet visible={!!preview && !confirm} onClose={() => setPreview(null)} title={preview?.name ?? '試穿'}>
        {preview && (
          <>
            <View style={styles.kindRow}>
              <Text style={styles.kind}>{TYPES[preview.type]?.label ?? '造型'}</Text>
              <Text
                style={[
                  styles.kind,
                  { backgroundColor: (PEDESTAL[preview.rarity.toLowerCase()] ?? PEDESTAL.common!).back },
                ]}
              >
                {RARITY[preview.rarity.toLowerCase()]?.label ?? '一般'}
              </Text>
            </View>
            <View style={styles.tryOn}>
              {preview.type === 'tug_pet' ? (
                <PetStage outfit={petOutfit(preview, tapped, previewCdn ?? outfit.data?.cdn)} height={176} />
              ) : preview.type === 'nameplate' ? (
                <>
                  <CosmeticNameplate
                    art={tapped}
                    cdn={previewCdn}
                    name={me?.nickname ?? '玩家'}
                    title={outfit.data?.title}
                  />
                  {!hasNameplate(tapped, previewCdn) && <Text style={styles.itemName}>{me?.nickname}</Text>}
                </>
              ) : preview.type === 'avatar' || preview.type === 'frame' ? (
                <View
                  style={{
                    width: '100%',
                    aspectRatio: 2,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: 14,
                    overflow: 'hidden',
                  }}
                >
                  <Image
                    source={
                      preview.rarity.toLowerCase() === 'legendary'
                        ? require('../../assets/p0/shop-legendary-stage.webp')
                        : require('../../assets/p0/shop-featured-stage.webp')
                    }
                    style={StyleSheet.absoluteFill}
                    accessible={false}
                  />
                  <Pop event={preview.itemId} style={{ top: '-6%' }}>
                    <CosmeticAvatar
                      size={88}
                      outfit={{
                        ...outfit.data,
                        cdn: previewCdn ?? outfit.data?.cdn,
                        ...(preview.assetId && {
                          [preview.type]: {
                            itemId: preview.itemId,
                            assetId: preview.assetId,
                            name: preview.name,
                            art: tapped ?? preview.art,
                          },
                        }),
                      }}
                      fallback={
                        <Image
                          source={AVATAR_DEFAULT}
                          style={{ width: 88, height: 88 }}
                          contentFit="contain"
                          accessible={false}
                        />
                      }
                    />
                  </Pop>
                </View>
              ) : preview.type === 'title' ? (
                <View style={{ paddingVertical: space.md }}>
                  <TitlePlate assetId={preview.assetId ?? undefined} name={preview.name} height={46} />
                </View>
              ) : preview.type === 'profile_background' || preview.type === 'battle_background' ? (
                // combined try-on: the background behind the player's current avatar
                <View style={styles.scenePreview}>
                  <SceneBackdrop uri={previewUri(preview.type, tapped ?? preview.art, previewCdn)} scrim={0.15} />
                  <CosmeticAvatar
                    size={88}
                    outfit={outfit.data}
                    fallback={
                      <Image
                        source={AVATAR_DEFAULT}
                        style={{ width: 88, height: 88 }}
                        contentFit="contain"
                        accessible={false}
                      />
                    }
                  />
                  <Text style={styles.sceneName}>{me?.nickname ?? '玩家'}</Text>
                </View>
              ) : preview.type === 'answer_effect' || preview.type === 'victory_animation' ? (
                (() => {
                  const sp = spriteOf(
                    preview.type,
                    tapped ? { assetId: preview.assetId ?? '', name: preview.name, art: tapped } : undefined,
                    previewCdn,
                  );
                  return sp ? (
                    <View style={styles.motionPreview}>
                      <PlaySprite
                        key={`${sp.sheet}:${replay}`}
                        kind={preview.type === 'answer_effect' ? 'spark' : 'victory'}
                        size={160}
                        custom={sp}
                        holdStill
                      />
                      {!reduceMotion && (
                        <Button label="重播預覽" kind="quiet" compact onPress={() => setReplay((value) => value + 1)} />
                      )}
                    </View>
                  ) : tapped?.f.static ? (
                    <View style={styles.squarePreview}>
                      <CosmeticImage type={preview.type} assetId={preview.assetId} art={tapped} cdn={previewCdn} />
                    </View>
                  ) : (
                    <Body muted small>
                      目前沒有額外的預覽素材。
                    </Body>
                  );
                })()
              ) : preview.type === 'emote_pack' &&
                Object.keys(packStickers(tapped ? { assetId: '', name: '', art: tapped } : undefined, previewCdn))
                  .length ? (
                <View style={styles.stickerGrid}>
                  {Object.entries(packStickers({ assetId: '', name: '', art: tapped! }, previewCdn)).map(([id, st]) => (
                    <View key={id} style={styles.stickerCell} accessible accessibilityLabel={st.label}>
                      <Image
                        source={{ uri: st.uri, cacheKey: st.uri }}
                        style={{ width: 64, height: 64 }}
                        contentFit="contain"
                      />
                      <Text style={styles.stickerLabel}>{st.label}</Text>
                    </View>
                  ))}
                </View>
              ) : preview.type === 'vs_banner' ? (
                <BannerPreview
                  outfit={outfit.data}
                  name={me?.nickname ?? '玩家'}
                  uri={previewUri(preview.type, tapped ?? preview.art, previewCdn)}
                />
              ) : isArtType(preview.type) && previewUri(preview.type, tapped ?? preview.art, previewCdn) ? (
                <View style={styles.squarePreview}>
                  <CosmeticImage
                    type={preview.type}
                    assetId={preview.assetId}
                    art={tapped ?? preview.art}
                    cdn={previewCdn}
                    use="detail"
                  />
                </View>
              ) : (
                <Body muted small>
                  目前沒有額外的預覽素材。
                </Body>
              )}
            </View>
            {previewArt.isLoading ? (
              <Body muted small>
                正在載入完整試穿素材…
              </Body>
            ) : previewArt.isError ? (
              <Banner
                kind="info"
                text="完整素材暫時讀不到，先保留清單預覽。"
                action={{ label: '重試', onPress: () => void previewArt.refetch() }}
              />
            ) : null}
            {WHERE_SHOWN[preview.type as keyof typeof WHERE_SHOWN] ? (
              <Body muted small>{`裝上後出現在：${WHERE_SHOWN[preview.type as keyof typeof WHERE_SHOWN]}`}</Body>
            ) : null}
            {acquisitionText(preview.acquisition) ? (
              <Body muted small>
                {acquisitionText(preview.acquisition)}
              </Body>
            ) : null}
            {!preview.owned && preview.acquisition?.includes('STARTER_PACK') ? (
              <Button
                label="看儲值與禮包"
                kind="secondary"
                onPress={() => {
                  setPreview(null);
                  router.push('/store');
                }}
              />
            ) : null}
            {preview.owned && !preview.isDefault ? <Tag text="已擁有" tone="green" /> : null}
            {preview.owned ? (
              <Button
                label="裝備"
                busy={busy === preview.itemId}
                onPress={() => {
                  void equip(preview);
                  setPreview(null);
                }}
              />
            ) : preview.currency && preview.price && open ? (
              <Button
                label="購買"
                busy={busy === preview.itemId}
                onPress={() => void quote(preview)}
                detail={
                  <>
                    <ResourceIcon kind={preview.currency} size={24} />
                    <Text style={styles.buyPrice}>
                      {rotation.data?.discounts?.[preview.itemId]?.price ?? preview.price}
                    </Text>
                  </>
                }
              />
            ) : null}
          </>
        )}
      </Sheet>
      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} title="確定要買？">
        {confirm && (
          <>
            <View style={styles.confirmItem}>
              {isArtType(confirm.type) && confirm.type !== 'title' && (
                <View style={styles.confirmArt}>
                  <CosmeticImage type={confirm.type} assetId={confirm.item.assetId} art={confirm.item.art} cdn={cdn} />
                </View>
              )}
              <View style={{ flex: 1, gap: 2 }}>
                {confirm.type === 'title' ? (
                  <TitlePlate assetId={confirm.item.assetId ?? undefined} name={confirm.name} height={30} />
                ) : (
                  <Text style={styles.itemName}>{confirm.name}</Text>
                )}
                <Body muted small>
                  {TYPES[confirm.type]?.label ?? confirm.type}
                </Body>
              </View>
            </View>
            <CostLine kind={confirm.currency} label={names[confirm.currency]} cost={confirm.price} />
            {confirm.unsure ? <Banner kind="error" text={PURCHASE_OUTCOME_UNKNOWN_TEXT} /> : null}
            {shortfall(balance, confirm.price) > 0 && !confirm.unsure ? (
              <Banner
                kind="warn"
                text={`${names[confirm.currency]}不足`}
                action={{
                  label: lowBalanceRoute(confirm.currency).label,
                  onPress: () => {
                    setConfirm(null);
                    router.push(lowBalanceRoute(confirm.currency).route as never);
                  },
                }}
              />
            ) : null}
            <Button
              label="確認購買"
              busy={busy === 'confirm'}
              disabled={shortfall(balance, confirm.price) > 0 && !confirm.unsure}
              onPress={() => void purchase()}
            />
            <Button label="先不要" kind="quiet" onPress={() => setConfirm(null)} />
          </>
        )}
      </Sheet>

      <Dialog visible={!!bought} onClose={() => setBought(null)} title="現在穿上嗎？">
        {bought && (
          <>
            <Body>「{bought.name}」已經放進衣櫃了。</Body>
            <Button
              label="穿上"
              busy={busy === bought.itemId}
              onPress={() => {
                const i = bought;
                setBought(null);
                void equip(i);
              }}
            />
            <Button label="之後再說" kind="quiet" onPress={() => setBought(null)} />
          </>
        )}
      </Dialog>

      <Sheet visible={needLink && !!me?.isGuest} onClose={() => setNeedLink(false)} title="先綁定帳號">
        <Body>{LINK_TO_BUY}</Body>
        <LinkAccountButtons onLinked={() => setNeedLink(false)} />
        <Button label="先不要" kind="quiet" onPress={() => setNeedLink(false)} />
      </Sheet>
    </Screen>
  );
}

function ShopStatus({ text, loading, onRetry }: { text: string; loading?: boolean; onRetry?: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      {loading && <ActivityIndicator color="#E6C991" />}
      <Text style={styles.statusCopy}>{text}</Text>
      {onRetry && (
        <Pressable accessibilityRole="button" style={styles.storeEntry} onPress={onRetry}>
          <Text style={styles.storeLabel}>重新讀取</Text>
        </Pressable>
      )}
    </View>
  );
}

function ShelfFallback({ type }: { type: string }) {
  const styles = useStyles();
  if (type === 'frame') {
    // A frame is intentionally transparent in the middle. Give it a neutral subject to frame.
    return <Image source={AVATAR_DEFAULT} style={styles.fitAvatar} contentFit="contain" accessible={false} />;
  }
  return null;
}

/** Rarity is the colour of the pedestal, so it reads at a glance without another label. */
const PEDESTAL: Record<string, { back: string; edge: string }> = {
  common: { back: '#2B3F60', edge: '#4B658F' },
  rare: { back: '#17606F', edge: '#3FB6C9' },
  epic: { back: '#5A2C86', edge: '#B276E8' },
  legendary: { back: '#8A5410', edge: '#FFC93C' },
};

function ItemCard({
  item,
  art,
  cdn,
  state,
  onPress,
}: {
  item: Shop['items'][number];
  art: Shop['items'][number]['art'];
  cdn?: string;
  state: ReturnType<typeof priceState>;
  onPress: () => void;
}) {
  const styles = useStyles();
  const names = useDisplay((x) => x.display.resources.displayNames);
  const rarity = item.rarity.toLowerCase();
  const tone = PEDESTAL[rarity] ?? PEDESTAL.common!;
  const price =
    state.kind === 'price'
      ? `${state.price} ${names[state.currency]}`
      : state.kind === 'owned'
        ? '已擁有'
        : acquisitionText(item.acquisition) || '非賣品';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.name}，${TYPES[item.type]?.label ?? ''}，${RARITY[rarity]?.label ?? ''}，${price}`}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [
        styles.item,
        { borderColor: tone.edge, backgroundColor: tone.back },
        pressed && styles.itemPressed,
      ]}
    >
      <View style={styles.pedestal}>
        <View style={[styles.preview, item.type === 'avatar' && styles.avatarPreview]}>
          <ShelfFallback type={item.type} />
          {item.type === 'title' ? (
            <TitlePlate assetId={item.assetId ?? undefined} name={item.name} height={26} />
          ) : isArtType(item.type) ? (
            <CosmeticImage
              missing={item.type === 'frame' ? undefined : <Text style={styles.noArt}>{item.name}</Text>}
              type={item.type}
              assetId={item.assetId}
              art={art}
              cdn={cdn}
              fit={/avatar|background/.test(item.type) ? 'cover' : 'contain'}
            />
          ) : (
            <Text style={styles.noArt}>{item.name}</Text>
          )}
        </View>
        <Text style={styles.cardKind}>{TYPES[item.type]?.label ?? ''}</Text>
        {state.kind === 'price' && state.originalPrice ? (
          <Text style={styles.sale} accessibilityLabel={`今日折扣百分之 ${state.pct}，原價 ${state.originalPrice}`}>
            -{state.pct}%
          </Text>
        ) : null}
      </View>
      <Text style={styles.shelfItemName} numberOfLines={1}>
        {item.name}
      </Text>
      <View style={[styles.priceBar, state.kind === 'owned' && styles.priceOwned]}>
        {state.kind === 'price' ? <ResourceIcon kind={state.currency} size={22} /> : null}
        <Text style={[styles.priceText, state.kind !== 'price' && styles.priceNote]} numberOfLines={2}>
          {state.kind === 'price' ? state.price.toLocaleString('zh-TW') : price}
        </Text>
        {state.kind === 'price' && state.originalPrice ? (
          <Text style={styles.strike}>{state.originalPrice}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    floor: { backgroundColor: ink.shell },
    status: {
      alignItems: 'center',
      justifyContent: 'center',
      flexWrap: 'wrap',
      flexDirection: 'row',
      gap: 6,
      padding: 12,
      backgroundColor: ink.panel,
      borderRadius: 8,
    },
    statusCopy: { color: '#E7EEF9', fontSize: font.small, textAlign: 'center', flexShrink: 1 },
    wallet: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    purse: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: 42,
      paddingLeft: 6,
      paddingRight: 12,
      borderRadius: 21,
      backgroundColor: '#0A1322',
      borderWidth: 1.5,
      borderColor: '#2B3E5E',
    },
    purseValue: {
      flex: 1,
      textAlign: 'right',
      color: '#FFF5E1',
      fontFamily: DISPLAY_FONT,
      fontSize: font.lead,
      fontVariant: ['tabular-nums'],
    },
    signNote: { color: ink.gold, fontFamily: DISPLAY_FONT, fontSize: font.body },
    shelfItemName: {
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      fontSize: font.body,
      textAlign: 'center',
      paddingHorizontal: 8,
    },
    // as tall as its chips: without this the row takes the free height while the shelf below is still loading
    chipRow: { flexGrow: 0, flexShrink: 0 },
    chips: { gap: 7, alignItems: 'center' },
    chip: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: 14,
      backgroundColor: '#1B2D4E',
    },
    chipCoin: { paddingHorizontal: 10 },
    chipOn: { backgroundColor: '#FFC93C' },
    chipText: { color: '#C9D6EC', fontFamily: DISPLAY_FONT, fontSize: 15 },
    chipTextOn: { color: '#3E2100' },
    buyPrice: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: font.title },
    item: {
      flexBasis: '47%',
      flexGrow: 1,
      maxWidth: '49%',
      borderRadius: 18,
      borderWidth: 2,
      overflow: 'hidden',
      gap: 6,
    },
    itemPressed: { transform: [{ translateY: 3 }], opacity: 0.94 },
    pedestal: { height: 124, flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 10 },
    preview: { height: '100%', width: '88%', alignItems: 'center', justifyContent: 'center' },
    noArt: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
    cardKind: {
      position: 'absolute',
      left: 0,
      top: 0,
      color: '#FFFFFF',
      backgroundColor: 'rgba(6, 12, 24, 0.6)',
      fontSize: 12,
      fontWeight: '800',
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderBottomRightRadius: 11,
      overflow: 'hidden',
    },
    kindRow: { flexDirection: 'row', gap: 6, marginTop: -4 },
    kind: {
      color: '#FFFFFF',
      backgroundColor: '#3D5C96',
      fontFamily: DISPLAY_FONT,
      fontSize: 14,
      paddingHorizontal: 11,
      paddingVertical: 3,
      borderRadius: 10,
      overflow: 'hidden',
    },
    sale: {
      position: 'absolute',
      top: 8,
      right: 8,
      color: '#FFFFFF',
      backgroundColor: '#D93A25',
      fontFamily: DISPLAY_FONT,
      fontSize: font.small,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 10,
      overflow: 'hidden',
    },
    priceBar: {
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      paddingHorizontal: 8,
      backgroundColor: 'rgba(6, 12, 24, 0.55)',
    },
    priceOwned: { backgroundColor: 'rgba(30, 122, 71, 0.75)' },
    priceText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.lead, fontVariant: ['tabular-nums'] },
    priceNote: { fontSize: font.small, textAlign: 'center' },
    strike: { color: '#C9D3E4', fontSize: font.small, textDecorationLine: 'line-through' },
    fitAvatar: { width: '52%', height: '66%', maxWidth: 75, borderRadius: 50 },
    motionPreview: { alignItems: 'center', gap: space.xs },
    bento: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    tile: { flex: 1, minWidth: 136, gap: space.sm, borderRadius: radius.lg },
    storeEntry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
    storeLabel: { color: '#F1D7A4', fontSize: font.small, fontWeight: '800', textAlign: 'center' },
    shelf: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    tryOn: { minHeight: 123, justifyContent: 'center', alignItems: 'center', gap: 4 },
    avatarPreview: { width: 108, height: 108, borderRadius: 54, overflow: 'hidden' },
    itemName: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    scenePreview: {
      width: '100%',
      height: 220,
      borderRadius: radius.md,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.sm,
      backgroundColor: palette.wainscot,
    },
    sceneName: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    bannerPreview: { width: '100%', aspectRatio: 1200 / 480 },
    squarePreview: { width: 160, height: 160 },
    stickerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center' },
    stickerCell: { alignItems: 'center', gap: 2, width: 76 },
    stickerLabel: { color: palette.inkSoft, fontSize: font.caption },
    confirmArt: { width: 64, height: 64, backgroundColor: ink.panel, borderRadius: 7 },
    confirmItem: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  }),
);
