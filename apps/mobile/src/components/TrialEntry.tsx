import { DISPLAY_FONT } from '../theme';
import { stageChrome as ink } from '../lib/stage-chrome';
import { useState } from 'react';
import { Modal, ScrollView, TextInput, View, Text, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { Button } from './ui';
import { PlaySprite } from './play-feedback';
import { matches, plan, type TrialQuestion, type TrialCategory } from '../lib/trial.logic';

const data: { questions: TrialQuestion[]; categories: TrialCategory[] } = require('../lib/trial-data.json');
const covers = [
  require('../../assets/topics/trivia.webp'),
  require('../../assets/topics/daily-life.webp'),
  require('../../assets/topics/entertainment.webp'),
  require('../../assets/topics/language.webp'),
];
const topics = ['綜合挑戰', '生活常識', '生活英語', '語言文字'];
export function TrialEntry() {
  const [visible, setVisible] = useState(false);
  if (!data.questions.length || process.env.EXPO_PUBLIC_QUIZMAN_TRIAL !== '1') return null;
  return (
    <>
      <Button label="內測試玩 · 免登入" kind="secondary" onPress={() => setVisible(true)} />
      <Modal visible={visible} onRequestClose={() => setVisible(false)}>
        {visible && <Trial close={() => setVisible(false)} />}
      </Modal>
    </>
  );
}
function Trial({ close }: { close: () => void }) {
  const [deck, setDeck] = useState<TrialQuestion[]>([]);
  const [category, setCategory] = useState<TrialCategory | null>(null);
  const [categories, setCategories] = useState(false);
  const [used, setUsed] = useState<string[]>([]);
  const [textMode, setTextMode] = useState(false);
  const [index, setIndex] = useState(0);
  const [input, setInput] = useState('');
  const [correct, setCorrect] = useState<boolean | null>(null);
  const [score, setScore] = useState(0);
  const [message, setMessage] = useState('');
  const q = deck[index];
  const playing = !!category || deck.length > 0;
  const done = category ? used.length >= 10 : playing && !q;
  function reset() {
    setDeck([]);
    setIndex(0);
    setScore(0);
    setCorrect(null);
    setInput('');
    setCategory(null);
    setCategories(false);
    setUsed([]);
    setMessage('');
  }
  function submit(answer: string) {
    if (correct !== null || !answer.trim()) return;
    if (category) {
      const word = category.words.find((keys) => matches(answer, keys))?.[0];
      if (!word) return setMessage('試玩題庫未收錄，換一個試試。');
      if (used.includes(word)) return setMessage('已經答過「' + word + '」囉！');
      setUsed([...used, word]);
      setScore(used.length + 1);
      setInput('');
      setMessage('');
      return;
    }
    if (!q) return;
    const ok = matches(answer, [q.a, ...q.l]);
    setCorrect(ok);
    if (ok) setScore(score + 1);
  }
  return (
    <SafeAreaView style={s.page}>
      <View style={s.row}>
        <Text style={s.label}>考考你 · 內測練習</Text>
        <Button kind="quiet" label="離開" onPress={close} />
      </View>
      <ScrollView
        key={category?.name ?? (playing ? index : categories ? 'list' : 'menu')}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
      >
        {done ? (
          <>
            <Image
              source={
                score >= 6
                  ? require('../../assets/feedback/result_banner_win.webp')
                  : require('../../assets/feedback/result_banner_lose.webp')
              }
              contentFit="contain"
              style={s.hero}
            />
            <Text style={s.title}>完成挑戰！ {score} / 10</Text>
            {score >= 6 && <PlaySprite kind="victory" size={108} />}
            <Button label="再玩一局" onPress={reset} />
          </>
        ) : !playing ? (
          <>
            <Text style={s.title}>{categories ? '選擇一個分類' : '今天想挑戰什麼？'}</Text>
            <Text style={s.label}>內測題目尚待審核。每局 10 題，不扣券、不發獎勵，也不計入戰績。</Text>
            {categories ? (
              data.categories.map((c) => (
                <Button key={c.name} kind="secondary" label={c.name} onPress={() => setCategory(c)} />
              ))
            ) : (
              <>
                <Button
                  label={textMode ? '作答方式：填空 · 切換為四選一' : '作答方式：四選一 · 切換為填空'}
                  kind="secondary"
                  onPress={() => setTextMode(!textMode)}
                />
                {topics.map((t, i) => (
                  <View key={t} style={s.row}>
                    <Image
                      source={covers[i]}
                      contentFit="cover"
                      style={{ width: 88, height: 52, borderRadius: 10, marginRight: 12 }}
                      accessible={false}
                    />
                    <View style={{ flex: 1 }}>
                      <Button label={t} onPress={() => setDeck(plan(data.questions, i - 1))} />
                    </View>
                  </View>
                ))}
                <Button label="逛三園 · 單人練習" kind="secondary" onPress={() => setCategories(true)} />
              </>
            )}
          </>
        ) : (
          <>
            {category ? (
              <>
                <Text style={s.title}>
                  {category.name} · {used.length} / 10
                </Text>
                <Text style={s.label}>{category.rule}</Text>
                <Text style={s.label}>{used.join('、')}</Text>
              </>
            ) : (
              q && (
                <>
                  <Text style={s.label}>
                    第 {index + 1} / 10 題　答對 {score} 題
                  </Text>
                  <Text style={s.title}>{q.p}</Text>
                </>
              )
            )}
            {correct !== null && q ? (
              <>
                {correct && <PlaySprite kind="spark" size={78} />}
                <Text accessibilityLiveRegion="polite" style={s.title}>
                  {correct ? '答對了！' : '正解是 ' + q.a}
                </Text>
                <Text style={s.label}>{q.e}</Text>
                <Button
                  label={index === 9 ? '看戰報' : '下一題'}
                  onPress={() => {
                    setInput('');
                    setCorrect(null);
                    setIndex(index + 1);
                  }}
                />
              </>
            ) : category || textMode ? (
              <>
                <TextInput
                  style={s.field}
                  accessibilityLabel="答案"
                  placeholder="輸入答案"
                  placeholderTextColor={ink.soft}
                  maxLength={80}
                  value={input}
                  autoCorrect={false}
                  autoCapitalize="none"
                  onChangeText={setInput}
                  onSubmitEditing={() => submit(input)}
                />
                <Text accessibilityLiveRegion="polite" style={s.label}>
                  {message}
                </Text>
                <Button label="送出" disabled={!input.trim()} onPress={() => submit(input)} />
                {!category && <Button label="看答案" kind="quiet" onPress={() => setCorrect(false)} />}
              </>
            ) : (
              q?.o.map((o) => <Button key={o} label={o} kind="secondary" onPress={() => submit(o)} />)
            )}
          </>
        )}
        {(playing || categories) && !done && <Button label="回到練習選單" kind="quiet" onPress={reset} />}
      </ScrollView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: ink.shell },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 },
  body: { gap: 14, padding: 22, paddingBottom: 48 },
  hero: { width: '100%', aspectRatio: 720 / 270 },
  title: { fontSize: 24, lineHeight: 34, fontFamily: DISPLAY_FONT, color: ink.ink },
  label: { fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 24, color: ink.soft },
  field: {
    fontFamily: DISPLAY_FONT,
    borderBottomWidth: 4,
    borderBottomColor: '#4A78EC',
    fontSize: 19,
    padding: 14,
    backgroundColor: '#0B1B5E',
    borderRadius: 8,
    color: '#FFFFFF',
  },
});
