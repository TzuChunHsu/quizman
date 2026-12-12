/**
 * 主題列表 (NEW-TOPIC-03). Each card says, before it is opened, what the topic is (its own cover), how it is played
 * (picture/text, 選擇/打字, computed by the server from the published pool), how far the player got (stars,
 * mastery) and whether it is ready. Search, category, order (推薦/熱門/最新) and format filters narrow the list.
 * Opening a card goes to the topic page, where the run starts after the cost is confirmed.
 */
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Chip, EmptyView, ErrorView, SkeletonRows } from '../../src/components/campus';
import { Icon } from '../../src/components/icons';
import { TopicCard } from '../../src/components/topic';
import { Screen } from '../../src/components/ui';
import { api, errorText } from '../../src/lib/api';
import { CATEGORY_LABELS } from '../../src/lib/campus.logic';
import {
  applyFilters,
  FILTERS,
  sortTopics,
  SORTS,
  type FilterKey,
  type SortKey,
  type TopicCatalog,
} from '../../src/lib/topics.logic';
import { useSession } from '../../src/state/session';
import { font, usePalette, makeThemedStyles, radius, space } from '../../src/theme';

export default function Topics() {
  const palette = usePalette();
  const styles = useStyles();
  const lowData = useSession((s) => !!s.settings.lowDataMode);
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const q = useQuery({ queryKey: ['topics'], queryFn: () => api<TopicCatalog>('/v1/topics') });
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('recommended');
  const [filters, setFilters] = useState<FilterKey[]>([]);

  // older links (home shelf, notifications) open a topic with ?focus=<id>
  useEffect(() => {
    if (focus) router.push(`/topic/${focus}`);
  }, [focus, router]);

  const all = useMemo(() => q.data?.topics ?? [], [q.data]);
  const categories = useMemo(() => [...new Set(all.map((t) => t.category))], [all]);
  const shown = sortTopics(applyFilters(all, query, category, filters), sort);
  const toggle = (f: FilterKey) => setFilters((x) => (x.includes(f) ? x.filter((y) => y !== f) : [...x, f]));
  const narrowed = query.trim() !== '' || category !== null || filters.length > 0;

  if (q.error)
    return (
      <Screen edges={[]}>
        <ErrorView text={errorText(q.error)} onRetry={() => void q.refetch()} />
      </Screen>
    );

  return (
    <Screen edges={[]}>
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

      <View style={styles.sortRow} accessibilityRole="tablist" accessibilityLabel="排序">
        {SORTS.map((s) => {
          const on = s.value === sort;
          return (
            <Pressable
              key={s.value}
              onPress={() => setSort(s.value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={[styles.sort, on && styles.sortOn]}
            >
              <Text style={[styles.sortText, on && styles.sortTextOn]}>{s.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip label="全部分類" selected={category === null} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip
            key={c}
            label={CATEGORY_LABELS[c] ?? c}
            selected={category === c}
            onPress={() => setCategory(category === c ? null : c)}
          />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {FILTERS.map((f) => (
          <Chip key={f.key} label={f.label} selected={filters.includes(f.key)} onPress={() => toggle(f.key)} />
        ))}
      </ScrollView>

      {q.isLoading && <SkeletonRows rows={4} />}
      {!q.isLoading && shown.length === 0 && (
        <EmptyView
          text={all.length ? '沒有符合的主題，放寬條件試試' : '主題還在準備中，先去玩經典闖關吧'}
          action={
            narrowed
              ? { label: '清除條件', onPress: () => (setQuery(''), setCategory(null), setFilters([])) }
              : undefined
          }
        />
      )}
      {shown.length > 0 && (
        <Text style={styles.count} accessibilityLiveRegion="polite">
          {narrowed ? `找到 ${shown.length} 個主題` : `${shown.length} 個主題`}
        </Text>
      )}
      <View style={styles.grid}>
        {shown.map((t) => (
          <TopicCard
            key={t.topicId}
            topic={t}
            lowData={lowData}
            style={styles.cell}
            onPress={() => router.push(`/topic/${t.topicId}`)}
          />
        ))}
      </View>
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    search: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      borderWidth: 1.5,
      borderColor: palette.line,
      borderRadius: radius.pill,
      paddingHorizontal: space.md,
      backgroundColor: palette.plaster,
      minHeight: 48,
    },
    searchInput: { flex: 1, minWidth: 0, fontSize: font.body, color: palette.ink, paddingVertical: space.sm },
    sortRow: {
      flexDirection: 'row',
      backgroundColor: palette.wainscot,
      borderRadius: radius.pill,
      padding: 4,
    },
    sort: { flex: 1, minHeight: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
    sortOn: { backgroundColor: palette.navyFill },
    sortText: { color: palette.navy, fontSize: font.body, fontWeight: '800' },
    sortTextOn: { color: palette.white },
    chips: { gap: space.sm, paddingRight: space.lg },
    count: { color: palette.inkSoft, fontSize: font.small, fontWeight: '700' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
    cell: { flexBasis: '46%', flexGrow: 1, maxWidth: '49%' },
  }),
);
