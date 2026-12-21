import { Image } from 'expo-image';

import { useFocusEffect, useRootNavigationState, useRouter, useSegments } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { APP_TABS, appTabForSegments, showAppTabs } from '../lib/navigation-shell.logic';
import { useService } from '../state/service';
import { useSession } from '../state/session';
import { useTextScale } from '../state/text-scale';
import { useUpdateGate } from '../state/update-gate';
import { DISPLAY_FONT } from '../theme';
import { stageChrome as ink } from '../lib/stage-chrome';
import { tapFeedback } from '../lib/tap';

const TabBlockers = createContext<Dispatch<SetStateAction<ReadonlySet<symbol>>> | null>(null);
const TabSafeArea = createContext(false);

/** Hide only for a blocking operation on the focused route. Blurring or unmounting releases that route's claim. */
export function useHideAppTabs(blocked: boolean) {
  const setBlockers = useContext(TabBlockers);
  useFocusEffect(
    useCallback(() => {
      if (!blocked || !setBlockers) return;
      const token = Symbol('tab-blocker');
      setBlockers((before) => new Set(before).add(token));
      return () => {
        setBlockers((before) => {
          const after = new Set(before);
          after.delete(token);
          return after;
        });
      };
    }, [blocked, setBlockers]),
  );
}

/** The shell rather than individual screens owns the bottom inset when the tab bar is visible. */
export function useAppTabsOwnBottomInset() {
  return useContext(TabSafeArea);
}

export function AppNavigationShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const segments = useSegments();
  const rootState = useRootNavigationState();
  const insets = useSafeAreaInsets();
  const scale = useTextScale();
  const signedIn = useSession((s) => s.signedIn);
  const maintenance = useService((s) => s.maintenance);
  const updateGate = useUpdateGate((s) => s.gate);
  const [blockers, setBlockers] = useState<ReadonlySet<symbol>>(() => new Set());
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () =>
      setKeyboardVisible(true),
    );
    const hidden = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setKeyboardVisible(false),
    );
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  const tabsState = rootState?.routes.find((route) => route.name === '(tabs)')?.state;
  const selected = appTabForSegments(segments, tabsState?.routes[tabsState.index ?? 0]?.name);
  const visible = showAppTabs(
    segments,
    !signedIn || maintenance || !!updateGate || blockers.size > 0 || keyboardVisible,
  );
  const onTabRoot = segments[0] === '(tabs)';
  return (
    <TabBlockers.Provider value={setBlockers}>
      <TabSafeArea.Provider value={visible}>
        <View style={{ flex: 1 }}>
          {children}
          {visible && (
            <View
              accessibilityRole="tablist"
              style={[
                styles.bar,
                {
                  backgroundColor: ink.panel,
                  borderColor: ink.seam,
                  paddingBottom: insets.bottom,
                },
              ]}
            >
              {APP_TABS.map((tab) => {
                const active = tab.name === selected;
                return (
                  <Pressable
                    key={tab.name}
                    accessibilityRole="tab"
                    accessibilityLabel={tab.label}
                    accessibilityState={{ selected: active }}
                    aria-selected={active}
                    onPressIn={tapFeedback}
                    onPress={() => {
                      if (onTabRoot) {
                        if (!active) router.navigate(tab.href);
                      } else {
                        // Pop to the existing tab navigator; replacing the current screen with another tabs route
                        // would leave the same page (or another copy of the lobby) in Android's back history.
                        router.dismissTo(tab.href);
                      }
                    }}
                    style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
                  >
                    <View pointerEvents="none" style={[styles.pill, active && styles.pillActive]}>
                      <Image
                        source={
                          {
                            index: require('../../assets/r4/nav-home.webp'),
                            topics: require('../../assets/r4/nav-topics.webp'),
                            battle: require('../../assets/r4/nav-battle.webp'),
                            shop: require('../../assets/r4/nav-shop.webp'),
                            profile: require('../../assets/r4/nav-profile.webp'),
                          }[tab.name]
                        }
                        accessible={false}
                        contentFit="contain"
                        style={{ width: active ? 38 : 30, height: active ? 38 : 30, opacity: active ? 1 : 0.7 }}
                      />
                      <Text
                        allowFontScaling={false}
                        numberOfLines={1}
                        style={{
                          fontSize: Math.round(13 * Math.min(scale, 1.2)),
                          fontFamily: DISPLAY_FONT,
                          color: active ? ink.gold : ink.soft,
                        }}
                      >
                        {tab.label}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </TabSafeArea.Provider>
    </TabBlockers.Provider>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: 2, paddingHorizontal: 4 },
  tab: { flex: 1, minWidth: 0, minHeight: 60, alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: 1 },
  tabPressed: { transform: [{ translateY: 2 }] },
  pill: { maxWidth: '100%', minHeight: 54, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center' },
  // the selected place lifts out of the bar
  pillActive: {
    marginTop: -14,
    marginBottom: 2,
    minHeight: 64,
    minWidth: 66,
    backgroundColor: '#2B4470',
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#FFC93C',
    borderBottomWidth: 5,
    borderBottomColor: '#A95A06',
  },
});
