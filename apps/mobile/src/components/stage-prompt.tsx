/**
 * The words of a question on the stage. Without a picture the text is the whole question, so it is drawn as large as
 * its box allows, breaks at its commas or into lines of similar length and shows the blank to fill in (＿＿) in gold.
 */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { balancedWidth, fitPrompt, promptParts, TEXT_ONLY_MAX, type PromptFit } from '../lib/stage-fit.logic';
import { useTextScale } from '../state/text-scale';
import { DISPLAY_FONT } from '../theme';

export function StagePrompt({
  fit,
  width,
  balance,
}: {
  fit: PromptFit;
  width: number;
  /** even line lengths; a caption under a picture keeps the full width */
  balance?: boolean;
}) {
  const { text } = fit;
  const size = fit.size * Math.min(1.35, Math.max(0.85, useTextScale()));
  return (
    <Text
      accessibilityRole="header"
      accessibilityLabel={promptParts(text)
        .map((part) => (part.blank ? '，空格，' : part.text))
        .join('')}
      allowFontScaling={false}
      style={[
        s.prompt,
        { fontSize: size, lineHeight: fit.line },
        balance && { maxWidth: balancedWidth(text, size, fit.lines, width) },
      ]}
    >
      {promptParts(text).map((part, i) =>
        part.blank ? (
          <Text key={i} style={s.blank}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}

/** A text question that takes whatever height its parent leaves, and follows it when the keyboard opens. */
export function FittedPrompt({ text }: { text: string }) {
  const scale = useTextScale();
  const [box, setBox] = useState({ width: 0, height: 0 });
  return (
    <View
      testID="text-question"
      style={s.fill}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setBox((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
      }}
    >
      {box.width > 0 && box.height > 0 ? (
        <StagePrompt
          width={box.width}
          fit={fitPrompt(text, { width: box.width, height: box.height, max: TEXT_ONLY_MAX, min: 13, scale })}
          balance
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  prompt: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, textAlign: 'center' },
  blank: { color: '#FFD04F' },
});
