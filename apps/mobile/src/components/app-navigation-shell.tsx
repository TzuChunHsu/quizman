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
import { tapFeedback } from '../lib/tap';
import { LEAN } from './block';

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
            <View accessibilityRole="tablist" style={[styles.bar, { paddingBottom: insets.bottom }]}>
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
                    {/* the chosen place is a gold key that rises out of the bar and runs to the edge of the screen */}
                    {active ? <View style={[styles.chosen, LEAN, { bottom: -insets.bottom - 2 }]} /> : null}
                    <Image
                      source={TAB_ART[tab.name]}
                      accessible={false}
                      contentFit="contain"
                      style={active ? styles.artOn : styles.art}
                    />
                    <Text
                      allowFontScaling={false}
                      numberOfLines={1}
                      style={[
                        styles.word,
                        { fontSize: Math.round(14 * Math.min(scale, 1.15)) },
                        active && styles.wordOn,
                      ]}
                    >
                      {tab.label}
                    </Text>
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

const TAB_ART = {
  index: require('../../assets/r4/nav-home.webp') as number,
  topics: require('../../assets/r4/nav-topics.webp') as number,
  battle: require('../../assets/r4/nav-battle.webp') as number,
  shop: require('../../assets/r4/nav-shop.webp') as number,
  profile: require('../../assets/r4/nav-profile.webp') as number,
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    borderTopWidth: 4,
    borderTopColor: '#F2AE2B',
    backgroundColor: '#15338F',
    backgroundImage: 'linear-gradient(180deg, #1E46B8 0%, #15338F 100%)',
  },
  tab: { flex: 1, minWidth: 0, height: 62, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 6 },
  tabPressed: { transform: [{ translateY: 2 }] },
  chosen: {
    position: 'absolute',
    left: -1,
    right: -1,
    top: -16,
    backgroundColor: '#FFB51C',
    backgroundImage: 'linear-gradient(180deg, #FFE56F 0%, #FFB51C 100%)',
    borderTopWidth: 4,
    borderTopColor: '#FFF6C4',
  },
  art: { width: 36, height: 36 },
  // taller than its key: it stands out over the bar, so the word keeps its place
  artOn: { width: 52, height: 52, marginTop: -20 },
  word: {
    width: '100%',
    textAlign: 'center',
    includeFontPadding: false,
    fontFamily: DISPLAY_FONT,
    color: '#D5E0FF',
    lineHeight: 19,
  },
  wordOn: { color: '#4A2300' },
});
