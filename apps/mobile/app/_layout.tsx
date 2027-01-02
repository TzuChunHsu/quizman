import { CutPanel } from '../src/components/block';
import { SceneWipe } from '../src/components/scene-wipe';
import { useGameplayReduceMotion } from '../src/components/play-feedback';
import { RewardChest } from '../src/components/RewardChest';
import { focusManager, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { loginSupply } from '../src/lib/lobby.logic';
import { Stack, usePathname, useGlobalSearchParams, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Image } from 'expo-image';
import * as Crypto from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppState, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Dialog } from '../src/components/game';
import { StoreRecovery } from '../src/components/StoreRecovery';
import { TrialEntry } from '../src/components/TrialEntry';
import { CorgiArt } from '../src/components/campus';
import { Body, Button, Floor, PageHeader, Title } from '../src/components/ui';
import { api, ApiError, fetchPublicConfig } from '../src/lib/api';
import { computeBackoffMs } from '../src/lib/request-optimizer';
import { publicConfigKey, publicConfigOptions } from '../src/lib/public-config-refresh';
import { bootstrapProfile, profileQueryOptions } from '../src/lib/profile-query';
import { APP_CONFIG } from '../src/lib/config';
import { rememberMatch, resumeMatch } from '../src/lib/match-resume';
import { gateFromConfig, gateText } from '../src/lib/service-gate.logic';
import { queryPolicy } from '../src/lib/settings.logic';
import { setAppleAuthorizationCodeHandler, supabase } from '../src/lib/supabase';
import type { Me } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { prepareAdPrivacy } from '../src/lib/rewarded';
import { useGameAudio } from '../src/lib/feedback';
import { sweepMatchLogs } from '../src/lib/match-log';
import { useSession } from '../src/state/session';
import { RewardClock } from '../src/lib/liveops';
import { useUpdateGate } from '../src/state/update-gate';
import { useService } from '../src/state/service';
import { Icon } from '../src/components/icons';
import { useLinkReminder } from '../src/state/link-reminder';
import { LinkAccountButtons } from '../src/components/LinkAccountButtons';
import { RestoreAccount } from '../src/components/RestoreAccount';
import { deletedAccount, deletedAccountText } from '../src/lib/deleted-account.logic';
import { useDeletedAccount } from '../src/state/deleted-account';
import { LINK_REMINDER, showLinkReminder } from '../src/lib/link-reminder.logic';
import { AppNavigationShell } from '../src/components/app-navigation-shell';
import { stageChrome as stage } from '../src/lib/stage-chrome';
import { DISPLAY_FONT, usePalette, makeThemedStyles } from '../src/theme';
import { pendingInviteFrom, pendingInviteHref } from '../src/lib/invite.logic';
import { pendingFriendCodeFrom, pendingFriendCodeHref } from '../src/lib/social.logic';
import { useRoomInvites } from '../src/state/room-invite';
import { RoomInviteCard } from '../src/components/room-invite';
import { PushHost } from '../src/components/push-host';
import { useMatchTicket, usePendingFriendCode, usePendingInvite } from '../src/state/match';

export const unstable_settings = { initialRouteName: '(tabs)' };

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function retry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false;
  if (!(error instanceof ApiError)) return true;
  if (error.code === 'NO_ACTIVE_RELEASE') return false;
  return error.status === 0 || error.status === 429 || error.status >= 500;
}

function retryDelay(attempt: number, error: unknown): number {
  const retryAfter = error instanceof ApiError ? error.retryAfterMs : undefined;
  return retryAfter ?? computeBackoffMs(attempt, 500, 5000, Math.random);
}

const queryClient = new QueryClient({ defaultOptions: { queries: { ...queryPolicy(false), retry, retryDelay } } });
const configKey = publicConfigKey(APP_CONFIG.appVersion, APP_CONFIG.protocol);

/** 省流量模式 (NEW-UI-04): no refetch on focus/reconnect and longer freshness while the setting is on. */
function QueryPolicy() {
  const lowData = useSession((x) => !!x.settings.lowDataMode);
  useEffect(() => {
    queryClient.setDefaultOptions({ queries: { ...queryPolicy(lowData), retry, retryDelay } });
  }, [lowData]);
  return null;
}

/** One active observer for server-owned labels, maintenance and the update gate. */
function PublicConfig() {
  const setDisplay = useDisplay((d) => d.setFromServer);
  const maintenance = useService((x) => x.maintenance);
  const [active, setActive] = useState(() => AppState.currentState === 'active');
  const { data, dataUpdatedAt, error } = useQuery(
    publicConfigOptions(
      queryClient,
      APP_CONFIG.appVersion,
      APP_CONFIG.protocol,
      fetchPublicConfig,
      active,
      maintenance,
    ),
  );

  useEffect(() => {
    const onState = (state: typeof AppState.currentState) => {
      const focused = state === 'active';
      focusManager.setFocused(focused);
      if (focused) void sweepMatchLogs();
      setActive(focused);
      if (!focused) void queryClient.cancelQueries({ queryKey: configKey, exact: true });
    };
    onState(AppState.currentState);
    const subscription = AppState.addEventListener('change', onState);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (error) {
      if (error instanceof ApiError && error.code === 'NO_ACTIVE_RELEASE')
        useService.getState().note({ kind: 'config', maintenance: true });
      return;
    }
    if (!data) return; // On a failed refresh keep the last verified settings, or bundled defaults.
    const raw = data.data.config;
    setDisplay(raw);
    useUpdateGate
      .getState()
      .set(gateFromConfig(raw, { version: APP_CONFIG.appVersion, protocol: APP_CONFIG.protocol }));
    useService.getState().note({ kind: 'config', maintenance: (raw as { maintenance?: unknown }).maintenance });
  }, [data, dataUpdatedAt, error, setDisplay]);
  return null;
}

/**
 * Friends presence (SOC-04): while flags.friends is on and a linked player has the app in the foreground, tell the
 * server about once per presenceIntervalS (default 120 s) whether they are idle or in a game. The server drops writes
 * that come too often and skips players who hide their presence; nothing is sent from the background or for guests.
 * The answer brings the room invitations that wait for the player (components/room-invite.tsx).
 */
let presenceQuietUntil = 0;
function PresenceHeartbeat() {
  const segments = useSegments();
  const signedIn = useSession((x) => x.signedIn);
  const linked = useSession((x) => !!x.me && !x.me.isGuest);
  const enabled = useDisplay((x) => x.display.friendsEnabled) && signedIn && linked;
  const state = segments[0] === 'match' || segments[0] === 'run' ? 'IN_GAME' : 'ONLINE';
  const wake = useRoomInvites((x) => x.wake);
  useEffect(() => {
    if (wake) presenceQuietUntil = 0;
  }, [wake]);
  useEffect(() => {
    if (!enabled) return;
    let interval = 120;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const beat = () => {
      if (stopped || AppState.currentState !== 'active') return;
      const quiet = presenceQuietUntil - Date.now();
      if (quiet > 0) {
        timer = setTimeout(beat, quiet);
        return;
      }
      void api<{ nextInS?: number; invites?: unknown }>('/v1/social/presence', { method: 'POST', body: { state } })
        .then((r) => {
          useRoomInvites.getState().take(r.invites);
          if (typeof r.nextInS === 'number' && r.nextInS >= 30 && r.nextInS <= 3600) interval = r.nextInS;
          // much longer than usual: nobody would see it (no friends yet, or hidden), so no change is worth a request
          if (interval >= 600) presenceQuietUntil = Date.now() + interval * 1000;
        })
        .catch(() => undefined);
      timer = setTimeout(beat, interval * 1000);
    };
    beat();
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      if (timer !== undefined) clearTimeout(timer);
      beat();
    });
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      sub.remove();
    };
  }, [enabled, state, wake]);
  return null;
}

function AuthGate() {
  const router = useRouter();
  const segments = useSegments();
  const pathname = usePathname();
  const inviteParams = useGlobalSearchParams<{ code?: string; t?: string }>();
  const { signedIn, setSignedIn, setMe } = useSession();
  // the stored session is read asynchronously; until then nothing redirects, so a cold start on a deep link
  // (/r/CODE, /run/…) keeps its route instead of bouncing through /welcome to the home tab
  const [authReady, setAuthReady] = useState(false);
  // Sign in with Apple (ADR 0035): the one-time code goes to the API so account deletion can revoke the Apple
  // authorization. Best effort: the API may not be set up for it yet, and sign-in never depends on it.
  useEffect(() => {
    setAppleAuthorizationCodeHandler((code) => {
      void api('/v1/auth/apple/authorization-code', {
        method: 'POST',
        body: { authorizationCode: code },
        idempotencyKey: Crypto.randomUUID(),
      }).catch(() => undefined);
    });
    return () => setAppleAuthorizationCodeHandler(null);
  }, []);
  useEffect(() => {
    let currentUser: string | null | undefined;
    let generation = 0;
    let disposed = false;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const userId = session?.user.id ?? null;
      const previousUser = currentUser;
      const changed = userId !== currentUser;
      currentUser = userId;
      const requestGeneration = ++generation;
      if (refresh !== undefined) clearTimeout(refresh);
      if (changed) {
        loginSupply.reset(!!userId);
        // Treat every query except the explicit public config as account-scoped.
        const privateQueries = {
          predicate: (q: { queryKey: readonly unknown[] }) => q.queryKey[0] !== 'public-config',
        };
        void queryClient.cancelQueries(privateQueries);
        queryClient.removeQueries(privateQueries);
        setMe(null);
        useDeletedAccount.getState().setOffer(null);
        // a room ticket belongs to the account that joined; a pending invite is kept for whoever signs in next
        presenceQuietUntil = 0;
        useRoomInvites.getState().reset();
        if (previousUser !== undefined) useMatchTicket.getState().set(null);
      }
      setSignedIn(!!session);
      setAuthReady(true);
      if (session) {
        // Leave the Supabase auth callback before making an authenticated API request.
        refresh = setTimeout(() => {
          void bootstrapProfile(queryClient, (signal) => api<Me>('/v1/me', { signal }), !changed)
            .then((me) => {
              if (!disposed && requestGeneration === generation) setMe(me);
            })
            .catch((e: unknown) => {
              const deleted = deletedAccount(e);
              if (!deleted || disposed || requestGeneration !== generation) return;
              if (deleted.restorable) return useDeletedAccount.getState().setOffer(deleted);
              useDeletedAccount.getState().setNote({ kind: 'error', text: deletedAccountText(deleted) });
              void supabase.auth.signOut({ scope: 'local' });
            });
        }, 0);
      }
    });
    return () => {
      disposed = true;
      if (refresh !== undefined) clearTimeout(refresh);
      data.subscription.unsubscribe();
    };
  }, [setSignedIn, setMe]);

  const leaving = useRef(false);
  useEffect(() => {
    if (!authReady) return;
    const onWelcome = segments[0] === 'welcome';
    if (!onWelcome || !signedIn) leaving.current = false;
    // Do not surprise someone who arrived via a match, friend or invite deep link.
    if (signedIn && !onWelcome && pathname !== '/') loginSupply.consume();
    if (!signedIn && !onWelcome) {
      // keep an invite opened while signed out so sign-in lands in the room instead of on the home tab
      const invite = pendingInviteFrom(segments, inviteParams, Date.now());
      if (invite) usePendingInvite.getState().set(invite);
      // a friend code link (/f/CODE) is kept the same way; the welcome screen also shows it as the referral code
      const friend = pendingFriendCodeFrom(segments, inviteParams, Date.now());
      if (friend) usePendingFriendCode.getState().set(friend);
      router.replace('/welcome');
    }
    if (signedIn && onWelcome && !leaving.current) {
      // this effect can run again before the page has changed
      leaving.current = true;
      const pending = usePendingInvite.getState();
      const href = pendingInviteHref(pending.p, Date.now());
      pending.set(null);
      const friend = usePendingFriendCode.getState();
      const friendHref = pendingFriendCodeHref(friend.p, Date.now());
      friend.set(null);
      if (href || friendHref) loginSupply.consume();
      // the lobby can already be under the welcome page: go back to it, since a second copy would ask everything twice
      if (href || friendHref) router.replace((href ?? friendHref)!);
      else router.dismissTo('/');
    }
  }, [authReady, signedIn, segments, router, inviteParams, pathname]);

  return null;
}

/**
 * Keeps the player on screen (coins, 汪鑽, level) equal to the last answer of the server. Every purchase, claim and
 * match only marks the profile as old; with no page watching it, the shop kept showing the balance from before.
 */
function ProfileSync() {
  const { me, setMe } = useSession();
  const { data } = useQuery({
    ...profileQueryOptions((signal) => api<Me>('/v1/me', { signal })),
    enabled: !!me,
  });
  const userId = me?.userId;
  useEffect(() => {
    if (data && data.userId === userId) setMe(data);
  }, [data, userId, setMe]);
  return null;
}

/** NEW-UI-13: a too-old app gets one clear screen instead of failing request by request. */
function UpdateGateScreen() {
  const gate = useUpdateGate((x) => x.gate);
  if (!gate) return null;
  const t = gateText(gate);
  return (
    <View accessibilityViewIsModal style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      <Floor style={{ justifyContent: 'center', padding: 32, gap: 16, alignItems: 'center' }}>
        <CorgiArt pose="forceUpdate" size={160} />
        <Title>{t.title}</Title>
        <Body style={{ textAlign: 'center' }}>{t.body}</Body>
        {APP_CONFIG.storeUrl ? (
          <Button label="前往更新" onPress={() => void Linking.openURL(APP_CONFIG.storeUrl).catch(() => undefined)} />
        ) : null}
      </Floor>
    </View>
  );
}

/** Remembers the match while it runs; a cold start goes straight back, since a lost connection is only forgiven briefly. */
function MatchResume() {
  const router = useRouter();
  const pathname = usePathname();
  const userId = useSession((s) => s.me?.userId);
  const ticket = useMatchTicket((s) => s.t);
  const tried = useRef(false);
  const here = useRef(pathname);
  useEffect(() => {
    here.current = pathname;
  }, [pathname]);
  useEffect(() => {
    if (userId && ticket) rememberMatch(userId, ticket);
  }, [userId, ticket]);
  useEffect(() => {
    if (!userId || tried.current) return;
    tried.current = true;
    if (useMatchTicket.getState().t) return;
    void resumeMatch(userId).then((t) => {
      if (!t || useSession.getState().me?.userId !== userId) return;
      const page = `/match/${t.roomId}`;
      if (here.current.startsWith('/match/') && here.current !== page) return;
      loginSupply.consume();
      useMatchTicket.getState().set(t);
      if (here.current !== page) router.push(page);
    });
  }, [userId, router]);
  return null;
}

/** Owner decision 2026-12-11: a guest is reminded on every launch that unlinked progress is lost with the device. */
function LinkReminder() {
  const me = useSession((s) => s.me);
  const { dismissed, dismiss, lastDismissedAt, loaded, load } = useLinkReminder();
  // config auth.linkReminder (default: every launch, the Owner rule); display only
  const settings = useDisplay((x) => x.display.auth.linkReminder);
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  const playing = /^\/(match|run)\//.test(usePathname());
  const visible = loaded && !playing && showLinkReminder(me, dismissed, settings, lastDismissedAt);
  return (
    <Dialog visible={visible} title={LINK_REMINDER.title} onClose={dismiss}>
      <Body>{LINK_REMINDER.body}</Body>
      <LinkAccountButtons onLinked={dismiss} />
      <Button label={LINK_REMINDER.later} kind="quiet" onPress={dismiss} />
    </Dialog>
  );
}

/** 維護公告: the published maintenance flag or a MAINTENANCE answer covers the app until the flag is lifted. */
function MaintenanceScreen() {
  const styles = useStyles();
  const on = useService((x) => x.maintenance);
  const [busy, setBusy] = useState(false);
  if (!on) return null;
  return (
    <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
      <Floor stage={false} style={{ backgroundColor: '#0E1B31' }}>
        <Image
          source={require('../assets/stage/arena-maintenance.webp')}
          style={[StyleSheet.absoluteFill, { opacity: 1 }]}
          accessible={false}
        />
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 26, gap: 18, alignItems: 'center' }}
        >
          <CutPanel cut={14} lip={5} style={styles.notice}>
            <Text style={styles.noticeHead}>維護公告</Text>
            <Image
              source={require('../assets/stage/corgi-stagehand.webp')}
              style={{ width: 160, height: 160 }}
              contentFit="contain"
              accessible={false}
            />
            <Text accessibilityRole="header" style={{ fontFamily: DISPLAY_FONT, fontSize: 26, color: '#FFF3D4' }}>
              系統維護中
            </Text>
            <Text style={{ textAlign: 'center', color: '#E6EFFF', fontSize: 16, lineHeight: 24 }}>
              我們正在調整舞台。稍後再回來，你的戰績和已入帳的獎勵都會保留。
            </Text>
          </CutPanel>
          <TrialEntry />
          <Button
            label="重新連線"
            kind="secondary"
            busy={busy}
            onPress={() => {
              setBusy(true);
              void queryClient
                .refetchQueries({ queryKey: configKey, exact: true, type: 'active' }, { cancelRefetch: false })
                .finally(() => setBusy(false));
            }}
          />
        </ScrollView>
      </Floor>
    </View>
  );
}

/** A slim strip while requests fail for lack of network; the app keeps working with what it has loaded. */
function OfflineStrip() {
  const palette = usePalette();
  const styles = useStyles();
  const offline = useService((x) => x.offline);
  const insets = useSafeAreaInsets();
  if (!offline) return null;
  return (
    <View pointerEvents="none" accessibilityLiveRegion="polite" style={[styles.offline, { top: insets.top + 4 }]}>
      <Icon name="wifiOff" size={16} color={palette.white} />
      <Text style={styles.offlineText}>網路不穩，連上後會自動重試</Text>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    notice: { alignSelf: 'stretch', alignItems: 'center', gap: 10, padding: 24 },
    noticeHead: { fontFamily: DISPLAY_FONT, fontSize: 15, color: palette.chalk, letterSpacing: 5 },
    offline: {
      position: 'absolute',
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: palette.inkFill,
      borderRadius: 8,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    offlineText: { color: palette.white, fontSize: 13, fontFamily: DISPLAY_FONT },
  }),
);

export default function RootLayout() {
  useGameAudio();
  useEffect(() => {
    void prepareAdPrivacy().catch(() => undefined);
  }, []);
  const still = useGameplayReduceMotion();
  const updating = useUpdateGate((x) => !!x.gate);
  const maintenance = useService((x) => x.maintenance);
  // a game page comes in under the wipe, so it only fades
  const cut = { animation: still ? ('none' as const) : ('fade' as const) };
  const playCreditName = useDisplay((d) => d.display.resources.displayNames.play_credit);
  const [fontsLoaded, fontError] = useFonts({ [DISPLAY_FONT]: require('../assets/fonts/QuizManBlock.ttf') });
  useEffect(() => {
    if (fontsLoaded || fontError) void SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsLoaded, fontError]);
  // a font that fails to load falls back to the system face; it never blocks the app
  if (!fontsLoaded && !fontError) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: stage.shell }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="light" />
          <PublicConfig />
          <AuthGate />
          <ProfileSync />
          <MatchResume />
          <RewardClock />
          <PresenceHeartbeat />
          <QueryPolicy />
          <AppNavigationShell>
            <Stack
              screenOptions={{
                header: ({ options, navigation }) => (
                  <PageHeader
                    title={options.title ?? ''}
                    corner={options.headerRight?.({ canGoBack: navigation.canGoBack() })}
                    onClose={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('(tabs)'))}
                  />
                ),
                contentStyle: { backgroundColor: stage.shell },
                // the same move on both platforms; Android's own default is a slow zoom
                animation: still ? 'none' : 'slide_from_right',
                animationDuration: 240,
              }}
            >
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="welcome" options={{ headerShown: false, ...cut }} />
              <Stack.Screen name="classic" options={{ headerShown: false }} />
              <Stack.Screen name="run/[runId]" options={{ headerShown: false, gestureEnabled: false, ...cut }} />
              <Stack.Screen name="ranked" options={{ headerShown: false }} />
              <Stack.Screen name="room" options={{ headerShown: false }} />
              <Stack.Screen name="match/[roomId]" options={{ headerShown: false, gestureEnabled: false, ...cut }} />
              <Stack.Screen name="credits" options={{ title: playCreditName }} />
              <Stack.Screen name="leaderboard" options={{ title: '排行榜' }} />
              <Stack.Screen name="history" options={{ title: '對局紀錄' }} />
              <Stack.Screen name="r/[code]" options={{ title: '加入房間' }} />
              <Stack.Screen name="f/[code]" options={{ title: '好友碼' }} />
              <Stack.Screen name="friends" options={{ title: '好友' }} />
              <Stack.Screen name="referral" options={{ title: '好友集結大作戰' }} />
              <Stack.Screen name="settings" options={{ title: '設定' }} />
              <Stack.Screen name="profile-edit" options={{ title: '編輯個人資料' }} />
              <Stack.Screen name="wardrobe" options={{ title: '衣櫃' }} />
              <Stack.Screen name="achievements" options={{ title: '成就' }} />
              <Stack.Screen name="missions" options={{ title: '任務' }} />
              <Stack.Screen name="announcements" options={{ title: '公告中心' }} />
              <Stack.Screen name="mail" options={{ title: '官方信箱' }} />
              <Stack.Screen name="mail-history" options={{ title: '領取紀錄' }} />
              <Stack.Screen name="redeem" options={{ title: Platform.OS === 'android' ? '兌換碼' : '' }} />
              <Stack.Screen name="music-credits" options={{ title: '音樂授權' }} />
              <Stack.Screen name="store" options={{ headerShown: false }} />
              <Stack.Screen name="topic/[topicId]" options={{ headerShown: false }} />
              <Stack.Screen name="tutorial" options={{ title: '新手教學' }} />
            </Stack>
            <SceneWipe />
          </AppNavigationShell>
          {!updating && !maintenance && <RoomInviteCard />}
          {!updating && !maintenance && <PushHost />}
          <RewardChest />
          {!updating && !maintenance && <LinkReminder />}
          {!updating && !maintenance && <RestoreAccount />}
          <StoreRecovery />
          <OfflineStrip />
          {!updating && <MaintenanceScreen />}
          <UpdateGateScreen />
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
