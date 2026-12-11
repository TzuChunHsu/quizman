import { useState } from 'react';
import { useSession, type Settings } from '../state/session';
import { api, errorText } from './api';

/** Change one setting: apply it at once, save it to the server, and roll back if the save fails. */
export function useSettingPatch(onError: (text: string) => void) {
  const { settings, setSettings } = useSession();
  const [saving, setSaving] = useState<keyof Settings | null>(null);
  const patch = async <K extends keyof Settings>(k: K, v: Settings[K]) => {
    const before = useSession.getState().settings;
    setSettings({ ...before, [k]: v });
    setSaving(k);
    try {
      await api('/v1/me/settings', { method: 'PATCH', body: { [k]: v } });
    } catch (e) {
      setSettings({ ...useSession.getState().settings, [k]: before[k] });
      onError(errorText(e));
    } finally {
      setSaving(null);
    }
  };
  return { settings, patch, saving };
}
