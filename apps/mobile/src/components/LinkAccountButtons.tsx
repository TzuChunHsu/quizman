import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { errorText } from '../lib/api';
import { EXISTING_ACCOUNT, type Provider } from '../lib/account-link.logic';
import { linkProviders } from '../lib/link-reminder.logic';
import { linkProvider, switchToExistingAccount } from '../lib/supabase';
import { useDisplay } from '../state/display';
import { space } from '../theme';
import { ProviderButton } from './ProviderButton';
import { Banner, Body, Button, Title } from './ui';

const LABEL = { apple: '綁定 Apple', google: '綁定 Google 至考考你', facebook: '綁定 Facebook' } as const;

type Step = { at: 'buttons' } | { at: 'exists'; provider: Provider } | { at: 'confirm'; provider: Provider };

/**
 * Links the guest's account to a provider on the same user id (supabase.linkIdentity), so progress is kept.
 * If the provider account already belongs to another QuizMan account (guest rule 4, 2026-12-11), nothing is merged:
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
      } else if (r === 'identity_exists') setStep({ at: 'exists', provider: p });
    } catch (e) {
      setErr(errorText(e));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const doSwitch = async (p: Provider) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy('switch');
    setErr(null);
    try {
      if (await switchToExistingAccount(p)) {
        qc.clear(); // the other account's wallet, mail and records, not the guest's cached ones
        setStep({ at: 'buttons' });
        onLinked?.();
      }
    } catch (e) {
      setErr(errorText(e));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  if (step.at === 'exists')
    return (
      <View style={{ gap: space.sm }}>
        {err && <Banner kind="error" text={err} />}
        <Title>{EXISTING_ACCOUNT.title(step.provider)}</Title>
        <Body>{EXISTING_ACCOUNT.body}</Body>
        <Button label={EXISTING_ACCOUNT.stay} onPress={() => setStep({ at: 'buttons' })} />
        <Button
          label={EXISTING_ACCOUNT.switchTo(step.provider)}
          kind="secondary"
          onPress={() => setStep({ at: 'confirm', provider: step.provider })}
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
          onPress={() => void doSwitch(step.provider)}
        />
        <Button
          disabled={busy !== null}
          label={EXISTING_ACCOUNT.cancel}
          kind="quiet"
          onPress={() => setStep({ at: 'buttons' })}
        />
      </View>
    );

  return (
    <>
      {err && <Banner kind="error" text={err} />}
      {linkProviders(Platform.OS, buttons).map((p) => (
        <ProviderButton
          key={p}
          provider={p}
          label={LABEL[p]}
          disabled={busy !== null}
          busy={busy === p}
          onPress={() => void link(p)}
        />
      ))}
    </>
  );
}
