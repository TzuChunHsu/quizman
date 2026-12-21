import { showPrize } from '../src/components/RewardChest';
/**
 * 兌換碼 (ADR 0027, docs/REDEMPTION.md). Android builds, and iOS builds while flags.customRedeemIos is on; signed-in
 * players only, and only while the published release turns flags.customRedeem on; the server checks all of that again. The player types a code, reads it back in
 * a confirm dialog, and the server decides the reward. One Idempotency-Key per code is kept across network retries, so
 * a lost response can never pay twice; switching account cancels in-flight requests (api.ts) and clears the keys.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../src/components/campus';
import { Dialog } from '../src/components/game';
import { Banner, Body, Button, Screen } from '../src/components/ui';
import { api, ApiError, errorText, newKey } from '../src/lib/api';
import {
  groupedCode,
  isRedeemCodeShaped,
  normalizeRedeemInput,
  redeemEntryVisible,
  redeemErrorText,
  RedeemKeys,
  redeemSuccessText,
  type RedeemResult,
} from '../src/lib/redeem.logic';
import { useDisplay } from '../src/state/display';
import { announceGain } from '../src/state/feedback';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space, usePalette } from '../src/theme';

interface HistoryItem {
  redemptionId: string;
  title: string;
  coins: number;
  credits: number;
  redeemedAt: string;
}

const PLATFORM_HEADERS = { 'X-Client-Platform': Platform.OS };

export default function RedeemScreen() {
  const styles = useStyles();
  const palette = usePalette();
  const qc = useQueryClient();
  const me = useSession((x) => x.me);
  const display = useDisplay((x) => x.display);
  const names = display.resources.displayNames;
  const open = redeemEntryVisible({
    enabled: display.redeemEnabled,
    iosEnabled: display.redeemIosEnabled,
    platform: Platform.OS,
    isGuest: me?.isGuest ?? true,
  });
  const [code, setCode] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const keys = useRef(new RedeemKeys(newKey));
  const userId = me?.userId;

  // a different account never reuses the previous account's keys
  useEffect(() => keys.current.clear(), [userId]);

  const history = useQuery({
    queryKey: ['redeem-history', userId],
    queryFn: ({ signal }) =>
      api<{ items: HistoryItem[] }>('/v1/me/redeem/history', { signal, headers: PLATFORM_HEADERS }),
    enabled: open,
  });

  const submit = async () => {
    const c = code;
    setConfirming(false);
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<RedeemResult>('/v1/me/redeem', {
        method: 'POST',
        body: { code: c },
        idempotencyKey: keys.current.keyFor(c),
        headers: PLATFORM_HEADERS,
      });
      keys.current.settle(c);
      setCode('');
      const userId = useSession.getState().me?.userId;
      if (userId && r.coins > 0)
        announceGain({ txId: `redeem:${r.redemptionId}`, userId, kind: 'coins', amount: r.coins });
      showPrize(redeemSuccessText(r, names), {
        coins: r.coins,
        credits: r.credits.toFree + r.credits.toReserve + r.credits.pending,
        gems: r.gems,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['redeem-history'] }),
        qc.invalidateQueries({ queryKey: ['me'] }),
        qc.invalidateQueries({ queryKey: ['credits'] }),
      ]);
    } catch (e) {
      // a refusal is final for this attempt; a network failure keeps the key so "再試一次" replays the same request
      if (e instanceof ApiError && e.code !== 'NETWORK') keys.current.settle(c);
      setMsg({
        kind: 'error',
        text: e instanceof ApiError ? redeemErrorText(e.code, e.details, errorText(e)) : errorText(e),
      });
    } finally {
      setBusy(false);
    }
  };

  if (!open)
    return (
      <Screen>
        <EmptyView text={me?.isGuest ? '綁定帳號後才能使用兌換碼。' : '目前沒有開放兌換碼。'} />
      </Screen>
    );

  const ready = isRedeemCodeShaped(code);
  return (
    <Screen>
      {msg && (
        <Banner
          kind={msg.kind}
          text={msg.text}
          action={
            msg.kind === 'error' && ready && !busy ? { label: '再試一次', onPress: () => void submit() } : undefined
          }
        />
      )}
      <Body muted small>
        輸入活動或合作夥伴提供的兌換碼。獎勵由伺服器確認後直接放進你的帳號，每組兌換碼的使用次數有限。
      </Body>
      <View style={styles.row}>
        <TextInput
          value={code}
          onChangeText={(t) => setCode(normalizeRedeemInput(t))}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          maxLength={40}
          placeholder="輸入兌換碼"
          placeholderTextColor={palette.inkSoft}
          accessibilityLabel="兌換碼，英文和數字"
          returnKeyType="go"
          onSubmitEditing={() => ready && setConfirming(true)}
          style={[styles.code, code ? styles.codeFilled : null]}
        />
      </View>
      <Button label="兌換" icon="gift" busy={busy} disabled={!ready || busy} onPress={() => setConfirming(true)} />

      <SectionTitle>兌換紀錄</SectionTitle>
      {history.isLoading ? (
        <SkeletonRows rows={3} />
      ) : history.error ? (
        <ErrorView text={errorText(history.error)} onRetry={() => void history.refetch()} />
      ) : (history.data?.items.length ?? 0) === 0 ? (
        <EmptyView text="還沒有兌換紀錄。" />
      ) : (
        <View style={styles.panel}>
          {history.data!.items.map((h, i) => (
            <View key={h.redemptionId} style={[styles.item, i > 0 && styles.itemRule]}>
              <Text style={styles.title}>{h.title}</Text>
              <Text style={styles.meta}>
                {[
                  h.coins > 0 ? `${h.coins} ${names.coins}` : null,
                  h.credits > 0 ? `${h.credits} ${names.play_credit}` : null,
                ]
                  .filter(Boolean)
                  .join('、')}
                {'　'}
                {new Date(h.redeemedAt).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })}
              </Text>
            </View>
          ))}
        </View>
      )}

      <Dialog visible={confirming} title="確認兌換" onClose={() => setConfirming(false)}>
        <Body>請確認兌換碼：</Body>
        <Text style={styles.readBack} selectable>
          {groupedCode(code)}
        </Text>
        <Button label="確認兌換" icon="gift" onPress={() => void submit()} />
        <Button label="修改" kind="quiet" onPress={() => setConfirming(false)} />
      </Dialog>
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    row: { flexDirection: 'row' },
    code: {
      flex: 1,
      minHeight: 56,
      borderWidth: 2,
      borderColor: palette.navy,
      borderBottomWidth: 2 + lip.sm,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      backgroundColor: palette.plaster,
      color: palette.navy,
      fontSize: font.lead,
    },
    codeFilled: { fontFamily: DISPLAY_FONT, letterSpacing: 2 },
    panel: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      paddingHorizontal: space.md,
    },
    item: { paddingVertical: space.sm, gap: 2 },
    itemRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    title: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    meta: { color: palette.inkSoft, fontSize: font.caption },
    readBack: {
      color: palette.navy,
      fontFamily: DISPLAY_FONT,
      fontSize: font.title,
      letterSpacing: 2,
      textAlign: 'center',
    },
  }),
);
