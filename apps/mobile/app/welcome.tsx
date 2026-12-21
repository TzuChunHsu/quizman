/**
 * Welcome (first launch): the brand lockup and three ways in. Guests play right away (Owner decision 2026-12-11);
 * linking Google, Facebook or Apple keeps progress across phones and is required before buying.
 * No code is asked for here; 推薦邀請碼 is offered once in the lobby after a new player has signed in.
 */
import { TrialEntry } from '../src/components/TrialEntry';
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { StageMark } from '../src/components/StageMark';
import { Banner, Button, Screen } from '../src/components/ui';
import { errorText } from '../src/lib/api';
import { useDisplay } from '../src/state/display';
import { APP_CONFIG } from '../src/lib/config';
import { signInAsGuest, signInToLocalDevelopment, signInWithProvider } from '../src/lib/supabase';
import { nativeAppleAvailable } from '../src/lib/apple-auth';
import { DISPLAY_FONT, font, radius, space } from '../src/theme';
import { stageChrome as ink } from '../src/lib/stage-chrome';

const doors = require('../assets/stage/arena-main.webp');
const loginEntry = require('../assets/round2/studio-login-entry.webp');

function WelcomeBackdrop() {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ink.shell }]}>
      <Image
        source={doors}
        style={[StyleSheet.absoluteFill, { opacity: 0.27 }]}
        contentFit="cover"
        accessible={false}
      />
    </View>
  );
}

function EntryHeading({ local }: { local?: boolean }) {
  return (
    <Text accessibilityRole="header" style={styles.entryTitle}>
      {local ? '測試場入口' : '登入，換手機也能接著玩'}
    </Text>
  );
}

function Lockup() {
  return (
    <View style={styles.lockup}>
      <Image
        source={loginEntry}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        contentPosition="center"
        accessible={false}
      />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.heroScrim]} />
      <StageMark />
      <View style={styles.heroGap} />
      <Text style={styles.tagline}>燈亮了，換你上場。</Text>
    </View>
  );
}

export default function Welcome() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // config `auth.providers`: which buttons show; display only, Supabase Auth decides which providers work
  const buttons = useDisplay((x) => x.display.auth.providers);
  const [nativeApple, setNativeApple] = useState(false);
  useEffect(() => {
    let live = true;
    void nativeAppleAvailable().then((ok) => live && setNativeApple(ok));
    return () => {
      live = false;
    };
  }, []);
  const run = (k: string, fn: () => Promise<unknown>) => async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(k);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };
  if (APP_CONFIG.localLogin) {
    return (
      <Screen edges={['top', 'bottom']} backdrop={<WelcomeBackdrop />}>
        <Lockup />
        <TrialEntry />
        <View style={styles.devBox}>
          <EntryHeading local />
          {err && <Banner kind="error" text={err} />}
          <TextInput
            accessibilityLabel="電子郵件"
            placeholder="電子郵件"
            placeholderTextColor={ink.soft}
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
            placeholderTextColor={ink.soft}
            autoComplete="current-password"
            returnKeyType="go"
            onSubmitEditing={() => {
              if (email.trim() && password) void run('local', () => signInToLocalDevelopment(email.trim(), password))();
            }}
            secureTextEntry
            onChangeText={setPassword}
            value={password}
            style={styles.input}
          />
          <Button
            label="進入測試場"
            disabled={!email.trim() || !password || busy !== null}
            busy={busy === 'local'}
            onPress={run('local', () => signInToLocalDevelopment(email.trim(), password))}
          />
        </View>
      </Screen>
    );
  }
  return (
    <Screen edges={['top', 'bottom']} backdrop={<WelcomeBackdrop />}>
      <Lockup />
      <View style={styles.devBox}>
        {err && <Banner kind="error" text={err} />}
        <TrialEntry />
        {buttons.guest && (
          <Button
            label="馬上開玩"
            hero
            onPress={run('guest', signInAsGuest)}
            disabled={busy !== null}
            busy={busy === 'guest'}
          />
        )}
        <EntryHeading />
        {Platform.OS === 'ios' && buttons.apple && nativeApple && (
          // Apple's own button (Human Interface Guidelines); the native sheet asks for Face ID or the passcode
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
            cornerRadius={radius.md}
            style={[styles.appleButton, busy !== null && { opacity: 0.5 }]}
            onPress={run('apple', () => signInWithProvider('apple'))}
          />
        )}
        <View style={styles.providers}>
          {Platform.OS === 'ios' && buttons.apple && !nativeApple && (
            <Button
              kind="secondary"
              compact
              label="使用 Apple 登入"
              onPress={run('apple', () => signInWithProvider('apple'))}
              disabled={busy !== null}
              busy={busy === 'apple'}
              style={styles.appleButton}
            />
          )}
          {buttons.google && (
            <Button
              kind="secondary"
              compact
              label="使用 Google 登入"
              onPress={run('google', () => signInWithProvider('google'))}
              disabled={busy !== null}
              busy={busy === 'google'}
              style={styles.appleButton}
            />
          )}
          {buttons.facebook && (
            <Button
              kind="secondary"
              compact
              label="使用 Facebook 登入"
              onPress={run('facebook', () => signInWithProvider('facebook'))}
              disabled={busy !== null}
              busy={busy === 'facebook'}
              style={styles.appleButton}
            />
          )}
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  lockup: {
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.seam,
    borderRadius: 24,
    overflow: 'hidden',
    width: '100%',
    alignSelf: 'center',
    maxWidth: 440,
    flexGrow: 1,
    minHeight: 260,
    padding: 16,
    alignItems: 'center',
    paddingTop: space.lg,
    gap: space.xs,
  },
  appleButton: { minHeight: 46, width: '100%' },
  heroGap: { flex: 1 },
  heroScrim: { backgroundColor: 'rgba(12, 20, 34, 0.2)' },
  tagline: {
    color: ink.gold,
    fontFamily: DISPLAY_FONT,
    fontSize: font.lead,
    textAlign: 'center',
    backgroundColor: 'rgba(12, 20, 34, 0.86)',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  entryTitle: { fontSize: font.body, color: ink.soft, fontFamily: DISPLAY_FONT, textAlign: 'center' },
  providers: { gap: space.sm },
  devBox: {
    gap: space.md,
    backgroundColor: ink.panel,
    padding: space.lg,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderTopColor: 'rgba(229, 196, 131, 0.5)',
    borderBottomWidth: 4,
    borderColor: ink.seam,
  },
  input: {
    borderColor: ink.seam,
    backgroundColor: ink.panelInset,
    color: ink.ink,
    borderWidth: 1.5,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: font.body,
    minHeight: 48,
  },
});
