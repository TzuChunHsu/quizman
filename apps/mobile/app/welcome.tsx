import { useState } from 'react';
import { Platform, StyleSheet, TextInput } from 'react-native';
import { Chalk, Chalkboard, RedStamp } from '../src/components/campus';
import { Banner, Body, Button, Screen, Title } from '../src/components/ui';
import { errorText } from '../src/lib/api';
import { APP_CONFIG } from '../src/lib/config';
import { signInAsGuest, signInToLocalDevelopment, signInWithProvider } from '../src/lib/supabase';
import { colors, font, radius, space } from '../src/theme';

export default function Welcome() {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
  if (APP_CONFIG.localLogin) {
    return (
      <Screen edges={['top', 'bottom']}>
        <Title>知識競技場</Title>
        <Body>本機開發帳號登入</Body>
        {err && <Banner kind="error" text={err} />}
        <TextInput
          accessibilityLabel="電子郵件"
          placeholder="電子郵件"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          onChangeText={setEmail}
          value={email}
          style={styles.input}
        />
        <TextInput
          accessibilityLabel="密碼"
          placeholder="密碼"
          autoComplete="current-password"
          secureTextEntry
          onChangeText={setPassword}
          value={password}
          style={styles.input}
        />
        <Button
          label="登入"
          disabled={!email.trim() || !password}
          busy={busy === 'local'}
          onPress={run('local', () => signInToLocalDevelopment(email.trim(), password))}
        />
      </Screen>
    );
  }
  return (
    <Screen edges={['top', 'bottom']}>
      <Chalkboard title="知識競技場" subtitle="一張考卷、一支紅筆，和全台灣的對手比比看。">
        <Chalk yellow>經典闖關・主題測驗・即時排位・好友房</Chalk>
      </Chalkboard>
      <RedStamp text="開考！" rotate={-6} />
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
      <Button
        label="使用 Facebook 登入"
        onPress={run('facebook', () => signInWithProvider('facebook'))}
        busy={busy === 'facebook'}
      />
      <Button label="先以訪客試玩" kind="secondary" onPress={run('guest', signInAsGuest)} busy={busy === 'guest'} />
      <Body muted>
        訪客可加入好友房試玩（不發獎勵）；正式闖關、獎勵、排位與購買需要綁定帳號，綁定後進度保留在同一帳號。
      </Body>
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: {
    borderColor: colors.rule,
    backgroundColor: colors.white,
    color: colors.ink,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: font.body,
  },
});
