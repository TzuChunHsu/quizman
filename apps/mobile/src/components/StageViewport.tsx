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

const Viewport = createContext<{ height: number; setAnswerFocused(focused: boolean): void } | null>(null);

export const useStageViewport = () => useContext(Viewport);

/** A live HUD never sits in the scrollable answer area. Long prompts and enlarged text can still scroll. */
export function StageViewport({
  hud,
  children,
  footer,
  pageKey,
  fixed = false,
}: {
  hud?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  pageKey?: string;
  fixed?: boolean;
}) {
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const answerFocused = useRef(false);
  const [height, setHeight] = useState(0);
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
      setAnswerFocused(focused: boolean) {
        answerFocused.current = focused;
        if (focused && Keyboard.isVisible()) scroller.current?.scrollToEnd({ animated: false });
      },
    }),
    [height],
  );

  return (
    <View style={styles.viewport}>
      {hud}
      {fixed ? (
        <View style={styles.viewport}>{children}</View>
      ) : (
        <ScrollView
          ref={scroller}
          style={styles.viewport}
          contentContainerStyle={styles.content}
          onLayout={(event) => setHeight(Math.round(event.nativeEvent.layout.height))}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
        >
          <Viewport.Provider value={viewport}>{children}</Viewport.Provider>
        </ScrollView>
      )}
      {footer ? (
        <View style={styles.footer} testID="stage-footer">
          {footer}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1, gap: 6 },
  footer: { flexGrow: 0, flexShrink: 0, alignSelf: 'stretch', paddingTop: 4 },
  content: { gap: 6, flexGrow: 1, paddingBottom: 4 },
});
