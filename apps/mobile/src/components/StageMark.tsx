import { Text, View } from 'react-native';
import { DISPLAY_FONT } from '../theme';
export function StageMark({ compact = false }: { compact?: boolean }) {
  const size = compact ? 32 : 48;
  return (
    <View
      accessible
      accessibilityLabel="考考你"
      style={{
        alignSelf: 'center',
        flexDirection: 'row',
        alignItems: 'center',
        transform: [{ rotate: '-4deg' }],
        paddingVertical: 6,
      }}
    >
      {['考', '考', '你'].map((letter, i) => (
        <Text
          key={i}
          allowFontScaling={false}
          style={{
            fontFamily: DISPLAY_FONT,
            fontSize: size,
            color: i === 2 ? '#FFD36B' : '#FFF5DA',
            textShadowColor: '#081931',
            textShadowRadius: 2,
            textShadowOffset: { width: 1, height: 4 },
            transform: [{ rotate: i === 0 ? '-7deg' : i === 1 ? '5deg' : '-2deg' }, { translateY: i === 1 ? -3 : 0 }],
          }}
        >
          {letter}
        </Text>
      ))}
    </View>
  );
}
