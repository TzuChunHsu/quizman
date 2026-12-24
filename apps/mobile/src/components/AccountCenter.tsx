/**
 * Account Center (flags.accountCenter, default off; docs/AUTH_VERIFICATION.md): the sign-in methods of a signed-in
 * player. Linking keeps the same user id (link mode, never a sign-in to another account); a provider account that
 * already belongs to another QuizMan account is reported and nothing is merged. Unlinking is offered only while
 * another method remains; Supabase Auth enforces both rules again.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { errorText } from '../lib/api';
import { PROVIDER_NAME, type Provider } from '../lib/account-link.logic';
import { ACCOUNT_CENTER, addableProviders, canUnlink, maskEmail, type IdentityRow } from '../lib/auth-flow.logic';
import { linkProviders } from '../lib/link-reminder.logic';
import { linkProvider, listIdentities, unlinkProvider } from '../lib/supabase';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../theme';
import { Dialog } from './game';
import { TransientNotice, Body, Button } from './ui';

export function AccountCenter() {
  const styles = useStyles();
  const qc = useQueryClient();
  const buttons = useDisplay((x) => x.display.auth.providers);
  const [rows, setRows] = useState<IdentityRow[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<IdentityRow | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setRows(await listIdentities());
    } catch {
      setMsg({ kind: 'error', text: ACCOUNT_CENTER.loadFailed });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const guard = async (key: string, fn: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(key);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const add = (p: Provider) =>
    guard(p, async () => {
      const r = await linkProvider(p);
      if (r === 'linked') {
        setMsg({ kind: 'success', text: ACCOUNT_CENTER.linked(PROVIDER_NAME[p]) });
        await qc.invalidateQueries({ queryKey: ['me'] });
        await refresh();
      } else if (r === 'identity_exists') setMsg({ kind: 'error', text: ACCOUNT_CENTER.exists(PROVIDER_NAME[p]) });
    });

  const remove = (row: IdentityRow) =>
    guard('unlink', async () => {
      setConfirm(null);
      await unlinkProvider(row.identityId);
      setMsg({ kind: 'success', text: ACCOUNT_CENTER.unlinked(PROVIDER_NAME[row.provider]) });
      await refresh();
    });

  const linked = rows ?? [];
  const removable = canUnlink(linked);
  const addable = rows ? addableProviders(linkProviders(Platform.OS, buttons), linked) : [];

  return (
    <View style={{ gap: space.sm }}>
      <Body>{ACCOUNT_CENTER.intro}</Body>
      <TransientNotice notice={msg} />
      <Text style={styles.header}>{ACCOUNT_CENTER.linkedHeader}</Text>
      {linked.map((r) => (
        <View key={r.identityId || r.provider} style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{PROVIDER_NAME[r.provider]}</Text>
            {maskEmail(r.email) ? <Text style={styles.detail}>{maskEmail(r.email)}</Text> : null}
          </View>
          {removable ? (
            <Button
              compact
              kind="quiet"
              label={ACCOUNT_CENTER.unlink}
              disabled={busy !== null}
              onPress={() => setConfirm(r)}
            />
          ) : null}
        </View>
      ))}
      {rows && !removable && linked.length === 1 ? <Text style={styles.detail}>{ACCOUNT_CENTER.keepOne}</Text> : null}
      {addable.length > 0 && <Text style={styles.header}>{ACCOUNT_CENTER.addHeader}</Text>}
      {addable.map((p) => (
        <Button
          key={p}
          kind="secondary"
          label={ACCOUNT_CENTER.add(PROVIDER_NAME[p])}
          disabled={busy !== null}
          busy={busy === p}
          onPress={() => void add(p)}
        />
      ))}
      <Dialog
        visible={confirm !== null}
        title={confirm ? ACCOUNT_CENTER.unlinkTitle(PROVIDER_NAME[confirm.provider]) : ''}
        onClose={() => setConfirm(null)}
      >
        <Body>{ACCOUNT_CENTER.unlinkBody}</Body>
        <Button
          kind="danger"
          label={ACCOUNT_CENTER.unlinkConfirm}
          busy={busy === 'unlink'}
          disabled={busy !== null}
          onPress={() => confirm && void remove(confirm)}
        />
        <Button kind="quiet" label="取消" disabled={busy !== null} onPress={() => setConfirm(null)} />
      </Dialog>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    header: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small, marginTop: space.xs },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
    name: { fontFamily: DISPLAY_FONT, color: palette.ink, fontSize: font.body },
    detail: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small },
  }),
);
