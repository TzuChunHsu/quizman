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
import { SpeechBubble } from '../src/components/campus';
import { Banner, Button, Screen } from '../src/components/ui';
import { errorText } from '../src/lib/api';
import { friendCodeInput, normalizeFriendCode } from '../src/lib/social.logic';
import { useDisplay } from '../src/state/display';
import { usePendingFriendCode } from '../src/state/match';
import { APP_CONFIG } from '../src/lib/config';
import { signInAsGuest, signInToLocalDevelopment, signInWithProvider } from '../src/lib/supabase';
import { nativeAppleAvailable } from '../src/lib/apple-auth';
import { DISPLAY_FONT, font, useScheme, usePalette, makeThemedStyles, radius, space } from '../src/theme';

const mascot = require('../assets/feedback/onboarding_corgi_buzzer.webp');

function Lockup() {
  const scheme = useScheme();
  const styles = useStyles();
  return (
    <View style={styles.lockup}>
      <SpeechBubble text="讓我考考你！" size={font.hero + 4} />
      <View style={styles.mascotWrap}>
        <Image source={mascot} style={styles.mascot} accessibilityLabel="QuizMan 的柯基主持人" />
      </View>
      <Image
        source={
          scheme === 'dark'
            ? require('../assets/p0/quizman-wordmark-light.webp')
            : require('../assets/p0/quizman-wordmark.webp')
        }
        accessibilityLabel="QuizMan 考考你"
        style={{ width: 180, height: 54 }}
        contentFit="contain"
      />
      <Text style={styles.tagline}>懂得多，不如答得快。</Text>
    </View>
  );
}

function ReferralField() {
  const palette = usePalette();
  const styles = useStyles();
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
        placeholderTextColor={palette.inkSoft}
        accessibilityLabel="推薦邀請碼，選填"
        accessibilityHint="登入後會先顯示邀請人，確認後才會綁定"
        style={styles.input}
      />
    </View>
  );
}

export default function Welcome() {
  const palette = usePalette();
  const styles = useStyles();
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
      <Screen edges={['top', 'bottom']}>
        <Lockup />
        <TrialEntry />
        <View style={styles.devBox}>
          <Text style={styles.devLabel}>本機開發帳號</Text>
          {err && <Banner kind="error" text={err} />}
          <TextInput
            accessibilityLabel="電子郵件"
            placeholder="電子郵件"
            placeholderTextColor={palette.inkSoft}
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
            placeholderTextColor={palette.inkSoft}
            autoComplete="current-password"
            secureTextEntry
            onChangeText={setPassword}
            value={password}
            style={styles.input}
          />
          <Button
            label="登入"
            disabled={!email.trim() || !password || busy !== null}
            busy={busy === 'local'}
            onPress={run('local', () => signInToLocalDevelopment(email.trim(), password))}
          />
        </View>
      </Screen>
    );
  }
  return (
    <Screen
      edges={['top', 'bottom']}
      footer={
        <>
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
              buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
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
        </>
      }
    >
      <Lockup />
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    lockup: { alignItems: 'center', paddingTop: space.xxl, gap: space.xs },
    appleButton: { height: 48, width: '100%' },
    wordmark: { fontFamily: DISPLAY_FONT, color: palette.navy, fontSize: font.display, letterSpacing: 2 },
    mascotWrap: {
      width: 152,
      height: 152,
      borderRadius: 76,
      backgroundColor: palette.corgiSoft,
      borderWidth: 4,
      borderColor: palette.navy,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: -6,
      marginBottom: space.md,
      overflow: 'hidden',
    },
    mascot: { width: 144, height: 144, borderRadius: 72 },
    tagline: { color: palette.inkSoft, fontSize: font.lead, marginTop: space.xs },
    providers: { flexDirection: 'row', gap: space.sm },
    fine: { color: palette.inkSoft, fontSize: font.small, lineHeight: 19, textAlign: 'center' },
    devBox: {
      marginTop: space.xl,
      gap: space.sm,
      padding: space.lg,
      borderRadius: radius.tile,
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: palette.line,
    },
    devLabel: { color: palette.inkSoft, fontSize: font.small, fontWeight: '700' },
    referral: { gap: space.xs },
    referralLabel: { color: palette.inkSoft, fontSize: font.small, fontWeight: '700' },
    input: {
      borderColor: palette.line,
      backgroundColor: palette.plaster,
      color: palette.ink,
      borderWidth: 1.5,
      borderRadius: radius.md,
      padding: space.md,
      fontSize: font.body,
      minHeight: 48,
    },
  }),
);
