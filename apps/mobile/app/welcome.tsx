/**
 * Welcome (first launch): the stage door art, the provider buttons in their own colours (Apple first, iOS only) and
 * 馬上開玩 at the bottom (Owner, 2026-12-22). Guests play right away (Owner decision 2026-12-11); linking an account keeps progress across phones and is required before buying.
 * No code is asked for here; 推薦邀請碼 is offered once in the lobby after a new player has signed in.
 */
import { CutPanel } from '../src/components/block';
import { TrialEntry } from '../src/components/TrialEntry';
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Linking, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import * as AppleAuthentication from 'expo-apple-authentication';
import { StageMark } from '../src/components/StageMark';
import { EmailCodeForm } from '../src/components/EmailCodeForm';
import { PROVIDER_BUTTON, ProviderButton } from '../src/components/ProviderButton';
import { Banner, Button, Screen } from '../src/components/ui';
import type { Provider } from '../src/lib/account-link.logic';
import { linkProviders } from '../src/lib/link-reminder.logic';
import { errorText } from '../src/lib/api';
import { useDeletedAccount } from '../src/state/deleted-account';
import { useDisplay } from '../src/state/display';
import { legalLinks } from '../src/lib/contact.logic';
import { APP_CONFIG } from '../src/lib/config';
import { signInAsGuest, signInToLocalDevelopment, signInWithProvider } from '../src/lib/supabase';
import { nativeAppleAvailable } from '../src/lib/apple-auth';
import { DISPLAY_FONT, font, radius, space } from '../src/theme';
import { stageChrome as ink } from '../src/lib/stage-chrome';

const SIGN_IN_LABEL: Record<Provider, string> = {
  apple: '使用 Apple 登入',
  google: '使用 Google 登入考考你',
  facebook: '使用 Facebook 登入',
};
const loginEntry = require('../assets/round2/studio-login-entry.webp');

/** The Owner's stage door art fills the top of the screen and fades into the floor the buttons stand on. */
function WelcomeBackdrop({ below = 200 }: { below?: number }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ink.shell }]}>
      <View style={[styles.art, { bottom: Math.max(0, below - 44) }]}>
        <Image
          source={loginEntry}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          contentPosition={{ left: '50%', top: '40%' }}
          accessible={false}
        />
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="floor" x1="0" x2="0" y1="0" y2="1">
              <Stop offset="0" stopColor={ink.shell} stopOpacity={0.55} />
              <Stop offset="0.24" stopColor={ink.shell} stopOpacity={0} />
              <Stop offset="0.6" stopColor={ink.shell} stopOpacity={0} />
              <Stop offset="0.9" stopColor={ink.shell} stopOpacity={0.86} />
              <Stop offset="1" stopColor={ink.shell} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#floor)" />
        </Svg>
      </View>
    </View>
  );
}

const LEGAL = legalLinks(APP_CONFIG.privacyUrl, APP_CONFIG.termsUrl);
/** What starting to play agrees to; both texts open before any account exists. */
function LegalLine() {
  if (LEGAL.length < 2) return null;
  return (
    <Text style={styles.legal}>
      開始遊玩即表示同意
      {[...LEGAL].reverse().map((l, i) => (
        <Text key={l.url}>
          {i ? '和' : ''}
          <Text
            accessibilityRole="link"
            suppressHighlighting
            style={styles.legalLink}
            onPress={() => void Linking.openURL(l.url).catch(() => undefined)}
          >
            {l.label}
          </Text>
        </Text>
      ))}
    </Text>
  );
}

export default function Welcome() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const deleted = useDeletedAccount();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // config `auth.providers`: which buttons show; display only, Supabase Auth decides which providers work
  const buttons = useDisplay((x) => x.display.auth.providers);
  // the buttons' height: the art ends where they begin, on every screen size
  const [below, setBelow] = useState(330);
  const [byEmail, setByEmail] = useState(false);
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
    deleted.setNote(null);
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
        <StageMark />
        <View style={styles.stageGap} />
        <TrialEntry />
        <CutPanel cut={14} lip={5} style={styles.devBox}>
          <Text accessibilityRole="header" style={styles.lead}>
            測試場入口
          </Text>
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
        </CutPanel>
      </Screen>
    );
  }
  const signIn = (provider: Provider) => run(provider, () => signInWithProvider(provider));
  const providers = linkProviders(Platform.OS, buttons);
  if (byEmail)
    return (
      <Screen edges={['top', 'bottom']} backdrop={<WelcomeBackdrop below={below} />}>
        <StageMark />
        <View style={styles.stageGap} />
        <View style={styles.actions} onLayout={(e) => setBelow(Math.round(e.nativeEvent.layout.height))}>
          <EmailCodeForm
            purpose="signIn"
            // the signed-in session opens the lobby by itself
            onDone={() => undefined}
            onExists={() => {
              setErr('這個 Email 已經綁在另一個考考你帳號上。');
              setByEmail(false);
            }}
            onBack={() => setByEmail(false)}
          />
          <LegalLine />
        </View>
      </Screen>
    );
  return (
    <Screen edges={['top', 'bottom']} backdrop={<WelcomeBackdrop below={below} />}>
      <StageMark />
      <View style={styles.stageGap} />
      <View style={styles.actions} onLayout={(e) => setBelow(Math.round(e.nativeEvent.layout.height))}>
        {err ? <Banner kind="error" text={err} /> : deleted.note ? <Banner {...deleted.note} /> : null}
        <TrialEntry />
        {providers.length || buttons.email ? <Text style={styles.lead}>登入，換手機也能接著玩</Text> : null}
        {providers.map((p) =>
          p === 'apple' && nativeApple ? (
            // Apple's own button (Human Interface Guidelines); the native sheet asks for Face ID or the passcode
            <AppleAuthentication.AppleAuthenticationButton
              key={p}
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
              buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
              cornerRadius={PROVIDER_BUTTON.radius}
              style={[styles.appleButton, busy !== null && { opacity: 0.5 }]}
              onPress={signIn(p)}
            />
          ) : (
            <ProviderButton
              key={p}
              provider={p}
              label={SIGN_IN_LABEL[p]}
              onPress={signIn(p)}
              disabled={busy !== null}
              busy={busy === p}
            />
          ),
        )}
        {buttons.email ? (
          <ProviderButton
            provider="email"
            label="使用 Email 登入"
            onPress={() => {
              setErr(null);
              deleted.setNote(null);
              setByEmail(true);
            }}
            disabled={busy !== null}
          />
        ) : null}
        {buttons.guest && (providers.length || buttons.email) ? (
          <View style={styles.or} accessible={false}>
            <View style={styles.rule} />
            <Text style={styles.orText}>或</Text>
            <View style={styles.rule} />
          </View>
        ) : null}
        {buttons.guest ? (
          <Button
            label="馬上開玩"
            hero
            accessibilityHint="用訪客身分開始，之後可以再綁定帳號"
            onPress={run('guest', signInAsGuest)}
            disabled={busy !== null}
            busy={busy === 'guest'}
          />
        ) : null}
        <LegalLine />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  art: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden' },
  // the corgi's part of the stage: takes what is left and never closes up on a short phone
  stageGap: { flexGrow: 1, minHeight: 190 },
  actions: { gap: 10 },
  lead: { fontSize: font.lead, color: ink.ink, fontFamily: DISPLAY_FONT, textAlign: 'center', marginBottom: 2 },
  appleButton: { height: PROVIDER_BUTTON.height, alignSelf: 'stretch' },
  or: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 },
  legal: { color: ink.soft, fontSize: 13, lineHeight: 22, fontFamily: DISPLAY_FONT, textAlign: 'center' },
  legalLink: { color: ink.ink, textDecorationLine: 'underline' },
  orText: { color: ink.soft, fontSize: font.body, fontFamily: DISPLAY_FONT },
  rule: { flex: 1, height: 1, backgroundColor: ink.seam },
  devBox: { gap: space.md, padding: space.lg, borderTopColor: 'rgba(229, 196, 131, 0.5)' },
  input: {
    fontFamily: DISPLAY_FONT,
    borderBottomWidth: 4,
    borderBottomColor: '#4A78EC',
    backgroundColor: '#0B1B5E',
    color: '#FFFFFF',
    borderRadius: radius.md,
    padding: space.md,
    fontSize: font.body,
    minHeight: 48,
  },
});
