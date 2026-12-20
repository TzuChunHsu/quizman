/**
 * 主題詳細頁 (NEW-TOPIC-04): the topic's cover, how it is played, the player's stars per answer mode and difficulty,
 * best records, mastery, first-clear and first-three-star rewards, question count and entry cost. The start button
 * reads 「讓我考考你！」; the real cost is quoted by the server and confirmed before a run is created (economy and
 * scoring unchanged).
 */
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows, Stars } from '../../../src/components/campus';
import { CostLine, Sheet, Tag } from '../../../src/components/game';
import { Icon, ResourceIcon } from '../../../src/components/icons';
import { CoverArt } from '../../../src/components/topic';
import { Banner, Body, Button, Display, Screen } from '../../../src/components/ui';
import { activeRunOf, api, errorText, newKey } from '../../../src/lib/api';
import { CATEGORY_LABELS } from '../../../src/lib/campus.logic';
import { createRun, entryQuote, type EntryQuote } from '../../../src/lib/solo';
import {
  DIFF_LABEL,
  isAvailable,
  masteredModes,
  modeFormats,
  playableModes,
  playersText,
  starsOf,
  type TopicCatalog,
} from '../../../src/lib/topics.logic';
import type { AnswerMode, Difficulty } from '../../../src/lib/types';
import { useDisplay } from '../../../src/state/display';
import { useSession } from '../../../src/state/session';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../../../src/theme';

export default function TopicScreen() {
  const palette = usePalette();
  const styles = useStyles();
  const { topicId } = useLocalSearchParams<{ topicId: string }>();
  const router = useRouter();
  const disp = useDisplay((x) => x.display);
  const lowData = useSession((s) => !!s.settings.lowDataMode);
  const q = useQuery({ queryKey: ['topics'], queryFn: () => api<TopicCatalog>('/v1/topics') });
  const topic = q.data?.topics.find((t) => t.topicId === topicId) ?? null;
  const modes = topic ? playableModes(topic) : [];
  const [mode, setMode] = useState<AnswerMode | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
  const [pending, setPending] = useState<{ quote: EntryQuote; key: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'quote' | 'confirm' | null>(null);

  const am = mode ?? modes[0] ?? 'MULTIPLE_CHOICE';
  const tiers = topic?.tiers.filter((x) => x.answerMode === am) ?? [];
  // default to the first playable difficulty the player has not 3-starred yet
  useEffect(() => {
    if (!topic) return;
    const open = tiers.filter((x) => x.available);
    const next = open.find((x) => x.stars < 3) ?? open[0];
    setDifficulty((d) => (d && open.some((x) => x.difficulty === d) ? d : (next?.difficulty ?? null)));
  }, [topic?.topicId, am]);

  if (q.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={4} />
      </Screen>
    );
  if (q.error)
    return (
      <Screen>
        <ErrorView text={errorText(q.error)} onRetry={() => void q.refetch()} />
      </Screen>
    );
  if (!topic)
    return (
      <Screen>
        <EmptyView
          text="這個主題目前沒有開放。"
          action={{ label: '看其他主題', onPress: () => router.replace('/topics') }}
        />
      </Screen>
    );

  const names = disp.resources.displayNames;
  const count = q.data?.questionCount ?? 10;
  const tier = tiers.find((x) => x.difficulty === difficulty) ?? null;
  const { stars, max } = starsOf(topic);
  const mastered = masteredModes(topic);
  const players = playersText(topic);
  const formats = modeFormats(topic).flatMap((m) => m.formats);
  const label = `${topic.name}・${disp.ui.answerModeLabels[am]}・${difficulty ? DIFF_LABEL[difficulty] : ''}`;

  const quote = async () => {
    if (!difficulty) return;
    setErr(null);
    setResumeId(null);
    setBusy('quote');
    try {
      setPending({
        quote: await entryQuote({ mode: 'TOPIC', answerMode: am, topicId: topic.topicId, difficulty }),
        key: newKey(),
      });
    } catch (e) {
      setErr(errorText(e));
      setResumeId(activeRunOf(e));
    } finally {
      setBusy(null);
    }
  };
  const confirm = async () => {
    if (!pending) return;
    setBusy('confirm');
    try {
      const r = await createRun(pending.quote.quoteId, pending.key);
      setPending(null);
      router.push(`/run/${r.run.runId}`);
    } catch (e) {
      setErr(errorText(e));
      setResumeId(activeRunOf(e));
      setPending(null);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen
      padded={false}
      footer={
        <Button
          hero
          icon="buzzer"
          label="讓我考考你！"
          accessibilityHint={tier ? `${label}，共 ${count} 題，先確認${names.play_credit}消耗` : undefined}
          disabled={!tier?.available}
          busy={busy === 'quote'}
          onPress={() => void quote()}
        />
      }
    >
      <Stack.Screen options={{ title: topic.name }} />
      <CoverArt topic={topic} size="cover" lowData={lowData} style={styles.cover} />
      <View style={styles.body}>
        <View style={{ gap: space.xs }}>
          <Text style={styles.category}>{CATEGORY_LABELS[topic.category] ?? topic.category}</Text>
          <Display size={font.display} color={palette.ink}>
            {topic.name}
          </Display>
          {topic.description ? <Body muted>{topic.description}</Body> : null}
        </View>

        <View style={styles.facts}>
          <Fact icon="star" text={`${stars} / ${max} 星`} />
          {mastered.length ? <Fact icon="medal" text={`精通 ${mastered.length} 種`} /> : null}
          {players ? <Fact icon="users" text={players} /> : null}
          <Fact icon="book" text={`每場 ${count} 題`} />
        </View>
        {formats.length > 0 && (
          <View style={styles.formatRow} accessibilityLabel={`題型：${formats.join('、')}`}>
            {formats.map((f) => (
              <Tag key={f} text={f} tone="navy" />
            ))}
          </View>
        )}

        {!isAvailable(topic) && <Banner kind="warn" text="這個主題的題庫還在準備中，題目夠了就會開放。" />}
        {err && (
          <Banner
            kind="error"
            text={err}
            action={resumeId ? { label: '回到那場挑戰', onPress: () => router.replace(`/run/${resumeId}`) } : undefined}
          />
        )}

        {modes.length > 1 && (
          <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="作答方式">
            {modes.map((m) => {
              const on = m === am;
              return (
                <Pressable
                  key={m}
                  onPress={() => setMode(m)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  style={[styles.tab, on && styles.tabOn]}
                >
                  <Text style={[styles.tabText, on && { color: palette.white }]}>{disp.ui.answerModeLabels[m]}</Text>
                  {mastered.includes(m) ? <Tag text="精通" tone="gold" /> : null}
                </Pressable>
              );
            })}
          </View>
        )}

        <View style={{ gap: space.sm }} accessibilityRole="radiogroup" accessibilityLabel="難度">
          {tiers.map((x) => {
            const on = x.difficulty === difficulty;
            const r = x.rewards;
            return (
              <Pressable
                key={x.difficulty}
                disabled={!x.available}
                onPress={() => setDifficulty(x.difficulty)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on, disabled: !x.available }}
                accessibilityLabel={`${DIFF_LABEL[x.difficulty]}，${x.stars} 顆星，${x.plays > 0 ? `最佳 ${x.bestCorrect}/${count}` : '還沒挑戰過'}${x.available ? '' : '，題庫準備中'}`}
                style={[styles.tier, on && styles.tierOn, !x.available && { opacity: 0.55 }]}
              >
                <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.radioDot} /> : null}</View>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.tierHead}>
                    <Text style={styles.tierName}>{DIFF_LABEL[x.difficulty]}</Text>
                    <Stars count={x.stars} size={16} />
                  </View>
                  <Text style={styles.best}>
                    {!x.available
                      ? '題庫準備中'
                      : x.plays > 0
                        ? `最佳 ${x.bestCorrect}/${count}・玩過 ${x.plays} 次`
                        : '還沒挑戰過'}
                  </Text>
                  {r && x.available ? (
                    <View style={styles.rewards}>
                      <Reward label="首次通關" coins={r.firstClearCoins} done={r.firstClearClaimed} />
                      {r.secondCoins ? (
                        <Reward label="首次二星" coins={r.secondCoins} done={!!r.secondClaimed} />
                      ) : null}
                      {r.repeats ? (
                        <Text style={styles.rewardText}>速度寶箱 銅／銀／金 ＋{r.repeats.slice(1).join('／')} 幣</Text>
                      ) : null}
                      <Reward label="首次三星" coins={r.firstThreeStarCoins} done={r.firstThreeStarClaimed} />
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
        <Body muted small>
          每個難度最多三星；同一種作答方式三個難度都拿滿三星，就是這個主題的精通。
        </Body>
      </View>

      <Sheet visible={!!pending} onClose={() => setPending(null)} title="確認開始">
        {pending && (
          <>
            <Display size={font.lead} color={palette.navy}>
              {label}
            </Display>
            <Body>共 {count} 題。答對累積星星，搶快再加分，總分決定寶箱等級。</Body>
            <CostLine
              kind="play_credit"
              label={names.play_credit}
              cost={pending.quote.cost}
              left={pending.quote.balance.free + pending.quote.balance.reserve - pending.quote.cost}
            />
            <Button label="確認開始" icon="buzzer" busy={busy === 'confirm'} onPress={() => void confirm()} />
            <Button label="再想想" kind="quiet" onPress={() => setPending(null)} />
          </>
        )}
      </Sheet>
    </Screen>
  );
}

function Fact({ icon, text }: { icon: 'star' | 'medal' | 'users' | 'book'; text: string }) {
  const palette = usePalette();
  const styles = useStyles();
  return (
    <View style={styles.fact}>
      <Icon name={icon} size={16} color={palette.navy} />
      <Text style={styles.factText}>{text}</Text>
    </View>
  );
}

function Reward({ label, coins, done }: { label: string; coins: number; done: boolean }) {
  const palette = usePalette();
  const styles = useStyles();
  if (coins <= 0) return null;
  return (
    <View style={[styles.reward, done && styles.rewardDone]}>
      <ResourceIcon kind="coins" size={14} />
      <Text style={[styles.rewardText, done && { color: palette.inkSoft }]}>
        {done ? `${label} 已領` : `${label} +${coins}`}
      </Text>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    cover: { borderBottomLeftRadius: radius.sheet, borderBottomRightRadius: radius.sheet },
    body: { padding: space.lg, gap: space.md },
    category: { color: palette.inkSoft, fontSize: font.small, fontWeight: '800' },
    facts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    fact: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: palette.plaster,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: palette.line,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    factText: { color: palette.ink, fontSize: font.small, fontWeight: '700' },
    formatRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    tabs: { flexDirection: 'row', gap: space.sm },
    tab: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.xs,
      minHeight: 44,
      borderRadius: radius.pill,
      borderWidth: 1.5,
      borderColor: palette.navy,
    },
    tabOn: { backgroundColor: palette.navyFill },
    tabText: { fontFamily: DISPLAY_FONT, color: palette.navy, fontSize: font.body },
    tier: {
      flexDirection: 'row',
      gap: space.md,
      alignItems: 'flex-start',
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1.5,
      borderColor: palette.line,
      padding: space.md,
    },
    tierOn: { borderColor: palette.navy, borderWidth: 2.5 },
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: palette.inkSoft,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 2,
    },
    radioOn: { borderColor: palette.navy },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: palette.navyFill },
    tierHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    tierName: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.ink },
    best: { fontSize: font.small, color: palette.inkSoft },
    rewards: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    reward: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: palette.corgiSoft,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    rewardDone: { backgroundColor: palette.wainscot },
    rewardText: { color: palette.corgiDeep, fontSize: font.caption, fontWeight: '800' },
  }),
);
