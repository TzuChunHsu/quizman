/**
 * 主題列表 (plan §05): category filter, search, stars, question count, best record, start. Starting always shows the
 * real cost first and needs an explicit confirmation.
 */
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Chip, EmptyView, ErrorView, LoadingView, PaperSheet } from '../../src/components/campus';
import { Banner, Body, Button, Card, Screen, Title } from '../../src/components/ui';
import { api, errorText, newKey } from '../../src/lib/api';
import { CATEGORY_LABELS, filterTopics } from '../../src/lib/campus.logic';
import { resourceLabel } from '../../src/lib/remote-config.logic';
import { createRun, entryQuote, type EntryQuote } from '../../src/lib/solo';
import type { AnswerMode, Difficulty } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { colors, font, radius, space } from '../../src/theme';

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
const stars = (n: number) => `${'★'.repeat(n)}${'☆'.repeat(3 - n)}`;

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
  const [pending, setPending] = useState<{ quote: EntryQuote; key: string; label: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const all = useMemo(() => q.data?.topics ?? [], [q.data]);
  const categories = useMemo(() => [...new Set(all.map((t) => t.category))], [all]);
  const shown = filterTopics(all, query, category);

  const pick = async (t: Topic, am: AnswerMode, d: Difficulty) => {
    setErr(null);
    try {
      setPending({
        quote: await entryQuote({ mode: 'TOPIC', answerMode: am, topicId: t.topicId, difficulty: d }),
        key: newKey(),
        label: `${t.name}・${disp.ui.answerModeLabels[am]}・${DIFF[d]}`,
      });
    } catch (e) {
      setErr(errorText(e));
    }
  };

  if (q.isLoading) return <Screen edges={[]}>{<LoadingView />}</Screen>;
  if (q.error)
    return <Screen edges={[]}>{<ErrorView text={errorText(q.error)} onRetry={() => void q.refetch()} />}</Screen>;

  return (
    <Screen edges={[]}>
      {err && <Banner kind="error" text={err} />}
      {guest && <Banner text="訪客可瀏覽主題；開始測驗需要綁定帳號。" />}
      {pending && (
        <PaperSheet>
          <Title>準備開考</Title>
          <Body>{pending.label}</Body>
          <Body>
            {q.data?.questionCount ?? 10} 題・本次消耗 {resourceLabel(disp, 'play_credit')} ×{pending.quote.cost}
          </Body>
          <Body muted>首次通關與首次三星有固定獎勵；之後重玩只更新最佳紀錄。</Body>
          <Button
            label="確認開始"
            busy={busy}
            onPress={async () => {
              setBusy(true);
              try {
                const r = await createRun(pending.quote.quoteId, pending.key);
                router.push(`/run/${r.run.runId}`);
                setPending(null);
              } catch (e) {
                setErr(errorText(e));
                setPending(null);
              } finally {
                setBusy(false);
              }
            }}
          />
          <Button label="取消" kind="secondary" onPress={() => setPending(null)} />
        </PaperSheet>
      )}

      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="🔍 搜尋主題、標籤"
        placeholderTextColor={colors.inkMuted}
        accessibilityLabel="搜尋主題"
        style={styles.search}
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      <View style={styles.chips}>
        <Chip label="全部" selected={category === null} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip
            key={c}
            label={CATEGORY_LABELS[c] ?? c}
            selected={category === c}
            onPress={() => setCategory(category === c ? null : c)}
          />
        ))}
      </View>

      {shown.length === 0 && <EmptyView text={all.length ? '找不到符合的主題' : '目前沒有開放的主題'} />}
      {shown.map((t) => {
        const total = t.tiers.reduce((n, x) => n + x.stars, 0);
        const expanded = open === t.topicId;
        return (
          <Card key={t.topicId} onPress={() => setOpen(expanded ? null : t.topicId)} label={`${t.name}，${total} 星`}>
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <Text style={styles.tag}>{CATEGORY_LABELS[t.category] ?? t.category}</Text>
                <Title>{t.name}</Title>
              </View>
              <Text style={styles.total}>★ {total}</Text>
            </View>
            {t.description ? <Body muted>{t.description}</Body> : null}
            {expanded &&
              (['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).map((am) => {
                const tiers = t.tiers.filter((x) => x.answerMode === am);
                if (!tiers.length) return null;
                return (
                  <View key={am} style={styles.mode}>
                    <Text style={styles.modeLabel}>{disp.ui.answerModeLabels[am]}</Text>
                    {tiers.map((x) => (
                      <View key={x.difficulty} style={styles.tier}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.tierName}>
                            {DIFF[x.difficulty]} <Text style={styles.stars}>{stars(x.stars)}</Text>
                          </Text>
                          <Text style={styles.best}>
                            {x.plays > 0
                              ? `最佳 ${x.bestCorrect}/${q.data?.questionCount ?? 10}・玩過 ${x.plays} 次`
                              : '尚未挑戰'}
                          </Text>
                        </View>
                        <Button
                          kind={x.available ? 'primary' : 'secondary'}
                          disabled={!x.available || guest}
                          label={x.available ? '開始' : '題庫準備中'}
                          onPress={() => pick(t, am, x.difficulty)}
                        />
                      </View>
                    ))}
                  </View>
                );
              })}
            {!expanded && <Text style={styles.hint}>點一下選擇作答方式與難度 ›</Text>}
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  search: {
    borderWidth: 2,
    borderColor: colors.rule,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    fontSize: font.body,
    backgroundColor: colors.white,
    color: colors.ink,
    minHeight: 48,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  tag: { color: colors.red, fontWeight: '800', fontSize: 11 },
  total: { color: colors.gold, fontWeight: '900', fontSize: font.body },
  mode: { gap: space.sm, borderTopWidth: 1, borderTopColor: colors.rule, paddingTop: space.sm },
  modeLabel: { fontWeight: '800', color: colors.ink },
  tier: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  tierName: { fontSize: font.body, color: colors.ink, fontWeight: '700' },
  stars: { color: colors.gold },
  best: { fontSize: font.small, color: colors.inkMuted },
  hint: { color: colors.inkMuted, fontSize: font.small },
});
