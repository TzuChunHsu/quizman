import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Banner, Body, Button, Card, Screen, Title } from '../src/components/ui';
import { api, errorText, newKey, serverClock } from '../src/lib/api';
import { formatDuration } from '../src/lib/clock.logic';
import { amount, type ResourceId } from '../src/lib/remote-config.logic';
import type { Credits } from '../src/lib/types';
import { pollInterval } from '../src/lib/settings.logic';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';

export default function CreditsScreen() {
  const qc = useQueryClient();
  const d = useDisplay((x) => x.display);
  const pc = d.resources.displayNames.play_credit;
  const lowData = useSession((x) => !!x.settings.lowDataMode);
  const q = useQuery({
    queryKey: ['credits'],
    queryFn: () => api<Credits>('/v1/credits'),
    refetchInterval: pollInterval(lowData, 30_000),
  });
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{
    quoteId: string;
    price: number;
    currency: string;
    credits: number;
    remainingToday: number;
    key: string;
  } | null>(null);
  const c = q.data;
  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {c && (
        <Card>
          <Title>
            {amount(d, 'play_credit', `${c.free}/${c.freeCap}`)} {pc}
          </Title>
          <Body>
            備用 {c.reserve}/{c.reserveCap}（兌換或補償取得，不會過期）
          </Body>
          {c.nextCreditAt && (
            <Body muted>
              下一個免費{pc}：{formatDuration(Date.parse(c.nextCreditAt) - serverClock.now())}
            </Body>
          )}
          {c.fullAt && <Body muted>全部回滿：{new Date(c.fullAt).toLocaleTimeString('zh-TW')}</Body>}
        </Card>
      )}
      {confirm ? (
        <Card>
          <Body>
            花費 {amount(d, confirm.currency as ResourceId, confirm.price)} 兌換{' '}
            {amount(d, 'play_credit', confirm.credits)}（今日剩餘 {confirm.remainingToday} 次）
          </Body>
          <Button
            label="確認兌換"
            onPress={async () => {
              try {
                await api('/v1/credits/exchanges', {
                  method: 'POST',
                  body: { quoteId: confirm.quoteId },
                  idempotencyKey: confirm.key,
                });
                setMsg({ kind: 'success', text: '兌換成功' });
                await qc.invalidateQueries();
              } catch (e) {
                setMsg({ kind: 'error', text: errorText(e) });
              }
              setConfirm(null);
            }}
          />
          <Button label="取消" kind="secondary" onPress={() => setConfirm(null)} />
        </Card>
      ) : (
        c?.exchangeOffers?.map((o) => (
          <Button
            key={o.id}
            kind="secondary"
            label={`${amount(d, o.currency as ResourceId, o.price)} → ${amount(d, 'play_credit', o.credits)}`}
            onPress={async () => {
              try {
                const quote = await api<{
                  quoteId: string;
                  price: number;
                  currency: string;
                  credits: number;
                  remainingToday: number;
                }>('/v1/credits/exchange-quotes', { method: 'POST', body: { offerId: o.id } });
                setConfirm({ ...quote, key: newKey() });
              } catch (e) {
                setMsg({ kind: 'error', text: errorText(e) });
              }
            }}
          />
        ))
      )}
    </Screen>
  );
}
