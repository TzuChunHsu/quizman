import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { Keyboard, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useKeyboardCover } from '../lib/use-keyboard-cover';

const Viewport = createContext<{
  height: number;
  /** the stage never scrolls: its content divides `height` between its blocks */
  fixed: boolean;
  setAnswerFocused(focused: boolean): void;
} | null>(null);

export const useStageViewport = () => useContext(Viewport);

/**
 * A live HUD over the answer area. While a question is open the area is `fixed`: nothing scrolls, and with the keyboard
 * open the HUD gives way to `keyboardHud` so the question and the answer box keep the space above it. Pages read
 * afterwards may scroll.
 */
export function StageViewport({
  hud,
  keyboardHud,
  children,
  footer,
  pageKey,
  fixed = false,
}: {
  hud?: ReactNode;
  keyboardHud?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  pageKey?: string;
  fixed?: boolean;
}) {
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const answerFocused = useRef(false);
  const [height, setHeight] = useState(0);
  const keyboard = useKeyboardCover();
  useEffect(() => {
    answerFocused.current = false;
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [pageKey]);
  useEffect(() => {
    if (fixed) return;
    const show = Keyboard.addListener('keyboardDidShow', () => {
      if (answerFocused.current) scroller.current?.scrollToEnd({ animated: false });
    });
    return () => show.remove();
  }, [fixed]);
  const viewport = useMemo(
    () => ({
      height,
      fixed,
      setAnswerFocused(focused: boolean) {
        answerFocused.current = focused;
        if (focused && Keyboard.isVisible()) scroller.current?.scrollToEnd({ animated: false });
      },
    }),
    [fixed, height],
  );
  const measure = (event: { nativeEvent: { layout: { height: number } } }) =>
    setHeight(Math.round(event.nativeEvent.layout.height));

  return (
    <View
      ref={keyboard.ref}
      onLayout={keyboard.onLayout}
      style={[styles.viewport, fixed && { paddingBottom: keyboard.cover }]}
    >
      {fixed && keyboard.up && keyboardHud !== undefined ? keyboardHud : hud}
      <Viewport.Provider value={viewport}>
        {fixed ? (
          <View style={[styles.viewport, styles.fixed]} onLayout={measure}>
            {children}
          </View>
        ) : (
          <ScrollView
            ref={scroller}
            style={styles.viewport}
            contentContainerStyle={styles.content}
            onLayout={measure}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          >
            {children}
          </ScrollView>
        )}
      </Viewport.Provider>
      {footer && !(fixed && keyboard.up) ? (
        <View style={styles.footer} testID="stage-footer">
          {footer}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  fixed: { minHeight: 0 },
  footer: { flexGrow: 0, flexShrink: 0, alignSelf: 'stretch', paddingTop: 4, paddingHorizontal: 12 },
  content: { gap: 10, flexGrow: 1, paddingHorizontal: 16, paddingBottom: 12 },
});
