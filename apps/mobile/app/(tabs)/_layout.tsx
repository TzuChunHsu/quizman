import { Tabs } from 'expo-router';
import { useGameplayReduceMotion } from '../../src/components/play-feedback';
import { PageHeader } from '../../src/components/ui';
import { usePalette } from '../../src/theme';

export default function TabsLayout() {
  const palette = usePalette();
  const still = useGameplayReduceMotion();
  return (
    <Tabs
      backBehavior="history"
      tabBar={() => null}
      screenOptions={{
        animation: still ? 'none' : 'shift',
        header: ({ options }) => <PageHeader title={String(options.headerTitle ?? options.title ?? '')} />,
        sceneStyle: { backgroundColor: palette.floor },
      }}
    >
      <Tabs.Screen name="index" options={{ title: '首頁', headerShown: false }} />
      <Tabs.Screen name="topics" options={{ title: '主題', headerTitle: '主題挑戰' }} />
      <Tabs.Screen name="battle" options={{ title: '對戰', headerTitle: '對戰' }} />
      <Tabs.Screen name="shop" options={{ title: '造型館', headerShown: false }} />
      <Tabs.Screen name="profile" options={{ title: '玩家', headerTitle: '玩家中心' }} />
    </Tabs>
  );
}
