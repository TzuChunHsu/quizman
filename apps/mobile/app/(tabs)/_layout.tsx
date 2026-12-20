/**
 * Bottom tabs (plan §05 UI/UX: 首頁／主題／對戰／造型館／我的). Answering screens (run, match) live outside this group
 * in the root stack, so the tab bar is hidden while a question is open. Icons are the app's own SVG set; the active
 * tab sits on a navy "name tag" so the state never depends on colour alone.
 */
import { Tabs, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Icon, type IconName } from '../../src/components/icons';
import { useTextScale } from '../../src/state/text-scale';
import { DISPLAY_FONT, usePalette } from '../../src/theme';

const ICONS: Record<string, IconName> = {
  index: 'home',
  topics: 'book',
  battle: 'buzzer',
  shop: 'store',
  profile: 'idcard',
};

function TabIcon({ name, focused }: { name: string; focused: boolean }) {
  const palette = usePalette();
  return (
    <View
      style={{
        width: 46,
        height: 30,
        borderRadius: 15,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: focused ? palette.navyFill : 'transparent',
      }}
    >
      <Icon name={ICONS[name] ?? 'grid'} size={22} color={focused ? palette.white : palette.inkSoft} />
    </View>
  );
}

/** 小齒輪 on 我的: opens the separate settings page (NEW-UI-03/04). */
function SettingsGear() {
  const palette = usePalette();
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push('/settings')}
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
  const k = useTextScale();
  return (
    <Tabs
      screenOptions={({ route }) => ({
        tabBarIcon: ({ focused }) => <TabIcon name={route.name} focused={focused} />,
        tabBarActiveTintColor: palette.navy,
        tabBarInactiveTintColor: palette.inkSoft,
        tabBarLabelStyle: { fontSize: Math.round(12 * Math.min(k, 1.3)), fontFamily: DISPLAY_FONT },
        tabBarStyle: {
          backgroundColor: palette.plaster,
          borderTopColor: palette.line,
          borderTopWidth: 1,
        },
        headerStyle: { backgroundColor: palette.floor },
        headerShadowVisible: false,
        headerTintColor: palette.navy,
        headerTitleStyle: { fontFamily: DISPLAY_FONT, fontSize: 20, color: palette.ink },
        sceneStyle: { backgroundColor: palette.floor },
      })}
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
