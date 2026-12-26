/** The 推薦邀請碼 field and the one-time question a new player sees in the lobby (ADR 0033). */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { api, ApiError, errorText, newKey } from '../lib/api';
import { friendCodeInput, normalizeFriendCode, socialErrorText, taipeiDate } from '../lib/social.logic';
import { stageChrome as ink } from '../lib/stage-chrome';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font } from '../theme';
import { Dialog } from './game';
import { Banner, Body, Button } from './ui';

export interface ReferralPrize {
  coins: number;
  credits: number;
  gems?: number;
  items: { itemId: string; name: string; type: string }[];
}

export interface ReferralStatus {
  code: string;
  display: string;
  linked: boolean;
  campaign: {
    campaignId: string;
    title: string;
    rulesText: string;
    status: 'ACTIVE' | 'PAUSED' | 'NOT_STARTED';
    startsAt: string;
    endsAt: string;
    qualify: { games: number; days: number; windowDays: number };
    maxRewardedInvites: number;
    inviteeReward: boolean;
    inviteePrize?: ReferralPrize | null;
    milestones: { count: number; reached: boolean; granted: boolean; prize?: ReferralPrize | null }[];
  } | null;
  invited: number;
  qualified: number;
  records: { nickname: string; status: string; boundAt: string; linked?: boolean; games: number; days: number }[];
  myInviter: {
    nickname: string;
    status: string;
    boundAt: string;
    progress: { games: number; days: number; reason: string | null } | null;
    rewarded: boolean;
  } | null;
  canBind: { allowed: boolean; reason: string | null; deadline: string };
}

export const referralError = (e: unknown) =>
  e instanceof ApiError ? socialErrorText(e.code, e.details, errorText(e)) : errorText(e);

export function useReferralStatus(enabled = true) {
  const userId = useSession((x) => x.me?.userId);
  return useQuery({
    queryKey: ['referral', userId],
    queryFn: ({ signal }) => api<ReferralStatus>('/v1/referral', { signal }),
    enabled: enabled && !!userId,
  });
}

/**
 * The 推薦邀請碼（選填） field: preview names the inviter, then a dialog asks for confirmation. One Idempotency-Key
 * per code is kept across network retries. `initial` comes from a /f/CODE link or the a friend's invite.
 */
export function ReferralEntry({
  initial,
  deadline,
  onBound,
}: {
  initial?: string;
  deadline: string;
  onBound: (inviter: string) => void;
}) {
  const [input, setInput] = useState(friendCodeInput(initial ?? ''));
  const [preview, setPreview] = useState<{ code: string; nickname: string; level: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const key = useRef<{ code: string; key: string } | null>(null);
  const code = normalizeFriendCode(input);

  const check = async () => {
    if (!code) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ nickname: string; level: number }>('/v1/referral/preview', {
        method: 'POST',
        body: { code },
      });
      setPreview({ code, nickname: r.nickname, level: r.level });
    } catch (e) {
      setErr(referralError(e));
    } finally {
      setBusy(false);
    }
  };
  const bind = async () => {
    if (!preview) return;
    if (key.current?.code !== preview.code) key.current = { code: preview.code, key: newKey() };
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ inviter: string }>('/v1/referral/bind', {
        method: 'POST',
        body: { code: preview.code, confirm: true },
        idempotencyKey: key.current.key,
      });
      key.current = null;
      setPreview(null);
      onBound(r.inviter);
    } catch (e) {
      if (e instanceof ApiError && e.code !== 'NETWORK') key.current = null;
      setPreview(null);
      setErr(referralError(e));
    } finally {
      setBusy(false);
    }
  };

  if (preview)
    return (
      <View style={{ gap: 10 }}>
        <Text style={styles.ask}>邀請你的人是</Text>
        <Text style={styles.readBack}>
          {preview.nickname}　<Text style={styles.meta}>等級 {preview.level}</Text>
        </Text>
        <Body muted small>
          確認後就不能更改。這不會讓你們自動成為好友；你可以另外加對方好友。
        </Body>
        <Button label="確認綁定" busy={busy} onPress={() => void bind()} />
        <Button label="修改" kind="quiet" onPress={() => setPreview(null)} />
      </View>
    );
  return (
    <View style={{ gap: 10 }}>
      <Body muted small>
        填入邀請你的朋友的好友碼，{taipeiDate(deadline)} 前都可以填，填寫後無法更改。
      </Body>
      {err && <Banner kind="error" text={err} />}
      <TextInput
        value={input}
        onChangeText={(t) => setInput(friendCodeInput(t))}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        maxLength={9}
        placeholder="ABCD-2345"
        placeholderTextColor="#9DB4FF"
        accessibilityLabel="推薦邀請碼，8 個英文字母或數字"
        returnKeyType="next"
        onSubmitEditing={() => void check()}
        style={styles.input}
      />
      <Button label="確認邀請人" busy={busy} disabled={!code} onPress={() => void check()} />
    </View>
  );
}

/**
 * Asked once, on the lobby, after a new player has signed in (Owner 2026-12-21: never on the login page). Closing it
 * is final for this device; the same field stays in 設定 → 帳號 → 推薦邀請碼 while the server still accepts one.
 */
export function ReferralPrompt({ allowed, onOpenChange }: { allowed: boolean; onOpenChange: (open: boolean) => void }) {
  const enabled = useDisplay((x) => x.display.referralsEnabled);
  const userId = useSession((x) => x.me?.userId);
  const key = userId ? `quizman:referral-asked:${userId}` : null;
  // once this device has asked (or a code can no longer be entered), no launch asks the server about it again
  const [unasked, setUnasked] = useState<string | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void AsyncStorage.getItem(key)
      .then((seen) => {
        if (live && seen === null) setUnasked(key);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key]);
  const status = useReferralStatus(enabled && !!key && unasked === key).data;
  const can = !!status?.canBind.allowed && !status.myInviter;
  const [open, setOpen] = useState(false);
  const [bound, setBound] = useState<string | null>(null);
  const never = !!status && !can;
  useEffect(() => {
    if (never && key) void AsyncStorage.setItem(key, '1').catch(() => undefined);
  }, [never, key]);
  useEffect(() => {
    if (!enabled || !allowed || !can || !key || unasked !== key || open) return;
    let live = true;
    void AsyncStorage.getItem(key)
      .then(async (seen) => {
        if (seen !== null || !live) return;
        setOpen(true);
        await AsyncStorage.setItem(key, '1');
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [allowed, can, key, enabled, open, unasked]);
  // Native dialogs sit above the root views. Hide on the same render as
  // an urgent gate, even if the referral has already been presented.
  const visible = open && allowed && enabled && !!status;
  useEffect(() => {
    if (visible) {
      onOpenChange(true);
      return;
    }
    const timer = setTimeout(() => onOpenChange(false), 400);
    return () => clearTimeout(timer);
  }, [visible, onOpenChange]);
  const close = () => {
    setOpen(false);
    setUnasked(null);
  };
  if (!status) return null;
  return (
    <Dialog visible={visible} title={bound ? '綁定好了' : '有朋友推薦你來嗎？'} onClose={close}>
      {bound ? (
        <>
          <Body>邀請人是 {bound}。完成條件後，獎勵會寄到官方信箱。</Body>
          <Button label="知道了" onPress={close} />
        </>
      ) : (
        <>
          <ReferralEntry deadline={status.canBind.deadline} onBound={setBound} />
          <Button label="沒有，直接開始" kind="quiet" onPress={close} />
          <Body muted small>
            之後想填，到設定的「帳號」就找得到。
          </Body>
        </>
      )}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  ask: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.body, textAlign: 'center' },
  readBack: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.title, textAlign: 'center' },
  meta: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.small },
  input: {
    borderBottomWidth: 4,
    borderBottomColor: '#4A78EC',
    minHeight: 56,
    borderRadius: 8,
    backgroundColor: '#0B1B5E',
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: font.title,
    letterSpacing: 4,
    textAlign: 'center',
  },
});
