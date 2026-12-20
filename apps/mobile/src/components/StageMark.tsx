import { Image } from 'expo-image';

/** Choose the ink for the surface behind the mark, independently of system appearance. */
export function StageMark({ compact = false, darkInk = false }: { compact?: boolean; darkInk?: boolean }) {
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
