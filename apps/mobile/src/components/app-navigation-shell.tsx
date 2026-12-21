import { Image } from 'expo-image';
import { ACHIEVEMENT_BADGE, AVATAR_DEFAULT } from '../lib/brand-art';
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
              style={[styles.bar, { backgroundColor: ink.panel, borderColor: ink.seam, paddingBottom: insets.bottom }]}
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
                            index: ACHIEVEMENT_BADGE.NEWCOMER,
                            topics: ACHIEVEMENT_BADGE.TOPIC,
                            battle: ACHIEVEMENT_BADGE.RANKED,
                            shop: ACHIEVEMENT_BADGE.COLLECTION,
                            profile: AVATAR_DEFAULT,
                          }[tab.name]
                        }
                        accessible={false}
                        contentFit="contain"
                        style={{ width: 24, height: 24, opacity: active ? 1 : 0.78 }}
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
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 4 },
  tab: { flex: 1, minWidth: 0, minHeight: 58, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 1 },
  tabPressed: { opacity: 0.82 },
  pill: {
    maxWidth: '100%',
    minHeight: 50,
    paddingHorizontal: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  pillActive: { backgroundColor: 'rgba(229, 196, 131, 0.16)', borderColor: ink.seam },
});
