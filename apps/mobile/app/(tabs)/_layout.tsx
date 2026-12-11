/**
 * Bottom tabs (plan §05 UI/UX: 首頁／主題／對戰／商城／我的). Answering screens (run, match) live outside this group
 * in the root stack, so the tab bar is hidden while a question is open.
 */
import { Tabs, useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { useTextScale } from '../../src/state/text-scale';
import { colors } from '../../src/theme';

const ICONS: Record<string, string> = { index: '🏫', topics: '📚', battle: '⚔️', shop: '🛍️', profile: '🎒' };

function TabIcon({ name, focused }: { name: string; focused: boolean }) {
  return (
    <Text style={{ fontSize: focused ? 24 : 21, opacity: focused ? 1 : 0.65 }} accessible={false}>
      {ICONS[name] ?? '•'}
    </Text>
  );
}

/** 小齒輪 on 我的: opens the separate settings page (NEW-UI-03/04). */
function SettingsGear() {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push('/settings')}
      accessibilityRole="button"
      accessibilityLabel="設定"
      hitSlop={12}
      style={{ paddingHorizontal: 16 }}
    >
      <Text style={{ fontSize: 22, color: colors.ink }} accessible={false}>
        ⚙︎
      </Text>
    </Pressable>
  );
}

export default function TabsLayout() {
  const k = useTextScale();
  return (
    <Tabs
      screenOptions={({ route }) => ({
        tabBarIcon: ({ focused }) => <TabIcon name={route.name} focused={focused} />,
        tabBarActiveTintColor: colors.red,
        tabBarInactiveTintColor: colors.inkMuted,
        tabBarLabelStyle: { fontSize: Math.round(12 * Math.min(k, 1.3)), fontWeight: '700' },
        tabBarStyle: { backgroundColor: colors.paper, borderTopColor: colors.rule, borderTopWidth: 2 },
        headerStyle: { backgroundColor: colors.paper },
        headerTintColor: colors.ink,
        headerTitleStyle: { fontWeight: '800' },
        sceneStyle: { backgroundColor: colors.paper },
      })}
    >
      <Tabs.Screen name="index" options={{ title: '首頁', headerTitle: '知識競技場' }} />
      <Tabs.Screen name="topics" options={{ title: '主題', headerTitle: '主題測驗' }} />
      <Tabs.Screen name="battle" options={{ title: '對戰' }} />
      <Tabs.Screen name="shop" options={{ title: '商城', headerTitle: '福利社' }} />
      <Tabs.Screen name="profile" options={{ title: '我的', headerRight: () => <SettingsGear /> }} />
    </Tabs>
  );
}
