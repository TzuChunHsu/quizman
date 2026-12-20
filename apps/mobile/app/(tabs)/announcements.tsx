import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, View, Text, StyleSheet } from 'react-native';
import { EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../../src/components/campus';
import { Body, Button, Screen } from '../../src/components/ui';
import { categoryLabel, noticeDestination, noticeLabel, type Notice } from '../../src/lib/announcements.logic';
import {
  ApiError,
  errorText,
  fetchAnnouncementsPage,
  markAnnouncementRead,
  type AnnouncementCursor,
  type AnnouncementPage,
} from '../../src/lib/api';
import type { ConditionalValue } from '../../src/lib/request-optimizer';
import { useSession } from '../../src/state/session';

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
  const selected = [...(page.data?.pinned ?? []), ...(page.data?.items ?? [])].find(
    (item) => item.announcement_id === selectedId,
  );
  const destination = selected ? noticeDestination(selected) : null;
  const open = (item: Notice) => {
    setSelectedId(item.announcement_id);
    if (item.read === false) markRead.mutate({ releaseId: page.data!.releaseId, id: item.announcement_id });
  };
  const row = (item: Notice) => (
    <Button
      key={item.announcement_id}
      label={noticeLabel(item)}
      kind={item.urgent ? 'primary' : 'secondary'}
      onPress={() => open(item)}
    />
  );
  const restart = () => {
    setSelectedId(null);
    if (!cursor) return void page.refetch();
    setCursor(null);
    void client.invalidateQueries({ queryKey: ['announcements', accountId, null], exact: true });
  };
  const stale = page.error instanceof ApiError && page.error.status === 409;

  return (
    <Screen>
      <View
        style={{
          minHeight: 112,
          backgroundColor: '#132742',
          borderRadius: 18,
          padding: 20,
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <Image
          source={require('../../assets/p0/ranked-season-arena.webp')}
          accessible={false}
          style={[StyleSheet.absoluteFill, { opacity: 0.6 }]}
        />
        <Text style={{ fontSize: 13, fontWeight: '700', color: '#FFD384', letterSpacing: 3 }}>考考你</Text>
        <Text style={{ fontSize: 24, fontWeight: '900', color: 'white' }}>舞台快訊</Text>
      </View>
      {page.error ? (
        <ErrorView
          text={stale ? '公告已更新，請回到最新公告。' : errorText(page.error)}
          onRetry={stale ? restart : () => void page.refetch()}
        />
      ) : !accountId || page.isLoading ? (
        <SkeletonRows rows={3} />
      ) : selected ? (
        <>
          <SectionTitle>{`【${categoryLabel(selected.category)}】${selected.title}`}</SectionTitle>
          {selected.image && (
            <Image
              source={{ uri: selected.image.url }}
              accessibilityLabel={selected.image.alt}
              style={{ width: '100%', aspectRatio: selected.image.width / selected.image.height, borderRadius: 12 }}
              contentFit="cover"
            />
          )}
          <Body>{selected.body}</Body>
          {destination && (
            <Button
              label={destination.label}
              onPress={() =>
                destination.kind === 'screen'
                  ? router.push(destination.route as never)
                  : void Linking.openURL(destination.url)
              }
            />
          )}
          {selected.read === false && markRead.isError && markRead.variables?.id === selectedId && page.data && (
            <Button
              label="重試標記已讀"
              kind="quiet"
              onPress={() => markRead.mutate({ releaseId: page.data!.releaseId, id: selected.announcement_id })}
            />
          )}
          <Button label="返回公告列表" kind="secondary" onPress={() => setSelectedId(null)} />
        </>
      ) : (
        <>
          {page.data?.pinned?.length ? (
            <>
              <SectionTitle>置頂公告</SectionTitle>
              {page.data.pinned.map(row)}
              <SectionTitle>最新公告</SectionTitle>
            </>
          ) : null}
          {page.data?.items.length ? (
            page.data.items.map(row)
          ) : !page.data?.pinned?.length ? (
            <EmptyView text="目前沒有公告。" />
          ) : null}
          {page.data?.nextCursor && (
            <Button
              label="查看更早公告"
              kind="quiet"
              onPress={() => {
                setSelectedId(null);
                setCursor(page.data!.nextCursor);
              }}
            />
          )}
          <Button label={cursor ? '回到最新公告' : '重新整理'} kind="quiet" busy={page.isFetching} onPress={restart} />
        </>
      )}
    </Screen>
  );
}
