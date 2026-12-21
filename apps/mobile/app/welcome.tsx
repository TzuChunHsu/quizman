/**
 * Welcome (first launch): the brand lockup and three ways in. Guests play right away (Owner decision 2026-12-11);
 * linking Google, Facebook or Apple keeps progress across phones and is required before buying.
 *
 * While flags.referrals is on, an optional 推薦邀請碼 field is shown (ADR 0033). Nothing is bound here: the code is kept
 * in memory and, after sign-in, the friend code screen asks the server who the inviter is and waits for a confirmation.
 */
import { TrialEntry } from '../src/components/TrialEntry';
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { StageMark } from '../src/components/StageMark';
import { Banner, Button, Screen } from '../src/components/ui';
import { errorText } from '../src/lib/api';
import { friendCodeInput, normalizeFriendCode } from '../src/lib/social.logic';
import { useDisplay } from '../src/state/display';
import { usePendingFriendCode } from '../src/state/match';
import { APP_CONFIG } from '../src/lib/config';
import { signInAsGuest, signInToLocalDevelopment, signInWithProvider } from '../src/lib/supabase';
import { nativeAppleAvailable } from '../src/lib/apple-auth';
import { DISPLAY_FONT, font, radius, space } from '../src/theme';
import { stageChrome as ink } from '../src/lib/stage-chrome';
import { Icon } from '../src/components/icons';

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
    <View style={styles.entryHeading}>
      <View style={styles.ticketMark}>
        <Icon name="play" size={20} color={ink.gold} />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text accessibilityRole="header" style={styles.entryTitle}>
          {local ? '測試場入口' : '上場方式'}
        </Text>
        <Text style={styles.fine}>{local ? '輸入測試帳號即可進入。' : '直接開玩，或登入保留跨裝置進度。'}</Text>
      </View>
    </View>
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
      <View style={styles.liveLine}>
        <View style={styles.liveDot} />
        <Text style={styles.liveText}>今晚，主場等你</Text>
      </View>
      <StageMark />
      <View style={styles.heroGap} />
      <Text style={styles.tagline}>燈亮了，換你上場。</Text>
    </View>
  );
}

function ReferralField() {
  const pending = usePendingFriendCode((x) => x.p);
  const [text, setText] = useState(friendCodeInput(pending?.code ?? ''));
  return (
    <View style={styles.referral}>
      <Text style={styles.referralLabel}>推薦邀請碼（選填）</Text>
      <TextInput
        value={text}
        onChangeText={(t) => {
          const v = friendCodeInput(t);
          setText(v);
          const code = normalizeFriendCode(v);
          usePendingFriendCode.getState().set(code ? { code, referral: true, at: Date.now() } : null);
        }}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        maxLength={9}
        placeholder="朋友的好友碼，例如 ABCD-2345"
        placeholderTextColor={ink.soft}
        accessibilityLabel="推薦邀請碼，選填"
        accessibilityHint="登入後會先顯示邀請人，確認後才會綁定"
        style={styles.input}
      />
    </View>
  );
}

export default function Welcome() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const referrals = useDisplay((x) => x.display.referralsEnabled);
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
            icon="play"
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
        <EntryHeading />
        {err && <Banner kind="error" text={err} />}
        <TrialEntry />
        {referrals ? <ReferralField /> : null}
        {buttons.guest && (
          <Button
            label="馬上開玩"
            icon="play"
            onPress={run('guest', signInAsGuest)}
            disabled={busy !== null}
            busy={busy === 'guest'}
          />
        )}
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
              label="Apple"
              onPress={run('apple', () => signInWithProvider('apple'))}
              disabled={busy !== null}
              busy={busy === 'apple'}
              style={{ flex: 1 }}
            />
          )}
          {buttons.google && (
            <Button
              kind="secondary"
              compact
              label="Google"
              onPress={run('google', () => signInWithProvider('google'))}
              disabled={busy !== null}
              busy={busy === 'google'}
              style={{ flex: 1 }}
            />
          )}
          {buttons.facebook && (
            <Button
              kind="secondary"
              compact
              label="Facebook"
              onPress={run('facebook', () => signInWithProvider('facebook'))}
              disabled={busy !== null}
              busy={busy === 'facebook'}
              style={{ flex: 1 }}
            />
          )}
        </View>
        <Text style={styles.fine}>
          用帳號登入，換手機也能接著玩，也才能儲值。先開玩的話，之後在「設定」綁定，進度會保留。
        </Text>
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
    aspectRatio: 4 / 5,
    padding: 16,
    alignItems: 'center',
    paddingTop: space.lg,
    gap: space.xs,
  },
  appleButton: { height: 48, width: '100%' },
  heroGap: { flex: 1 },
  heroScrim: { backgroundColor: 'rgba(12, 20, 34, 0.2)' },
  liveLine: {
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    backgroundColor: ink.panelInset,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: ink.flame },
  liveText: { color: ink.gold, fontWeight: '800', fontSize: font.caption },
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
  entryHeading: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  ticketMark: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.panelInset,
    borderRadius: 10,
  },
  entryTitle: { fontSize: font.lead, color: ink.ink, fontFamily: DISPLAY_FONT },
  providers: { flexDirection: 'row', gap: space.sm },
  fine: { color: ink.soft, fontSize: font.small, lineHeight: 19 },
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
  referral: { gap: space.xs },
  referralLabel: { color: ink.soft, fontSize: font.small, fontWeight: '700' },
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
