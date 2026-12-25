import { Image } from 'expo-image';

/**
 * The 考考你 wordmark. Choose the ink for the surface behind the mark, independently of system appearance.
 * `glow` is for a mark set straight on illustrated art (no panel behind it): it uses wordmark-light-glow.webp, the same
 * letters with a soft navy glow baked in (tools/art/wordmark_glow.py). That image is 1600 × 800 with the letters
 * centred at 75 % of its width, so the negative margin keeps the layout as tall as the letters alone.
 */
export function StageMark({
  compact = false,
  darkInk = false,
  glow = false,
}: {
  compact?: boolean;
  darkInk?: boolean;
  glow?: boolean;
}) {
  if (glow) {
    const letters = compact ? 126 : 240;
    const width = letters / 0.75;
    return (
      <Image
        source={require('../../assets/stage/wordmark-light-glow.webp')}
        contentFit="contain"
        accessibilityLabel="考考你"
        style={{ width, maxWidth: '100%', aspectRatio: 2, alignSelf: 'center', marginVertical: -width / 8 }}
      />
    );
  }
  return (
    <Image
      source={
        darkInk ? require('../../assets/stage/wordmark-dark.webp') : require('../../assets/stage/wordmark-light.webp')
      }
      contentFit="contain"
      accessibilityLabel="考考你"
      style={{ width: compact ? 126 : 228, maxWidth: '100%', aspectRatio: 3, alignSelf: 'center' }}
    />
  );
}
