/**
 * Email sign-in and binding with an email code (ADR 0051), in place of the buttons that opened it: the address, then
 * the code. The wait before another mail runs across both steps, because the server counts it per player.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  EMAIL_CODE_LENGTH,
  completeCode,
  EMAIL_FORM,
  emailErrorText,
  isEmailShaped,
  normalizeCode,
  normalizeEmail,
  RESEND_SECONDS,
  waitSeconds,
} from '../lib/email-auth.logic';
import type { EmailTicket } from '../lib/email-auth';
import { confirmEmailCode, requestEmailCode, type EmailPurpose } from '../lib/supabase';
import { DISPLAY_FONT, font, radius, space } from '../theme';
import { Banner, Body, Button, Display } from './ui';

export function EmailCodeForm({
  purpose,
  address,
  onDone,
  onExists,
  onBack,
}: {
  purpose: EmailPurpose;
  /** a switch goes to the address that was just found taken, so it is shown and not asked for */
  address?: string;
  onDone: () => void;
  /** the address belongs to another QuizMan account */
  onExists: (email: string) => void;
  onBack: () => void;
}) {
  const [email, setEmail] = useState(address ?? '');
  const [ticket, setTicket] = useState<EmailTicket | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'check' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const inFlight = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // the clock, not a tick count: timers stop while the player reads the mail in another app
  const until = useRef(0);
  const startWait = useCallback((seconds: number) => {
    until.current = Date.now() + seconds * 1000;
    setWait(seconds);
  }, []);
  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setWait(Math.max(0, Math.ceil((until.current - Date.now()) / 1000))), 500);
    return () => clearInterval(timer);
  }, [waiting]);

  const run = async (step: 'send' | 'check', fn: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(step);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      if (!live.current) return;
      const seconds = waitSeconds(e);
      if (seconds) startWait(seconds);
      else setErr(emailErrorText(e));
      if (step === 'check') setCode('');
    } finally {
      inFlight.current = false;
      if (live.current) setBusy(null);
    }
  };

  const target = normalizeEmail(email);
  const canSend = isEmailShaped(target) && !waiting && busy === null;
  const send = () => {
    if (!canSend) return;
    void run('send', async () => {
      const r = await requestEmailCode(purpose, target);
      if (!live.current) return;
      if (r.kind === 'exists') return onExists(target);
      startWait(RESEND_SECONDS);
      setCode('');
      setTicket(r.ticket);
    });
  };
  const check = (value: string) => {
    if (!ticket || !completeCode(value)) return;
    void run('check', async () => {
      await confirmEmailCode(purpose, ticket, value);
      onDone();
    });
  };

  if (!ticket)
    return (
      <View style={s.form}>
        <Display size={font.title} header style={s.center}>
          {EMAIL_FORM[purpose]}
        </Display>
        {err ? <Banner kind="error" text={err} /> : null}
        {address ? (
          <Body style={s.center}>{address}</Body>
        ) : (
          <TextInput
            value={email}
            onChangeText={(t) => {
              setEmail(t);
              setErr(null);
            }}
            placeholder={EMAIL_FORM.placeholder}
            placeholderTextColor="#8FA6E8"
            accessibilityLabel={EMAIL_FORM.placeholder}
            keyboardType="email-address"
            textContentType="emailAddress"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            editable={busy === null}
            returnKeyType="send"
            onSubmitEditing={send}
            style={[s.input, s.email]}
          />
        )}
        <Button
          label={waiting ? EMAIL_FORM.sendIn(wait) : EMAIL_FORM.send}
          disabled={!canSend}
          busy={busy === 'send'}
          onPress={send}
        />
        <Button label={EMAIL_FORM.back} kind="quiet" disabled={busy !== null} onPress={onBack} />
      </View>
    );

  return (
    <View style={s.form}>
      <Display size={font.title} header style={s.center}>
        {EMAIL_FORM.codeTitle}
      </Display>
      <Body style={s.center}>{EMAIL_FORM.sentTo(ticket.email)}</Body>
      {err ? <Banner kind="error" text={err} /> : null}
      <TextInput
        value={code}
        onChangeText={(t) => {
          const next = normalizeCode(t);
          setCode(next);
          if (next) setErr(null);
          if (next !== code && next.length === EMAIL_CODE_LENGTH) check(next);
        }}
        accessibilityLabel={EMAIL_FORM.codeLabel}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        autoFocus
        editable={busy !== 'check'}
        style={[s.input, s.code]}
      />
      <Button
        label={EMAIL_FORM.confirm}
        disabled={!completeCode(code) || busy !== null}
        busy={busy === 'check'}
        onPress={() => check(code)}
      />
      {waiting ? null : <Text style={s.hint}>{EMAIL_FORM.spam}</Text>}
      <View style={s.row}>
        <Button
          label={waiting ? EMAIL_FORM.sendIn(wait) : EMAIL_FORM.resend}
          kind="quiet"
          disabled={!canSend}
          busy={busy === 'send'}
          onPress={send}
        />
        {address ? (
          <Button label={EMAIL_FORM.back} kind="quiet" disabled={busy !== null} onPress={onBack} />
        ) : (
          <Button
            label={EMAIL_FORM.otherEmail}
            kind="quiet"
            disabled={busy !== null}
            onPress={() => {
              setTicket(null);
              setErr(null);
            }}
          />
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  form: { gap: space.md, alignSelf: 'stretch' },
  center: { textAlign: 'center' },
  input: {
    minHeight: 58,
    borderRadius: radius.md,
    borderBottomWidth: 4,
    borderBottomColor: '#4A78EC',
    backgroundColor: '#0B1B5E',
    paddingHorizontal: space.md,
    color: '#FFFFFF',
    textAlign: 'center',
  },
  email: { fontSize: font.lead },
  code: { fontFamily: DISPLAY_FONT, fontSize: font.title, letterSpacing: 4, minHeight: 70 },
  hint: { fontFamily: DISPLAY_FONT, fontSize: font.small, color: '#CEDAFF', textAlign: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm },
});
