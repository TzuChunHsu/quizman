import { useClaimGate } from '../src/lib/use-claim-gate';
import { refreshGrant } from '../src/lib/reward-refresh';
import { CutPanel } from '../src/components/block';
import { showPrize } from '../src/components/RewardChest';
/**
 * Official mailbox (NEW-MAIL-05): official notices, event rewards and maintenance compensation. Rewards
 * waiting to be claimed sort first and have the gold rim.
 * The server decides what the player can see and claim. Claims send an Idempotency-Key, so a retry never pays twice.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows } from '../src/components/campus';
import { Tag } from '../src/components/game';
import { Icon, ResourceIcon } from '../src/components/icons';
import { Banner, TransientNotice, Button, Screen } from '../src/components/ui';
import { api, ApiError, errorText, newKey, serverClock } from '../src/lib/api';
import { profileQueryOptions } from '../src/lib/profile-query';
import {
  attachmentParts,
  claimAllText,
  claimErrorText,
  expiryText,
  KIND_LABEL,
  sentText,
  sortMail,
  type ClaimAllResult,
  type MailItem,
  type MailKind,
  type MailList,
} from '../src/lib/mail.logic';
import type { Me } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { announceGain } from '../src/state/feedback';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../src/theme';

const KIND_TONE: Record<MailKind, 'navy' | 'corgi' | 'green'> = {
  NOTICE: 'navy',
  EVENT_REWARD: 'corgi',
  MAINTENANCE_COMPENSATION: 'green',
};

export default function MailScreen() {
  const styles = useStyles();
  const qc = useQueryClient();
  const names = useDisplay((x) => x.display.resources.displayNames);
  const me = useQuery(profileQueryOptions((signal) => api<Me>('/v1/me', { signal })));
  const mail = useQuery({ queryKey: ['mail'], queryFn: () => api<MailList>('/v1/me/mail') });
  const [open, setOpen] = useState<string | null>(null);
  const { busy, begin, finish } = useClaimGate<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  // one key per claim attempt, kept across retries of the same tap so a lost response cannot pay twice
  const keys = useRef(new Map<string, string>());

  const toggle = (m: MailItem) => {
    setOpen((o) => (o === m.mailId ? null : m.mailId));
    if (!m.read)
      void api(`/v1/me/mail/${m.mailId}/read`, { method: 'POST', replaySafe: true })
        .then(() => {
          qc.setQueryData<MailList>(['mail'], (l) =>
            l
              ? {
                  ...l,
                  unread: Math.max(0, l.unread - 1),
                  items: l.items.map((x) => (x.mailId === m.mailId ? { ...x, read: true } : x)),
                }
              : l,
          );
          void qc.invalidateQueries({ queryKey: ['mail-count'] });
        })
        .catch(() => undefined); // read marks are cosmetic; the next load corrects them
  };

  const claim = async (m: MailItem) => {
    const key = keys.current.get(m.mailId) ?? newKey();
    keys.current.set(m.mailId, key);
    if (!begin(m.mailId)) return;
    setMsg(null);
    try {
      const r = await api<{ mailId: string; coins: number; alreadyClaimed?: boolean }>(
        `/v1/me/mail/${m.mailId}/claim`,
        { method: 'POST', idempotencyKey: key },
      );
      const userId = useSession.getState().me?.userId;
      if (userId && r && !r.alreadyClaimed && r.coins > 0)
        announceGain({ txId: `mail:${m.mailId}`, userId, kind: 'coins', amount: r.coins });
      const got = attachmentParts(m.attachments, names)
        .map((p) => p.text)
        .join('、');
      if (!r.alreadyClaimed) showPrize(got, m.attachments);
      else setMsg({ kind: 'success', text: '已領取。' });
      await refreshGrant(qc, 'mail', !!m.attachments.items?.length);
    } catch (e) {
      setMsg({ kind: 'error', text: claimErrorText(e instanceof ApiError ? e.code : undefined, errorText(e)) });
    } finally {
      finish();
    }
  };

  const claimAll = async () => {
    const key = keys.current.get('*') ?? newKey();
    keys.current.set('*', key);
    if (!begin('*')) return;
    setMsg(null);
    try {
      const r = await api<ClaimAllResult>('/v1/me/mail/claim-all', { method: 'POST', idempotencyKey: key });
      keys.current.delete('*'); // the next "全部領取" is a new request
      if (r.claimed.length) showPrize(claimAllText(r, names), r.totals);
      else setMsg({ kind: r.failed.length ? 'error' : 'success', text: claimAllText(r, names) });
      await refreshGrant(
        qc,
        'mail',
        r.claimed.some((m) => !!m.items?.granted.length),
      );
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      finish();
    }
  };

  const readAll = async () => {
    try {
      await api('/v1/me/mail/read-all', { method: 'POST', replaySafe: true });
      await refreshGrant(qc, 'inbox');
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  };

  const archive = async (m: MailItem) => {
    try {
      await api(`/v1/me/mail/${m.mailId}/archive`, { method: 'POST', replaySafe: true });
      setOpen(null);
      await refreshGrant(qc, 'inbox');
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  };

  if (mail.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={4} />
      </Screen>
    );
  if (mail.error || !mail.data)
    return (
      <Screen>
        <ErrorView text={errorText(mail.error)} onRetry={() => void mail.refetch()} />
      </Screen>
    );

  const now = serverClock.now();
  const items = sortMail(mail.data.items);
  const claimable = mail.data.claimable;

  return (
    <Screen
      footer={
        claimable > 1 ? (
          <Button
            label={`全部領取（${claimable} 封）`}
            busy={busy === '*'}
            disabled={busy !== null && busy !== '*'}
            onPress={() => void claimAll()}
          />
        ) : undefined
      }
    >
      <TransientNotice notice={msg} />
      {me.data?.isGuest && (
        <Banner
          kind="info"
          text="訪客可以收官方通知，也能領開放給所有玩家的免費獎勵和補償；有些活動只給綁定帳號的玩家。"
          action={{ label: '綁定', onPress: () => router.push('/settings?section=account') }}
        />
      )}
      <Button
        label="領取紀錄"
        kind="quiet"
        compact
        onPress={() => router.push('/mail-history')}
        style={{ alignSelf: 'flex-start' }}
      />
      {items.length === 0 ? (
        <EmptyView text="信箱是空的。官方通知、活動獎勵和維護補償會寄到這裡。" />
      ) : (
        <>
          <View style={styles.head}>
            <Text style={styles.count}>{mail.data.unread > 0 ? `${mail.data.unread} 封未讀` : '都看過了'}</Text>
            {mail.data.unread > 0 ? (
              <Button label="全部標為已讀" kind="quiet" compact onPress={() => void readAll()} />
            ) : null}
          </View>
          <View style={{ gap: space.sm }}>
            {items.map((m) => (
              <Letter
                key={m.mailId}
                m={m}
                now={now}
                names={names}
                open={open === m.mailId}
                busy={busy === m.mailId}
                locked={busy !== null && busy !== m.mailId}
                onToggle={() => toggle(m)}
                onClaim={() => void claim(m)}
                onArchive={() => void archive(m)}
              />
            ))}
          </View>
        </>
      )}
    </Screen>
  );
}

function Letter({
  m,
  now,
  names,
  open,
  busy,
  locked,
  onToggle,
  onClaim,
  onArchive,
}: {
  m: MailItem;
  now: number;
  names: { coins: string; play_credit: string; gems?: string };
  open: boolean;
  busy: boolean;
  locked: boolean;
  onToggle: () => void;
  onClaim: () => void;
  onArchive: () => void;
}) {
  const styles = useStyles();
  const parts = attachmentParts(m.attachments, names);
  const due = expiryText(m, now);
  const state = m.claimable ? '附件未領取' : m.claimed ? '附件已領取' : m.read ? '已讀' : '未讀';
  const archivable = !m.claimable;
  return (
    <CutPanel gold={m.claimable} tone={m.read && !m.claimable ? 'deep' : 'panel'} style={{ gap: space.sm }}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${KIND_LABEL[m.kind]}，${m.title}，${sentText(m.sentAt, now)}，${state}${due ? `，${due}` : ''}`}
        style={styles.letterHead}
      >
        <Icon name="mail" size={46} />
        <View style={{ flex: 1, gap: 6 }}>
          <View style={styles.tagRow}>
            <Tag text={KIND_LABEL[m.kind]} tone={KIND_TONE[m.kind]} />
            <Text style={styles.when}>{sentText(m.sentAt, now)}</Text>
            {due ? <Text style={styles.due}>{due}</Text> : null}
          </View>
          <Text style={styles.title} numberOfLines={open ? undefined : 2}>
            {m.title}
          </Text>
          {parts.length > 0 ? (
            <View style={styles.attachRow}>
              {parts.map((p) => (
                <View key={p.kind + p.text} style={[styles.attach, m.claimed && { opacity: 0.6 }]}>
                  {p.kind === 'item' ? <Icon name="gift" size={26} /> : <ResourceIcon kind={p.kind} size={28} />}
                  <Text style={styles.attachText}>{p.text}</Text>
                </View>
              ))}
              {m.claimed ? <Text style={styles.claimed}>已領取</Text> : null}
            </View>
          ) : null}
        </View>
      </Pressable>
      {open ? (
        <View style={styles.bodyWrap}>
          <Text style={styles.body} selectable>
            {m.body}
          </Text>
          <View style={styles.actions}>
            {archivable ? <Button label="移出信箱" kind="quiet" compact onPress={onArchive} /> : <View />}
          </View>
        </View>
      ) : null}
      {m.claimable ? <Button label="領取附件" busy={busy} disabled={locked} onPress={onClaim} /> : null}
    </CutPanel>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    count: { color: palette.inkSoft, fontSize: font.small, fontFamily: DISPLAY_FONT },
    letterHead: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
    when: { color: '#DCE6FF', fontSize: 15, fontFamily: DISPLAY_FONT },
    tagRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
    due: { color: '#FFE27A', fontSize: 15, fontFamily: DISPLAY_FONT },
    title: { fontFamily: DISPLAY_FONT, color: '#FFFFFF', fontSize: 20, lineHeight: 28 },
    attachRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, alignItems: 'center' },
    attach: { flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: 6 },
    attachText: { color: '#FFE27A', fontSize: 19, fontFamily: DISPLAY_FONT },
    claimed: { color: palette.inkSoft, fontSize: font.caption, fontFamily: DISPLAY_FONT },
    bodyWrap: { gap: space.sm },
    body: { fontFamily: DISPLAY_FONT, color: '#FFFFFF', fontSize: 17, lineHeight: 27 },
    actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  }),
);
