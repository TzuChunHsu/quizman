/**
 * Header back button (raised, round, stage gold rim). It always leaves the current page: back through the history
 * when there is one, otherwise home, so it never lands on the page it was pressed on. `onPress` replaces the default
 * for pages that must ask first (a running challenge).
 */
import { useNavigation, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import type { Palette } from '../lib/theme.logic';
import { usePalette } from '../theme';
import { Icon } from './icons';

export function BackButton({ onPress, label = '返回' }: { onPress?: () => void; label?: string }) {
  const palette = usePalette();
  const router = useRouter();
  const navigation = useNavigation();
  const go = () => {
    if (onPress) return onPress();
    if (navigation.canGoBack()) navigation.goBack();
    else router.replace('/');
  };
  return (
    <Pressable
      onPress={go}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={10}
      style={{ marginLeft: 8, marginRight: 4 }}
    >
      {({ pressed }) => (
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: 19,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: palette.plaster,
            borderWidth: 1.5,
            borderColor: palette.chalk,
            borderBottomWidth: pressed ? 1.5 : 4,
            borderBottomColor: '#8A6414',
            transform: [{ translateY: pressed ? 2 : 0 }],
          }}
        >
          <Icon name="back" size={20} color={palette.chalk} />
        </View>
      )}
    </Pressable>
  );
}

/** The tab bar: a raised stage console under every tab page (also used to bring it back after a loading scene). */
export function tabBarStyle(palette: Palette): ViewStyle {
  return {
    backgroundColor: palette.plaster,
    borderTopColor: 'rgba(245,196,81,0.45)',
    borderTopWidth: 1.5,
    height: 64,
    paddingTop: 6,
    paddingBottom: 8,
  };
}
