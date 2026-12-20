/**
 * 儲值與禮包 (docs/MONETIZATION_PLAN.md, docs/UI_REBRAND_GUIDE.md §Store): 破冰首儲包, 俱樂部月卡 and the 汪鑽 packs
 * on one calm page. One recommended pack, no countdown timers, no fake discounts, every perk written out.
 *
 * Buying goes through App Store / Google Play (RevenueCat); the server grants everything from the verified webhook.
 * IAP-05: when the server selects the native provider and this build carries StoreKit (native-iap profile only), iOS
 * buys through native-iap.ts instead, and the server grants from Apple's signed transaction. Never both at once.
 * BLOCKED until the products exist in App Store Connect / Play Console and the SKUs are mapped in the CMS: while
 * purchases are off the page still shows what each product would give, with buttons disabled and a plain notice.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows } from '../../src/components/campus';
import { Sheet, Tag } from '../../src/components/game';
import { ResourceIcon } from '../../src/components/icons';
import { LinkAccountButtons } from '../../src/components/LinkAccountButtons';
import { TransactionRecoveryBanner } from '../../src/components/loading';
import { Banner, Body, Button, Card, Floor } from '../../src/components/ui';
import { api, errorText } from '../../src/lib/api';
import { LINK_TO_BUY } from '../../src/lib/link-reminder.logic';
import { transitionTransactionOnTimeout } from '../../src/lib/loading.logic';
import { nativeApi, nativeIapLinked, nativeStore } from '../../src/lib/native-iap';
import { buyNativeProduct, nativeResultText, recoverNativePurchases } from '../../src/lib/native-iap.logic';
import { buyProduct, purchasesConfigured, storePlatform, storePrices } from '../../src/lib/purchases';
import {
  checkPendingReceipt,
  clearPendingReceipt,
  restorePendingReceipts,
  savePendingReceipt,
  type PendingReceipt,
} from '../../src/lib/receipt-recovery';
import { bonusText, itemName, referencePrice, sortStore, type GemPackRow } from '../../src/lib/store.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { contentColumn, font, makeThemedStyles, radius, space } from '../../src/theme';

const receiptStorage = {
  getItem: SecureStore.getItemAsync,
  setItem: SecureStore.setItemAsync,
  removeItem: SecureStore.deleteItemAsync,
};
const nativeReceiptStorage = Platform.OS === 'ios' || Platform.OS === 'android';
let activeStoreOperation = false;

interface ShopView {
  purchasesEnabled: boolean;
  /** which store path sells top-ups; null while top-ups are closed (older servers omit it: RevenueCat) */
  storeProvider?: 'revenuecat' | 'native' | null;
  gemPacks: GemPackRow[];
}

export default function StoreScreen() {
  const styles = useStyles();
  const d = useDisplay((x) => x.display);
  const names = d.resources.displayNames;
  const club = d.clubPass;
  const me = useSession((s) => s.me);
  const qc = useQueryClient();
  const shop = useQuery({
    queryKey: ['shop', 'store', me?.userId],
    queryFn: ({ signal }) => api<ShopView>('/v1/shop?includeItems=false', { signal }),
    enabled: !!me,
  });
  const sorted = sortStore(shop.data?.gemPacks ?? [], storePlatform);
  const ids = [sorted.starter, sorted.club, ...sorted.packs].filter(Boolean).map((r) => r!.product_id);
  // native only when the server selects it AND this build links StoreKit; a native selection without it stays closed
  const native = shop.data?.storeProvider === 'native' && nativeIapLinked();
  const storeReady = native || (shop.data?.storeProvider !== 'native' && purchasesConfigured());
  const prices = useQuery({
    queryKey: ['store-prices', me?.userId, native ? 'native' : 'revenuecat', ids.join(',')],
    queryFn: ({ signal }) => (native ? nativeStore.prices(ids) : storePrices(me!.userId, ids, signal)),
    enabled: !!me && !me.isGuest && storeReady && ids.length > 0 && !!shop.data?.purchasesEnabled,
  });
  const userId = me?.userId;
  const stored = useQuery({
    queryKey: ['private-pending-receipts', userId],
    enabled: nativeReceiptStorage && !!userId && !me?.isGuest,
    queryFn: () => restorePendingReceipts(receiptStorage, userId!),
    retry: false,
    staleTime: 0,
    refetchOnMount: 'always',
    gcTime: 0,
    meta: { persist: false },
  });
  const activeOperation = useRef(false);
  const [pendingReceipt, setPendingReceipt] = useState<PendingReceipt | null>(null);
  // every unfinished receipt of this account (v2 list); a second purchase never overwrites the first
  const local = pendingReceipt?.userId === userId ? pendingReceipt : null;
  const pendingList: PendingReceipt[] = [
    ...(stored.data ?? []),
    ...(local && !stored.data?.some((r) => r.transactionId === local.transactionId) ? [local] : []),
  ];
  const pending = pendingList[0] ?? null;
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [needLink, setNeedLink] = useState(false);
  const open = !!shop.data?.purchasesEnabled && storeReady;
  const nativeUser = native && !!userId && !me?.isGuest ? userId : null;
  // StoreKit replays unfinished transactions; settle them whenever the page opens for a linked account.
  useEffect(() => {
    if (!nativeUser || activeStoreOperation) return;
    let live = true;
    activeStoreOperation = true;
    void recoverNativePurchases(nativeApi, nativeStore)
      .then(async (r) => {
        if (!live) return;
        if (r.held > 0) setMsg({ kind: 'info', text: '有付款正在確認中，完成後會自動入帳。' });
        if (r.granted + r.refunded > 0)
          await Promise.all(
            ['shop', 'me', 'credits', 'liveops', 'inventory'].map((key) => qc.invalidateQueries({ queryKey: [key] })),
          );
      })
      .catch(() => undefined)
      .finally(() => {
        activeStoreOperation = false;
      });
    return () => {
      live = false;
    };
  }, [nativeUser, qc]);
  const available = (row: GemPackRow) =>
    open &&
    !!prices.data?.[row.product_id] &&
    !busy &&
    !pending &&
    (me?.isGuest || (nativeReceiptStorage && stored.isSuccess && !stored.isFetching));

  const price = (r: GemPackRow) => prices.data?.[r.product_id] ?? referencePrice(r) ?? '';
  const confirmReceipt = async (pending: PendingReceipt, delays: number[]) => {
    const status = await checkPendingReceipt(
      pending,
      delays,
      (userId) => useSession.getState().me?.userId === userId,
      ({ transactionId, productId }) =>
        api<{ status: 'PENDING' | 'GRANTED' | 'REFUNDED' }>('/v1/shop/delivery', {
          method: 'POST',
          body: { transactionId, platform: storePlatform, productId },
        }),
    );
    if (status !== 'GRANTED' && status !== 'REFUNDED') return;
    if (nativeReceiptStorage) {
      try {
        await clearPendingReceipt(receiptStorage, pending);
      } catch {
        return;
      }
      qc.setQueryData<PendingReceipt[]>(['private-pending-receipts', pending.userId], (list) =>
        (list ?? []).filter((r) => r.transactionId !== pending.transactionId),
      );
    }
    if (useSession.getState().me?.userId !== pending.userId) return;
    setPendingReceipt((current) => (current?.transactionId === pending.transactionId ? null : current));
    if (status === 'GRANTED') setMsg({ kind: 'success', text: '已確認入帳，請查看錢包與背包。' });
    else setMsg({ kind: 'info', text: '這筆訂單已退款。' });
    await Promise.all(
      ['shop', 'me', 'credits', 'liveops', 'inventory'].map((key) => qc.invalidateQueries({ queryKey: [key] })),
    );
  };
  const buy = async (r: GemPackRow) => {
    if (!me) return;
    if (me.isGuest) return setNeedLink(true);
    if (!available(r) || activeOperation.current || activeStoreOperation) return;
    activeOperation.current = true;
    activeStoreOperation = true;
    setBusy(r.product_id);
    setMsg(null);
    try {
      if (native) {
        const buyer = me.userId;
        const result = await buyNativeProduct(nativeApi, nativeStore, r.product_id, () => {
          if (useSession.getState().me?.userId !== buyer) throw new Error('帳號已變更，請重新確認。');
        });
        const text = nativeResultText(result);
        if (text && useSession.getState().me?.userId === buyer) setMsg(text);
        if (result === 'GRANTED' || result === 'REFUNDED')
          await Promise.all(
            ['shop', 'me', 'credits', 'liveops', 'inventory'].map((key) => qc.invalidateQueries({ queryKey: [key] })),
          );
        return;
      }
      const transactionId = await buyProduct(me.userId, r.product_id);
      const receipt = { userId: me.userId, transactionId, productId: r.product_id };
      setPendingReceipt(receipt);
      try {
        await savePendingReceipt(receiptStorage, receipt);
        qc.setQueryData<PendingReceipt[]>(['private-pending-receipts', receipt.userId], (list) => [
          ...(list ?? []).filter((r) => r.transactionId !== receipt.transactionId),
          receipt,
        ]);
      } catch {
        // Preserve the UI guard and continue checking the known receipt in this session.
      }
      await confirmReceipt(receipt, [500, 1000, 2000, 4000, 6000, 8000]);
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      activeOperation.current = false;
      activeStoreOperation = false;
      setBusy(null);
    }
  };
  const resyncReceipt = async () => {
    if (!pending || activeOperation.current || activeStoreOperation) return;
    activeOperation.current = true;
    activeStoreOperation = true;
    setBusy(pending.productId);
    try {
      for (const receipt of pendingList) await confirmReceipt(receipt, [0]);
    } finally {
      activeOperation.current = false;
      activeStoreOperation = false;
      setBusy(null);
    }
  };
  const recovery = transitionTransactionOnTimeout('SUBMITTING', 'IAP');

  return (
    <Floor>
      <ScrollView contentContainerStyle={[styles.page, contentColumn]}>
        <View style={{ gap: 4 }}>
          <Text style={styles.h1}>儲值與禮包</Text>
          <Body muted small>
            {names.gems}只用在外觀和復活，不影響分數、配對或排名。全部是一次性購買，不會自動續訂。
          </Body>
        </View>
        {pending && (
          <TransactionRecoveryBanner
            state={recovery.nextState}
            message={busy ? '正在確認這筆交易是否已入帳…' : recovery.messageZhTW}
            onResync={busy ? undefined : () => void resyncReceipt()}
          />
        )}
        {nativeReceiptStorage && stored.isError && !pending && (
          <Banner
            kind="error"
            text="目前無法讀取交易紀錄，已暫停購買。"
            action={{ label: '重新載入', onPress: () => void stored.refetch() }}
          />
        )}
        {msg && <Banner kind={msg.kind} text={msg.text} />}
        {me?.isGuest ? (
          <Banner
            kind="info"
            text="儲值要先綁定 Google、Facebook 或 Apple 帳號。"
            action={{ label: '綁定', onPress: () => setNeedLink(true) }}
          />
        ) : shop.data && !open ? (
          <Banner kind="info" text="儲值還沒開放。下面是開放後的內容，現在還不能買。" />
        ) : null}

        {open && ids.length > 0 && !prices.isLoading && ids.some((id) => !prices.data?.[id]) && (
          <Banner
            kind="info"
            text="部分商品暫時無法取得商店價格，已暫停購買。"
            action={{ label: '重新載入', onPress: () => void prices.refetch() }}
          />
        )}
        {shop.isLoading ? (
          <SkeletonRows rows={3} />
        ) : shop.error ? (
          <ErrorView text={errorText(shop.error)} onRetry={() => void shop.refetch()} />
        ) : (
          <>
            {sorted.starter && (
              <Card style={styles.feature}>
                <View style={styles.featureHead}>
                  <Text style={styles.kicker}>新玩家限購一次</Text>
                  <Text style={styles.price}>{price(sorted.starter)}</Text>
                </View>
                <Text style={styles.h2}>{sorted.starter.extras!.label}</Text>
                <View style={styles.perks}>
                  <Perk text={`${sorted.starter.gems} ${names.gems}`} />
                  {sorted.starter.extras!.credits > 0 && (
                    <Perk text={`${sorted.starter.extras!.credits} ${names.play_credit}`} />
                  )}
                  {sorted.starter.extras!.itemIds.map((id) => (
                    <Perk key={id} text={itemName(id)} />
                  ))}
                </View>
                <Button
                  label={`買${sorted.starter.extras!.label}`}
                  disabled={!available(sorted.starter)}
                  busy={busy === sorted.starter.product_id}
                  onPress={() => void buy(sorted.starter!)}
                />
              </Card>
            )}

            {sorted.club && (
              <Card style={styles.feature}>
                <View style={styles.featureHead}>
                  <Text style={styles.kicker}>{sorted.club.extras!.passDays} 天・不自動續訂</Text>
                  <Text style={styles.price}>{price(sorted.club)}</Text>
                </View>
                <Text style={styles.h2}>{sorted.club.extras!.label}</Text>
                <View style={styles.perks}>
                  <Perk text={`買下立刻得 ${sorted.club.gems} ${names.gems}`} />
                  {club && <Perk text={`每天登入領 ${club.dailyGems} ${names.gems}`} />}
                  {club && <Perk text={`${names.play_credit}自然上限 +${club.sparksCapBonus}`} />}
                  {club && <Perk text={`每天 ${club.adFreeTicketsPerDay} 張免廣告券`} />}
                  <Perk text="俱樂部徽章" />
                </View>
                <Body muted small>
                  期間內再買會接在後面延長。每天的{names.gems}要自己領，沒領的不會補發。
                </Body>
                <Button
                  label="買月卡"
                  kind="secondary"
                  disabled={!available(sorted.club)}
                  busy={busy === sorted.club.product_id}
                  onPress={() => void buy(sorted.club!)}
                />
              </Card>
            )}

            <Text style={styles.section}>{names.gems}</Text>
            {sorted.packs.length === 0 ? (
              <EmptyView text={`${names.gems}組合還沒上架。`} />
            ) : (
              <View style={styles.grid}>
                {sorted.packs.map((p) => {
                  const bonus = bonusText(p);
                  return (
                    <Pressable
                      key={p.product_id}
                      onPress={() => void buy(p)}
                      disabled={!available(p)}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !available(p) }}
                      accessibilityLabel={`${p.gems} ${names.gems}，${price(p)}${p.recommended ? '，推薦' : ''}`}
                      style={({ pressed }) => [
                        styles.pack,
                        p.recommended && styles.packRecommended,
                        !available(p) && { opacity: 0.6 },
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      {p.recommended ? <Tag text="推薦" tone="corgi" /> : <View style={{ height: 22 }} />}
                      <ResourceIcon kind="gems" size={32} />
                      <Text style={styles.packNum}>{p.gems.toLocaleString('zh-TW')}</Text>
                      <Text style={styles.packPrice}>{price(p)}</Text>
                      <Text style={styles.packBonus}>{bonus ?? ' '}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <Body muted small>
              顯示的價格在商店回應前是參考價，付款時以 App Store 或 Google Play 顯示的金額為準。
            </Body>
          </>
        )}
      </ScrollView>

      <Sheet visible={needLink && !!me?.isGuest} onClose={() => setNeedLink(false)} title="先綁定帳號">
        <Body>{LINK_TO_BUY}</Body>
        <LinkAccountButtons onLinked={() => setNeedLink(false)} />
        <Button label="先不要" kind="quiet" onPress={() => setNeedLink(false)} />
      </Sheet>
    </Floor>
  );
}

function Perk({ text }: { text: string }) {
  const styles = useStyles();
  return (
    <View style={styles.perk}>
      <View style={styles.dot} />
      <Text style={styles.perkText}>{text}</Text>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    page: { padding: space.lg, gap: space.lg, paddingBottom: space.xxxl },
    h1: { color: palette.ink, fontSize: font.display, fontWeight: '800' },
    h2: { color: palette.ink, fontSize: font.title, fontWeight: '800' },
    kicker: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700', letterSpacing: 1 },
    section: { color: palette.ink, fontSize: font.lead, fontWeight: '800', marginTop: space.sm },
    feature: { gap: space.md, borderRadius: radius.lg, padding: space.lg },
    featureHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    price: { color: palette.ink, fontSize: font.lead, fontWeight: '800' },
    perks: { gap: space.xs },
    perk: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: palette.buzzer },
    perkText: { color: palette.ink, fontSize: font.body },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    pack: {
      flexGrow: 1,
      flexBasis: 100,
      alignItems: 'center',
      gap: 4,
      padding: space.md,
      backgroundColor: palette.plaster,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: palette.line,
    },
    packRecommended: { borderColor: palette.corgi, borderWidth: 2 },
    packNum: { color: palette.ink, fontSize: font.title, fontWeight: '800' },
    packPrice: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    packBonus: { color: palette.corgiDeep, fontSize: font.caption, fontWeight: '700' },
  }),
);
