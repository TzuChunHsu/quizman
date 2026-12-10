/**
 * Shop: cosmetics only (never affects winning). Prices come from a server quote and are confirmed before charging.
 * Gem packs use the platform IAP via RevenueCat; gems are granted ONLY by the server webhook — the app then refreshes.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Platform } from 'react-native';
import Purchases from 'react-native-purchases';
import { Banner, Body, Button, Card, Screen, Title } from '../src/components/ui';
import { api, errorText, newKey } from '../src/lib/api';
import { APP_CONFIG } from '../src/lib/config';
import { amount, type ResourceId } from '../src/lib/remote-config.logic';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';

interface Shop {
  purchasesEnabled: boolean;
  items: {
    itemId: string;
    type: string;
    name: string;
    rarity: string;
    currency: 'coins' | 'gems' | null;
    price: number | null;
    owned: boolean;
    isDefault: boolean;
  }[];
  gemPacks: { platform: string; product_id: string; gems: number }[];
}

let rcConfigured = false;
async function ensureRevenueCat(userId: string) {
  if (rcConfigured) return;
  const apiKey = Platform.OS === 'ios' ? APP_CONFIG.revenuecatAppleKey : APP_CONFIG.revenuecatGoogleKey;
  if (!apiKey) throw new Error('購買尚未開放');
  Purchases.configure({ apiKey, appUserID: userId }); // fixed app_user_id = our user id
  rcConfigured = true;
}

export default function ShopScreen() {
  const disp = useDisplay((x) => x.display);
  const qc = useQueryClient();
  const me = useSession((s) => s.me);
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api<Shop>('/v1/shop') });
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{
    quoteId: string;
    name: string;
    price: number;
    currency: string;
    key: string;
  } | null>(null);
  const platform = Platform.OS === 'ios' ? 'app_store' : 'play_store';

  const buyGems = async (productId: string) => {
    if (!me || me.isGuest) return setMsg({ kind: 'error', text: '請先綁定帳號才能購買。' });
    try {
      await ensureRevenueCat(me.userId);
      const products = await Purchases.getProducts([productId], Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION);
      const p = products[0];
      if (!p) throw new Error('商品暫時無法購買');
      await Purchases.purchaseStoreProduct(p);
      setMsg({ kind: 'info', text: '付款完成，等待伺服器確認後入帳…' });
      // the server grants gems from the verified webhook; poll our own balance instead of trusting the client
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        await qc.invalidateQueries({ queryKey: ['me'] });
      }
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  };

  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {confirm && (
        <Card>
          <Body>
            確認以 {amount(disp, confirm.currency as ResourceId, confirm.price)} 購買「{confirm.name}」？
          </Body>
          <Button
            label="確認購買"
            onPress={async () => {
              try {
                await api('/v1/shop/purchases', {
                  method: 'POST',
                  body: { quoteId: confirm.quoteId },
                  idempotencyKey: confirm.key,
                });
                setMsg({ kind: 'success', text: '購買成功' });
                await qc.invalidateQueries();
              } catch (e) {
                setMsg({ kind: 'error', text: errorText(e) });
              }
              setConfirm(null);
            }}
          />
          <Button label="取消" kind="secondary" onPress={() => setConfirm(null)} />
        </Card>
      )}
      <Title>造型</Title>
      {shop.data?.items.map((i) => (
        <Card key={i.itemId}>
          <Body style={{ fontWeight: '700' }}>{i.name}</Body>
          <Body muted>
            {i.type} · {i.rarity}
          </Body>
          {i.owned ? (
            <Button
              label="裝備"
              kind="secondary"
              onPress={async () => {
                try {
                  await api('/v1/me/equipment', { method: 'POST', body: { slot: i.type, itemId: i.itemId } });
                  setMsg({ kind: 'success', text: '已裝備' });
                } catch (e) {
                  setMsg({ kind: 'error', text: errorText(e) });
                }
              }}
            />
          ) : (
            i.price && (
              <Button
                label={amount(disp, i.currency as ResourceId, i.price)}
                disabled={!shop.data?.purchasesEnabled}
                onPress={async () => {
                  try {
                    const q = await api<{ quoteId: string; price: number; currency: string }>('/v1/shop/quotes', {
                      method: 'POST',
                      body: { itemId: i.itemId },
                    });
                    setConfirm({ ...q, name: i.name, key: newKey() });
                  } catch (e) {
                    setMsg({ kind: 'error', text: errorText(e) });
                  }
                }}
              />
            )
          )}
        </Card>
      ))}
      <Title>{disp.resources.displayNames.gems}</Title>
      <Body muted>{disp.resources.displayNames.gems}只用於外觀與復活；所有遊戲獎勵規則與付費無關。</Body>
      {shop.data?.gemPacks
        .filter((g) => g.platform === platform)
        .map((g) => (
          <Button
            key={g.product_id}
            label={amount(disp, 'gems', g.gems)}
            onPress={() => buyGems(g.product_id)}
            disabled={!shop.data?.purchasesEnabled}
          />
        ))}
    </Screen>
  );
}
