/**
 * The phone's side of push notifications (ADR 0049): the system permission, this phone's address and the API calls.
 * Everything is best effort. A phone without Google services, a build without push credentials and the web preview all
 * end in a quiet "no".
 */
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { api } from './api';
import * as SecureStore from 'expo-secure-store';
import { useSession } from '../state/session';

export type PushPermission = 'granted' | 'denied' | 'undetermined';
const supported = Platform.OS === 'ios' || Platform.OS === 'android';
/** This build can receive notifications: its phone system's credentials were set up when it was made (app.config.js). */
export const pushBuilt =
  supported && !!(Constants.expoConfig?.extra?.push as Record<string, boolean> | undefined)?.[Platform.OS];

// an open app shows its own card for an invitation, and the rest is on the front page anyway
if (supported)
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });

const stateOf = (p: Notifications.NotificationPermissionsStatus): PushPermission =>
  p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';

export async function readPushPermission(): Promise<PushPermission | null> {
  if (!supported) return null;
  return Notifications.getPermissionsAsync()
    .then(stateOf)
    .catch(() => null);
}

export async function askPushPermission(): Promise<PushPermission | null> {
  if (!supported) return null;
  try {
    await channel();
    return stateOf(await Notifications.requestPermissionsAsync());
  } catch {
    return null;
  }
}

export const openPushSettings = () => Linking.openSettings().catch(() => undefined);

/** Android shows its system prompt only once a channel exists. */
async function channel() {
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync('default', {
      name: '遊戲通知',
      importance: Notifications.AndroidImportance.HIGH,
    });
}

// Persist the owner together with the device address so a cold start can still unlink it.
const bindingKey = 'quizman.push.binding';
type Binding = { owner: string; token: string };
const owner = () => useSession.getState().me?.userId;
let generation = 0;
let pending: AbortController | undefined;
let writes: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>) => {
  const result = writes.then(fn);
  writes = result.catch(() => undefined);
  return result;
};
async function stored(): Promise<Binding | null> {
  const value = await SecureStore.getItemAsync(bindingKey);
  if (!value) return null;
  const row = JSON.parse(value);
  return typeof row?.owner === 'string' && typeof row.token === 'string' ? row : null;
}
async function unlink(row: Binding) {
  if (owner() !== row.owner) return false;
  await api('/v1/me/push/device/remove', { method: 'POST', body: { token: row.token }, replaySafe: true });
  await SecureStore.deleteItemAsync(bindingKey);
  return true;
}
export function resetDeviceSession() {
  generation++;
  pending?.abort();
}
export async function reportDevice(): Promise<boolean> {
  const user = owner(),
    epoch = generation;
  const valid = () => user === owner() && generation === epoch;
  if (!pushBuilt || !user) return false;
  try {
    const permission = await readPushPermission();
    if (!valid()) return false;
    if (permission !== 'granted') {
      if (permission === 'denied') await removeDevice();
      return false;
    }
    await channel();
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    if (!valid()) return false;
    return await serial(async () => {
      const previous = await stored();
      if (!valid()) return false;
      if (previous?.owner === user && previous.token !== token) await unlink(previous);
      if (!valid()) return false;
      // Save before sending: a lost response must not leave an unremovable registration.
      await SecureStore.setItemAsync(bindingKey, JSON.stringify({ owner: user, token }));
      if (!valid()) return false;
      pending = new AbortController();
      try {
        await api('/v1/me/push/device', {
          method: 'PUT',
          body: { token, platform: Platform.OS },
          replaySafe: true,
          signal: pending.signal,
        });
      } finally {
        pending = undefined;
      }
      return valid();
    });
  } catch {
    return false;
  }
}

export async function removeDevice(): Promise<void> {
  resetDeviceSession();
  const user = owner();
  if (!user || !supported) return;
  const work = serial(async () => {
    const row = await stored();
    if (row?.owner === user) await unlink(row);
  }).catch(() => undefined);
  // Leave the binding in secure storage on a failed request. The next registration reassigns it atomically.
  await Promise.race([work, new Promise<void>((done) => setTimeout(done, 3500))]);
}

export const reportOpened = (sendId: string) =>
  api('/v1/me/push/opened', { method: 'POST', body: { sendId }, replaySafe: true }).catch(() => undefined);

/** Every notification the player taps, including the one that started the app. */
export function onPushTapped(tapped: (id: string, data: Record<string, unknown>) => void): () => void {
  if (!supported) return () => undefined;
  const take = (r: Notifications.NotificationResponse | null) => {
    if (!r) return;
    tapped(r.notification.request.identifier, (r.notification.request.content.data ?? {}) as Record<string, unknown>);
    try {
      Notifications.clearLastNotificationResponse();
    } catch {
      /* Not supported by every build. */
    }
  };
  try {
    take(Notifications.getLastNotificationResponse());
  } catch {
    /* nothing was tapped */
  }
  const sub = Notifications.addNotificationResponseReceivedListener(take);
  return () => sub.remove();
}

/** The permission as it is now; the player may change it in the system settings while the app waits. */
export function usePushPermission() {
  const [state, setState] = useState<PushPermission | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => void readPushPermission().then((p) => live && setState(p));
    read();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') read();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  const ask = useCallback(async () => {
    const next = await askPushPermission();
    setState(next);
    if (next === 'granted') void reportDevice();
    return next;
  }, []);
  return { state, ask };
}
