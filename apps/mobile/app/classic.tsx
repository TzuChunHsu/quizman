/**
 * 經典闖關入口: choose the answer mode, see the rules and personal bests, then confirm the cost in a sheet before
 * anything is charged (handoff §15: 入場前正確顯示消耗 1 個靈感，不要在玩家不知情時扣除資源).
 */
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Pressable, StyleSheet, Text, View } from 'react-native';
import { LivesBar } from '../src/components/campus';
import { CostLine, Sheet } from '../src/components/game';
import { Icon, type IconName } from '../src/components/icons';
import { LowSparksSheet } from '../src/components/liveops';
import { Banner, Body, Button, Display, Screen } from '../src/components/ui';
import { activeRunOf, api, errorText, newKey } from '../src/lib/api';
import { profileQueryOptions } from '../src/lib/profile-query';
import { useLiveOps } from '../src/lib/liveops';
import type { StatsView } from '../src/lib/record.logic';
import { createRun, entryQuote, type EntryQuote } from '../src/lib/solo';
import type { AnswerMode, Me } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../src/theme';

const MODES: { mode: AnswerMode; icon: IconName; blurb: string }[] = [
  { mode: 'MULTIPLE_CHOICE', icon: 'grid', blurb: '四個選項選一個，拚速度和連對' },
  { mode: 'TEXT_ENTRY', icon: 'keyboard', blurb: '自己打出答案，注音、拼音、手寫都可以' },
];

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
            label={`用${d.ui.answerModeLabels[mode]}開始`}
            icon="buzzer"
            onPress={() => (out ? setLowSparks(true) : void ask())}
            busy={busy && !quote}
            accessibilityHint="下一步會先顯示消耗，確認後才開始"
          />
          {out ? (
            <Button label={`${names.play_credit}不夠時可以做什麼`} kind="quiet" onPress={() => setLowSparks(true)} />
          ) : null}
        </>
      }
    >
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {(['TEN', 'SURVIVAL'] as const).map((f) => (
          <Pressable
            key={f}
            accessibilityRole="radio"
            accessibilityState={{ checked: f === format }}
            onPress={() => setFormat(f)}
            style={[styles.mode, { flex: 1, justifyContent: 'center' }, format === f && styles.modeOn]}
          >
            <Text style={styles.pick}>{f === 'TEN' ? '經典十題' : '生存挑戰'}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.rules}>
        {ten ? (
          <>
            <Text style={styles.ruleText}>
              固定 10 題，答錯也能繼續。每 5 題結算一關，該關答對至少 3 題才獲得金幣與經驗，不列入生存排行榜。
            </Text>
          </>
        ) : (
          <>
            <Display size={font.title} color={palette.boardText} header>
              闖關規則
            </Display>
            <View style={styles.ruleRow}>
              <LivesBar lives={3} cap={3} />
              <Text style={styles.ruleText}>3 條命，答錯或超時扣一條</Text>
            </View>
            <View style={styles.ruleRow}>
              <Icon name="flag" size={20} color={palette.chalk} />
              <Text style={styles.ruleText}>每 5 題一關，關卡越後面分數越高</Text>
            </View>
            <View style={styles.ruleRow}>
              <Icon name="flame" size={20} color={palette.chalk} fill={palette.corgi} />
              <Text style={styles.ruleText}>連續答對進入 Fever，分數加成</Text>
            </View>
            <View style={styles.ruleRow}>
              <Icon name="star" size={20} color={palette.chalk} />
              <Text style={styles.ruleText}>每關獲得金幣與經驗，每 3 關開寶箱</Text>
            </View>
          </>
        )}
      </View>

      <Text style={styles.pick}>選一種作答方式</Text>
      {MODES.map((m) => {
        const on = mode === m.mode;
        return (
          <Pressable
            key={m.mode}
            onPress={() => setMode(m.mode)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`${d.ui.answerModeLabels[m.mode]}：${m.blurb}`}
            style={({ pressed }) => [styles.mode, on && styles.modeOn, pressed && styles.modePressed]}
          >
            <View style={[styles.modeIcon, on && { backgroundColor: palette.navyFill }]}>
              <Icon name={m.icon} size={26} color={on ? palette.white : palette.navy} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Display size={font.lead} color={palette.ink}>
                {d.ui.answerModeLabels[m.mode]}
              </Display>
              <Body muted small>
                {m.blurb}
              </Body>
            </View>
            <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.radioDot} /> : null}</View>
          </Pressable>
        );
      })}

      {!ten && (
        <View style={styles.bests} accessible accessibilityLabel="個人紀錄">
          <View style={styles.best}>
            <Text style={styles.bestNum}>{best?.bestScore ?? '—'}</Text>
            <Text style={styles.bestLabel}>最高分</Text>
          </View>
          <View style={styles.best}>
            <Text style={styles.bestNum}>{best?.bestLevels ?? '—'}</Text>
            <Text style={styles.bestLabel}>最高關卡</Text>
          </View>
          <View style={styles.best}>
            <Text style={styles.bestNum}>{best?.bestStreak ?? '—'}</Text>
            <Text style={styles.bestLabel}>最長連對</Text>
          </View>
        </View>
      )}
      {!ten && !best ? (
        <Body muted small>
          還沒有紀錄，第一局就是你的新紀錄。
        </Body>
      ) : null}

      <Sheet visible={!!quote} onClose={() => setQuote(null)} title="確定開始？">
        {quote ? (
          <>
            <Body>
              {ten ? '經典十題' : '生存挑戰'}・{d.ui.answerModeLabels[mode]}
            </Body>
            {!ten && quote.rules?.checkpoint?.tiers ? (
              <ScrollView style={{ maxHeight: 154 }}>
                <Body small>
                  每關都有金幣，每箱獨立抽取一件外觀或未中。以下依序為普通、稀有、史詩機率。已集滿該稀有度時改發金幣。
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
    rules: {
      backgroundColor: palette.board,
      borderRadius: radius.tile,
      borderWidth: 4,
      borderColor: palette.navyDeep,
      padding: space.lg,
      gap: space.sm,
    },
    ruleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    ruleText: { color: palette.boardText, fontSize: font.body, flexShrink: 1 },
    pick: { fontFamily: DISPLAY_FONT, color: palette.navy, fontSize: font.lead, marginTop: space.sm },
    mode: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      padding: space.md,
      borderRadius: radius.tile,
      borderWidth: 2,
      borderColor: palette.line,
      borderBottomWidth: 2 + lip.sm,
      backgroundColor: palette.plaster,
    },
    modeOn: { borderColor: palette.navy, backgroundColor: palette.navySoft },
    modePressed: { borderBottomWidth: 2, marginTop: lip.sm },
    modeIcon: {
      width: 52,
      height: 52,
      borderRadius: radius.md,
      backgroundColor: palette.navySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radio: {
      width: 26,
      height: 26,
      borderRadius: 13,
      borderWidth: 2,
      borderColor: palette.line,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioOn: { borderColor: palette.navy },
    radioDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: palette.navyFill },
    bests: {
      flexDirection: 'row',
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      paddingVertical: space.md,
    },
    best: { flex: 1, alignItems: 'center', gap: 2 },
    bestNum: { fontFamily: DISPLAY_FONT, fontSize: font.display, color: palette.navy, fontVariant: ['tabular-nums'] },
    bestLabel: { color: palette.inkSoft, fontSize: font.small },
  }),
);
