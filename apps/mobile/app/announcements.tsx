import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../src/components/campus';
import { Body, Button, Screen } from '../src/components/ui';
import {
  ApiError,
  errorText,
  fetchAnnouncementsPage,
  type AnnouncementCursor,
  type AnnouncementPage,
} from '../src/lib/api';
import type { ConditionalValue } from '../src/lib/request-optimizer';
import { useSession } from '../src/state/session';

export default function Announcements() {
  const accountId = useSession((s) => s.me?.userId);
  // Reset both the cursor and selected notice when the signed-in account changes.
  return <AnnouncementCenter key={accountId} accountId={accountId} />;
}

function AnnouncementCenter({ accountId }: { accountId?: string }) {
  const client = useQueryClient();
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
  const selected = page.data?.items.find((item) => item.announcement_id === selectedId);
  const restart = () => {
    setSelectedId(null);
    if (!cursor) return void page.refetch();
    setCursor(null);
    void client.invalidateQueries({ queryKey: ['announcements', accountId, null], exact: true });
  };
  const stale = page.error instanceof ApiError && page.error.status === 409;

  return (
    <Screen>
      {page.error ? (
        <ErrorView
          text={stale ? '公告已更新，請回到最新公告。' : errorText(page.error)}
          onRetry={stale ? restart : () => void page.refetch()}
        />
      ) : !accountId || page.isLoading ? (
        <SkeletonRows rows={3} />
      ) : selected ? (
        <>
          <SectionTitle>{selected.title}</SectionTitle>
          <Body>{selected.body}</Body>
          <Button label="返回公告列表" kind="secondary" onPress={() => setSelectedId(null)} />
        </>
      ) : (
        <>
          {page.data?.items.length ? (
            page.data.items.map((item) => (
              <Button
                key={item.announcement_id}
                label={item.title}
                kind="secondary"
                onPress={() => setSelectedId(item.announcement_id)}
              />
            ))
          ) : (
            <EmptyView text="目前沒有公告。" />
          )}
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
