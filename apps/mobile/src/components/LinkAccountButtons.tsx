import { useState } from 'react';
import { Platform } from 'react-native';
import { errorText } from '../lib/api';
import { linkProviders } from '../lib/link-reminder.logic';
import { signInWithProvider } from '../lib/supabase';
import { Banner, Button } from './ui';

const LABEL = { apple: '綁定 Apple', google: '綁定 Google', facebook: '綁定 Facebook' } as const;

/** Links the guest's account to a provider on the same user id (supabase.linkIdentity), so progress is kept. */
export function LinkAccountButtons({ onLinked }: { onLinked?: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      {err && <Banner kind="error" text={err} />}
      {linkProviders(Platform.OS).map((p, i) => (
        <Button
          key={p}
          label={LABEL[p]}
          kind={i === 0 ? 'primary' : 'secondary'}
          busy={busy === p}
          onPress={async () => {
            setBusy(p);
            setErr(null);
            try {
              if (await signInWithProvider(p)) onLinked?.();
            } catch (e) {
              setErr(errorText(e));
            } finally {
              setBusy(null);
            }
          }}
        />
      ))}
    </>
  );
}
