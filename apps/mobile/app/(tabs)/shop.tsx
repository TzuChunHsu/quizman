/**
 * Shop: cosmetics only (never affects winning). Prices come from a server quote and are confirmed before charging.
 * Gem packs use the platform IAP via RevenueCat; gems are granted ONLY by the server webhook — the app then refreshes.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Purchases from 'react-native-purchases';
import { Chip, EmptyView, ErrorView, LoadingView, Pill, SectionTitle } from '../../src/components/campus';
import { LinkAccountButtons } from '../../src/components/LinkAccountButtons';
import { Banner, Body, Button, Card, Screen } from '../../src/components/ui';
import { api, errorText, newKey } from '../../src/lib/api';
import { APP_CONFIG } from '../../src/lib/config';
import { LINK_TO_BUY } from '../../src/lib/link-reminder.logic';
import { amount, glyph, type ResourceId } from '../../src/lib/remote-config.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { colors, font, space } from '../../src/theme';

/** Cosmetic slots (DB item_type) → zh-TW label and a preview glyph until licensed art ships (T06-04). */
const TYPES: Record<string, { label: string; glyph: string }> = {
  avatar: { label: '頭像', glyph: '🙂' },
  frame: { label: '頭像框', glyph: '🖼️' },
  nameplate: { label: '名牌', glyph: '🏷️' },
  profile_background: { label: '個人背景', glyph: '🌄' },
  battle_background: { label: '對戰背景', glyph: '🏟️' },
  vs_banner: { label: 'VS 橫幅', glyph: '🎌' },
  answer_effect: { label: '答題演出', glyph: '✨' },
  victory_animation: { label: '勝利動畫', glyph: '🎉' },
  emote_pack: { label: '表情包', glyph: '😄' },
  title: { label: '稱號', glyph: '🎖️' },
  bundle: { label: '組合', glyph: '🎁' },
};
const RARITY: Record<string, string> = { common: '一般', rare: '稀有', epic: '史詩', legendary: '傳說' };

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

let rcUser: string | null = null;
async function ensureRevenueCat(userId: string) {
  if (rcUser === userId) return;
  if (rcUser) {
    // another account signed in since the SDK was set up: purchases must go to the account that is signed in now
    await Purchases.logIn(userId);
    rcUser = userId;
    return;
  }
  const apiKey = Platform.OS === 'ios' ? APP_CONFIG.revenuecatAppleKey : APP_CONFIG.revenuecatGoogleKey;
  if (!apiKey) throw new Error('購買尚未開放');
  Purchases.configure({ apiKey, appUserID: userId }); // fixed app_user_id = our user id
  rcUser = userId;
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
  const [type, setType] = useState<string | null>(null);
  const [needLink, setNeedLink] = useState(false);
  const types = [...new Set(shop.data?.items.map((i) => i.type) ?? [])];
  const items = (shop.data?.items ?? []).filter((i) => !type || i.type === type);

  const buyGems = async (productId: string) => {
    if (!me) return;
    if (me.isGuest) return setNeedLink(true); // buying needs a Google, Facebook or Apple link (2026-12-11)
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

  if (shop.isLoading) return <Screen edges={[]}>{<LoadingView />}</Screen>;
  if (shop.error)
    return <Screen edges={[]}>{<ErrorView text={errorText(shop.error)} onRetry={() => void shop.refetch()} />}</Screen>;

  return (
    <Screen edges={[]}>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {me?.wallet && (
        <View style={styles.wallet}>
          <Pill
            glyph={glyph(disp, 'coins')}
            label={disp.resources.displayNames.coins}
            value={String(me.wallet.coins)}
          />
          <Pill glyph={glyph(disp, 'gems')} label={disp.resources.displayNames.gems} value={String(me.wallet.gems)} />
        </View>
      )}
      <Body muted>福利社只賣外觀：不影響分數、速度或配對，也沒有隨機抽獎。</Body>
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
      <SectionTitle>造型</SectionTitle>
      <View style={styles.chips}>
        <Chip label="全部" selected={type === null} onPress={() => setType(null)} />
        {types.map((t) => (
          <Chip
            key={t}
            label={TYPES[t]?.label ?? t}
            selected={type === t}
            onPress={() => setType(type === t ? null : t)}
          />
        ))}
      </View>
      {items.length === 0 && <EmptyView text="這個分類還沒有商品" glyph="🛍️" />}
      {items.map((i) => (
        <Card key={i.itemId}>
          <View style={styles.item}>
            <View style={styles.preview} accessibilityLabel={`${TYPES[i.type]?.label ?? i.type}預覽`}>
              <Text style={{ fontSize: 30 }}>{TYPES[i.type]?.glyph ?? '🎁'}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Body style={{ fontWeight: '800' }}>{i.name}</Body>
              <Text style={styles.meta}>
                {TYPES[i.type]?.label ?? i.type} · {RARITY[i.rarity] ?? i.rarity}
                {i.owned ? '　✓ 已擁有' : ''}
              </Text>
            </View>
          </View>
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
      <SectionTitle>{disp.resources.displayNames.gems}</SectionTitle>
      <Body muted>{disp.resources.displayNames.gems}只用於外觀與復活；所有遊戲獎勵規則與付費無關。</Body>
      {needLink && me?.isGuest && (
        <Card>
          <Body>{LINK_TO_BUY}</Body>
          <LinkAccountButtons onLinked={() => setNeedLink(false)} />
          <Button label="取消" kind="secondary" onPress={() => setNeedLink(false)} />
        </Card>
      )}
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

const styles = StyleSheet.create({
  wallet: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  item: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  preview: {
    width: 60,
    height: 60,
    borderRadius: 12,
    backgroundColor: colors.paperDeep,
    borderWidth: 1,
    borderColor: colors.rule,
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: { color: colors.inkMuted, fontSize: font.small },
});
