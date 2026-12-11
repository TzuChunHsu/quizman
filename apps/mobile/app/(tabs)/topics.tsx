/**
 * 主題列表 (plan §05): category filter, search, stars, question count, best record, start. Starting always shows the
 * real cost first and needs an explicit confirmation.
 */
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Chip, EmptyView, ErrorView, LoadingView, SkeletonRows, Stars } from '../../src/components/campus';
import { CostLine, Sheet, Tag } from '../../src/components/game';
import { Icon } from '../../src/components/icons';
import { coverFor, TopicCover } from '../../src/components/topic';
import { Banner, Body, Button, Display, Screen } from '../../src/components/ui';
import { activeRunOf, api, errorText, newKey } from '../../src/lib/api';
import { CATEGORY_LABELS, filterTopics } from '../../src/lib/campus.logic';
import { createRun, entryQuote, type EntryQuote } from '../../src/lib/solo';
import type { AnswerMode, Difficulty } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, palette, radius, space } from '../../src/theme';

interface Topic {
  topicId: string;
  name: string;
  description: string;
  category: string;
  tags: string[];
  tiers: {
    answerMode: AnswerMode;
    difficulty: Difficulty;
    available: boolean;
    stars: number;
    bestCorrect: number;
    plays: number;
  }[];
}

const DIFF: Record<Difficulty, string> = { EASY: '簡單', NORMAL: '普通', HARD: '困難' };
const MODES: AnswerMode[] = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'];
/** 9 stars in one answer mode = that mode's mastery (display; the badge itself is granted by the server). */
const mastered = (t: Topic, am: AnswerMode) => {
  const tiers = t.tiers.filter((x) => x.answerMode === am);
  return tiers.length === 3 && tiers.every((x) => x.stars >= 3);
};

export default function Topics() {
  const disp = useDisplay((x) => x.display);
  const guest = useSession((s) => !!s.me?.isGuest);
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const q = useQuery({
    queryKey: ['topics'],
    queryFn: () => api<{ questionCount: number; topics: Topic[] }>('/v1/topics'),
  });
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(focus ?? null);
  const [answerMode, setAnswerMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const [pending, setPending] = useState<{ quote: EntryQuote; key: string; label: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const all = useMemo(() => q.data?.topics ?? [], [q.data]);
  const categories = useMemo(() => [...new Set(all.map((t) => t.category))], [all]);
  const shown = filterTopics(all, query, category);
  const topic = all.find((t) => t.topicId === open) ?? null;
  const names = disp.resources.displayNames;
  const count = q.data?.questionCount ?? 10;

  const pick = async (t: Topic, am: AnswerMode, d: Difficulty) => {
    setErr(null);
    setResumeId(null);
    setBusy(d);
    try {
      setPending({
        quote: await entryQuote({ mode: 'TOPIC', answerMode: am, topicId: t.topicId, difficulty: d }),
        key: newKey(),
        label: `${t.name}・${disp.ui.answerModeLabels[am]}・${DIFF[d]}`,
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
      setOpen(null);
      router.push(`/run/${r.run.runId}`);
    } catch (e) {
      setErr(errorText(e));
      setResumeId(activeRunOf(e));
      setPending(null);
    } finally {
      setBusy(null);
    }
  };
  const openTopic = (t: Topic) => {
    setErr(null);
    setResumeId(null);
    setPending(null);
    setAnswerMode(t.tiers.some((x) => x.answerMode === 'MULTIPLE_CHOICE') ? 'MULTIPLE_CHOICE' : 'TEXT_ENTRY');
    setOpen(t.topicId);
  };

  if (q.error)
    return <Screen edges={[]}>{<ErrorView text={errorText(q.error)} onRetry={() => void q.refetch()} />}</Screen>;

  return (
    <Screen edges={[]}>
      {guest && <Banner text="訪客可以先翻翻主題；開始挑戰前請先綁定帳號，進度才會保存。" kind="info" />}
      <View style={styles.search}>
        <Icon name="search" size={20} color={palette.inkSoft} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="搜尋主題或關鍵字"
          placeholderTextColor={palette.inkSoft}
          accessibilityLabel="搜尋主題"
          style={styles.searchInput}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip label="全部" selected={category === null} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip
            key={c}
            label={CATEGORY_LABELS[c] ?? c}
            selected={category === c}
            onPress={() => setCategory(category === c ? null : c)}
          />
        ))}
      </ScrollView>

      {q.isLoading && <SkeletonRows rows={4} />}
      {!q.isLoading && shown.length === 0 && (
        <EmptyView
          text={all.length ? '找不到符合的主題，換個關鍵字試試' : '主題還在準備中，先去玩經典闖關吧'}
          action={all.length ? { label: '清除搜尋', onPress: () => (setQuery(''), setCategory(null)) } : undefined}
        />
      )}
      <View style={styles.grid}>
        {shown.map((t) => {
          const total = t.tiers.reduce((n, x) => n + x.stars, 0);
          const ready = t.tiers.some((x) => x.available);
          const badges = MODES.filter((am) => mastered(t, am)).length;
          return (
            <TopicCover
              key={t.topicId}
              style={styles.cell}
              name={t.name}
              category={t.category}
              categoryLabel={CATEGORY_LABELS[t.category] ?? t.category}
              stars={total}
              maxStars={t.tiers.length * 3}
              status={!ready ? '題庫準備中' : badges ? `精通 ×${badges}` : undefined}
              onPress={() => openTopic(t)}
            />
          );
        })}
      </View>

      <Sheet visible={!!topic} onClose={() => (setOpen(null), setPending(null))} title={topic?.name ?? ''}>
        {topic && !pending && (
          <>
            {topic.description ? <Body muted>{topic.description}</Body> : null}
            {err && (
              <Banner
                kind="error"
                text={err}
                action={
                  resumeId ? { label: '回到那場考試', onPress: () => router.replace(`/run/${resumeId}`) } : undefined
                }
              />
            )}
            <View style={styles.tabs} accessibilityRole="tablist">
              {MODES.filter((am) => topic.tiers.some((x) => x.answerMode === am)).map((am) => {
                const on = am === answerMode;
                return (
                  <Pressable
                    key={am}
                    onPress={() => setAnswerMode(am)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    style={[styles.tab, on && styles.tabOn]}
                  >
                    <Text style={[styles.tabText, on && { color: palette.white }]}>{disp.ui.answerModeLabels[am]}</Text>
                    {mastered(topic, am) ? <Tag text="精通" tone="gold" /> : null}
                  </Pressable>
                );
              })}
            </View>
            {topic.tiers
              .filter((x) => x.answerMode === answerMode)
              .map((x) => (
                <View key={x.difficulty} style={styles.tier}>
                  <View style={[styles.diff, { backgroundColor: coverFor(topic.category).cover }]}>
                    <Text style={styles.diffText}>{DIFF[x.difficulty]}</Text>
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Stars count={x.stars} size={18} />
                    <Text style={styles.best}>
                      {x.plays > 0 ? `最佳 ${x.bestCorrect}/${count}・玩過 ${x.plays} 次` : '還沒挑戰過'}
                    </Text>
                  </View>
                  <Button
                    kind={x.available ? 'secondary' : 'quiet'}
                    compact
                    disabled={!x.available || guest}
                    busy={busy === x.difficulty}
                    label={x.available ? '挑戰' : '題庫準備中'}
                    onPress={() => void pick(topic, answerMode, x.difficulty)}
                  />
                </View>
              ))}
            <Body muted small>
              每個難度最多三星；同一種作答方式三個難度都拿滿三星，就能取得這個主題的精通徽章。首次通關、首次三星有固定獎勵。
            </Body>
          </>
        )}
        {pending && (
          <>
            <Display size={font.lead} color={palette.navy}>
              {pending.label}
            </Display>
            <Body>共 {count} 題，答對越多星星越多。</Body>
            {err && (
              <Banner
                kind="error"
                text={err}
                action={
                  resumeId ? { label: '回到那場考試', onPress: () => router.replace(`/run/${resumeId}`) } : undefined
                }
              />
            )}
            <CostLine
              kind="play_credit"
              label={names.play_credit}
              cost={pending.quote.cost}
              left={pending.quote.balance.free + pending.quote.balance.reserve - pending.quote.cost}
            />
            <Button label="確認開始" icon="buzzer" busy={busy === 'confirm'} onPress={() => void confirm()} />
            <Button label="換一個難度" kind="quiet" onPress={() => setPending(null)} />
          </>
        )}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1.5,
    borderColor: palette.line,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    backgroundColor: palette.white,
    minHeight: 48,
  },
  searchInput: { flex: 1, fontSize: font.body, color: palette.ink, paddingVertical: space.sm },
  chips: { gap: space.sm, paddingRight: space.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  cell: { flexBasis: '46%', flexGrow: 1 },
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
  tabOn: { backgroundColor: palette.navy },
  tabText: { fontFamily: DISPLAY_FONT, color: palette.navy, fontSize: font.body },
  tier: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: palette.line,
  },
  diff: {
    width: 56,
    height: 44,
    borderRadius: radius.plate,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: lip.sm,
    borderBottomColor: 'rgba(0,0,0,0.25)',
  },
  diffText: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.body },
  best: { fontSize: font.small, color: palette.inkSoft },
});
