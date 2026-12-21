/**
 * 經典闖關入口: choose the answer mode, see the rules and personal bests, then confirm the cost in a sheet before
 * anything is charged (handoff §15: 入場前正確顯示消耗 1 個靈感，不要在玩家不知情時扣除資源).
 */
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Image } from 'expo-image';
import { ScrollView, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArenaArtShade } from '../src/components/arena-stage';
import { CostLine, Segmented, Sheet } from '../src/components/game';
import { ResourceIcon } from '../src/components/icons';
import { LowSparksSheet } from '../src/components/liveops';
import { Banner, Body, Button, Display, Screen } from '../src/components/ui';
import { activeRunOf, api, errorText, newKey } from '../src/lib/api';
import { profileQueryOptions } from '../src/lib/profile-query';
import { useLiveOps } from '../src/lib/liveops';
import type { StatsView } from '../src/lib/record.logic';
import { createRun, entryQuote, type EntryQuote } from '../src/lib/solo';
import type { AnswerMode, Me } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { tapFeedback } from '../src/lib/tap';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, space } from '../src/theme';

const MODES: readonly AnswerMode[] = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'];
const FORMATS = [
  { id: 'TEN', big: '10', title: '經典十題', lines: ['答錯也能繼續', '每 5 題結算一次獎勵'] },
  { id: 'SURVIVAL', big: '3 命', title: '生存挑戰', lines: ['命用完就結束', '每 3 關開一個寶箱'] },
] as const;

export default function Classic() {
  const palette = usePalette();
  const styles = useStyles();
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const names = d.resources.displayNames;
  const [format, setFormat] = useState<'TEN' | 'SURVIVAL'>('TEN');
  const ten = format === 'TEN';
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const [quote, setQuote] = useState<EntryQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [createKey, setCreateKey] = useState(newKey);
  const stats = useQuery({ queryKey: ['me', 'stats'], queryFn: () => api<StatsView>('/v1/me/stats') });
  const me = useQuery(profileQueryOptions((signal) => api<Me>('/v1/me', { signal })));
  const best = stats.data?.scopes.find((s) => s.scope === `CLASSIC:${mode}`);
  const c = me.data?.credits;
  const liveops = useLiveOps();
  const [lowSparks, setLowSparks] = useState(false);
  const out = !!c && c.free + c.reserve < d.entryCost.CLASSIC;

  const ask = async () => {
    setBusy(true);
    setErr(null);
    setResumeId(null);
    try {
      setQuote(await entryQuote({ mode: 'CLASSIC', answerMode: mode }));
    } catch (e) {
      setErr(errorText(e));
      setResumeId(activeRunOf(e));
    } finally {
      setBusy(false);
    }
  };
  const go = async () => {
    if (!quote) return;
    setBusy(true);
    try {
      const r = await createRun(quote.quoteId, createKey, format);
      setQuote(null);
      router.replace(`/run/${r.run.runId}`);
    } catch (e) {
      setErr(errorText(e));
      setResumeId(activeRunOf(e));
      setQuote(null);
      setCreateKey(newKey());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      onClose={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      padded={false}
      footer={
        <>
          {err && (
            <Banner
              kind="error"
              text={err}
              action={
                resumeId ? { label: '回到那場挑戰', onPress: () => router.replace(`/run/${resumeId}`) } : undefined
              }
            />
          )}
          <Button
            hero
            label={ten ? '挑戰十題' : '開始闖關'}
            onPress={() => (out ? setLowSparks(true) : void ask())}
            busy={busy && !quote}
            accessibilityHint="下一步會先顯示消耗，確認後才開始"
            detail={
              <View style={styles.cost}>
                <ResourceIcon kind="play_credit" size={24} />
                <Text style={styles.costText}>{d.entryCost.CLASSIC}</Text>
              </View>
            }
          />
        </>
      }
    >
      <View style={styles.hero}>
        <Image
          source={require('../assets/p0/mode-survival.webp')}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          contentPosition={{ top: '42%', left: '50%' }}
          accessible={false}
        />
        <ArenaArtShade color={palette.floor} />
        <Display size={font.hero} color="#FFFFFF" header style={styles.heroTitle}>
          經典闖關
        </Display>
      </View>
      <View style={styles.body}>
        <View style={styles.formats} accessibilityRole="radiogroup" accessibilityLabel="玩法">
          {FORMATS.map((f) => {
            const on = f.id === format;
            return (
              <Pressable
                key={f.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${f.title}：${f.lines.join('，')}`}
                onPressIn={tapFeedback}
                onPress={() => setFormat(f.id)}
                style={({ pressed }) => [styles.format, on && styles.formatOn, pressed && styles.formatPressed]}
              >
                <Text style={[styles.formatBig, on && styles.formatBigOn]}>{f.big}</Text>
                <Text style={styles.formatTitle}>{f.title}</Text>
                {f.lines.map((line) => (
                  <Text key={line} style={styles.formatLine}>
                    {line}
                  </Text>
                ))}
              </Pressable>
            );
          })}
        </View>
        <Segmented
          label="作答方式"
          hideLabel
          options={MODES.map((m) => ({ value: m, label: d.ui.answerModeLabels[m] }))}
          value={mode}
          onChange={setMode}
        />
        {!ten && (
          <View
            style={styles.bests}
            accessible
            accessibilityLabel={`個人紀錄，最高分 ${best?.bestScore ?? 0}，最高關卡 ${best?.bestLevels ?? 0}`}
          >
            <Text style={styles.bestLabel}>你的紀錄</Text>
            <Text style={styles.bestNum}>{best?.bestScore ?? 0} 分</Text>
            <Text style={styles.bestNum}>第 {best?.bestLevels ?? 0} 關</Text>
          </View>
        )}
      </View>

      <Sheet visible={!!quote} onClose={() => setQuote(null)} title="確定開始？">
        {quote ? (
          <>
            <Body>
              {ten ? '經典十題' : '生存挑戰'}・{d.ui.answerModeLabels[mode]}
            </Body>
            {!ten && quote.rules?.checkpoint?.tiers ? (
              <ScrollView style={{ maxHeight: 154 }}>
                <Body small>
                  每關都有柯基幣，每箱獨立抽取一件外觀或未中。以下依序為普通、稀有、史詩機率。已集滿該稀有度時改發金幣。
                </Body>
                {quote.rules.checkpoint.tiers.map((t) => (
                  <Body small key={t.from}>
                    第 {Math.ceil(t.from / 3) * 3} 關起・{t.name} {t.base} 幣＋
                    {t.rates.map((n) => n / 100 + '%').join('／')}
                  </Body>
                ))}
              </ScrollView>
            ) : null}
            <CostLine
              kind="play_credit"
              label={names.play_credit}
              cost={quote.cost}
              left={quote.balance.free + quote.balance.reserve - quote.cost}
            />
            {quote.payment.fromReserve > 0 ? (
              <Body muted small>
                這次會用到 {quote.payment.fromReserve} 個備用的{names.play_credit}；獎勵規則和免費的一樣。
              </Body>
            ) : null}
            <Button label="確認開始" onPress={go} busy={busy} />
            <Button label="先不要" kind="quiet" onPress={() => setQuote(null)} />
          </>
        ) : null}
      </Sheet>
      <LowSparksSheet
        visible={lowSparks}
        onClose={() => setLowSparks(false)}
        liveops={liveops.data}
        freeModes={{ ranked: d.entryCost.RANKED === 0, room: d.entryCost.ROOM === 0 }}
        onNavigate={(href) => router.push(href)}
      />
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    hero: { flexGrow: 1, minHeight: 210, justifyContent: 'flex-end' },
    heroTitle: {
      paddingHorizontal: space.lg,
      textShadowColor: 'rgba(0,0,0,0.65)',
      textShadowRadius: 8,
      textShadowOffset: { width: 0, height: 3 },
    },
    body: { paddingHorizontal: space.lg, gap: space.md },
    formats: { flexDirection: 'row', gap: 10 },
    format: {
      flex: 1,
      minHeight: 148,
      borderRadius: 20,
      padding: space.md,
      gap: 3,
      backgroundColor: palette.plaster,
      borderWidth: 2.5,
      borderColor: '#324766',
      borderBottomWidth: 7,
      borderBottomColor: '#0D1729',
    },
    formatOn: { borderColor: '#FFC93C', borderBottomColor: '#A95A06', backgroundColor: '#243C66' },
    formatPressed: { transform: [{ translateY: 3 }] },
    formatBig: { fontFamily: DISPLAY_FONT, fontSize: 40, lineHeight: 48, color: '#7F93B2' },
    formatBigOn: { color: '#FFD04F' },
    formatTitle: { fontFamily: DISPLAY_FONT, fontSize: font.lead + 1, color: palette.ink },
    formatLine: { color: palette.inkSoft, fontSize: font.small, lineHeight: 19 },
    bests: { flexDirection: 'row', alignItems: 'baseline', gap: space.lg, paddingHorizontal: space.xs },
    bestLabel: { color: palette.inkSoft, fontSize: font.small, flex: 1 },
    bestNum: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.chalk, fontVariant: ['tabular-nums'] },
    cost: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    costText: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: '#4A2300' },
  }),
);
