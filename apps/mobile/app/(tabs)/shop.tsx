/**
 * 造型館 (docs/DESIGN_SYSTEM.md §Shop): cosmetics only, never affects winning. The shelves change every day, every week or
 * stay (plus 限時 while an event runs), and each of them can be narrowed by kind and by what the item costs. Tapping a
 * card tries it on in the scene it belongs to, 「看實際畫面」 opens the whole screen, and a purchase ends on its own page.
 * Prices, availability and ownership are always the server's; titles are earned and never sold here.
 */
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTextScale } from '../../src/state/text-scale';
import { ActivityIndicator, FlatList, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { CutPanel, LeanChip, LeanTabs, LeanTag, SideScroll, type Tone } from '../../src/components/block';
import { CostLine, HudCounter, Sheet } from '../../src/components/game';
import { ResourceIcon } from '../../src/components/icons';
import { ItemScene, ItemShowcase } from '../../src/components/item-scene';
import { LinkAccountButtons } from '../../src/components/LinkAccountButtons';
import { AdRewardButton } from '../../src/components/liveops';
import { PurchaseSuccess } from '../../src/components/purchase-success';
import { ItemArt, ITEM_RARITY, ITEM_TYPE, SetContents, ShopCard } from '../../src/components/shop-card';
import { Banner, Body, Button, Screen, TransientNotice } from '../../src/components/ui';
import { api, ApiError, errorText, newKey, privatePage } from '../../src/lib/api';
import { prefetchListArt, useCosmeticEquipment, useItemArt, usePrefetchSettings } from '../../src/lib/cosmetics';
import { isArtType } from '../../src/lib/cosmetics.logic';
import { PURCHASE_OUTCOME_UNKNOWN_TEXT, purchaseOutcomeUnknown } from '../../src/lib/errors.logic';
import { endsInText, rotationShelves, type Rotation } from '../../src/lib/experience';
import { useExperience } from '../../src/lib/experience-query';
import { cue } from '../../src/lib/feedback';
import { compactCount, stackShopWallet } from '../../src/lib/home.logic';
import { LINK_TO_BUY } from '../../src/lib/link-reminder.logic';
import { useLiveOps, usePendingAd } from '../../src/lib/liveops';
import { adButton, canPlayAd, placement } from '../../src/lib/liveops.logic';
import { rewardUnit } from '../../src/lib/rewarded';
import {
  applyShopPurchase,
  catalogPath,
  shopCatalogOptions,
  type SetItem,
  type Shop,
} from '../../src/lib/shop-catalog-query';
import {
  acquisitionText,
  artworkForPreview,
  bundleSelection,
  tryShopLook,
  catalogSections,
  cosmeticUseHint,
  currencyShelf,
  lowBalanceRoute,
  priceState,
  rotationShelfItems,
  shortfall,
  type PriceState,
} from '../../src/lib/shop-sections.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, makeThemedStyles } from '../../src/theme';

const CATEGORY_ORDER = Object.keys(ITEM_TYPE);
const byCategory = (a: string, b: string) => {
  const ia = CATEGORY_ORDER.indexOf(a);
  const ib = CATEGORY_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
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
    const { kind } = adButton(
      placement(liveops.data, which),
      { coins: names.coins, gems: names.gems, credits: names.play_credit },
      {
        canPlay: canPlayAd(liveops.data?.ads.provider ?? 'none', __DEV__, rewardUnit(which)),
        now: Date.now(),
      },
    );
    return kind === 'ad';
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
  const [receipt, setReceipt] = useState<{
    item: Shop['items'][number];
    look: ReturnType<typeof tryShopLook>;
    choices: Record<string, string>;
  } | null>(null);
  const bought = receipt?.item;
  const params = useLocalSearchParams<{ item?: string; category?: string }>();
  const outfit = useCosmeticEquipment();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [showcase, setShowcase] = useState(false);
  const [focusId, setFocusId] = useState<string>();
  const [choices, setChoices] = useState<Record<string, string>>({});
  const setPreview = useCallback((id: string | null) => {
    setPreviewId(id);
    setFocusId(undefined);
    setChoices({});
    setShowcase(false);
  }, []);
  const tryPart = (part: SetItem) => {
    setFocusId(part.itemId);
    setChoices((old) => ({ ...old, [part.type]: part.itemId }));
  };
  const [busy, setBusy] = useState<string | null>(null);
  const [currencyFilter, setCurrencyFilter] = useState<'coins' | 'gems' | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [shelf, setShelf] = useState<'daily' | 'weekly' | 'permanent' | 'event'>('daily');
  useEffect(() => {
    if (params.category && Object.hasOwn(ITEM_TYPE, params.category)) {
      setShelf('permanent');
      setType(params.category);
      router.setParams({ category: undefined });
    }
  }, [params.category, router]);
  const [needLink, setNeedLink] = useState(false);
  // Reuse only the next page, including a pending request, for the same player and cursor.
  const ahead = useRef<{ user: string; path: string; expires: number; request: Promise<Shop> } | null>(null);
  const catalogOptions = shopCatalogOptions(
    me?.userId,
    type,
    async (path, signal, previous) => {
      const page = ahead.current;
      if (page && page.user === me?.userId && page.path === path && page.expires > Date.now()) {
        ahead.current = null;
        try {
          return await page.request;
        } catch {
          signal.throwIfAborted?.();
        }
      }
      return privatePage<Shop>(path, signal, previous);
    },
    currencyFilter,
  );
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
  const shelves = rotationShelves(rotation.data, [...currencyShelf(shelfItems, currencyFilter)]);
  const unfiltered = rotationShelves(rotation.data, rotation.data?.items ?? [])
    .filter((x) => (shelf === 'daily') === (x.key === 'daily'))
    .flatMap((x) => x.items);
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
          : // what takes turns on the other shelves stays there, bought or not
            items.filter((i) => i.shopSection !== 'EVENT' && (i.shopSection !== 'ROTATION' || !rotation.data?.enabled));

  const cdn = shop.data?.pages.find((p) => p.cdn)?.cdn;
  // tapped item: its detail and equipped pictures (ASSET-09), loaded only now
  const { wardrobe } = useExperience();
  const canWear = (item: Shop['items'][number]) =>
    item.type !== 'bundle' ||
    (wardrobe.enabled &&
      !!bundleSelection(item.contents ?? [], {}) &&
      item.contents?.every((part) => wardrobe.slots.includes(part.type)));
  const parts = preview?.type === 'bundle' ? (preview.contents ?? []) : [];
  const focus = preview?.type === 'bundle' ? (parts.find((part) => part.itemId === focusId) ?? parts[0]) : preview;
  const previewArt = useItemArt(focus?.itemId, !!focus && isArtType(focus.type));
  const rotationArt = focus ? rotation.data?.art?.[focus.itemId] : undefined;
  const previewCdn = previewArt.data?.cdn ?? (rotationArt ? rotation.data?.cdn : undefined) ?? cdn;
  const tapped = artworkForPreview(previewArt.data?.art ?? undefined, rotationArt ?? focus?.art);
  const look = tryShopLook(outfit.data, parts, choices, focus, tapped, previewCdn);
  // fetch the next page's list pictures ahead only when the server and the player allow it (§6.3)
  const prefetch = usePrefetchSettings();
  const lastPage = shop.data?.pages[shop.data.pages.length - 1];
  const nextCursor = lastPage?.nextCursor ?? null;
  useEffect(() => {
    if (!nextCursor || !lastPage || !me?.userId) return;
    const allow = { serverAllows: lastPage.prefetchNextPage === true, ...prefetch };
    if (!allow.serverAllows || !allow.prefetchArt || allow.lowDataMode) return;
    const ctrl = new AbortController();
    const path = catalogPath(type, nextCursor, currencyFilter);
    const request = privatePage<Shop>(path, ctrl.signal);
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
    currencyFilter,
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
    } else if (shop.data && !shop.isFetching && rotation.data) {
      setMsg({ kind: 'info', text: '這件今天沒有上架。每日和每週會換一批，記得再來看看。' });
      router.setParams({ item: undefined });
    }
  }, [
    params.item,
    params.category,
    deepLinkedItemFound,
    setPreview,
    shop.hasNextPage,
    shop.isFetching,
    shop.error,
    shop.data,
    rotation.data,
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
      // The receipt shows the chosen member first when a set contains two items for one slot.
      const contents = confirm.item.contents
        ?.slice()
        .sort((a, b) => Number(choices[b.type] === b.itemId) - Number(choices[a.type] === a.itemId));
      const paid = { ...confirm.item, contents, owned: true };
      setPreviewId(null);
      // iOS drops a second window while the first is still sliding away
      setTimeout(
        () => {
          if (useSession.getState().me?.userId === buyer) setReceipt({ item: paid, look, choices });
        },
        Platform.OS === 'ios' ? 420 : 0,
      );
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

  const equip = async (i: Shop['items'][number], selection = choices): Promise<boolean> => {
    const buyer = me?.userId;
    if (!buyer) return false;
    setBusy(i.itemId);
    try {
      if (i.type === 'bundle') {
        const items = bundleSelection(i.contents ?? [], selection);
        if (!items) return false;
        await api('/v1/me/wardrobe/outfit', { method: 'POST', body: { items } });
      } else
        await api('/v1/me/equipment', {
          method: 'POST',
          body: { slot: i.type, itemId: i.itemId },
        });
      if (useSession.getState().me?.userId !== buyer) return false;
      cue('equip');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['equipment', buyer], exact: true }),
        qc.invalidateQueries({ queryKey: ['wardrobe', buyer] }),
      ]);
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const name = me?.nickname ?? '玩家';
  const rotationCdn = rotation.data?.cdn;
  const artOf = (i: Shop['items'][number]) =>
    shelf === 'permanent'
      ? { art: i.art ?? rotation.data?.art?.[i.itemId], cdn: i.art ? cdn : rotationCdn }
      : { art: rotation.data?.art?.[i.itemId] ?? i.art, cdn: rotationCdn ?? cdn };
  const stateOf = (i: Shop['items'][number]) =>
    priceState(i, rotation.data?.discounts?.[i.itemId], rotation.data?.owned);
  // the types on this shelf, so no filter leads to an empty page
  const shelfTypes =
    shelf === 'permanent'
      ? types
      : [...new Set((shelf === 'event' ? (event?.items ?? []) : unfiltered).map((i) => i.type))].sort(byCategory);
  const ends = shelf === 'daily' ? (dailyShelf?.endsAt ?? null) : shelf === 'weekly' ? weeklyEnds : null;
  const filtered = !!type || !!currencyFilter;
  const star = filtered || shelf === 'permanent' ? undefined : shelfStar(onShelf, shelf === 'weekly');
  const cards = star ? onShelf.filter((i) => i !== star) : onShelf;
  const loading = shop.isLoading || (shelf !== 'permanent' && rotation.isLoading);
  const wallet = me?.wallet;
  const balance = confirm ? wallet?.[confirm.currency] : undefined;
  const { width, fontScale } = useWindowDimensions();
  const narrow = width < 380;
  const stackWallet = stackShopWallet(width, fontScale * useTextScale(), wallet?.coins ?? 0, wallet?.gems ?? 0);
  const purse = (
    <View
      style={[styles.purse, stackWallet ? { width: '100%' } : { flex: 1 }, narrow && { gap: 6, paddingHorizontal: 2 }]}
    >
      {(['coins', 'gems'] as const).map((kind) => (
        <HudCounter key={kind} tight r={{ kind, label: names[kind], value: compactCount(wallet?.[kind] ?? 0) }} />
      ))}
    </View>
  );
  const chooseShelf = (next: typeof shelf) => {
    setShelf(next);
    setCurrencyFilter(null);
    setType(null);
  };

  const header = (
    <View style={styles.header}>
      <View style={styles.top}>
        <Text style={[styles.title, narrow && { fontSize: 23, lineHeight: 32 }]} accessibilityRole="header">
          造型館
        </Text>
        {stackWallet ? <View style={{ flex: 1 }} /> : purse}
        {liveops.data?.topUps ? (
          <Button label="儲值" compact onPress={() => router.push('/store')} style={{ alignSelf: 'center' }} />
        ) : null}
      </View>
      {stackWallet && purse}
      <LeanTabs label="貨架" options={shelfTabs} value={shelf} onChange={chooseShelf} />
      <View style={styles.filters}>
        <SideScroll style={{ flex: 1 }} contentContainerStyle={styles.chips}>
          {[null, ...shelfTypes].map((t) => (
            <LeanChip
              key={t ?? '*'}
              label={t ? (ITEM_TYPE[t] ?? t) : '全部'}
              selected={t === type}
              onPress={() => setType(t)}
            />
          ))}
        </SideScroll>
        {(['coins', 'gems'] as const).map((kind) => (
          <LeanChip
            key={kind}
            label={`只看${names[kind]}商品`}
            selected={currencyFilter === kind}
            onPress={() => setCurrencyFilter(currencyFilter === kind ? null : kind)}
          >
            <ResourceIcon kind={kind} size={28} />
          </LeanChip>
        ))}
      </View>
      <TransientNotice notice={msg} />
      {shop.data && !open && <Banner kind="info" text="購買還沒開放，可以先逛逛。" />}
      {star ? (
        <CutPanel gold cut={22} style={styles.star} onPress={() => setPreview(star.itemId)} label={star.name}>
          <View style={styles.starArt}>
            <ItemArt item={star} {...artOf(star)} size={116} />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={styles.starNote}>
              {ITEM_TYPE[star.type] ?? '造型'}　{ITEM_RARITY[star.rarity.toLowerCase()] ?? ''}
            </Text>
            <Text style={styles.starName} numberOfLines={2}>
              {star.name}
            </Text>
            <StarPrice state={stateOf(star)} />
          </View>
        </CutPanel>
      ) : null}
      {shelf === 'daily' && !filtered && ads.length ? (
        <View style={styles.ads}>
          {ads.map(({ which }) => (
            <View key={which} style={{ flex: 1, minWidth: 136 }}>
              <AdRewardButton liveops={liveops.data} which={which} onMessage={setMsg} />
            </View>
          ))}
        </View>
      ) : null}
      {ends && cards.length ? <Text style={styles.ends}>{endsInText(ends, Date.now())}換一批</Text> : null}
    </View>
  );

  return (
    <Screen edges={['top']} scroll={false} bleed>
      <FlatList
        data={cards}
        key="shelf"
        numColumns={2}
        keyExtractor={(i) => i.itemId}
        columnWrapperStyle={styles.pair}
        contentContainerStyle={styles.shelf}
        ListHeaderComponent={header}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        showsVerticalScrollIndicator={false}
        onEndReachedThreshold={0.6}
        onEndReached={() => {
          if (shelf === 'permanent' && shop.hasNextPage && !shop.isFetching && !shop.error) void shop.fetchNextPage();
        }}
        renderItem={({ item: i }) => <ShopCard item={i} {...artOf(i)} state={stateOf(i)} onOpen={setPreview} />}
        ListEmptyComponent={
          star ? undefined : loading ? (
            <ShopStatus text="正在更新造型" loading />
          ) : shop.error && !firstPage ? (
            <ShopStatus text={errorText(shop.error)} onRetry={() => void shop.refetch()} />
          ) : (
            <ShopStatus text={filtered ? '這一格沒有符合的造型，換個條件看看。' : '這一格現在沒有商品。'} />
          )
        }
        ListFooterComponent={
          shelf !== 'permanent' ? undefined : shop.isFetchNextPageError ? (
            <ShopStatus
              text={errorText(shop.error)}
              onRetry={() => void qc.resetQueries({ queryKey: catalogKey, exact: true })}
            />
          ) : shop.isFetchingNextPage ? (
            <ShopStatus text="載入更多造型" loading />
          ) : undefined
        }
      />

      <Sheet
        visible={!!preview && !confirm && !bought && busy !== 'confirm'}
        onClose={() => {
          setPreview(null);
        }}
        title={preview?.name ?? '試穿'}
      >
        {preview && (
          <>
            <View style={styles.tags}>
              <LeanTag text={ITEM_TYPE[preview.type] ?? '造型'} tone="blue" size={16} />
              <LeanTag
                text={ITEM_RARITY[preview.rarity.toLowerCase()] ?? '一般'}
                tone={RARITY_TONE[preview.rarity.toLowerCase()] ?? 'blue'}
                size={16}
              />
              {preview.owned && !preview.isDefault ? <LeanTag text="已擁有" tone="green" size={16} /> : null}
            </View>
            {preview.type === 'bundle' && (
              <>
                <Body small>{cosmeticUseHint('bundle')}</Body>
                <SetContents contents={parts} cdn={previewCdn} selected={focus?.itemId} onSelect={tryPart} />
              </>
            )}
            {focus && (
              <>
                <ItemScene
                  key={focus.itemId}
                  slot={focus.type}
                  name={name}
                  outfit={look}
                  loading={previewArt.isLoading}
                />
                <Body small>{cosmeticUseHint(focus.type)}</Body>
              </>
            )}
            {previewArt.isError ? (
              <Banner
                kind="info"
                text="完整素材暫時讀不到，先保留清單預覽。"
                action={{ label: '重試', onPress: () => void previewArt.refetch() }}
              />
            ) : null}
            {acquisitionText(preview.acquisition) && !preview.price ? (
              <Body small>{acquisitionText(preview.acquisition)}</Body>
            ) : null}
            {!focus ? null : <Button label="看實際畫面" kind="secondary" onPress={() => setShowcase(true)} />}
            {liveops.data?.topUps && !preview.owned && preview.acquisition?.includes('STARTER_PACK') ? (
              <Button
                label="看儲值與禮包"
                onPress={() => {
                  setPreview(null);
                  router.push('/store');
                }}
              />
            ) : null}
            {preview.owned && canWear(preview) ? (
              <Button
                label={preview.type === 'bundle' ? '套用整組' : '穿上'}
                busy={busy === preview.itemId}
                onPress={() => {
                  void equip(preview).then((ok) => {
                    if (ok) setMsg({ kind: 'success', text: `換上「${preview.name}」了。` });
                  });
                  setPreview(null);
                }}
              />
            ) : preview.currency && preview.price && open && !preview.owned ? (
              <Button
                label="購買"
                busy={busy === preview.itemId}
                onPress={() => void quote(preview)}
                detail={
                  <>
                    <ResourceIcon kind={preview.currency} size={28} />
                    <Text style={styles.buyPrice}>
                      {(rotation.data?.discounts?.[preview.itemId]?.price ?? preview.price).toLocaleString('zh-TW')}
                    </Text>
                  </>
                }
              />
            ) : null}
            {focus && (
              <ItemShowcase
                key={focus.itemId}
                visible={showcase}
                loading={previewArt.isLoading}
                slot={focus.type}
                itemName={focus.name}
                outfit={look}
                onClose={() => setShowcase(false)}
              />
            )}
          </>
        )}
      </Sheet>
      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} title="確定要買？">
        {confirm && (
          <>
            <View style={{ alignItems: 'center', gap: 6 }}>
              <ItemArt item={confirm.item} {...artOf(confirm.item)} size={132} />
              <Text style={styles.confirmName}>{confirm.name}</Text>
            </View>
            <CostLine kind={confirm.currency} label={names[confirm.currency]} cost={confirm.price} />
            {confirm.unsure ? <Banner kind="error" text={PURCHASE_OUTCOME_UNKNOWN_TEXT} /> : null}
            {shortfall(balance, confirm.price) > 0 && !confirm.unsure ? (
              <Banner
                kind="warn"
                text={`${names[confirm.currency]}不足`}
                action={
                  confirm.currency === 'gems' && !liveops.data?.topUps
                    ? undefined
                    : {
                        label: lowBalanceRoute(confirm.currency).label,
                        onPress: () => {
                          setConfirm(null);
                          router.push(lowBalanceRoute(confirm.currency).route as never);
                        },
                      }
                }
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

      {bought && receipt ? (
        <PurchaseSuccess
          item={bought}
          {...artOf(bought)}
          name={name}
          outfit={receipt.look}
          onWear={
            !canWear(bought)
              ? undefined
              : async () => {
                  const ok = await equip(bought, receipt.choices);
                  if (!ok) {
                    setReceipt(null);
                    setPreview(null);
                  }
                  return ok;
                }
          }
          onClose={() => {
            setReceipt(null);
            setPreview(null);
          }}
        />
      ) : null}

      <Sheet visible={needLink && !!me?.isGuest} onClose={() => setNeedLink(false)} title="先綁定帳號">
        <Body>{LINK_TO_BUY}</Body>
        <LinkAccountButtons onLinked={() => setNeedLink(false)} />
        <Button label="先不要" kind="quiet" onPress={() => setNeedLink(false)} />
      </Sheet>
    </Screen>
  );
}

const RARITY_TONE: Record<string, Tone> = { common: 'blue', rare: 'teal', epic: 'purple', legendary: 'orange' };

/** The item a shelf opens on: the rarest one still to be had. */
function shelfStar(items: readonly Shop['items'][number][], weekly: boolean) {
  const rank = ['legendary', 'epic', 'rare', 'common'];
  const free = items.filter((i) => !i.owned && i.price !== null);
  return (weekly ? free : [...free].reverse()).reduce<Shop['items'][number] | undefined>(
    (best, i) => (!best || rank.indexOf(i.rarity.toLowerCase()) < rank.indexOf(best.rarity.toLowerCase()) ? i : best),
    undefined,
  );
}

function StarPrice({ state }: { state: PriceState }) {
  const styles = useStyles();
  if (state.kind !== 'price') return null;
  return (
    <View style={styles.starPrice}>
      <ResourceIcon kind={state.currency} size={32} />
      <Text style={styles.starAmount}>{state.price.toLocaleString('zh-TW')}</Text>
      {state.originalPrice ? <LeanTag text={`-${state.pct}%`} tone="red" size={16} /> : null}
    </View>
  );
}

function ShopStatus({ text, loading, onRetry }: { text: string; loading?: boolean; onRetry?: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      {loading && <ActivityIndicator color="#FFE27A" />}
      <Text style={styles.statusText}>{text}</Text>
      {onRetry && <Button label="重新讀取" compact kind="secondary" onPress={onRetry} />}
    </View>
  );
}

const useStyles = makeThemedStyles(() =>
  StyleSheet.create({
    shelf: { paddingHorizontal: 14, paddingBottom: 26, gap: 8, width: '100%', maxWidth: 640, alignSelf: 'center' },
    pair: { gap: 10, justifyContent: 'space-between' },
    header: { gap: 10, paddingTop: 8 },
    top: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    purse: { flexDirection: 'row', gap: 10, paddingHorizontal: 5 },
    title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 28, lineHeight: 38 },
    filters: { flexDirection: 'row', alignItems: 'center' },
    chips: { alignItems: 'center', paddingRight: 8 },
    star: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
    starArt: { width: 132, alignItems: 'center', justifyContent: 'center' },
    starNote: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 21 },
    starName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 32 },
    starPrice: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    starAmount: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 26, lineHeight: 34 },
    ads: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    ends: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22 },
    tags: { flexDirection: 'row', gap: 10, paddingHorizontal: 4 },
    buyPrice: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: 24 },
    confirmName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 32, textAlign: 'center' },
    status: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 34 },
    statusText: { color: '#DCE6FF', fontFamily: DISPLAY_FONT, fontSize: 18, textAlign: 'center' },
  }),
);
