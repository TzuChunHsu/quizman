/**
 * 儲值與禮包 (docs/MONETIZATION_PLAN.md): 首儲大禮包, 俱樂部月卡, the limited packs and the 汪鑽 packs, each showing the
 * things themselves. No countdown timers, no crossed-out prices, nothing random.
 *
 * Buying goes through App Store or Google Play (native-iap.ts); the server verifies the store's evidence and grants.
 * While purchases are off nothing is listed (App Review 2.1: no goods that cannot be bought), and no page links here.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { EmptyView, ErrorView, SkeletonRows } from '../src/components/campus';
import { ClubCard } from '../src/components/liveops';
import { Sheet } from '../src/components/game';
import { ClubPassCard, GemPackGrid, PackCard } from '../src/components/store-cards';
import { LinkAccountButtons } from '../src/components/LinkAccountButtons';
import { Banner, TransientNotice, Body, Button, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { useLiveOps } from '../src/lib/liveops';
import { LINK_TO_BUY } from '../src/lib/link-reminder.logic';
import {
  nativeApi,
  nativeIapLinked,
  nativeStore,
  recoverStorePurchases,
  storePlatform,
  withStore,
} from '../src/lib/native-iap';
import { buyNativeProduct, nativeResultText } from '../src/lib/native-iap.logic';
import { referencePrice, sortStore, STORE_QUERY_KEYS, type GemPackRow } from '../src/lib/store.logic';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';

interface ShopView {
  purchasesEnabled: boolean;
  gemPacks: GemPackRow[];
}

export default function StoreScreen() {
  const router = useRouter();
  const d = useDisplay((x) => x.display);
  const names = d.resources.displayNames;
  const club = d.clubPass;
  const me = useSession((s) => s.me);
  const liveops = useLiveOps();
  const qc = useQueryClient();
  const shop = useQuery({
    queryKey: ['shop', 'store', me?.userId],
    queryFn: ({ signal }) => api<ShopView>('/v1/shop?includeItems=false', { signal }),
    enabled: !!me,
  });
  const sorted = sortStore(shop.data?.gemPacks ?? [], storePlatform);
  const ids = [sorted.starter, sorted.club, ...sorted.bundles, ...sorted.packs]
    .filter(Boolean)
    .map((r) => r!.product_id);
  const open = !!shop.data?.purchasesEnabled && nativeIapLinked();
  const prices = useQuery({
    queryKey: ['store-prices', me?.userId, ids.join(',')],
    queryFn: () => nativeStore.prices(ids),
    enabled: !!me && !me.isGuest && open && ids.length > 0,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [needLink, setNeedLink] = useState(false);
  const refresh = () => Promise.all(STORE_QUERY_KEYS.map((key) => qc.invalidateQueries({ queryKey: [key] })));
  const buyer = open && !me?.isGuest ? me?.userId : undefined;
  // StoreRecovery already ran at launch; here the player is also told about a payment that is still being confirmed
  useEffect(() => {
    if (!buyer) return;
    let live = true;
    void recoverStorePurchases()
      .then((r) => {
        if (live && r?.held) setMsg({ kind: 'info', text: '有付款正在確認中，完成後會自動入帳。' });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [buyer]);
  const available = (row: GemPackRow) => open && !busy && (me?.isGuest || !!prices.data?.[row.product_id]);

  const price = (r: GemPackRow) => prices.data?.[r.product_id] ?? referencePrice(r) ?? '';
  const buy = async (r: GemPackRow) => {
    if (!me) return;
    if (me.isGuest) return setNeedLink(true);
    if (!available(r)) return;
    const userId = me.userId;
    const same = () => useSession.getState().me?.userId === userId;
    setBusy(r.product_id);
    setMsg(null);
    try {
      const result = await withStore(() =>
        buyNativeProduct(nativeApi, nativeStore, r.product_id, () => {
          if (!same()) throw new Error('帳號已變更，請重新確認。');
        }),
      );
      if (result === null) return setMsg({ kind: 'info', text: '上一筆付款還在入帳，請稍候再試。' });
      const text = nativeResultText(result);
      if (text && same()) setMsg(text);
      if (result === 'GRANTED' || result === 'REFUNDED') await refresh();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  /** Everything bought belongs to the account; this finishes a payment the store still holds, e.g. after a new phone. */
  const restore = async () => {
    if (busy) return;
    setBusy('restore');
    setMsg(null);
    try {
      const r = await recoverStorePurchases();
      await refresh();
      setMsg(
        r?.held
          ? { kind: 'info', text: '有付款正在確認中，完成後會自動入帳。' }
          : { kind: 'success', text: '檢查完成，買過的內容都在這個帳號裡。' },
      );
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen title="儲值與禮包" onClose={() => (router.canGoBack() ? router.back() : router.replace('/shop'))}>
      <View style={{ gap: 16, paddingBottom: 24 }}>
        <TransientNotice notice={msg} />
        {me &&
          !me.isGuest &&
          (liveops.error && !liveops.data ? (
            <ErrorView text={errorText(liveops.error)} onRetry={() => void liveops.refetch()} />
          ) : (
            <ClubCard liveops={liveops.data} onMessage={setMsg} />
          ))}
        {me?.isGuest ? (
          <Banner
            kind="info"
            text="儲值要先綁定 Google、Facebook 或 Apple 帳號。"
            action={{ label: '綁定', onPress: () => setNeedLink(true) }}
          />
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
        ) : me?.isGuest ? null : !open ? (
          <EmptyView text="目前沒有可以購買的商品。" />
        ) : (
          <>
            {sorted.starter ? (
              <PackCard
                row={sorted.starter}
                tone="starter"
                kicker="第一次儲值限定"
                price={price(sorted.starter)}
                disabled={!available(sorted.starter)}
                busy={busy === sorted.starter.product_id}
                onBuy={() => void buy(sorted.starter!)}
              />
            ) : null}
            {sorted.club && club ? (
              <ClubPassCard
                row={sorted.club}
                perks={club}
                price={price(sorted.club)}
                disabled={!available(sorted.club)}
                busy={busy === sorted.club.product_id}
                onBuy={() => void buy(sorted.club!)}
              />
            ) : null}
            {sorted.bundles.map((r) => (
              <PackCard
                key={r.product_id}
                row={r}
                tone="bundle"
                kicker={r.extras?.purchaseLimit ? `限購 ${r.extras.purchaseLimit} 次` : '可以重複買'}
                price={price(r)}
                disabled={!available(r)}
                busy={busy === r.product_id}
                onBuy={() => void buy(r)}
              />
            ))}
            {sorted.packs.length ? (
              <GemPackGrid
                rows={sorted.packs}
                price={price}
                available={available}
                busy={busy}
                onBuy={(r) => void buy(r)}
              />
            ) : (
              <EmptyView text={`${names.gems}組合還沒上架。`} />
            )}
            <Body muted small>
              {names.gems}可以換造型、復活和靈感，不影響分數、配對或排名。全部是一次性購買，不會自動續訂。付款金額以 App
              Store 或 Google Play 顯示的為準。
            </Body>
            <Button label="恢復購買" kind="quiet" compact busy={busy === 'restore'} onPress={() => void restore()} />
          </>
        )}
      </View>

      <Sheet visible={needLink && !!me?.isGuest} onClose={() => setNeedLink(false)} title="先綁定帳號">
        <Body>{LINK_TO_BUY}</Body>
        <LinkAccountButtons onLinked={() => setNeedLink(false)} />
        <Button label="先不要" kind="quiet" onPress={() => setNeedLink(false)} />
      </Sheet>
    </Screen>
  );
}
