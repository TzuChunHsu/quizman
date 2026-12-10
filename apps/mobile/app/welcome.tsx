import { useState } from 'react';
import { Platform } from 'react-native';
import { Banner, Body, Button, Screen, Title } from '../src/components/ui';
import { errorText } from '../src/lib/api';
import { signInAsGuest, signInWithProvider } from '../src/lib/supabase';

export default function Welcome() {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = (k: string, fn: () => Promise<unknown>) => async () => {
    setBusy(k);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Screen>
      <Title>知識競技場</Title>
      <Body muted>一張考卷、一支紅筆，和全台灣的對手比比看。</Body>
      {err && <Banner kind="error" text={err} />}
      {Platform.OS === 'ios' && (
        <Button
          label="使用 Apple 登入"
          onPress={run('apple', () => signInWithProvider('apple'))}
          busy={busy === 'apple'}
        />
      )}
      <Button
        label="使用 Google 登入"
        onPress={run('google', () => signInWithProvider('google'))}
        busy={busy === 'google'}
      />
      <Button label="先以訪客試玩" kind="secondary" onPress={run('guest', signInAsGuest)} busy={busy === 'guest'} />
      <Body muted>訪客可體驗教學；正式闖關、獎勵、排位與購買需要綁定帳號，綁定後進度保留在同一帳號。</Body>
    </Screen>
  );
}
