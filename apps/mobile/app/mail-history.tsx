/**
 * Reward history (mailbox V2): every mail reward the player has claimed, newest first, including archived letters and
 * letters withdrawn after the claim. Presentation only; GET /v1/me/mail/history pages with an opaque keyset cursor.
 */
import { CutPanel } from '../src/components/block';
import { useInfiniteQuery } from '@tanstack/react-query';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows } from '../src/components/campus';
import { Tag } from '../src/components/game';
import { Button, Screen } from '../src/components/ui';
import { api, errorText, serverClock } from '../src/lib/api';
import { historyReward, KIND_LABEL, mailHistoryPath, sentText, type MailHistoryPage } from '../src/lib/mail.logic';
import { useDisplay } from '../src/state/display';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../src/theme';

export default function MailHistory() {
  const styles = useStyles();
  const names = useDisplay((x) => x.display.resources.displayNames);
  const pages = useInfiniteQuery({
    queryKey: ['mail', 'history'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => api<MailHistoryPage>(mailHistoryPath(pageParam), { signal }),
    getNextPageParam: (last) => last.nextCursor,
  });

  if (pages.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={5} />
      </Screen>
    );
  if (pages.error)
    return (
      <Screen>
        <ErrorView text={errorText(pages.error)} onRetry={() => void pages.refetch()} />
      </Screen>
    );
  const items = pages.data?.pages.flatMap((p) => p.items) ?? [];
  const now = serverClock.now();

  return (
    <Screen>
      {items.length === 0 ? (
        <EmptyView text="還沒有領過信件獎勵。活動獎勵和維護補償領取後會記在這裡。" />
      ) : (
        <View style={{ gap: space.sm }}>
          {items.map((h) => (
            <CutPanel
              cut={14}
              lip={5}
              key={h.mailId}
              style={styles.row}
              label={`${h.title}，${historyReward(h, names)}`}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.title} numberOfLines={1}>
                  {h.title}
                </Text>
                <Text style={styles.sub}>
                  {sentText(h.claimedAt, now)} 領取・{historyReward(h, names)}
                </Text>
              </View>
              <Tag text={KIND_LABEL[h.kind]} tone={h.kind === 'MAINTENANCE_COMPENSATION' ? 'green' : 'corgi'} />
            </CutPanel>
          ))}
          {pages.hasNextPage ? (
            <Button
              label="載入更多"
              kind="secondary"
              busy={pages.isFetchingNextPage}
              onPress={() => void pages.fetchNextPage()}
            />
          ) : null}
        </View>
      )}
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md },
    title: { color: palette.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    sub: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small },
  }),
);
