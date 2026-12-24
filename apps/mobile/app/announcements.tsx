import { CutPanel, LeanTag } from '../src/components/block';
import { stageChrome as ink } from '../src/lib/stage-chrome';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows } from '../src/components/campus';
import { Icon } from '../src/components/icons';
import { Body, Button, Display, Screen } from '../src/components/ui';
import {
  categoryLabel,
  groupNotices,
  noticeArtworkRatio,
  noticeDestination,
  noticeLabel,
  type Notice,
} from '../src/lib/announcements.logic';
import {
  ApiError,
  errorText,
  fetchAnnouncementsPage,
  markAnnouncementRead,
  type AnnouncementCursor,
  type AnnouncementPage,
} from '../src/lib/api';
import type { ConditionalValue } from '../src/lib/request-optimizer';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles, radius, space, touch } from '../src/theme';

export default function Announcements() {
  const accountId = useSession((s) => s.me?.userId);
  // Reset both the cursor and selected notice when the signed-in account changes.
  return <AnnouncementCenter key={accountId} accountId={accountId} />;
}

function AnnouncementCenter({ accountId }: { accountId?: string }) {
  const client = useQueryClient();
  const router = useRouter();
  const [cursor, setCursor] = useState<AnnouncementCursor | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const key = ['announcements', accountId, cursor] as const;
  const page = useQuery({
    queryKey: key,
    enabled: !!accountId,
    queryFn: ({ signal }) =>
      fetchAnnouncementsPage(cursor, client.getQueryData<ConditionalValue<AnnouncementPage>>(key), signal),
    select: (representation) => representation.data,
  });
  const markRead = useMutation({
    mutationFn: ({ releaseId, id }: { releaseId: string; id: string }) => markAnnouncementRead(releaseId, id),
    onSuccess: (_data, { releaseId, id }) => {
      client.setQueriesData<ConditionalValue<AnnouncementPage>>({ queryKey: ['announcements', accountId] }, (old) =>
        old?.data.releaseId === releaseId &&
        [...old.data.items, ...(old.data.pinned ?? [])].some((item) => item.announcement_id === id)
          ? {
              data: {
                ...old.data,
                items: old.data.items.map((item) => (item.announcement_id === id ? { ...item, read: true } : item)),
                pinned: old.data.pinned?.map((item) => (item.announcement_id === id ? { ...item, read: true } : item)),
              },
            }
          : old,
      );
    },
  });
  const { pinned, regular } = groupNotices(page.data?.pinned, page.data?.items);
  const selected = [...pinned, ...regular].find((item) => item.announcement_id === selectedId);
  const destination = selected ? noticeDestination(selected) : null;
  const open = (item: Notice) => {
    setSelectedId(item.announcement_id);
    if (item.read === false && page.data) markRead.mutate({ releaseId: page.data.releaseId, id: item.announcement_id });
  };
  const styles = useStyles();
  const restart = () => {
    setSelectedId(null);
    if (!cursor) return void page.refetch();
    setCursor(null);
    void client.invalidateQueries({ queryKey: ['announcements', accountId, null], exact: true });
  };
  const stale = page.error instanceof ApiError && page.error.status === 409;

  return (
    <Screen key={selected?.announcement_id ?? 'list'}>
      {selected ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setSelectedId(null)}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <Body small>‹　返回公告</Body>
        </Pressable>
      ) : null}
      {page.error ? (
        <ErrorView
          text={stale ? '公告剛更新，回到最新一頁就能看到。' : errorText(page.error)}
          onRetry={stale ? restart : () => void page.refetch()}
        />
      ) : !accountId || page.isLoading ? (
        <SkeletonRows rows={3} />
      ) : selected ? (
        <>
          <CutPanel cut={14} lip={5} style={styles.reader}>
            <Text style={styles.eyebrow}>
              {categoryLabel(selected.category)}
              {selected.urgent ? '　／　重要' : ''}
            </Text>
            <Display size={font.display} header>
              {selected.title}
            </Display>
            {selected.image ? (
              <Image
                source={{ uri: selected.image.url }}
                accessibilityLabel={selected.image.alt}
                style={[styles.articleArt, { aspectRatio: noticeArtworkRatio(selected.image) }]}
                contentFit="contain"
              />
            ) : null}
            <Body style={styles.article}>{selected.body}</Body>
            {destination ? (
              <Button
                label={destination.label}
                onPress={() =>
                  destination.kind === 'screen'
                    ? router.push(destination.route as never)
                    : void Linking.openURL(destination.url)
                }
              />
            ) : null}
          </CutPanel>
          {selected.read === false && markRead.isError && markRead.variables?.id === selectedId && page.data ? (
            <Button
              label="重試標記已讀"
              kind="quiet"
              onPress={() => markRead.mutate({ releaseId: page.data!.releaseId, id: selected.announcement_id })}
            />
          ) : null}
        </>
      ) : (
        <>
          {pinned.length ? (
            <View style={styles.group}>
              <Display header size={font.lead}>
                舞台焦點
              </Display>
              {pinned.map((item) => (
                <NoticeCard key={item.announcement_id} item={item} featured onPress={() => open(item)} />
              ))}
            </View>
          ) : null}
          {regular.length ? (
            <View style={styles.group}>
              <Display header size={font.lead}>
                {cursor ? '稍早的消息' : '最新消息'}
              </Display>
              {regular.map((item) => (
                <NoticeCard key={item.announcement_id} item={item} onPress={() => open(item)} />
              ))}
            </View>
          ) : !pinned.length ? (
            <EmptyView text="舞台上暫時沒有新消息。" />
          ) : null}
          {page.data?.nextCursor ? (
            <Button
              label="查看更早快訊"
              kind="secondary"
              onPress={() => {
                setSelectedId(null);
                setCursor(page.data!.nextCursor);
              }}
            />
          ) : null}
          <Button label={cursor ? '回到最新消息' : '重新整理'} kind="quiet" busy={page.isFetching} onPress={restart} />
        </>
      )}
    </Screen>
  );
}

function NoticeCard({ item, featured, onPress }: { item: Notice; featured?: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <CutPanel label={noticeLabel(item)} gold={featured} cut={16} onPress={onPress} style={styles.notice}>
      <View style={styles.noticeCopy}>
        <View style={styles.tags}>
          <LeanTag text={categoryLabel(item.category)} tone="blue" size={14} />
          {item.urgent ? <LeanTag text="重要" tone="red" size={14} /> : null}
          {item.read === false ? <LeanTag text="未讀" tone="gold" size={14} /> : null}
        </View>
        <Text style={styles.noticeTitle} numberOfLines={2}>
          {item.title}
        </Text>
        {item.body ? (
          <Text style={styles.excerpt} numberOfLines={featured ? 2 : 1}>
            {item.body}
          </Text>
        ) : null}
      </View>
      <Icon name="chevron" size={24} color="#FFE27A" />
    </CutPanel>
  );
}

const useStyles = makeThemedStyles((p) =>
  StyleSheet.create({
    group: { gap: space.sm, paddingVertical: space.xs },
    notice: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    tags: { flexDirection: 'row', gap: 10, paddingHorizontal: 3 },
    noticeTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 21, lineHeight: 29 },
    noticeCopy: { flex: 1, minWidth: 0, gap: space.xs },
    eyebrow: { color: '#FFE27A', fontSize: 16, fontFamily: DISPLAY_FONT },
    excerpt: { fontFamily: DISPLAY_FONT, color: '#DCE6FF', fontSize: 15, lineHeight: 22 },
    back: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: touch, paddingHorizontal: space.xs },
    pressed: { opacity: 0.78 },
    reader: { gap: space.lg, padding: space.lg, borderTopWidth: 3, borderTopColor: p.gold },
    article: { flexShrink: 1 },
    articleArt: { width: '100%', borderRadius: radius.md, backgroundColor: p.floor },
  }),
);
