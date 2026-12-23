/**
 * 主題詳細頁 (NEW-TOPIC-04): the topic's cover, how it is played, the player's stars per answer mode and difficulty,
 * best records, mastery, first-clear and first-three-star rewards, question count and entry cost. The start button
 * reads 「讓我考考你！」; the real cost is quoted by the server and confirmed before a run is created (economy and
 * scoring unchanged).
 */
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CostLine, Sheet } from '../../src/components/game';
import { GradeMark, Icon, ResourceIcon, StarMark } from '../../src/components/icons';
import { tapFeedback } from '../../src/lib/tap';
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
  starsOf,
} from '../../src/lib/topics.logic';
import type { AnswerMode, Difficulty } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useTopicCatalog } from '../../src/lib/use-topic-catalog';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, usePalette, space } from '../../src/theme';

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
      onClose={() => (router.canGoBack() ? router.back() : router.replace('/topics'))}
      footer={
        <Button
          hero
          label="讓我考考你！"
          accessibilityHint={tier ? `${label}，共 ${count} 題，先確認${names.play_credit}消耗` : undefined}
          busy={busy === 'quote'}
          disabled={!tier?.available || !!busy}
          onPress={() => void quote()}
        />
      }
    >
      <View style={styles.hero}>
        <CoverArt topic={topic} size="cover" lowData={lowData} />
        <View style={styles.heroTitle}>
          <Text style={styles.name} accessibilityRole="header">
            {topic.name}
          </Text>
          <View style={styles.starRow} accessible accessibilityLabel={`已拿 ${stars} 顆星，共 ${max} 顆`}>
            <StarMark on size={22} />
            <Text style={styles.starCount}>
              {stars} / {max}
            </Text>
          </View>
        </View>
      </View>
      <View style={styles.body}>
        <Text style={styles.description}>
          {[description, mastered.length ? `精通 ${mastered.length} 種` : null].filter(Boolean).join('　')}
        </Text>

        {!isAvailable(topic) && <Banner kind="warn" text="這個主題的題庫還在準備中，題目夠了就會開放。" />}
        {err && (
          <Banner
            kind="error"
            text={err}
            action={resumeId ? { label: '回到那場挑戰', onPress: () => router.replace(`/run/${resumeId}`) } : undefined}
          />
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
                  <Text style={[styles.tabText, on && { color: stage.brass }]}>{disp.ui.answerModeLabels[m]}</Text>
                  {mastered.includes(m) && <Icon name="medal" size={16} color={stage.brass} />}
                </Pressable>
              );
            })}
          </View>
        )}

        <View style={styles.tiers} accessibilityRole="radiogroup" accessibilityLabel="難度">
          {tiers.map((x) => {
            const on = x.difficulty === difficulty;
            return (
              <Pressable
                key={x.difficulty}
                disabled={!x.available || !!busy}
                onPressIn={tapFeedback}
                onPress={() => setDifficulty(x.difficulty)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on, disabled: !x.available || !!busy }}
                accessibilityLabel={`${DIFF_LABEL[x.difficulty]}，${x.stars} 顆星，${x.plays > 0 ? `最佳 ${x.bestCorrect}/${count}` : '還沒挑戰過'}${x.available ? '' : '，題庫準備中'}`}
                style={[
                  styles.tier,
                  { backgroundColor: TIER_BACK[x.difficulty] },
                  on && styles.tierOn,
                  !x.available && { opacity: 0.45 },
                ]}
              >
                <Text style={styles.tierName}>{DIFF_LABEL[x.difficulty]}</Text>
                <View style={{ flexDirection: 'row' }}>
                  {[0, 1, 2].map((i) => (
                    <StarMark key={i} on={i < x.stars} size={26} />
                  ))}
                </View>
                <Text style={styles.best}>
                  {!x.available ? '準備中' : x.plays > 0 ? `最佳 ${x.bestCorrect}/${count}` : '等你首戰'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {tier?.rewards && tier.available ? (
          <View style={styles.prizes}>
            <Prize stars={1} coins={tier.rewards.firstClearCoins} done={tier.rewards.firstClearClaimed} />
            <Prize stars={2} coins={tier.rewards.secondCoins ?? 0} done={!!tier.rewards.secondClaimed} />
            <Prize stars={3} coins={tier.rewards.firstThreeStarCoins} done={tier.rewards.firstThreeStarClaimed} />
          </View>
        ) : null}
        <Text style={styles.formatText}>{[`每場 ${count} 題`, ...formats].join('，')}</Text>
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
            <Button label="確認開始" busy={busy === 'confirm'} onPress={() => void confirm()} />
            <Button label="再想想" kind="quiet" onPress={() => setPending(null)} />
          </>
        )}
      </Sheet>
    </Screen>
  );
}

const TIER_BACK: Record<Difficulty, string> = { EASY: '#1F6B4A', NORMAL: '#2B5FB8', HARD: '#8E2F4F' };

/** What the first one, two and three stars of this difficulty pay. */
function Prize({ stars, coins, done }: { stars: number; coins: number; done: boolean }) {
  if (coins <= 0) return null;
  return (
    <View
      style={[styles.prize, done && { opacity: 0.55 }]}
      accessible
      accessibilityLabel={`${stars} 星 ${coins} 幣${done ? '，已領' : ''}`}
    >
      <View style={{ flexDirection: 'row' }}>
        {Array.from({ length: stars }, (_, i) => (
          <StarMark key={i} on size={17} />
        ))}
      </View>
      {done ? (
        <GradeMark ok size={26} />
      ) : (
        <View style={styles.prizePay}>
          <ResourceIcon kind="coins" size={24} />
          <Text style={styles.prizeText}>{coins}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { overflow: 'hidden' },
  heroTitle: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: space.lg,
    paddingVertical: 10,
    backgroundColor: 'rgba(9, 17, 33, 0.78)',
  },
  name: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 32, lineHeight: 42 },
  starRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  starCount: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 20, fontVariant: ['tabular-nums'] },
  body: { paddingHorizontal: space.lg, gap: 14, paddingTop: 12 },
  description: { color: '#D5E0F2', fontSize: 16, lineHeight: 24, fontWeight: '700' },
  tiers: { flexDirection: 'row', gap: 8 },
  tier: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderRadius: 20,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  tierOn: { borderColor: '#FFC93C', transform: [{ translateY: -3 }] },
  tierName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 22, lineHeight: 29 },
  best: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  prizes: { flexDirection: 'row', gap: 8 },
  prize: { flex: 1, alignItems: 'center', gap: 5, paddingVertical: 10, borderRadius: 16, backgroundColor: '#1F3866' },
  prizePay: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  prizeText: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 20, fontVariant: ['tabular-nums'] },
  formatText: { color: '#B9CAE6', fontSize: 14, fontWeight: '700', textAlign: 'center' },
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
    borderRadius: 20,
    paddingHorizontal: space.sm,
    paddingTop: 88,
    paddingBottom: space.sm,
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: 'transparent',
    backgroundColor: '#1F3866',
  },
  modeArt: { position: 'absolute', top: 0, left: 0, right: 0, height: 80 },
  tabOn: { borderColor: '#FFC93C' },
  tabText: { fontFamily: DISPLAY_FONT, color: stage.ink, fontSize: font.body, flexShrink: 1 },
});
