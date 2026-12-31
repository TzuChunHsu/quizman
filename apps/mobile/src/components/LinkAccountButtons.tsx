import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { errorText } from '../lib/api';
import { EXISTING_ACCOUNT, type Provider, type SignInMethod } from '../lib/account-link.logic';
import { linkProviders } from '../lib/link-reminder.logic';
import { linkProvider, switchToExistingAccount } from '../lib/supabase';
import { useDisplay } from '../state/display';
import { space } from '../theme';
import { EmailCodeForm } from './EmailCodeForm';
import { ProviderButton } from './ProviderButton';
import { Banner, Body, Button, Title } from './ui';

const LABEL = {
  apple: '綁定 Apple',
  google: '綁定 Google 至考考你',
  facebook: '綁定 Facebook',
  email: '綁定 Email',
} as const;

/** What is already taken: a provider account, or an email address. */
type Taken = { method: Provider } | { method: 'email'; email: string };
type Step =
  | { at: 'buttons' }
  | { at: 'email' }
  | { at: 'exists' | 'confirm'; taken: Taken }
  | { at: 'emailSwitch'; email: string };

/**
 * Links the guest's account to a provider (supabase.linkIdentity) or an email address (EmailCodeForm) on the same user
 * id, so progress is kept. If the provider account or the address already belongs to another QuizMan account (guest rule 4, 2026-12-11), nothing is merged:
 * the player chooses to stay on the guest progress or, after a second confirmation, switch to the existing account.
 */
export function LinkAccountButtons({ onLinked }: { onLinked?: () => void }) {
  const qc = useQueryClient();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ at: 'buttons' });
  const buttons = useDisplay((x) => x.display.auth.providers);

  const link = async (p: Provider) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(p);
    setErr(null);
    try {
      const r = await linkProvider(p);
      if (r === 'linked') {
        await qc.invalidateQueries();
        onLinked?.();
      } else if (r === 'identity_exists') setStep({ at: 'exists', taken: { method: p } });
    } catch (e) {
      setErr(errorText(e));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const switched = () => {
    qc.clear(); // the other account's wallet, mail and records, not the guest's cached ones
    setStep({ at: 'buttons' });
    onLinked?.();
  };

  const doSwitch = async (taken: Taken) => {
    if (taken.method === 'email') return setStep({ at: 'emailSwitch', email: taken.email });
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy('switch');
    setErr(null);
    try {
      if (await switchToExistingAccount(taken.method)) switched();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  if (step.at === 'email')
    return (
      <EmailCodeForm
        purpose="link"
        onDone={() => {
          void qc.invalidateQueries();
          onLinked?.();
        }}
        onExists={(email) => setStep({ at: 'exists', taken: { method: 'email', email } })}
        onBack={() => setStep({ at: 'buttons' })}
      />
    );

  if (step.at === 'emailSwitch')
    return (
      <EmailCodeForm
        purpose="switch"
        address={step.email}
        onDone={switched}
        onExists={() => undefined}
        onBack={() => setStep({ at: 'buttons' })}
      />
    );

  if (step.at === 'exists')
    return (
      <View style={{ gap: space.sm }}>
        {err && <Banner kind="error" text={err} />}
        <Title>{EXISTING_ACCOUNT.title(step.taken.method)}</Title>
        <Body>{EXISTING_ACCOUNT.body}</Body>
        <Button label={EXISTING_ACCOUNT.stay} onPress={() => setStep({ at: 'buttons' })} />
        <Button
          label={EXISTING_ACCOUNT.switchTo(step.taken.method)}
          kind="secondary"
          onPress={() => setStep({ at: 'confirm', taken: step.taken })}
        />
      </View>
    );

  if (step.at === 'confirm')
    return (
      <View style={{ gap: space.sm }}>
        {err && <Banner kind="error" text={err} />}
        <Title>{EXISTING_ACCOUNT.confirmTitle}</Title>
        <Body>{EXISTING_ACCOUNT.confirmBody}</Body>
        <Button
          label={EXISTING_ACCOUNT.confirm}
          kind="secondary"
          disabled={busy !== null}
          busy={busy === 'switch'}
          onPress={() => void doSwitch(step.taken)}
        />
        <Button
          disabled={busy !== null}
          label={EXISTING_ACCOUNT.cancel}
          kind="quiet"
          onPress={() => setStep({ at: 'buttons' })}
        />
      </View>
    );

  const methods: SignInMethod[] = [
    ...linkProviders(Platform.OS, buttons),
    ...(buttons.email ? ['email' as const] : []),
  ];
  return (
    <>
      {err && <Banner kind="error" text={err} />}
      {methods.map((m) => (
        <ProviderButton
          key={m}
          provider={m}
          label={LABEL[m]}
          disabled={busy !== null}
          busy={busy === m}
          onPress={() => {
            setErr(null);
            if (m === 'email') setStep({ at: 'email' });
            else void link(m);
          }}
        />
      ))}
    </>
  );
}
