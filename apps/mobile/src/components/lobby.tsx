/** The pieces of the home page (docs/DESIGN_SYSTEM.md §Home): the slanted band with the corgi, and the three posters. */
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ModeEntry } from '../lib/home.logic';
import { tapFeedback } from '../lib/tap';
import { DISPLAY_FONT } from '../theme';
import { ResourceIcon } from './icons';
import { StageMark } from './StageMark';
import { Button } from './ui';

const BAND = require('../../assets/block/home-band.webp') as number;
const CORGI = require('../../assets/feedback/onboarding_corgi_buzzer.webp') as number;
const POSTER = {
  topics: require('../../assets/block/mode-topics.webp') as number,
  ranked: require('../../assets/block/mode-ranked.webp') as number,
  room: require('../../assets/block/mode-room.webp') as number,
} satisfies Record<ModeEntry['key'], number>;

/** The one thing this page is for: the corgi on its buzzer and the key that starts a classic run. */
export function HomeBand({ cost, costLabel, onStart }: { cost: number; costLabel: string; onStart: () => void }) {
  return (
    <View style={s.band}>
      <Image source={BAND} style={StyleSheet.absoluteFill} contentFit="fill" transition={0} accessible={false} />
      <Image source={CORGI} style={s.corgi} contentFit="contain" transition={0} accessible={false} />
      <View style={s.mark}>
        <StageMark />
      </View>
      <Button
        hero
        label="讓我考考你"
        accessibilityHint={`開始經典闖關，${costLabel} ${cost}`}
        detail={
          cost > 0 ? (
            <>
              <ResourceIcon kind="play_credit" size={27} />
              <Text allowFontScaling={false} style={s.cost}>
                {cost}
              </Text>
            </>
          ) : null
        }
        onPress={onStart}
        style={s.start}
      />
    </View>
  );
}

/** One way to play, as a leaning poster. Its name stands on the poster's own colour band. */
export function ModePoster({ entry, note, onPress }: { entry: ModeEntry; note: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.title}，${note}`}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [s.poster, pressed && { transform: [{ translateY: 4 }] }]}
    >
      <Image source={POSTER[entry.key]} style={s.posterArt} contentFit="fill" transition={0} accessible={false} />
      <Text allowFontScaling={false} numberOfLines={1} style={s.posterName}>
        {entry.title}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  band: { width: '100%', aspectRatio: 390 / 268 },
  corgi: { position: 'absolute', right: '-1%', top: '-13%', width: '72.5%', aspectRatio: 1 },
  mark: { position: 'absolute', left: '4.6%', top: '17%', width: '39%' },
  start: { position: 'absolute', left: '5.5%', bottom: '-1%', minWidth: '62%' },
  cost: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: 21 },
  // the picture is wider than its place in the row, because it leans over its neighbours
  poster: { flex: 1, aspectRatio: 104 / 185 },
  posterArt: { position: 'absolute', top: 0, bottom: 0, left: '-14.4%', width: '128.8%' },
  posterName: {
    position: 'absolute',
    left: '-10%',
    right: '2%',
    bottom: '10.5%',
    textAlign: 'center',
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 20,
    lineHeight: 26,
  },
});
