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

let token: string | null = null;

/** Tells the server where this phone can be reached; nothing happens without the permission. */
export async function reportDevice(): Promise<boolean> {
  if ((await readPushPermission()) !== 'granted') return false;
  try {
    await channel();
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await api('/v1/me/push/device', { method: 'PUT', body: { token, platform: Platform.OS }, replaySafe: true });
    return true;
  } catch {
    return false;
  }
}

/** Before signing out, so the next player on this phone does not get this one's notifications. Never holds it up. */
export async function removeDevice(): Promise<void> {
  if (!token) return;
  const gone = token;
  token = null;
  await Promise.race([
    api('/v1/me/push/device/remove', { method: 'POST', body: { token: gone } }).catch(() => undefined),
    new Promise((done) => setTimeout(done, 1500)),
  ]);
}

export const reportOpened = (sendId: string) =>
  api('/v1/me/push/opened', { method: 'POST', body: { sendId }, replaySafe: true }).catch(() => undefined);

/** Every notification the player taps, including the one that started the app. */
export function onPushTapped(tapped: (id: string, data: Record<string, unknown>) => void): () => void {
  if (!supported) return () => undefined;
  const take = (r: Notifications.NotificationResponse | null) => {
    if (r)
      tapped(r.notification.request.identifier, (r.notification.request.content.data ?? {}) as Record<string, unknown>);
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
