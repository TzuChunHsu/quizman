/**
 * Bottom tabs (plan §05 UI/UX: 首頁／主題／對戰／造型館／我的). Answering screens (run, match) live outside this group
 * in the root stack, so the tab bar is hidden while a question is open. Icons are the app's own SVG set; the active
 * tab sits on a navy "name tag" so the state never depends on colour alone.
 */
import { Tabs, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Icon, type IconName } from '../../src/components/icons';
import { BackButton, tabBarStyle } from '../../src/components/nav';
import { useDisplay } from '../../src/state/display';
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
        backgroundColor: focused ? palette.chalk : 'transparent',
        borderBottomWidth: focused ? 3 : 0,
        borderBottomColor: '#8A6414',
      }}
    >
      <Icon name={ICONS[name] ?? 'grid'} size={22} color={focused ? '#271D0A' : palette.inkSoft} />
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
  const playCreditName = useDisplay((x) => x.display.resources.displayNames.play_credit);
  const k = useTextScale();
  return (
    <Tabs
      backBehavior="history"
      screenOptions={({ route }) => ({
        tabBarIcon: ({ focused }) => <TabIcon name={route.name} focused={focused} />,
        tabBarActiveTintColor: palette.chalk,
        tabBarInactiveTintColor: palette.inkSoft,
        tabBarLabelStyle: { fontSize: Math.round(12 * Math.min(k, 1.3)), fontFamily: DISPLAY_FONT },
        tabBarStyle: tabBarStyle(palette),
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
      {/* pages opened from a tab keep the tab bar (only answering and match screens hide it) */}
      <Tabs.Screen name="classic" options={{ href: null, headerTitle: '經典闖關', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen name="ranked" options={{ href: null, headerTitle: '排位對戰', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen name="room" options={{ href: null, headerTitle: '好友房', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen
        name="credits"
        options={{ href: null, headerTitle: playCreditName, headerLeft: () => <BackButton /> }}
      />
      <Tabs.Screen
        name="leaderboard"
        options={{ href: null, headerTitle: '排行榜', headerLeft: () => <BackButton /> }}
      />
      <Tabs.Screen name="history" options={{ href: null, headerTitle: '對局紀錄', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen name="friends" options={{ href: null, headerTitle: '好友', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen
        name="referral"
        options={{ href: null, headerTitle: '好友集結大作戰', headerLeft: () => <BackButton /> }}
      />
      <Tabs.Screen name="settings" options={{ href: null, headerTitle: '設定', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen
        name="profile-edit"
        options={{ href: null, headerTitle: '編輯個人資料', headerLeft: () => <BackButton /> }}
      />
      <Tabs.Screen
        name="wardrobe"
        options={{ href: null, headerTitle: '我的衣櫃', headerLeft: () => <BackButton /> }}
      />
      <Tabs.Screen
        name="achievements"
        options={{ href: null, headerTitle: '成就', headerLeft: () => <BackButton /> }}
      />
      <Tabs.Screen name="missions" options={{ href: null, headerTitle: '任務', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen
        name="announcements"
        options={{ href: null, headerTitle: '公告中心', headerLeft: () => <BackButton /> }}
      />
      <Tabs.Screen name="mail" options={{ href: null, headerTitle: '官方信箱', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen
        name="mail-history"
        options={{ href: null, headerTitle: '領取紀錄', headerLeft: () => <BackButton /> }}
      />
      <Tabs.Screen name="redeem" options={{ href: null, headerTitle: '兌換碼', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen name="store" options={{ href: null, headerTitle: '儲值與禮包', headerLeft: () => <BackButton /> }} />
      <Tabs.Screen
        name="topic/[topicId]"
        options={{ href: null, headerTitle: '主題', headerLeft: () => <BackButton /> }}
      />
    </Tabs>
  );
}
