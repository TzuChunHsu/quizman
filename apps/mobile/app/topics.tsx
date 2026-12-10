import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Banner, Body, Button, Card, Row, Screen, Title } from '../src/components/ui';
import { api, errorText, newKey } from '../src/lib/api';
import { createRun, entryQuote, type EntryQuote } from '../src/lib/solo';
import { resourceLabel } from '../src/lib/remote-config.logic';
import type { AnswerMode, Difficulty } from '../src/lib/types';
import { useDisplay } from '../src/state/display';

interface Topic {
  topicId: string;
  name: string;
  description: string;
  tiers: { answerMode: AnswerMode; difficulty: Difficulty; available: boolean; stars: number; bestCorrect: number }[];
}

const DIFF: Record<Difficulty, string> = { EASY: '簡單', NORMAL: '普通', HARD: '困難' };

export default function Topics() {
  const disp = useDisplay((x) => x.display);
  const router = useRouter();
  const q = useQuery({
    queryKey: ['topics'],
    queryFn: () => api<{ questionCount: number; topics: Topic[] }>('/v1/topics'),
  });
  const [pending, setPending] = useState<{ quote: EntryQuote; key: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const pick = async (t: Topic, am: AnswerMode, d: Difficulty) => {
    setErr(null);
    try {
      setPending({
        quote: await entryQuote({ mode: 'TOPIC', answerMode: am, topicId: t.topicId, difficulty: d }),
        key: newKey(),
      });
    } catch (e) {
      setErr(errorText(e));
    }
  };

  return (
    <Screen>
      {err && <Banner kind="error" text={err} />}
      {pending && (
        <Card>
          <Body>
            本次消耗 {resourceLabel(disp, 'play_credit')} ×{pending.quote.cost}
          </Body>
          <Button
            label="確認開始"
            onPress={async () => {
              try {
                const r = await createRun(pending.quote.quoteId, pending.key);
                router.replace(`/run/${r.run.runId}`);
              } catch (e) {
                setErr(errorText(e));
                setPending(null);
              }
            }}
          />
          <Button label="取消" kind="secondary" onPress={() => setPending(null)} />
        </Card>
      )}
      {q.data?.topics.map((t) => (
        <Card key={t.topicId}>
          <Title>{t.name}</Title>
          {t.description ? <Body muted>{t.description}</Body> : null}
          {(['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).map((am) => {
            const tiers = t.tiers.filter((x) => x.answerMode === am);
            if (!tiers.length) return null;
            return (
              <Row key={am} style={{ flexWrap: 'wrap' }}>
                <Body>{am === 'MULTIPLE_CHOICE' ? '選擇' : '填空'}</Body>
                {tiers.map((x) => (
                  <Button
                    key={x.difficulty}
                    kind="secondary"
                    disabled={!x.available}
                    label={`${DIFF[x.difficulty]} ${'★'.repeat(x.stars)}${'☆'.repeat(3 - x.stars)}`}
                    onPress={() => pick(t, am, x.difficulty)}
                  />
                ))}
              </Row>
            );
          })}
        </Card>
      ))}
    </Screen>
  );
}
