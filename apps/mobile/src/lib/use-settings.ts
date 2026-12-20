import { useQueryClient } from '@tanstack/react-query';
import type { Me } from './types';
import { useState } from 'react';
import { useSession, type Settings } from '../state/session';
import { api, errorText } from './api';

/** Change one setting: apply it at once, save it to the server, and roll back if the save fails. */
export function useSettingPatch(onError: (text: string) => void) {
  const qc = useQueryClient();
  const { settings, setSettings } = useSession();
  const [saving, setSaving] = useState<keyof Settings | null>(null);
  const patch = async <K extends keyof Settings>(k: K, v: Settings[K]) => {
    const user = useSession.getState().me?.userId;
    const before = useSession.getState().settings;
    setSettings({ ...before, [k]: v });
    setSaving(k);
    try {
      await api('/v1/me/settings', { method: 'PATCH', body: { [k]: v } });
      if (useSession.getState().me?.userId !== user) return;
      qc.setQueryData<Me>(['me'], (m) => (m && m.userId === user ? { ...m, settings: { ...m.settings, [k]: v } } : m));
    } catch (e) {
      if (useSession.getState().me?.userId !== user) return;
      setSettings({ ...useSession.getState().settings, [k]: before[k] });
      onError(errorText(e));
    } finally {
      setSaving(null);
    }
  };
  return { settings, patch, saving };
}
