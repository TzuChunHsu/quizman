import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, Platform, useWindowDimensions, type View } from 'react-native';
import { keyboardCover } from './stage-fit.logic';

/**
 * Keeps a page's answer box above the keyboard on both platforms: attach `ref` and `onLayout` to the page's outer view
 * and give it `paddingBottom: cover`. `up` is true from the moment the keyboard starts to open.
 */
export function useKeyboardCover() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const { height: windowHeight } = useWindowDimensions();
  const [view, setView] = useState({ top: 0, height: 0 });
  const [keyboard, setKeyboard] = useState<{ screenY: number; height: number } | null>(null);
  const onLayout = useCallback(() => {
    requestAnimationFrame(() =>
      ref.current?.measureInWindow((_x, top, _w, height) => {
        if (height > 0) setView((v) => (v.top === top && v.height === height ? v : { top, height }));
      }),
    );
  }, []);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      setKeyboard({ screenY: e.endCoordinates.screenY, height: e.endCoordinates.height });
      onLayout();
    });
    // switching keyboards (注音 to 手寫) or opening the candidate bar changes the height without closing it
    const change = ios
      ? Keyboard.addListener('keyboardWillChangeFrame', (e) => {
          if (e.endCoordinates.screenY < windowHeight)
            setKeyboard({ screenY: e.endCoordinates.screenY, height: e.endCoordinates.height });
        })
      : null;
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => {
      setKeyboard(null);
      onLayout();
    });
    return () => {
      show.remove();
      change?.remove();
      hide.remove();
    };
  }, [onLayout, windowHeight]);
  return { ref, onLayout, cover: keyboardCover(view, windowHeight, keyboard), up: keyboard !== null };
}
