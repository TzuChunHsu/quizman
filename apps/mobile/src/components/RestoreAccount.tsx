/**
 * Signed in to an account the player deleted less than 14 days ago (ADR 0050): take the deletion back, or sign out again.
 * Nothing else works for this account, so the question stays until it is answered.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../lib/api';
import { deletedAccount, deletedAccountText, RESTORE_ACCOUNT, type DeletedAccount } from '../lib/deleted-account.logic';
import { bootstrapProfile } from '../lib/profile-query';
import { supabase } from '../lib/supabase';
import type { Me } from '../lib/types';
import { useDeletedAccount } from '../state/deleted-account';
import { useSession } from '../state/session';
import { Dialog } from './game';
import { Banner, Body, Button } from './ui';

export function RestoreAccount() {
  const client = useQueryClient();
  const { offer, setOffer, setNote } = useDeletedAccount();
  const setMe = useSession((x) => x.setMe);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const leave = (a: DeletedAccount, kind: 'info' | 'error') => {
    setNote({ kind, text: deletedAccountText(a) });
    setOffer(null);
    setErr(null);
    void supabase.auth.signOut({ scope: 'local' });
  };
  const restore = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/me/restore', { method: 'POST', body: { confirm: 'RESTORE' } });
      setMe(await bootstrapProfile(client, (signal) => api<Me>('/v1/me', { signal }), true));
      setOffer(null);
      // what the pages asked while the account was off was refused
      void client.resetQueries({ predicate: (q) => q.queryKey[0] !== 'public-config' && q.queryKey[0] !== 'me' });
    } catch (e) {
      const gone = deletedAccount(e);
      if (gone && !gone.restorable) leave(gone, 'error');
      else setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog visible={offer !== null} title={RESTORE_ACCOUNT.title}>
      {offer ? (
        <>
          <Body>{RESTORE_ACCOUNT.body(offer)}</Body>
          <Body>{RESTORE_ACCOUNT.gain}</Body>
          {err ? <Banner kind="error" text={err} /> : null}
          <Button label={RESTORE_ACCOUNT.yes} busy={busy} onPress={() => void restore()} />
          <Button label={RESTORE_ACCOUNT.no} kind="quiet" disabled={busy} onPress={() => leave(offer, 'info')} />
        </>
      ) : null}
    </Dialog>
  );
}
