import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { api } from '../src/lib/api';
import { supabase } from '../src/lib/supabase';
import type { Me } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { colors } from '../src/theme';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1 } } });

function AuthGate() {
  const router = useRouter();
  const segments = useSegments();
  const { signedIn, setSignedIn, setMe } = useSession();
  const setDisplay = useDisplay((d) => d.setFromServer);

  // display labels (resource names, answer-mode labels) come from the published config, not the bundle
  useEffect(() => {
    api<{ config: unknown }>('/v1/config', { auth: false })
      .then((r) => setDisplay(r.config))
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

export default function RootLayout() {
  const playCreditName = useDisplay((d) => d.display.resources.displayNames.play_credit);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="dark" />
          <AuthGate />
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
          </Stack>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
