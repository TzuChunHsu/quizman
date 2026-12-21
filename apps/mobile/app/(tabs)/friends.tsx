/**
 * 好友 (SOC-03, ADR 0033, docs/SOCIAL_SYSTEM.md). Four sections: 我的好友, 好友申請, 新增好友, 封鎖名單. Shown only
 * while the published release turns flags.friends on; the server checks the flag, the account and every limit again.
 * Guests can see their code but must link an account before sending or accepting requests. Adding someone always goes
 * through a lookup that names the player first, so a typo never sends a request to a stranger by surprise.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Chip, CorgiArt, EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../../src/components/campus';
import { RankBadge } from '../../src/components/rank-badge';
import { rankTierLabel } from '../../src/lib/leaderboard.logic';
import { Badge } from '../../src/components/PlayerRecord';
import type { AchievementView } from '../../src/lib/record.logic';
import { Image } from 'expo-image';
import { Tag } from '../../src/components/game';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { api, ApiError, errorText, newKey } from '../../src/lib/api';
import { shareFriendCode, useSocialMe, type SocialMe } from '../../src/lib/social';
import {
  friendCodeInput,
  normalizeFriendCode,
  presenceText,
  relationText,
  socialErrorText,
  taipeiDate,
  type Presence,
  type Relation,
} from '../../src/lib/social.logic';
import { useDisplay } from '../../src/state/display';
import { useMatchTicket } from '../../src/state/match';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space, usePalette } from '../../src/theme';

interface Friend {
  badges?: Pick<AchievementView, 'id' | 'title' | 'rarity' | 'category'>[];
  userId: string;
  nickname: string;
  level: number;
  since: string;
  presence: Presence;
  acceptsInvites: boolean;
  /** best rank tier this season, null before a ranked game */
  tier?: string | null;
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
  ['friends', '我的好友'],
  ['requests', '好友申請'],
  ['add', '新增好友'],
  ['blocked', '封鎖名單'],
];

const fail = (e: unknown) => (e instanceof ApiError ? socialErrorText(e.code, e.details, errorText(e)) : errorText(e));

export default function FriendsScreen() {
  const styles = useStyles();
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

  const refresh = () =>
    Promise.all(
      ['social-me', 'friends', 'friend-requests', 'friend-invitations', 'blocks'].map((k) =>
        qc.invalidateQueries({ queryKey: [k] }),
      ),
    );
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
      {msg && <Banner kind={msg.kind} text={msg.text} />}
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
          text="訪客也有自己的好友碼。綁定 Google、Facebook 或 Apple 後，才能送出和接受好友申請。"
          action={{ label: '去綁定', onPress: () => router.push('/settings') }}
        />
      )}
      <View style={styles.tabs} accessibilityRole="tablist">
        {SECTIONS.map(([k, label]) => {
          const badge = k === 'requests' && social.data?.counts.incoming ? ` ${social.data.counts.incoming}` : '';
          return <Chip key={k} label={label + badge} selected={section === k} onPress={() => setSection(k)} />;
        })}
      </View>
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
    <View style={styles.codeCard}>
      <Text style={styles.codeLabel}>我的好友碼</Text>
      <Text style={styles.codeText} selectable accessibilityLabel={`好友碼 ${display.split('').join(' ')}`}>
        {display}
      </Text>
      <Body muted small>
        好友碼永久不變，也是你的推薦邀請碼。長按可以複製，或用分享傳給朋友。
      </Body>
      <Button label="分享好友碼" kind="secondary" icon="share" compact onPress={() => void shareFriendCode(code)} />
    </View>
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
  if (guest) return <EmptyView text="綁定帳號後就能開始加好友。" />;
  if (friends.isLoading) return <SkeletonRows rows={3} />;
  if (friends.error) return <ErrorView text={fail(friends.error)} onRetry={() => void friends.refetch()} />;
  const list = [...(friends.data?.friends ?? []), ...more];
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
      { text: label, style: 'destructive', onPress: run },
    ]);
  return (
    <>
      <SectionTitle right={social ? <Tag text={`${social.counts.friends} / ${social.limits.maxFriends}`} /> : null}>
        我的好友
      </SectionTitle>
      {ticket?.code ? (
        <Body muted small>
          你正在好友房 {ticket.code}，可以直接邀請在線上的好友加入。
        </Body>
      ) : null}
      {list.length === 0 ? (
        <EmptyView text="還沒有好友。到「新增好友」輸入朋友的好友碼吧！" />
      ) : (
        <View style={styles.panel}>
          {list.map((f, i) => (
            <View key={f.userId} style={[styles.item, i > 0 && styles.itemRule]}>
              <View style={styles.friendCard}>
                <Image
                  source={require('../../assets/p0/profile-achievement-showcase.webp')}
                  style={[StyleSheet.absoluteFill, { opacity: 0.35 }]}
                  contentFit="cover"
                  accessible={false}
                />
                <View style={styles.friendHead}>
                  <View style={styles.friendAvatar}>
                    <CorgiArt pose="classicReady" size={46} />
                    <View
                      style={[
                        styles.presenceDot,
                        { backgroundColor: f.presence === 'OFFLINE' ? '#6B7A96' : '#3DDC84' },
                      ]}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.friendName} numberOfLines={1}>
                      {f.nickname}
                    </Text>
                    <Text style={styles.friendMeta} numberOfLines={1}>
                      Lv.{f.level} · {presenceText(f.presence)}
                    </Text>
                    <Text style={styles.friendSince} numberOfLines={1}>
                      {taipeiDate(f.since)} 成為好友
                    </Text>
                  </View>
                  <View style={{ alignItems: 'center' }}>
                    {f.tier ? (
                      <RankBadge tier={f.tier} size={52} />
                    ) : (
                      <Image
                        source={require('../../assets/stage/emblem-unranked.webp')}
                        style={{ width: 46, height: 46 }}
                        contentFit="contain"
                        accessible={false}
                      />
                    )}
                    <Text style={styles.friendTier}>{f.tier ? (rankTierLabel(f.tier) ?? '排位') : '未定級'}</Text>
                  </View>
                </View>
                {f.badges?.length ? (
                  <View style={styles.showcase}>
                    {f.badges.map((b) => (
                      <View key={b.id} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                        <Badge
                          a={{
                            ...b,
                            hidden: false,
                            state: 'UNLOCKED',
                            description: '',
                            progress: null,
                            unlockedAt: null,
                          }}
                          size={48}
                          bare
                        />
                        <Text numberOfLines={1} adjustsFontSizeToFit style={styles.badgeTitle}>
                          {b.title}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.noBadges}>還沒有展示的成就徽章</Text>
                )}
              </View>
              <View style={styles.actions}>
                {ticket?.code && f.acceptsInvites ? (
                  <Button
                    label="邀請進房"
                    icon="door"
                    compact
                    kind="secondary"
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
                ) : null}
                <Button
                  label="刪除"
                  compact
                  kind="quiet"
                  onPress={() =>
                    confirm(
                      '刪除好友',
                      `確定要把 ${f.nickname} 從好友名單移除嗎？對方不會收到通知。`,
                      '刪除',
                      () => void act(() => api(`/v1/friends/${f.userId}`, { method: 'DELETE' }), '已刪除好友'),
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
                      `封鎖後會解除好友關係，${f.nickname} 也無法再邀請你。`,
                      '封鎖',
                      () =>
                        void act(
                          () => api('/v1/blocks', { method: 'POST', body: { userId: f.userId } }),
                          `已封鎖 ${f.nickname}`,
                        ),
                    )
                  }
                />
              </View>
            </View>
          ))}
        </View>
      )}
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
      <View style={styles.panel}>
        {rows.map(([k, label], i) => (
          <View key={k} style={[styles.switchRow, i > 0 && styles.itemRule]}>
            <Text style={styles.title}>{label}</Text>
            <Switch value={settings[k]} onValueChange={(v) => onChange({ [k]: v })} accessibilityLabel={label} />
          </View>
        ))}
      </View>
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
  const requests = useQuery({
    queryKey: ['friend-requests', userId],
    queryFn: ({ signal }) => api<{ incoming: Req[]; outgoing: Req[] }>('/v1/friends/requests', { signal }),
    enabled: !guest,
  });
  const lowData = useSession((x) => !!x.settings.lowDataMode);
  const invitations = useQuery({
    queryKey: ['friend-invitations', userId],
    queryFn: ({ signal }) => api<{ invitations: Invitation[] }>('/v1/friends/invitations', { signal }),
    enabled: !guest,
    refetchInterval: lowData ? false : 30_000,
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
          <View style={styles.panel}>
            {invites.map((iv, i) => (
              <View key={iv.invitationId} style={[styles.item, i > 0 && styles.itemRule]}>
                <Text style={styles.title}>{iv.from} 邀你加入好友房</Text>
                <Text style={styles.meta}>房號 {iv.roomCode}</Text>
                <View style={styles.actions}>
                  <Button
                    label="加入"
                    icon="door"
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
          </View>
        </>
      )}
      <SectionTitle>收到的申請</SectionTitle>
      {incoming.length === 0 ? (
        <EmptyView text="目前沒有新的好友申請。" />
      ) : (
        <View style={styles.panel}>
          {incoming.map((r, i) => (
            <View key={r.requestId} style={[styles.item, i > 0 && styles.itemRule]}>
              <Text style={styles.title}>
                {r.nickname}　<Text style={styles.meta}>Lv.{r.level}</Text>
              </Text>
              <Text style={styles.meta}>{taipeiDate(r.sentAt)} 送出</Text>
              <View style={styles.actions}>
                <Button
                  label="接受"
                  icon="check"
                  compact
                  onPress={() => void decide(r, 'accept', `已和 ${r.nickname} 成為好友`)}
                />
                <Button label="拒絕" compact kind="quiet" onPress={() => void decide(r, 'reject', '已拒絕申請')} />
              </View>
            </View>
          ))}
        </View>
      )}
      <SectionTitle>送出的申請</SectionTitle>
      {outgoing.length === 0 ? (
        <EmptyView text="沒有等待回覆的申請。" />
      ) : (
        <View style={styles.panel}>
          {outgoing.map((r, i) => (
            <View key={r.requestId} style={[styles.item, i > 0 && styles.itemRule]}>
              <Text style={styles.title}>{r.nickname}</Text>
              <Text style={styles.meta}>{taipeiDate(r.expiresAt)} 前未回覆會自動失效</Text>
              <View style={styles.actions}>
                <Button label="取消申請" compact kind="quiet" onPress={() => void decide(r, 'cancel', '已取消申請')} />
              </View>
            </View>
          ))}
        </View>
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
      {msg && <Banner kind={msg.kind} text={msg.text} />}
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
        icon="search"
        kind="secondary"
        busy={busy && !found}
        disabled={!code || busy}
        onPress={() => code && void lookup(code)}
      />
      {found && (
        <View style={styles.panel}>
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
                icon="plus"
                busy={busy}
                disabled={busy}
                onPress={() => void send()}
              />
            ) : null}
          </View>
        </View>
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
      <Body muted small>
        被封鎖的玩家無法加你好友、邀請你進房，也不會和你出現在同一場好友房。
      </Body>
      {list.length === 0 ? (
        <EmptyView text="沒有封鎖任何人。" />
      ) : (
        <View style={styles.panel}>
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
        </View>
      )}
    </>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    friendCard: {
      padding: 14,
      borderRadius: 18,
      gap: 12,
      overflow: 'hidden',
      backgroundColor: '#0F213F',
      borderTopWidth: 2,
      borderTopColor: 'rgba(245,196,81,0.6)',
      borderBottomWidth: 4,
      borderBottomColor: '#060D20',
    },
    friendHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    friendAvatar: {
      width: 58,
      height: 58,
      borderRadius: 29,
      backgroundColor: '#1B3260',
      borderWidth: 2,
      borderColor: '#F5C451',
      alignItems: 'center',
      justifyContent: 'center',
    },
    presenceDot: {
      position: 'absolute',
      right: 0,
      bottom: 2,
      width: 14,
      height: 14,
      borderRadius: 7,
      borderWidth: 2,
      borderColor: '#0F213F',
    },
    friendName: { color: '#FFF4D8', fontFamily: DISPLAY_FONT, fontSize: 19 },
    friendMeta: { color: '#EDF4FA', fontWeight: '700', fontSize: font.small },
    friendSince: { color: '#9FB0CC', fontSize: font.caption },
    friendTier: { color: '#FFE7B4', fontSize: font.caption, fontWeight: '800' },
    showcase: {
      flexDirection: 'row',
      gap: 8,
      backgroundColor: 'rgba(6,13,32,0.55)',
      borderRadius: 14,
      paddingVertical: 10,
      paddingHorizontal: 6,
    },
    badgeTitle: { fontWeight: '700', color: '#FFDEA0', fontSize: font.caption },
    noBadges: { color: '#9FB0CC', fontSize: font.small, textAlign: 'center' },
    tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    codeCard: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 2,
      borderColor: palette.navy,
      borderBottomWidth: 2 + lip.sm,
      padding: space.md,
      gap: space.xs,
      alignItems: 'center',
    },
    codeLabel: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    codeText: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.title, letterSpacing: 3 },
    panel: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      paddingHorizontal: space.md,
    },
    item: { paddingVertical: space.sm, gap: space.xs },
    itemHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space.sm },
    itemRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    switchRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: space.sm,
      gap: space.sm,
    },
    title: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    meta: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '400' },
    input: {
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
    inputFilled: { fontFamily: DISPLAY_FONT, letterSpacing: 2 },
  }),
);
