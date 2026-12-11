import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { View } from 'react-native';
import { Body, Button, Card, Title } from '../src/components/ui';
import { api } from '../src/lib/api';
import { APP_CONFIG } from '../src/lib/config';
import { gateFromConfig, gateText } from '../src/lib/service-gate.logic';
import { queryPolicy } from '../src/lib/settings.logic';
import { supabase } from '../src/lib/supabase';
import type { Me } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { useUpdateGate } from '../src/state/update-gate';
import { useLinkReminder } from '../src/state/link-reminder';
import { LinkAccountButtons } from '../src/components/LinkAccountButtons';
import { LINK_REMINDER, showLinkReminder } from '../src/lib/link-reminder.logic';
import { colors } from '../src/theme';

const queryClient = new QueryClient({ defaultOptions: { queries: { ...queryPolicy(false), retry: 1 } } });

/** 省流量模式 (NEW-UI-04): no refetch on focus/reconnect and longer freshness while the setting is on. */
function QueryPolicy() {
  const lowData = useSession((x) => !!x.settings.lowDataMode);
  useEffect(() => {
    queryClient.setDefaultOptions({ queries: { ...queryPolicy(lowData), retry: 1 } });
  }, [lowData]);
  return null;
}

function AuthGate() {
  const router = useRouter();
  const segments = useSegments();
  const { signedIn, setSignedIn, setMe } = useSession();
  const setDisplay = useDisplay((d) => d.setFromServer);

  // display labels (resource names, answer-mode labels) come from the published config, not the bundle
  useEffect(() => {
    api<{ config: unknown }>('/v1/config', { auth: false })
      .then((r) => {
        setDisplay(r.config);
        useUpdateGate
          .getState()
          .set(gateFromConfig(r.config, { version: APP_CONFIG.appVersion, protocol: APP_CONFIG.protocol }));
      })
      .catch(() => undefined); // keep the bundled v1.5 defaults
  }, [setDisplay]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, session) => {
      setSignedIn(!!session);
      if (session)
        api<Me>('/v1/me')
          .then(setMe)
          .catch(() => undefined);
      else setMe(null);
    });
    return () => data.subscription.unsubscribe();
  }, [setSignedIn, setMe]);

  useEffect(() => {
    const onWelcome = segments[0] === 'welcome';
    if (!signedIn && !onWelcome) router.replace('/welcome');
    if (signedIn && onWelcome) router.replace('/');
  }, [signedIn, segments, router]);

  return null;
}

/** NEW-UI-13: a too-old app gets one clear screen instead of failing request by request. */
function UpdateGateScreen() {
  const gate = useUpdateGate((x) => x.gate);
  if (!gate) return null;
  const t = gateText(gate);
  return (
    <View
      accessibilityViewIsModal
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: colors.paper,
        justifyContent: 'center',
        padding: 32,
        gap: 12,
      }}
    >
      <Title>{t.title}</Title>
      <Body>{t.body}</Body>
    </View>
  );
}

/** Owner decision 2026-12-11: a guest is reminded on every launch that unlinked progress is lost with the device. */
function LinkReminder() {
  const me = useSession((s) => s.me);
  const { dismissed, dismiss } = useLinkReminder();
  if (!showLinkReminder(me, dismissed)) return null;
  return (
    <View
      accessibilityViewIsModal
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.45)',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <Card>
        <Title>{LINK_REMINDER.title}</Title>
        <Body>{LINK_REMINDER.body}</Body>
        <LinkAccountButtons onLinked={dismiss} />
        <Button label={LINK_REMINDER.later} kind="secondary" onPress={dismiss} />
      </Card>
    </View>
  );
}

export default function RootLayout() {
  const playCreditName = useDisplay((d) => d.display.resources.displayNames.play_credit);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="dark" />
          <AuthGate />
          <QueryPolicy />
          <Stack
            screenOptions={{
              headerTintColor: colors.ink,
              headerStyle: { backgroundColor: colors.paper },
              headerTitleStyle: { fontWeight: '800' },
              headerBackTitle: '返回',
              contentStyle: { backgroundColor: colors.paper },
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="welcome" options={{ headerShown: false }} />
            <Stack.Screen name="classic" options={{ title: '經典闖關' }} />
            <Stack.Screen name="run/[runId]" options={{ title: '作答中', gestureEnabled: false }} />
            <Stack.Screen name="ranked" options={{ title: '排位賽' }} />
            <Stack.Screen name="room" options={{ title: '好友房' }} />
            <Stack.Screen name="match/[roomId]" options={{ title: '對戰', gestureEnabled: false }} />
            <Stack.Screen name="credits" options={{ title: playCreditName }} />
            <Stack.Screen name="leaderboard" options={{ title: '排行榜' }} />
            <Stack.Screen name="history" options={{ title: '對局紀錄' }} />
            <Stack.Screen name="r/[code]" options={{ title: '加入房間' }} />
            <Stack.Screen name="settings" options={{ title: '設定' }} />
            <Stack.Screen name="profile-edit" options={{ title: '編輯個人資料' }} />
            <Stack.Screen name="achievements" options={{ title: '成就' }} />
          </Stack>
          <LinkReminder />
          <UpdateGateScreen />
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
