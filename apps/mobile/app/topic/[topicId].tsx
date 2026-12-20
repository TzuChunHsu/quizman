/**
 * 主題詳細頁 (NEW-TOPIC-04): the topic's cover, how it is played, the player's stars per answer mode and difficulty,
 * best records, mastery, first-clear and first-three-star rewards, question count and entry cost. The start button
 * reads 「讓我考考你！」; the real cost is quoted by the server and confirmed before a run is created (economy and
 * scoring unchanged).
 */
import { Image } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CostLine, Sheet } from '../../src/components/game';
import { Icon, ResourceIcon } from '../../src/components/icons';
import { CoverArt, TOPIC_STAGE as stage, TopicStageFloor, TopicStageNotice } from '../../src/components/topic';
import { Banner, Body, Button, Display, Screen } from '../../src/components/ui';
import { activeRunOf, errorText, newKey } from '../../src/lib/api';
import { publicTopicDescription } from '../../src/lib/topic-display';
import { createRun, entryQuote, type EntryQuote } from '../../src/lib/solo';
import {
  DIFF_LABEL,
  isAvailable,
  masteredModes,
  modeFormats,
  playableModes,
  playersText,
  starsOf,
  topicCategoryLabel,
} from '../../src/lib/topics.logic';
import type { AnswerMode, Difficulty } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useTopicCatalog } from '../../src/lib/use-topic-catalog';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, usePalette, radius, space } from '../../src/theme';

export default function TopicScreen() {
  const palette = usePalette();
  const { topicId } = useLocalSearchParams<{ topicId: string }>();
  const router = useRouter();
  const disp = useDisplay((x) => x.display);
  const lowData = useSession((s) => !!s.settings.lowDataMode);
  const q = useTopicCatalog();
  const topic = q.data?.topics.find((t) => t.topicId === topicId) ?? null;
  const modes = topic ? playableModes(topic) : [];
  const [mode, setMode] = useState<AnswerMode | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
  const [pending, setPending] = useState<{ quote: EntryQuote; key: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'quote' | 'confirm' | null>(null);

  const am = mode && modes.includes(mode) ? mode : (modes[0] ?? 'MULTIPLE_CHOICE');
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
      <Screen backdrop={<TopicStageFloor />}>
        <TopicStageNotice loading text="正在點亮主題舞台…" />
      </Screen>
    );
  if (q.error && !q.data)
    return (
      <Screen backdrop={<TopicStageFloor />}>
        <TopicStageNotice
          fault
          text={errorText(q.error)}
          action={{ label: '再試一次', onPress: () => void q.refetch() }}
        />
      </Screen>
    );
  if (!topic)
    return (
      <Screen backdrop={<TopicStageFloor />}>
        <TopicStageNotice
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
  const formats = [...new Set(modeFormats(topic).find((m) => m.answerMode === am)?.formats ?? [])];
  const description = publicTopicDescription(topic.description);
  const label = `${topic.name}・${disp.ui.answerModeLabels[am]}・${difficulty ? DIFF_LABEL[difficulty] : ''}`;

  const quote = async () => {
    if (!difficulty || busy || !tier?.available) return;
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
    if (!pending || busy) return;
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
      backdrop={<TopicStageFloor />}
      footer={
        <Pressable
          accessibilityRole="button"
          accessibilityHint={tier ? `${label}，共 ${count} 題，先確認${names.play_credit}消耗` : undefined}
          accessibilityState={{ disabled: !tier?.available || !!busy, busy: busy === 'quote' }}
          disabled={!tier?.available || !!busy}
          onPress={() => void quote()}
          style={({ pressed }) => [
            styles.startDeck,
            pressed && styles.startPressed,
            (!tier?.available || !!busy) && styles.startDisabled,
          ]}
        >
          <Icon name="buzzer" size={24} color={stage.ink} />
          <Text style={styles.startText}>{busy === 'quote' ? '準備入場…' : '讓我考考你！'}</Text>
          <Icon name="chevron" size={19} color={stage.ink} />
        </Pressable>
      }
    >
      <Stack.Screen
        options={{ title: topic.name, headerStyle: { backgroundColor: stage.floor }, headerTintColor: stage.ink }}
      />
      <View style={styles.hero}>
        <CoverArt topic={topic} size="cover" lowData={lowData} />
        <View style={styles.heroTitle}>
          <Text style={styles.category}>{topicCategoryLabel(topic.category)}</Text>
          <Display size={font.display} color={stage.ink} header>
            {topic.name}
          </Display>
          {description && <Body style={styles.description}>{description}</Body>}
        </View>
      </View>
      <View style={styles.body}>
        <View style={styles.facts}>
          <Fact icon="star" text={`${stars} / ${max} 星`} />
          <Fact icon="book" text={`每場 ${count} 題`} />
          {mastered.length ? <Fact icon="medal" text={`精通 ${mastered.length} 種`} /> : null}
          {players ? <Fact icon="users" text={players} /> : null}
        </View>

        {!isAvailable(topic) && <Banner kind="warn" text="這個主題的題庫還在準備中，題目夠了就會開放。" />}
        {err && (
          <Banner
            kind="error"
            text={err}
            action={resumeId ? { label: '回到那場挑戰', onPress: () => router.replace(`/run/${resumeId}`) } : undefined}
          />
        )}

        {modes.length > 0 && (
          <Text accessibilityRole="header" style={styles.stationLabel}>
            作答方式
          </Text>
        )}
        {modes.length > 0 && (
          <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="作答方式">
            {modes.map((m) => {
              const on = m === am;
              return (
                <Pressable
                  key={m}
                  disabled={!!busy}
                  onPress={() => setMode(m)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on, disabled: !!busy }}
                  style={[styles.tab, on && styles.tabOn]}
                >
                  <Image
                    source={
                      m === 'TEXT_ENTRY'
                        ? require('../../assets/round2/studio-topic-mode-type.webp')
                        : require('../../assets/round2/studio-topic-mode-mc.webp')
                    }
                    style={styles.modeArt}
                    contentFit="cover"
                    accessible={false}
                  />
                  <Icon
                    name={m === 'TEXT_ENTRY' ? 'keyboard' : 'grid'}
                    size={18}
                    color={on ? stage.brass : stage.cyan}
                  />
                  <Text style={[styles.tabText, on && { color: stage.brass }]}>{disp.ui.answerModeLabels[m]}</Text>
                  {mastered.includes(m) && <Icon name="medal" size={16} color={stage.brass} />}
                </Pressable>
              );
            })}
          </View>
        )}

        {formats.length > 0 && <Text style={styles.formatText}>{formats.join('・')}</Text>}
        {tiers.length > 0 && (
          <Text accessibilityRole="header" style={styles.stationLabel}>
            挑戰難度
          </Text>
        )}
        <View style={{ gap: space.sm }} accessibilityRole="radiogroup" accessibilityLabel="難度">
          {tiers.map((x, idx) => {
            const on = x.difficulty === difficulty;
            const r = x.rewards;
            return (
              <Pressable
                key={x.difficulty}
                disabled={!x.available || !!busy}
                onPress={() => setDifficulty(x.difficulty)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on, disabled: !x.available || !!busy }}
                accessibilityLabel={`${DIFF_LABEL[x.difficulty]}，${x.stars} 顆星，${x.plays > 0 ? `最佳 ${x.bestCorrect}/${count}` : '還沒挑戰過'}${x.available ? '' : '，題庫準備中'}`}
                style={[styles.tier, on && styles.tierOn, !x.available && styles.tierDisabled]}
              >
                <View style={[styles.ticketIndex, on && styles.ticketIndexOn]}>
                  {on ? (
                    <Icon name="check" size={18} color={stage.brass} />
                  ) : (
                    <Text style={styles.ticketNumber}>{String(idx + 1).padStart(2, '0')}</Text>
                  )}
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.tierHead}>
                    <Text style={styles.tierName}>{DIFF_LABEL[x.difficulty]}</Text>
                    <Text style={styles.stars} accessibilityLabel={`${x.stars} 顆星，滿分 3`}>
                      {Array.from({ length: 3 }, (_, i) => (i < x.stars ? '★' : '☆')).join('')}
                    </Text>
                  </View>
                  <Text style={styles.best}>
                    {!x.available ? '題庫準備中' : x.plays > 0 ? `最佳 ${x.bestCorrect}/${count}` : '等你首戰'}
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
  return (
    <View style={styles.fact}>
      <Icon name={icon} size={16} color={stage.brass} />
      <Text style={styles.factText}>{text}</Text>
    </View>
  );
}

function Reward({ label, coins, done }: { label: string; coins: number; done: boolean }) {
  if (coins <= 0) return null;
  return (
    <View style={[styles.reward, done && styles.rewardDone]}>
      <ResourceIcon kind="coins" size={14} />
      <Text style={[styles.rewardText, done && { color: stage.secondary }]}>
        {done ? `${label} 已領` : `${label} +${coins}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: stage.panel, borderBottomWidth: 1, borderColor: stage.edge },
  heroTitle: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.xs },
  body: { paddingHorizontal: space.lg, gap: space.md },
  category: { color: stage.cyan, fontSize: font.small, fontWeight: '900' },
  description: { color: stage.secondary },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 9,
    borderBottomWidth: 1,
    borderColor: stage.edge,
  },
  factText: { color: stage.ink, fontSize: font.small, fontWeight: '700' },
  stationLabel: { color: stage.brass, fontFamily: DISPLAY_FONT, fontSize: font.lead },
  formatText: { color: stage.secondary, fontSize: font.small },
  tabs: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  tab: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    minHeight: 52,
    minWidth: 110,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingTop: 58,
    paddingBottom: space.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderBottomWidth: 3,
    borderColor: stage.edge,
    backgroundColor: stage.panel,
  },
  modeArt: { position: 'absolute', top: 0, left: 0, right: 0, height: 48 },
  tabOn: { backgroundColor: stage.selected, borderColor: stage.brass },
  tabText: { fontFamily: DISPLAY_FONT, color: stage.ink, fontSize: font.body, flexShrink: 1 },
  tier: {
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'flex-start',
    backgroundColor: stage.panel,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: stage.edge,
    borderLeftWidth: 4,
    padding: space.md,
  },
  tierOn: { borderLeftColor: stage.brass, backgroundColor: stage.selected },
  tierDisabled: { backgroundColor: stage.floor },
  ticketIndex: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: stage.floor,
    borderWidth: 1,
    borderColor: stage.edge,
  },
  ticketIndexOn: { borderColor: stage.brass },
  ticketNumber: { color: stage.cyan, fontSize: font.small, fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'] },
  tierHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  tierName: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: stage.ink },
  stars: { color: stage.brass, fontSize: font.body, letterSpacing: 2, fontWeight: '900' },
  best: { fontSize: font.small, color: stage.secondary },
  rewards: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  reward: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: stage.floor,
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  rewardDone: { backgroundColor: stage.panel },
  rewardText: { color: stage.brass, fontSize: font.caption, fontWeight: '800', flexShrink: 1 },
  startDeck: {
    minHeight: 58,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: space.md,
    backgroundColor: stage.button,
    borderWidth: 1,
    borderBottomWidth: 5,
    borderRadius: radius.lg,
    borderColor: stage.buttonEdge,
    borderBottomColor: stage.buttonLip,
    paddingHorizontal: space.md,
  },
  startPressed: { transform: [{ translateY: 2 }] },
  startDisabled: { backgroundColor: stage.selected, borderColor: stage.edge, borderBottomColor: stage.floor },
  startText: { color: stage.ink, fontSize: font.lead, fontFamily: DISPLAY_FONT, flexShrink: 1 },
});
