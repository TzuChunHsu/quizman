import { Tabs, useRouter } from 'expo-router';
import { Pressable } from 'react-native';
import { Icon } from '../../src/components/icons';
import { stageChrome as ink } from '../../src/lib/stage-chrome';
import { DISPLAY_FONT, usePalette } from '../../src/theme';

/** 小齒輪 on 我的: opens the separate settings page (NEW-UI-03/04). */
function SettingsGear() {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.navigate('/settings')}
      accessibilityRole="button"
      accessibilityLabel="設定"
      hitSlop={12}
      style={{
        minWidth: 44,
        minHeight: 44,
        marginRight: 12,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
        backgroundColor: ink.panel,
      }}
    >
      <Icon name="gear" size={24} color={ink.gold} />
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
        headerStyle: { backgroundColor: ink.shell },
        headerShadowVisible: false,
        headerTintColor: ink.ink,
        headerTitleStyle: { fontFamily: DISPLAY_FONT, fontSize: 20, color: ink.ink },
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
