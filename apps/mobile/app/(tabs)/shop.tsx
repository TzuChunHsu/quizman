/**
 * Shop: cosmetics only (never affects winning). Prices come from a server quote and are confirmed before charging.
 * Gem packs use the platform IAP via RevenueCat; gems are granted ONLY by the server webhook — the app then refreshes.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Purchases from 'react-native-purchases';
import { Chip, EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../../src/components/campus';
import { CostLine, HudCounter, Sheet, Tag } from '../../src/components/game';
import { Icon, ResourceIcon, type IconName } from '../../src/components/icons';
import { LinkAccountButtons } from '../../src/components/LinkAccountButtons';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { api, errorText, newKey } from '../../src/lib/api';
import { APP_CONFIG } from '../../src/lib/config';
import { LINK_TO_BUY } from '../../src/lib/link-reminder.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, palette, radius, space } from '../../src/theme';

/** Cosmetic slots (DB item_type) → zh-TW label and a placeholder mark until licensed art ships (T06-04). */
const TYPES: Record<string, { label: string; icon: IconName }> = {
  avatar: { label: '頭像', icon: 'idcard' },
  frame: { label: '頭像框', icon: 'grid' },
  nameplate: { label: '名牌', icon: 'pin' },
  profile_background: { label: '個人背景', icon: 'school' },
  battle_background: { label: '對戰背景', icon: 'flag' },
  vs_banner: { label: 'VS 橫幅', icon: 'flag' },
  answer_effect: { label: '答題演出', icon: 'sparkle' },
  victory_animation: { label: '勝利動畫', icon: 'trophy' },
  emote_pack: { label: '表情包', icon: 'chat' },
  title: { label: '稱號', icon: 'medal' },
  bundle: { label: '組合', icon: 'star' },
};
const RARITY: Record<string, { label: string; tone: 'navy' | 'corgi' | 'green' | 'red' | 'gold' }> = {
  common: { label: '一般', tone: 'navy' },
  rare: { label: '稀有', tone: 'green' },
  epic: { label: '史詩', tone: 'red' },
  legendary: { label: '傳說', tone: 'gold' },
};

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
  const names = disp.resources.displayNames;
  const qc = useQueryClient();
  const me = useSession((s) => s.me);
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api<Shop>('/v1/shop') });
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{
    quoteId: string;
    name: string;
    type: string;
    price: number;
    currency: 'coins' | 'gems';
    key: string;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const platform = Platform.OS === 'ios' ? 'app_store' : 'play_store';
  const [type, setType] = useState<string | null>(null);
  const [needLink, setNeedLink] = useState(false);
  const types = [...new Set(shop.data?.items.map((i) => i.type) ?? [])];
  const items = (shop.data?.items ?? []).filter((i) => !type || i.type === type);
  const packs = shop.data?.gemPacks.filter((g) => g.platform === platform) ?? [];
  const open = !!shop.data?.purchasesEnabled;

  const buyGems = async (productId: string) => {
    if (!me) return;
    if (me.isGuest) return setNeedLink(true); // buying needs a Google, Facebook or Apple link (2026-12-11)
    setBusy(productId);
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
    } finally {
      setBusy(null);
    }
  };

  const quote = async (i: Shop['items'][number]) => {
    // guests buy with 好寶寶貼紙 only; 滿分考卷 items need a linked account (Owner guest rules 2 and 6, 2026-12-11)
    if (me?.isGuest && i.currency === 'gems') return setNeedLink(true);
    setBusy(i.itemId);
    try {
      const q = await api<{ quoteId: string; price: number; currency: 'coins' | 'gems' }>('/v1/shop/quotes', {
        method: 'POST',
        body: { itemId: i.itemId },
      });
      setConfirm({ ...q, name: i.name, type: i.type, key: newKey() });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const purchase = async () => {
    if (!confirm) return;
    setBusy('confirm');
    try {
      await api('/v1/shop/purchases', {
        method: 'POST',
        body: { quoteId: confirm.quoteId },
        idempotencyKey: confirm.key,
      });
      setMsg({ kind: 'success', text: `買到了「${confirm.name}」，可以裝備了。` });
      await qc.invalidateQueries();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const equip = async (i: Shop['items'][number]) => {
    setBusy(i.itemId);
    try {
      await api('/v1/me/equipment', { method: 'POST', body: { slot: i.type, itemId: i.itemId } });
      setMsg({ kind: 'success', text: `已裝備「${i.name}」。` });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const balance = confirm && me?.wallet ? me.wallet[confirm.currency] : undefined;

  return (
    <Screen edges={[]}>
      <View style={styles.counter}>
        <View style={styles.awning}>
          {Array.from({ length: 9 }, (_, k) => (
            <View key={k} style={[styles.stripe, { backgroundColor: k % 2 ? palette.white : palette.buzzer }]} />
          ))}
        </View>
        <View style={styles.counterBody}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.sign}>福利社</Text>
            <Text style={styles.signNote}>只賣外觀，不影響分數、速度或配對，也沒有抽獎。</Text>
          </View>
          {me?.wallet ? (
            <View style={{ gap: space.xs }}>
              <HudCounter r={{ kind: 'coins', label: names.coins, value: String(me.wallet.coins) }} />
              <HudCounter r={{ kind: 'gems', label: names.gems, value: String(me.wallet.gems) }} />
            </View>
          ) : null}
        </View>
      </View>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {shop.data && !open && <Banner kind="info" text="購買尚未開放，先逛逛；已擁有的造型可以照常裝備。" />}

      <SectionTitle>造型</SectionTitle>
      {shop.isLoading ? (
        <SkeletonRows rows={3} />
      ) : shop.error ? (
        <ErrorView text={errorText(shop.error)} onRetry={() => void shop.refetch()} />
      ) : (
        <>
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
          {items.length === 0 && <EmptyView text="這一格貨架還是空的，之後上架會出現在這裡。" />}
          <View style={styles.shelf}>
            {items.map((i) => {
              const t = TYPES[i.type];
              const r = RARITY[i.rarity];
              return (
                <View key={i.itemId} style={styles.item}>
                  <View style={styles.preview} accessible accessibilityLabel={`${t?.label ?? i.type}預覽`}>
                    <Icon name={t?.icon ?? 'star'} size={34} color={palette.navy} />
                    {i.owned ? (
                      <View style={styles.owned}>
                        <Icon name="check" size={12} color={palette.white} strokeWidth={3.5} />
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.itemName} numberOfLines={2}>
                    {i.name}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
                    <Tag text={t?.label ?? i.type} tone="navy" />
                    {r ? <Tag text={r.label} tone={r.tone} /> : null}
                  </View>
                  <View style={{ flex: 1 }} />
                  {i.owned ? (
                    <Button
                      label="裝備"
                      kind="secondary"
                      compact
                      busy={busy === i.itemId}
                      onPress={() => void equip(i)}
                    />
                  ) : i.price && i.currency ? (
                    <PriceButton
                      kind={i.currency}
                      label={`${i.price}`}
                      a11y={`用 ${i.price} 個${names[i.currency]}購買「${i.name}」`}
                      disabled={!open || busy === i.itemId}
                      onPress={() => void quote(i)}
                    />
                  ) : (
                    <Text style={styles.notForSale}>非賣品</Text>
                  )}
                </View>
              );
            })}
          </View>

          <SectionTitle>{names.gems}</SectionTitle>
          <Body muted small>
            {names.gems}只用於外觀與復活；遊戲獎勵的規則和有沒有付費無關。
          </Body>
          {me?.isGuest ? (
            <Button label="綁定帳號後才能儲值" kind="secondary" onPress={() => setNeedLink(true)} />
          ) : packs.length === 0 ? (
            <EmptyView text={`${names.gems}組合還沒上架。`} />
          ) : (
            <View style={styles.packs}>
              {packs.map((g) => (
                <Pressable
                  key={g.product_id}
                  onPress={() => void buyGems(g.product_id)}
                  disabled={!open || busy === g.product_id}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !open }}
                  accessibilityLabel={`購買 ${g.gems} 張${names.gems}`}
                  style={({ pressed }) => [styles.pack, !open && { opacity: 0.55 }, pressed && styles.packPressed]}
                >
                  <ResourceIcon kind="gems" size={40} />
                  <Text style={styles.packNum}>{g.gems.toLocaleString('zh-TW')}</Text>
                  <Text style={styles.packLabel}>張{names.gems}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </>
      )}

      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} title="確定要買？">
        {confirm && (
          <>
            <View style={styles.confirmItem}>
              <View style={styles.preview}>
                <Icon name={TYPES[confirm.type]?.icon ?? 'star'} size={34} color={palette.navy} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.itemName}>{confirm.name}</Text>
                <Body muted small>
                  {TYPES[confirm.type]?.label ?? confirm.type}
                </Body>
              </View>
            </View>
            <CostLine
              kind={confirm.currency}
              label={names[confirm.currency]}
              cost={confirm.price}
              left={balance !== undefined ? balance - confirm.price : undefined}
              leftLabel="買完剩"
            />
            <Button label="確認購買" busy={busy === 'confirm'} onPress={() => void purchase()} />
            <Button label="先不要" kind="quiet" onPress={() => setConfirm(null)} />
          </>
        )}
      </Sheet>

      <Sheet visible={needLink && !!me?.isGuest} onClose={() => setNeedLink(false)} title="先綁定帳號">
        <Body>{LINK_TO_BUY}</Body>
        <LinkAccountButtons onLinked={() => setNeedLink(false)} />
        <Button label="先不要" kind="quiet" onPress={() => setNeedLink(false)} />
      </Sheet>
    </Screen>
  );
}

/** A price tag on the shelf: the resource icon and the number, printed on a small buzzer plate. */
function PriceButton({
  kind,
  label,
  a11y,
  disabled,
  onPress,
}: {
  kind: 'coins' | 'gems';
  label: string;
  a11y: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.price, disabled && { opacity: 0.5 }, pressed && styles.pricePressed]}
    >
      <ResourceIcon kind={kind} size={20} />
      <Text style={styles.priceText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  counter: {
    borderRadius: radius.tile,
    overflow: 'hidden',
    backgroundColor: palette.plaster,
    borderWidth: 1,
    borderColor: palette.line,
    borderBottomWidth: 1 + lip.md,
  },
  awning: { flexDirection: 'row', height: 14 },
  stripe: { flex: 1, borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
  counterBody: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  sign: { fontFamily: DISPLAY_FONT, fontSize: font.title + 4, color: palette.buzzerDeep, letterSpacing: 6 },
  signNote: { color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  shelf: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  item: {
    width: '48.5%',
    flexGrow: 1,
    flexBasis: 150,
    maxWidth: '50%',
    minHeight: 220,
    backgroundColor: palette.plaster,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: palette.line,
    borderBottomWidth: 1 + lip.sm,
    padding: space.sm + 2,
    gap: space.xs + 2,
  },
  preview: {
    height: 84,
    minWidth: 84,
    borderRadius: radius.md,
    backgroundColor: palette.navySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  owned: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: palette.correct,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemName: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
  notForSale: { color: palette.inkSoft, fontSize: font.small, textAlign: 'center', paddingVertical: space.sm },
  price: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    minHeight: 44,
    borderRadius: radius.md,
    backgroundColor: palette.white,
    borderWidth: 2,
    borderColor: palette.buzzer,
    borderBottomWidth: 2 + lip.sm,
  },
  pricePressed: { borderBottomWidth: 2, marginTop: lip.sm },
  priceText: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.buzzerDeep },
  packs: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  pack: {
    flexGrow: 1,
    flexBasis: 96,
    alignItems: 'center',
    gap: 2,
    paddingVertical: space.md,
    backgroundColor: palette.plaster,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: palette.line,
    borderBottomWidth: 1 + lip.md,
  },
  packPressed: { borderBottomWidth: 1, marginTop: lip.md },
  packNum: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: palette.ink },
  packLabel: { color: palette.inkSoft, fontSize: font.small },
  confirmItem: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
