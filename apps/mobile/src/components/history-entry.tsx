/** One finished game: what was played and when, and how it ended. */
import { StyleSheet, Text, View } from 'react-native';
import { DISPLAY_FONT, space } from '../theme';
import { CutPanel } from './block';

export function HistoryEntry({ when, title, result }: { when: string; title: string; result: string }) {
  // a plain score is worth large figures; a longer outcome gets a line of its own
  const short = Array.from(result).length <= 9;
  // the name of the game alone on its line; how it was played stands with the date
  const [game, ...how] = title.split('・');
  return (
    <CutPanel cut={12} lip={5} style={s.entry} label={`${when}，${title}，${result}`}>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={s.title}>{game}</Text>
        {short ? null : <Text style={s.result}>{result}</Text>}
        <Text style={s.when}>{[...how, when].join('　')}</Text>
      </View>
      {short ? <Text style={s.score}>{result}</Text> : null}
    </CutPanel>
  );
}

const s = StyleSheet.create({
  entry: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 9 },
  title: { color: '#FFFFFF', fontSize: 19, lineHeight: 26, fontFamily: DISPLAY_FONT },
  when: { color: '#DCE6FF', fontSize: 14, lineHeight: 20, fontFamily: DISPLAY_FONT },
  result: { color: '#FFE27A', fontSize: 16, lineHeight: 23, fontFamily: DISPLAY_FONT },
  score: { color: '#FFE27A', fontSize: 25, lineHeight: 34, fontFamily: DISPLAY_FONT },
});
