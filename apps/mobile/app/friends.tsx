/**
 * 好友 (SOC-03, ADR 0033, docs/SOCIAL_SYSTEM.md). Four sections: 我的好友, 好友申請, 新增好友, 封鎖名單. Shown only
 * while the published release turns flags.friends on; the server checks the flag, the account and every limit again.
 * Guests can see their code but must link an account before sending or accepting requests. Adding someone always goes
 * through a lookup that names the player first, so a typo never sends a request to a stranger by surprise.
 */
import { CutPanel } from '../src/components/block';
import { GameSwitch } from '../src/components/game-switch';
import { Segmented } from '../src/components/game';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../src/components/campus';
import { PlayerBanner, PlayerSheet } from '../src/components/player-card';
import { useOpponentOutfits } from '../src/lib/cosmetics';
import type { PlayerLooks } from '../src/lib/cosmetics.logic';
import { Tag } from '../src/components/game';
import { Banner, TransientNotice, Body, Button, Screen } from '../src/components/ui';
import { api, ApiError, errorText, newKey } from '../src/lib/api';
import { pollInterval } from '../src/lib/settings.logic';
import { shareFriendCode, useSocialMe, type SocialMe } from '../src/lib/social';
import {
  friendCodeInput,
  normalizeFriendCode,
  presenceText,
  relationText,
  socialErrorText,
  taipeiDate,
  type Presence,
  type Relation,
} from '../src/lib/social.logic';
import { useDisplay } from '../src/state/display';
import { useMatchTicket } from '../src/state/match';
import { useRoomInvites } from '../src/state/room-invite';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles, radius, space, usePalette } from '../src/theme';

interface Friend {
  /** item ids of what they wear, for the first friends of the list */
  looks?: PlayerLooks;
  userId: string;
  nickname: string;
  level: number;
  since: string;
  presence: Presence;
  acceptsInvites: boolean;
}
interface Req {
  requestId: string;
  nickname: string;
  level: number;
  sentAt: string;
  expiresAt: string;
}
interface Invitation {
  invitationId: string;
  roomCode: string;
  from: string;
  expiresAt: string;
}
interface Lookup {
  nickname: string;
  level: number;
  relation: Relation;
  canRequest: boolean;
}

type Section = 'friends' | 'requests' | 'add' | 'blocked';
const SECTIONS: [Section, string][] = [
  ['friends', '好友'],
  ['requests', '申請'],
  ['add', '新增'],
  ['blocked', '封鎖'],
];

const fail = (e: unknown) => (e instanceof ApiError ? socialErrorText(e.code, e.details, errorText(e)) : errorText(e));

export default function FriendsScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ add?: string; section?: string }>();
  const enabled = useDisplay((x) => x.display.friendsEnabled);
  const me = useSession((x) => x.me);
  const guest = me?.isGuest ?? true;
  const [section, setSection] = useState<Section>(
    params.add ? 'add' : SECTIONS.some(([k]) => k === params.section) ? (params.section as Section) : 'friends',
  );
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const social = useSocialMe(enabled);

  const refresh = () => {
    // a new friend may invite right away: the heartbeat must not be in its long pause
    useRoomInvites.getState().stir();
    return Promise.all(
      ['social-me', 'friends', 'friend-requests', 'friend-invitations', 'blocks'].map((k) =>
        qc.invalidateQueries({ queryKey: [k] }),
      ),
    );
  };
  const act = async (fn: () => Promise<unknown>, success?: string) => {
    setMsg(null);
    try {
      await fn();
      if (success) setMsg({ kind: 'success', text: success });
      await refresh();
    } catch (e) {
      setMsg({ kind: 'error', text: fail(e) });
    }
  };

  if (!enabled)
    return (
      <Screen>
        <EmptyView text="好友功能還沒開放，請稍後再來。" />
      </Screen>
    );

  return (
    <Screen>
      <TransientNotice notice={msg} />
      {social.data ? (
        <MyCode code={social.data.code} display={social.data.display} />
      ) : social.error ? (
        <ErrorView text={fail(social.error)} onRetry={() => void social.refetch()} />
      ) : (
        <SkeletonRows rows={1} />
      )}
      {guest && (
        <Banner
          kind="info"
          text="綁定帳號後才能加好友。"
          action={{ label: '去綁定', onPress: () => router.push('/settings?section=account') }}
        />
      )}
      <Segmented
        label="好友分頁"
        hideLabel
        options={SECTIONS.map(([k, label]) => ({
          value: k,
          label: k === 'requests' && social.data?.counts.incoming ? `${label} ${social.data.counts.incoming}` : label,
        }))}
        value={section}
        onChange={setSection}
      />
      {section === 'friends' && <FriendsList guest={guest} social={social.data} act={act} />}
      {section === 'requests' && <Requests guest={guest} act={act} />}
      {section === 'add' && <AddFriend guest={guest} initial={params.add} onDone={refresh} />}
      {section === 'blocked' && <Blocked act={act} />}
    </Screen>
  );
}

function MyCode({ code, display }: { code: string; display: string }) {
  const styles = useStyles();
  return (
    <CutPanel cut={14} lip={5} style={styles.codeCard}>
      <Text style={styles.codeLabel}>我的好友碼</Text>
      <Text style={styles.codeText} selectable accessibilityLabel={`好友碼 ${display.split('').join(' ')}`}>
        {display}
      </Text>
      <Button label="分享好友碼" kind="secondary" compact onPress={() => void shareFriendCode(code)} />
    </CutPanel>
  );
}

function FriendsList({
  guest,
  social,
  act,
}: {
  guest: boolean;
  social: SocialMe | undefined;
  act: (fn: () => Promise<unknown>, success?: string) => Promise<void>;
}) {
  const styles = useStyles();
  const qc = useQueryClient();
  const userId = useSession((x) => x.me?.userId);
  const ticket = useMatchTicket((x) => x.t);
  const friends = useQuery({
    queryKey: ['friends', userId],
    queryFn: ({ signal }) => api<{ friends: Friend[]; nextCursor: string | null }>('/v1/friends', { signal }),
    enabled: !guest,
  });
  const [more, setMore] = useState<Friend[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  useEffect(() => {
    setMore([]);
    setCursor(friends.data?.nextCursor ?? null);
  }, [friends.data]);
  const list = [...(friends.data?.friends ?? []), ...more];
  const outfits = useOpponentOutfits(list, undefined);
  const [open, setOpen] = useState<Friend | null>(null);
  if (guest) return <EmptyView text="綁定帳號後就能開始加好友。" />;
  if (friends.isLoading) return <SkeletonRows rows={3} />;
  if (friends.error) return <ErrorView text={fail(friends.error)} onRetry={() => void friends.refetch()} />;
  const loadMore = async () => {
    if (!cursor) return;
    const page = await api<{ friends: Friend[]; nextCursor: string | null }>(
      `/v1/friends?cursor=${encodeURIComponent(cursor)}`,
    );
    setMore((m) => [...m, ...page.friends]);
    setCursor(page.nextCursor);
  };
  const confirm = (title: string, text: string, label: string, run: () => void) =>
    Alert.alert(title, text, [
      { text: '取消', style: 'cancel' },
      {
        text: label,
        style: 'destructive',
        onPress: () => {
          setOpen(null);
          run();
        },
      },
    ]);
  return (
    <>
      <SectionTitle right={social ? <Tag text={`${social.counts.friends} / ${social.limits.maxFriends}`} /> : null}>
        我的好友
      </SectionTitle>
      {ticket?.code ? (
        <Body muted small>
          點好友頭像查看檔案，或邀請好友加入房間 {ticket.code}。
        </Body>
      ) : null}
      {list.length === 0 ? (
        <EmptyView text="還沒有好友。到「新增」輸入朋友的好友碼吧！" />
      ) : (
        <View style={{ gap: 12 }}>
          {list.map((f) => (
            <PlayerBanner
              key={f.userId}
              nickname={f.nickname}
              level={f.level}
              outfit={outfits.get(f.userId)}
              bleed
              note={presenceText(f.presence)}
              onPress={() => setOpen(f)}
              right={
                ticket?.code && f.acceptsInvites ? (
                  <Button
                    label="邀請進房"
                    compact
                    onPress={() =>
                      void act(
                        () =>
                          api(`/v1/friends/${f.userId}/invite`, {
                            method: 'POST',
                            body: { roomCode: ticket.code },
                          }),
                        `已邀請 ${f.nickname}`,
                      )
                    }
                  />
                ) : (
                  <Button label="查看檔案" compact kind="quiet" onPress={() => setOpen(f)} />
                )
              }
            />
          ))}
        </View>
      )}
      <PlayerSheet userId={open?.userId ?? null} onClose={() => setOpen(null)}>
        {open ? (
          <>
            <Body muted small style={{ textAlign: 'center' }}>
              {taipeiDate(open.since)} 成為好友
            </Body>
            <View style={styles.actions}>
              <Button
                label="刪除好友"
                compact
                kind="quiet"
                onPress={() =>
                  confirm(
                    '刪除好友',
                    `確定要把 ${open.nickname} 從好友名單移除嗎？對方不會收到通知。`,
                    '刪除',
                    () => void act(() => api(`/v1/friends/${open.userId}`, { method: 'DELETE' }), '已刪除好友'),
                  )
                }
              />
              <Button
                label="封鎖"
                compact
                kind="danger"
                onPress={() =>
                  confirm(
                    '封鎖玩家',
                    `封鎖後會解除好友關係，${open.nickname} 也無法再邀請你。`,
                    '封鎖',
                    () =>
                      void act(
                        () => api('/v1/blocks', { method: 'POST', body: { userId: open.userId } }),
                        `已封鎖 ${open.nickname}`,
                      ),
                  )
                }
              />
            </View>
          </>
        ) : null}
      </PlayerSheet>
      {cursor ? <Button label="載入更多" kind="quiet" onPress={() => void loadMore().catch(() => undefined)} /> : null}
      {social ? (
        <Privacy
          settings={social.settings}
          onChange={(patch) =>
            void act(async () => {
              await api('/v1/social/settings', { method: 'PUT', body: patch });
              await qc.invalidateQueries({ queryKey: ['social-me'] });
            })
          }
        />
      ) : null}
    </>
  );
}

function Privacy({
  settings,
  onChange,
}: {
  settings: SocialMe['settings'];
  onChange: (patch: Partial<SocialMe['settings']>) => void;
}) {
  const styles = useStyles();
  const rows: [keyof SocialMe['settings'], string][] = [
    ['allowRequests', '接受好友申請'],
    ['allowRoomInvites', '接受好友的房間邀請'],
    ['showPresence', '讓好友看到我在線上'],
  ];
  return (
    <>
      <SectionTitle>隱私</SectionTitle>
      <CutPanel cut={14} lip={5} style={styles.panel}>
        {rows.map(([k, label], i) => (
          <View key={k} style={[styles.switchRow, i > 0 && styles.itemRule]}>
            <Text style={styles.title}>{label}</Text>
            <GameSwitch value={settings[k]} onValueChange={(v) => onChange({ [k]: v })} accessibilityLabel={label} />
          </View>
        ))}
      </CutPanel>
    </>
  );
}

function Requests({
  guest,
  act,
}: {
  guest: boolean;
  act: (fn: () => Promise<unknown>, success?: string) => Promise<void>;
}) {
  const styles = useStyles();
  const router = useRouter();
  const userId = useSession((x) => x.me?.userId);
  const lowData = useSession((x) => !!x.settings.lowDataMode);
  const requests = useQuery({
    queryKey: ['friend-requests', userId],
    queryFn: ({ signal }) => api<{ incoming: Req[]; outgoing: Req[] }>('/v1/friends/requests', { signal }),
    enabled: !guest,
  });
  const visible = useIsFocused() && !guest && !!userId;
  const invitations = useQuery({
    queryKey: ['friend-invitations', userId],
    queryFn: ({ signal }) => api<{ invitations: Invitation[] }>('/v1/friends/invitations', { signal }),
    enabled: visible,
    staleTime: 0,
    refetchIntervalInBackground: false,
    refetchInterval: visible ? pollInterval(lowData, 30_000) : false,
  });
  if (guest) return <EmptyView text="綁定帳號後就能收到好友申請。" />;
  if (requests.isLoading) return <SkeletonRows rows={3} />;
  if (requests.error) return <ErrorView text={fail(requests.error)} onRetry={() => void requests.refetch()} />;
  const decide = (r: Req, action: 'accept' | 'reject' | 'cancel', done: string) =>
    act(
      () =>
        api(`/v1/friends/requests/${r.requestId}/${action}`, {
          method: 'POST',
          body: {},
          idempotencyKey: newKey(),
        }),
      done,
    );
  const invites = invitations.data?.invitations ?? [];
  const { incoming, outgoing } = requests.data!;
  return (
    <>
      {invites.length > 0 && (
        <>
          <SectionTitle>房間邀請</SectionTitle>
          <CutPanel cut={14} lip={5} style={styles.panel}>
            {invites.map((iv, i) => (
              <View key={iv.invitationId} style={[styles.item, i > 0 && styles.itemRule]}>
                <Text style={styles.title}>{iv.from} 邀你加入好友房</Text>
                <Text style={styles.meta}>房號 {iv.roomCode}</Text>
                <View style={styles.actions}>
                  <Button
                    label="加入"
                    compact
                    onPress={() =>
                      void act(async () => {
                        const r = await api<{ roomCode?: string }>(
                          `/v1/friends/invitations/${iv.invitationId}/accept`,
                          { method: 'POST', body: {} },
                        );
                        if (r.roomCode) router.push(`/r/${r.roomCode}`);
                      })
                    }
                  />
                  <Button
                    label="略過"
                    compact
                    kind="quiet"
                    onPress={() =>
                      void act(() =>
                        api(`/v1/friends/invitations/${iv.invitationId}/decline`, { method: 'POST', body: {} }),
                      )
                    }
                  />
                </View>
              </View>
            ))}
          </CutPanel>
        </>
      )}
      <SectionTitle
        right={
          lowData ? (
            <Button
              label="重新整理"
              kind="quiet"
              compact
              busy={requests.isFetching || invitations.isFetching}
              onPress={() => void Promise.all([requests.refetch(), invitations.refetch()])}
            />
          ) : null
        }
      >
        收到的申請
      </SectionTitle>
      {incoming.length === 0 ? (
        <EmptyView text="目前沒有新的好友申請。" />
      ) : (
        <CutPanel cut={14} lip={5} style={styles.panel}>
          {incoming.map((r, i) => (
            <View key={r.requestId} style={[styles.item, i > 0 && styles.itemRule]}>
              <Text style={styles.title}>
                {r.nickname}　<Text style={styles.meta}>Lv.{r.level}</Text>
              </Text>
              <Text style={styles.meta}>{taipeiDate(r.sentAt)} 送出</Text>
              <View style={styles.actions}>
                <Button label="接受" compact onPress={() => void decide(r, 'accept', `已和 ${r.nickname} 成為好友`)} />
                <Button label="拒絕" compact kind="quiet" onPress={() => void decide(r, 'reject', '已拒絕申請')} />
              </View>
            </View>
          ))}
        </CutPanel>
      )}
      <SectionTitle>送出的申請</SectionTitle>
      {outgoing.length === 0 ? (
        <EmptyView text="沒有等待回覆的申請。" />
      ) : (
        <CutPanel cut={14} lip={5} style={styles.panel}>
          {outgoing.map((r, i) => (
            <View key={r.requestId} style={[styles.item, i > 0 && styles.itemRule]}>
              <Text style={styles.title}>{r.nickname}</Text>
              <Text style={styles.meta}>{taipeiDate(r.expiresAt)} 前未回覆會自動失效</Text>
              <View style={styles.actions}>
                <Button label="取消申請" compact kind="quiet" onPress={() => void decide(r, 'cancel', '已取消申請')} />
              </View>
            </View>
          ))}
        </CutPanel>
      )}
    </>
  );
}

function AddFriend({ guest, initial, onDone }: { guest: boolean; initial?: string; onDone: () => Promise<unknown> }) {
  const styles = useStyles();
  const palette = usePalette();
  const [input, setInput] = useState(friendCodeInput(initial ?? ''));
  const [found, setFound] = useState<(Lookup & { code: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  // one key per looked-up code, kept across network retries so a lost response never sends twice
  const key = useRef<{ code: string; key: string } | null>(null);
  const code = normalizeFriendCode(input);

  const lookup = async (c: string) => {
    setBusy(true);
    setMsg(null);
    setFound(null);
    try {
      setFound({ ...(await api<Lookup>('/v1/social/lookup', { method: 'POST', body: { code: c } })), code: c });
    } catch (e) {
      setMsg({ kind: 'error', text: fail(e) });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const c = initial ? normalizeFriendCode(initial) : null;
    if (c) void lookup(c);
    // run once for a code that arrived from a link
  }, []);

  const send = async () => {
    if (!found) return;
    if (key.current?.code !== found.code) key.current = { code: found.code, key: newKey() };
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ status: string; nickname: string }>('/v1/friends/requests', {
        method: 'POST',
        body: { code: found.code },
        idempotencyKey: key.current.key,
      });
      key.current = null;
      setMsg({
        kind: 'success',
        text:
          r.status === 'ACCEPTED' || r.status === 'ALREADY_FRIENDS'
            ? `你和 ${r.nickname} 已經是好友了！`
            : `已送出好友申請給 ${r.nickname}。`,
      });
      setFound(null);
      setInput('');
      await onDone();
    } catch (e) {
      if (e instanceof ApiError && e.code !== 'NETWORK') key.current = null;
      setMsg({ kind: 'error', text: fail(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SectionTitle>新增好友</SectionTitle>
      <TransientNotice notice={msg} />
      <TextInput
        value={input}
        onChangeText={(t) => {
          setInput(friendCodeInput(t));
          setFound(null);
        }}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        maxLength={9}
        placeholder="輸入 8 碼好友碼"
        placeholderTextColor={palette.inkSoft}
        accessibilityLabel="好友碼，8 個英文字母或數字"
        returnKeyType="search"
        onSubmitEditing={() => code && void lookup(code)}
        style={[styles.input, input ? styles.inputFilled : null]}
      />
      <Button
        label="查詢"
        kind="secondary"
        busy={busy && !found}
        disabled={!code || busy}
        onPress={() => code && void lookup(code)}
      />
      {found && (
        <CutPanel cut={14} lip={5} style={styles.panel}>
          <View style={styles.item}>
            <Text style={styles.title}>
              {found.nickname}　<Text style={styles.meta}>Lv.{found.level}</Text>
            </Text>
            {relationText(found.relation) ? <Text style={styles.meta}>{relationText(found.relation)}</Text> : null}
            {found.relation === 'NONE' && !found.canRequest ? (
              <Text style={styles.meta}>對方目前無法接受好友申請。</Text>
            ) : null}
            {guest ? (
              <Text style={styles.meta}>綁定帳號後才能送出申請。</Text>
            ) : found.canRequest || found.relation === 'REQUESTED_YOU' ? (
              <Button
                label={found.relation === 'REQUESTED_YOU' ? '成為好友' : '送出好友申請'}
                busy={busy}
                disabled={busy}
                onPress={() => void send()}
              />
            ) : null}
          </View>
        </CutPanel>
      )}
    </>
  );
}

function Blocked({ act }: { act: (fn: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const styles = useStyles();
  const userId = useSession((x) => x.me?.userId);
  const blocks = useQuery({
    queryKey: ['blocks', userId],
    queryFn: ({ signal }) =>
      api<{ blocked: { userId: string; nickname: string; since: string }[] }>('/v1/blocks', { signal }),
  });
  if (blocks.isLoading) return <SkeletonRows rows={2} />;
  if (blocks.error) return <ErrorView text={fail(blocks.error)} onRetry={() => void blocks.refetch()} />;
  const list = blocks.data?.blocked ?? [];
  return (
    <>
      <SectionTitle>封鎖名單</SectionTitle>
      {list.length === 0 ? (
        <EmptyView text="沒有封鎖任何人。" />
      ) : (
        <CutPanel cut={14} lip={5} style={styles.panel}>
          {list.map((b, i) => (
            <View key={b.userId} style={[styles.switchRow, i > 0 && styles.itemRule]}>
              <View>
                <Text style={styles.title}>{b.nickname}</Text>
                <Text style={styles.meta}>{taipeiDate(b.since)} 封鎖</Text>
              </View>
              <Button
                label="解除封鎖"
                compact
                kind="quiet"
                onPress={() => void act(() => api(`/v1/blocks/${b.userId}`, { method: 'DELETE' }), '已解除封鎖')}
              />
            </View>
          ))}
        </CutPanel>
      )}
    </>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    codeCard: { padding: space.md, gap: space.xs, alignItems: 'center' },
    codeLabel: { color: palette.inkSoft, fontSize: font.caption, fontFamily: DISPLAY_FONT },
    codeText: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.title, letterSpacing: 3 },
    panel: { paddingHorizontal: space.md },
    item: { paddingVertical: space.sm, gap: space.xs },
    itemRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    switchRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: space.sm,
      gap: space.sm,
    },
    title: { color: palette.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    meta: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.caption },
    input: {
      fontFamily: DISPLAY_FONT,
      borderBottomWidth: 4,
      borderBottomColor: '#4A78EC',
      minHeight: 56,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      backgroundColor: '#0B1B5E',
      color: '#FFFFFF',
      fontSize: font.lead,
    },
    inputFilled: { fontFamily: DISPLAY_FONT, letterSpacing: 2 },
  }),
);
