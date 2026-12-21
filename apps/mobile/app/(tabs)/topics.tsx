/**
 * 主題列表 (NEW-TOPIC-03). Each card says, before it is opened, what the topic is (its own cover), how it is played
 * (picture/text, 選擇/打字, computed by the server from the published pool), how far the player got (stars,
 * mastery) and whether it is ready. Search, category, order (推薦/熱門/最新) and format filters narrow the list.
 * Opening a card goes to the topic page, where the run starts after the cost is confirmed.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Chip } from '../../src/components/campus';
import { Icon } from '../../src/components/icons';
import { TOPIC_STAGE as stage, TopicCard, TopicStageFloor, TopicStageNotice } from '../../src/components/topic';
import { Sheet } from '../../src/components/game';
import { Button, Screen } from '../../src/components/ui';
import { errorText } from '../../src/lib/api';
import {
  applyFilters,
  FILTERS,
  sortTopics,
  topicCategories,
  topicCategoryLabel,
  SORTS,
  type FilterKey,
  type SortKey,
} from '../../src/lib/topics.logic';
import { useTopicCatalog } from '../../src/lib/use-topic-catalog';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, radius, space } from '../../src/theme';

export default function Topics() {
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = width < 340 || fontScale >= 1.45;
  const lowData = useSession((s) => !!s.settings.lowDataMode);
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const q = useTopicCatalog();
  const [query, setQuery] = useState('');
  const [choosing, choose] = useState(false);
  const [search, searchFor] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('recommended');
  const [filters, setFilters] = useState<FilterKey[]>([]);

  // older links (home shelf, notifications) open a topic with ?focus=<id>
  useEffect(() => {
    if (focus) router.push(`/topic/${focus}`);
  }, [focus, router]);

  const all = useMemo(() => q.data?.topics ?? [], [q.data]);
  const categories = useMemo(() => topicCategories(all, search), [all, search]);
  const shown = useMemo(
    () => sortTopics(applyFilters(all, query, category, filters), sort),
    [all, query, category, filters, sort],
  );
  const toggle = (f: FilterKey) => setFilters((x) => (x.includes(f) ? x.filter((y) => y !== f) : [...x, f]));
  const narrowed = query.trim() !== '' || category !== null || filters.length > 0;

  if (q.error && !q.data)
    return (
      <Screen edges={[]} backdrop={<TopicStageFloor />}>
        <TopicStageNotice
          fault
          text={errorText(q.error)}
          action={{ label: '再試一次', onPress: () => void q.refetch() }}
        />
      </Screen>
    );

  const header = (
    <View style={styles.header}>
      <View style={styles.heading}>
        <View style={styles.headingLine} />
        <Icon name="flag" size={19} color={stage.brass} />
        <Text style={styles.headingText}>選個主題，登台挑戰</Text>
      </View>
      <View style={styles.search}>
        <Icon name="search" size={20} color={stage.cyan} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="搜尋主題或關鍵字"
          placeholderTextColor={stage.secondary}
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

      <Pressable
        onPress={() => {
          searchFor('');
          choose(true);
        }}
        style={({ pressed }) => [styles.filterButton, pressed && styles.controlPressed]}
        accessibilityRole="button"
        accessibilityLabel={`篩選：${category ? topicCategoryLabel(category) : '全部分類'}${filters.length ? `，${filters.length} 項條件` : ''}`}
      >
        <Icon name="grid" size={17} color={stage.cyan} />
        <Text style={styles.filterText} numberOfLines={1}>
          {category ? topicCategoryLabel(category) : '全部分類'}
        </Text>
        {filters.length > 0 && <Text style={styles.filterCount}>{filters.length} 項</Text>}
        <Icon name="chevron" size={16} color={stage.brass} />
      </Pressable>

      {q.isLoading && <TopicStageNotice loading text="正在點亮主題舞台…" />}
      {!q.isLoading && shown.length === 0 && (
        <TopicStageNotice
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
    </View>
  );
  return (
    <Screen edges={[]} padded={false} scroll={false} backdrop={<TopicStageFloor />}>
      <FlatList
        style={styles.results}
        data={shown}
        keyExtractor={(t) => t.topicId}
        renderItem={({ item: t }) => (
          <TopicCard
            topic={t}
            stage
            lowData={lowData}
            style={singleColumn ? styles.singleCell : styles.cell}
            onPress={() => router.push(`/topic/${t.topicId}`)}
          />
        )}
        ListHeaderComponent={header}
        key={singleColumn ? 'topic-single' : 'topic-double'}
        numColumns={singleColumn ? 1 : 2}
        columnWrapperStyle={singleColumn ? undefined : styles.row}
        contentContainerStyle={styles.listContent}
        initialNumToRender={12}
        windowSize={5}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      />
      <Sheet visible={choosing} onClose={() => choose(false)} title="篩選挑戰">
        <View style={styles.chips}>
          {FILTERS.map((f) => (
            <Chip key={f.key} label={f.label} selected={filters.includes(f.key)} onPress={() => toggle(f.key)} />
          ))}
        </View>
        {all.length > 0 && (
          <TextInput
            style={styles.sheetSearch}
            placeholder="搜尋分類"
            accessibilityLabel="搜尋分類"
            placeholderTextColor={stage.secondary}
            value={search}
            onChangeText={searchFor}
          />
        )}
        {categories.length === 0 && <Text style={styles.sheetText}>沒有符合的分類</Text>}
        {categories.map(({ value, label, count }) => (
          <Button
            key={value ?? '*'}
            kind={value === category ? 'primary' : 'quiet'}
            label={`${label}（${count}）`}
            onPress={() => {
              setCategory(value);
              choose(false);
            }}
          />
        ))}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: space.md, paddingTop: space.md, paddingBottom: space.lg },
  heading: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  headingLine: { width: 4, height: 22, borderRadius: 2, backgroundColor: stage.brass },
  headingText: { color: stage.brass, fontFamily: DISPLAY_FONT, fontSize: font.lead, flexShrink: 1 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderColor: stage.edge,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    backgroundColor: stage.panel,
    minHeight: 48,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: font.body, color: stage.ink, paddingVertical: space.sm },
  sheetSearch: { color: stage.ink, minHeight: 48, paddingHorizontal: space.sm, fontSize: font.body },
  sheetText: { color: stage.secondary, fontSize: font.small },
  sortRow: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 16,
    backgroundColor: stage.panel,
    borderWidth: 1,
    borderColor: stage.edge,
    gap: space.xs,
  },
  sort: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sortOn: { borderColor: stage.brass, backgroundColor: stage.selected },
  sortText: { color: stage.secondary, fontSize: font.body, fontWeight: '700' },
  sortTextOn: { color: stage.brass, fontWeight: '900' },
  filterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderColor: stage.edge,
    borderRadius: radius.md,
    backgroundColor: stage.panel,
  },
  filterText: { flex: 1, color: stage.ink, fontSize: font.body, fontWeight: '700' },
  filterCount: { color: stage.brass, fontSize: font.small, fontWeight: '800' },
  controlPressed: { backgroundColor: stage.selected },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  count: { color: stage.secondary, fontSize: font.small, fontWeight: '700' },
  results: { flex: 1, minHeight: 0 },
  listContent: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  row: { gap: space.md, marginBottom: space.md },
  cell: { flex: 1, minWidth: 0, maxWidth: '49%' },
  singleCell: { marginBottom: space.md },
});
