/**
 * 經典闖關入口: choose the answer mode, see the rules and personal bests, then confirm the cost in a sheet before
 * anything is charged (handoff §15: 入場前正確顯示消耗 1 個靈感，不要在玩家不知情時扣除資源).
 */
import { CutPanel } from '../src/components/block';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Image } from 'expo-image';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ArenaArtShade } from '../src/components/arena-stage';
import { CostLine, Segmented, Sheet } from '../src/components/game';
import { ResourceIcon } from '../src/components/icons';
import { LowSparksSheet } from '../src/components/liveops';
import { Banner, Body, Button, Display, Screen } from '../src/components/ui';
import { activeRunOf, api, errorText, newKey } from '../src/lib/api';
import { profileQueryOptions } from '../src/lib/profile-query';
import { useLiveOps } from '../src/lib/liveops';
import type { StatsView } from '../src/lib/record.logic';
import { createRun, entryQuote, type EntryQuote, type TenPayRules } from '../src/lib/solo';
import type { AnswerMode, Me } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../src/theme';

const MODES: readonly AnswerMode[] = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'];
const FORMATS = [
  { id: 'TEN', big: '10', title: '經典十題', lines: ['答錯也能繼續'] },
  { id: 'SURVIVAL', big: '3 命', title: '生存挑戰', lines: ['命用完就結束', '每 3 關開一個寶箱'] },
] as const;

export default function Classic() {
  const styles = useStyles();
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const names = d.resources.displayNames;
  const [format, setFormat] = useState<'TEN' | 'SURVIVAL'>('TEN');
  const ten = format === 'TEN';
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const [quote, setQuote] = useState<EntryQuote | null>(null);
  const reward = quote?.rules?.classic;
  const box = quote?.rules?.checkpoint;
  const [showRewards, setShowRewards] = useState(false);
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
            accessibilityHint={`花 ${d.entryCost.CLASSIC} 個${names.play_credit}，確認後才開始`}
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
        <ArenaArtShade />
        <Display size={font.hero} color="#FFFFFF" header style={styles.heroTitle}>
          經典闖關
        </Display>
      </View>
      <View style={styles.body}>
        <View style={styles.formats} accessibilityRole="radiogroup" accessibilityLabel="玩法">
          {FORMATS.map((f) => {
            const on = f.id === format;
            return (
              <CutPanel
                key={f.id}
                gold={on}
                tone={on ? 'blue' : 'deep'}
                selected={on}
                label={`${f.title}：${f.lines.join('，')}`}
                onPress={() => setFormat(f.id)}
                style={styles.format}
              >
                <Text style={[styles.formatBig, on && styles.formatBigOn]}>{f.big}</Text>
                <Text style={styles.formatTitle}>{f.title}</Text>
                {f.lines.map((line) => (
                  <Text key={line} style={styles.formatLine}>
                    {line}
                  </Text>
                ))}
              </CutPanel>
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
            <Body style={{ textAlign: 'center' }}>
              {ten ? '經典十題' : '生存挑戰'}・{d.ui.answerModeLabels[mode]}
            </Body>
            {ten && reward?.ten ? <TenRewards ten={reward.ten} coin={names.coins} fastPct={reward.fastPct} /> : null}
            {!ten && box ? (
              <Button
                label={showRewards ? '收起獎勵' : box.tiers ? '看獎勵和機率' : '看獎勵'}
                kind="quiet"
                compact
                onPress={() => setShowRewards((v) => !v)}
              />
            ) : null}
            {!ten && showRewards ? (
              <ScrollView style={{ maxHeight: 180 }} contentContainerStyle={{ gap: 6 }}>
                {reward && box && (
                  <>
                    <Body small>
                      每 {box.everyLevels} 關開一次寶箱。
                      {box.bonuses ? `每關得 ${reward.levelXp} 經驗，寶箱基本 ${box.base} 幣。` : ''}
                    </Body>
                    {box.bonuses && (
                      <>
                        <Body small>
                          這段無傷 +{box.bonuses[0]} 幣、連對 {reward.combo} 題 +{box.bonuses[1]} 幣、全對且每題都在時限{' '}
                          {reward.fastPct}% 內完成 +{box.bonuses[2]} 幣。三項可累加。
                        </Body>
                        <Body small>
                          每天最多 {box.dailyChests} 箱，寶箱共限 {box.dailyCoins} 幣。結算時若本局不足答對題數 ×{' '}
                          {reward.perCorrect} 幣，會補到這個金額。
                        </Body>
                      </>
                    )}
                    {reward.stages?.map((s) => (
                      <Body small key={s.from}>
                        第 {s.from} 關起，每關 {s.coins} 幣、{s.xp} 經驗
                      </Body>
                    ))}
                    {reward.bonus && (
                      <Body small>
                        連對 5／10／15 題加成 {reward.bonus.slice(0, 3).join('%／')}%，無傷 +{reward.bonus[3]}%，快速 +
                        {reward.bonus[4]}%。每日各箱倍率 {box.dailyPercent?.map((n) => n + '%').join('、') || '100%'}
                        ，之後 100%。集滿補償依稀有度為 {reward.duplicate?.join('／')} 幣。
                      </Body>
                    )}
                    <Body small>每日經驗上限 {reward.xpCap}。</Body>
                  </>
                )}
                {quote.rules?.checkpoint?.tiers ? (
                  <>
                    <Body small>
                      每關都有柯基幣，每箱獨立抽取一件外觀或未中。以下依序為普通、稀有、史詩機率。已集滿該稀有度時改發金幣。
                    </Body>
                    {quote.rules.checkpoint.tiers.map((t) => (
                      <Body small key={t.from}>
                        第 {Math.ceil(t.from / box!.everyLevels) * box!.everyLevels} 關起・{t.name} {t.base} 幣＋
                        {t.rates.map((n) => n / 100 + '%').join('／')}
                      </Body>
                    ))}
                  </>
                ) : null}
              </ScrollView>
            ) : null}
            <CostLine
              kind="play_credit"
              label={names.play_credit}
              cost={quote.cost}
              left={quote.balance.free + quote.balance.reserve - quote.cost}
            />
            {quote.payment.fromReserve > 0 ? (
              <Body small>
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

/** What 經典十題 pays, before a 靈感 is spent: three rows of numbers and the most one game can earn. */
function TenRewards({ ten, coin, fastPct }: { ten: TenPayRules; coin: string; fastPct: number }) {
  const best = ten.accuracy.at(-1)?.coins ?? 0;
  const rows = [
    ['每題答對', `+${ten.perCorrect}`],
    ...(ten.perFast ? [['快答再加', `+${ten.perFast}`]] : []),
    ...(best
      ? [
          [
            `答對 ${ten.accuracy.map((a) => a.pct / 10).join('／')} 題`,
            ten.accuracy.map((a) => `+${a.coins}`).join('／'),
          ],
        ]
      : []),
  ];
  return (
    <View style={{ gap: 4 }}>
      {rows.map(([label, value]) => (
        <View key={label} style={rewardRow.row}>
          <Text style={rewardRow.label}>{label}</Text>
          <ResourceIcon kind="coins" size={20} />
          <Text style={rewardRow.value}>{value}</Text>
        </View>
      ))}
      <Body small style={{ textAlign: 'center' }}>
        在前 {fastPct}% 的時間內答對就是快答。最多 {10 * (ten.perCorrect + ten.perFast) + best} {coin}
      </Body>
    </View>
  );
}
const rewardRow = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: '#0B1B5E',
  },
  label: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 24 },
  value: { minWidth: 36, textAlign: 'right', color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 19, lineHeight: 26 },
});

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
    format: { flex: 1, minHeight: 156, gap: 2 },
    formatBig: { fontFamily: DISPLAY_FONT, fontSize: 40, lineHeight: 50, color: '#A9BEFF' },
    formatBigOn: { color: '#FFE27A' },
    formatTitle: { fontFamily: DISPLAY_FONT, fontSize: 21, lineHeight: 29, color: palette.white },
    formatLine: { fontFamily: DISPLAY_FONT, color: '#DCE6FF', fontSize: 14, lineHeight: 20 },
    bests: { flexDirection: 'row', alignItems: 'baseline', gap: space.lg, paddingHorizontal: space.xs },
    bestLabel: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small, flex: 1 },
    bestNum: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.chalk, fontVariant: ['tabular-nums'] },
  }),
);
