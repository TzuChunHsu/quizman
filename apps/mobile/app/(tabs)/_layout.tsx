import { Tabs, useRouter } from 'expo-router';
import { Pressable } from 'react-native';
import { Icon } from '../../src/components/icons';
import { DISPLAY_FONT, usePalette } from '../../src/theme';

/** 小齒輪 on 我的: opens the separate settings page (NEW-UI-03/04). */
function SettingsGear() {
  const palette = usePalette();
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.navigate('/settings')}
      accessibilityRole="button"
      accessibilityLabel="設定"
      hitSlop={12}
      style={{ paddingHorizontal: 16 }}
    >
      <Icon name="gear" size={24} color={palette.navy} />
    </Pressable>
  );
}

export default function TabsLayout() {
  const palette = usePalette();
  return (
    <Tabs
      backBehavior="history"
      tabBar={() => null}
      screenOptions={{
        headerStyle: { backgroundColor: palette.floor },
        headerShadowVisible: false,
        headerTintColor: palette.navy,
        headerTitleStyle: { fontFamily: DISPLAY_FONT, fontSize: 20, color: palette.ink },
        sceneStyle: { backgroundColor: palette.floor },
      }}
    >
      <Tabs.Screen name="index" options={{ title: '首頁', headerShown: false }} />
      <Tabs.Screen name="topics" options={{ title: '主題', headerTitle: '主題挑戰' }} />
      <Tabs.Screen name="battle" options={{ title: '對戰', headerTitle: '對戰' }} />
      <Tabs.Screen name="shop" options={{ title: '造型館', headerTitle: '造型館' }} />
      <Tabs.Screen
        name="profile"
        options={{ title: '玩家', headerTitle: '玩家中心', headerRight: () => <SettingsGear /> }}
      />
    </Tabs>
  );
}
