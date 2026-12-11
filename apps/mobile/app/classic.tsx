import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Banner, Body, Button, Card, Screen, Title } from '../src/components/ui';
import { errorText, newKey } from '../src/lib/api';
import { resourceLabel } from '../src/lib/remote-config.logic';
import { useDisplay } from '../src/state/display';
import { createRun, entryQuote, type EntryQuote } from '../src/lib/solo';
import type { AnswerMode } from '../src/lib/types';

export default function Classic() {
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const [quote, setQuote] = useState<EntryQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [createKey] = useState(newKey);

  const ask = async () => {
    setBusy(true);
    setErr(null);
    try {
      setQuote(await entryQuote({ mode: 'CLASSIC', answerMode: mode }));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const go = async () => {
    if (!quote) return;
    setBusy(true);
    try {
      const r = await createRun(quote.quoteId, createKey);
      router.replace(`/run/${r.run.runId}`);
    } catch (e) {
      setErr(errorText(e));
      setQuote(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Title>經典闖關</Title>
      <Body muted>每關 5 題、3 條命；每 3 關依固定條件發放里程碑獎勵（不是隨機）。答越快、連對越多，分數越高。</Body>
      <Card>
        <Body>作答方式</Body>
        <Button
          label={`${d.ui.answerModeLabels.MULTIPLE_CHOICE}${mode === 'MULTIPLE_CHOICE' ? ' ✓' : ''}`}
          kind={mode === 'MULTIPLE_CHOICE' ? 'primary' : 'secondary'}
          onPress={() => setMode('MULTIPLE_CHOICE')}
        />
        <Button
          label={`${d.ui.answerModeLabels.TEXT_ENTRY}${mode === 'TEXT_ENTRY' ? ' ✓' : ''}`}
          kind={mode === 'TEXT_ENTRY' ? 'primary' : 'secondary'}
          onPress={() => setMode('TEXT_ENTRY')}
        />
      </Card>
      {err && <Banner kind="error" text={err} />}
      {!quote ? (
        <Button label="準備開始" onPress={ask} busy={busy} />
      ) : (
        <Card>
          <Body>
            本次消耗 {resourceLabel(d, 'play_credit')} ×{quote.cost}（免費 {quote.payment.fromFree}、備用{' '}
            {quote.payment.fromReserve}）
          </Body>
          <Body muted>不論用免費或備用的{d.resources.displayNames.play_credit}，獎勵規則都相同。</Body>
          <Button label="確認開始" onPress={go} busy={busy} />
          <Button label="取消" kind="secondary" onPress={() => setQuote(null)} />
        </Card>
      )}
    </Screen>
  );
}
