/**
 * 主題列表 (NEW-TOPIC-03). Each card says, before it is opened, what the topic is (its own cover), how it is played
 * (picture/text, 選擇/打字, computed by the server from the published pool), how far the player got (stars,
 * mastery) and whether it is ready. Search, category, order (推薦/熱門/最新) and format filters narrow the list.
 * Opening a card goes to the topic page, where the run starts after the cost is confirmed.
 */
import { LeanTabs, LeanTag } from '../../src/components/block';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { Chip } from '../../src/components/campus';
import { Icon } from '../../src/components/icons';
import { TOPIC_STAGE as stage, TopicCard, TopicStageFloor, TopicStageNotice } from '../../src/components/topic';
import { Screen } from '../../src/components/ui';
import { errorText } from '../../src/lib/api';
import {
  applyFilters,
  FILTERS,
  sortTopics,
  topicCategories,
  SORTS,
  type FilterKey,
  type SortKey,
} from '../../src/lib/topics.logic';
import { useTopicCatalog } from '../../src/lib/use-topic-catalog';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, space } from '../../src/theme';

export default function Topics() {
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = width < 340 || fontScale >= 1.45;
  const lowData = useSession((s) => !!s.settings.lowDataMode);
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const q = useTopicCatalog();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('recommended');
  const [filters, setFilters] = useState<FilterKey[]>([]);

  // older links (home shelf, notifications) open a topic with ?focus=<id>
  useEffect(() => {
    if (focus) router.push(`/topic/${focus}`);
  }, [focus, router]);

  const all = useMemo(() => q.data?.topics ?? [], [q.data]);
  const categories = useMemo(() => topicCategories(all, ''), [all]);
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
      <View style={styles.search}>
        <Icon name="search" size={22} color={stage.brass} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="搜尋主題"
          placeholderTextColor="#A9BEFF"
          accessibilityLabel="搜尋主題"
          style={styles.searchInput}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
      </View>
      <LeanTabs label="排序" options={SORTS} value={sort} onChange={setSort} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 10 }}>
        {categories.map(({ value, label }) => (
          <Chip key={value ?? '*'} label={label} selected={value === category} onPress={() => setCategory(value)} />
        ))}
      </ScrollView>
      <View style={styles.formats}>
        {FILTERS.map((f) => (
          <Pressable
            key={f.key}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: filters.includes(f.key) }}
            accessibilityLabel={f.label}
            onPress={() => toggle(f.key)}
            hitSlop={6}
          >
            <LeanTag text={f.label} tone={filters.includes(f.key) ? 'gold' : 'deep'} size={15} />
          </Pressable>
        ))}
      </View>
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
    </View>
  );
  return (
    <Screen edges={[]} scroll={false} bleed>
      <FlatList
        style={styles.results}
        data={shown}
        keyExtractor={(t) => t.topicId}
        renderItem={({ item: t }) => (
          <TopicCard
            topic={t}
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: 10, paddingTop: 4, paddingBottom: space.md },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 48,
    paddingHorizontal: space.md,
    borderRadius: 8,
    backgroundColor: '#0B1B5E',
    borderBottomWidth: 4,
    borderBottomColor: '#4A78EC',
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 18, color: '#FFFFFF', fontFamily: DISPLAY_FONT, paddingVertical: 8 },
  formats: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 6 },
  results: { flex: 1, minHeight: 0 },
  listContent: { paddingHorizontal: 12, paddingBottom: space.xl },
  row: { gap: 4, marginBottom: 12 },
  cell: { flex: 1, minWidth: 0, maxWidth: '50%' },
  singleCell: { marginBottom: space.md },
});
