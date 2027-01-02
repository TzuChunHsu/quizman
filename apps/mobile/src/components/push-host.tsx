/**
 * Push notifications while the app runs (ADR 0049): reports this phone once a day per player, opens what a tapped
 * notification is about, and asks for the permission once, after a finished game.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { serverClock } from '../lib/api';
import { useLiveOps } from '../lib/liveops';
import {
  askPushPermission,
  onPushTapped,
  pushBuilt,
  resetDeviceSession,
  removeDevice,
  readPushPermission,
  reportDevice,
  reportOpened,
} from '../lib/push';
import { isPlaying, pushRoute, pushSendId, shouldAskForPush } from '../lib/push.logic';
import { useSession } from '../state/session';
import { Dialog } from './game';
import { Body, Button } from './ui';

const ASKED = 'quizman:push-asked';
const DAY = 86_400_000;
/** Days change at midnight in Taipei, as everywhere in the game. */
const today = () => Math.floor((serverClock.now() + 8 * 3_600_000) / DAY);

export function PushHost() {
  const router = useRouter();
  const path = usePathname();
  const userId = useSession((s) => s.me?.userId);
  const offered = useLiveOps().data?.push === true && pushBuilt;
  const [asking, setAsking] = useState(false);
  const [tap, setTap] = useState<Record<string, unknown> | null>(null);
  const here = useRef(path);

  // the server counts "days since the app was opened" from these reports, so a resumed app reports again next day
  const reported = useRef('');
  useEffect(() => {
    reported.current = '';
    if (!userId || !offered) return;
    const report = () => {
      const key = `${userId}:${today()}`;
      if (AppState.currentState !== 'active') return;
      if (reported.current === key) {
        void readPushPermission().then((permission) => {
          if (permission === 'denied' && reported.current === key && useSession.getState().me?.userId === userId) {
            reported.current = '';
            void removeDevice();
          }
        });
        return;
      }
      reported.current = key;
      void reportDevice().then((ok) => {
        if (!ok && reported.current === key) reported.current = '';
      });
    };
    report();
    const sub = AppState.addEventListener('change', report);
    return () => {
      resetDeviceSession();
      sub.remove();
    };
  }, [offered, userId]);

  const handled = useRef(new Set<string>());
  useEffect(
    () =>
      onPushTapped((id, data) => {
        if (handled.current.has(id)) return;
        if (handled.current.size >= 64) handled.current.clear();
        handled.current.add(id);
        setTap(data);
      }),
    [],
  );
  // a notification may start the app, so its page waits until the player is signed in
  useEffect(() => {
    if (!tap || !userId) return;
    setTap(null);
    const sendId = pushSendId(tap);
    if (sendId) void reportOpened(sendId);
    const to = pushRoute(tap, Platform.OS);
    // a tap brings a running game back to the front; it never throws the player out of it
    if (!isPlaying(here.current) && to !== here.current) router.push(to as never);
  }, [router, tap, userId]);

  useEffect(() => {
    const from = here.current;
    here.current = path;
    if (!isPlaying(from) || isPlaying(path) || !offered) return;
    let live = true;
    const timer = setTimeout(async () => {
      const [permission, asked] = await Promise.all([
        readPushPermission(),
        AsyncStorage.getItem(ASKED).catch(() => '1'),
      ]);
      if (live && shouldAskForPush({ offered, permission, asked: !!asked, from, to: path })) setAsking(true);
    }, 900);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [offered, path]);

  const answer = async (yes: boolean) => {
    setAsking(false);
    void AsyncStorage.setItem(ASKED, '1').catch(() => undefined);
    if (yes && (await askPushPermission()) === 'granted') void reportDevice();
  };
  return (
    <Dialog visible={asking} title="朋友找你時，要通知你嗎？" onClose={() => void answer(false)}>
      <Body>有人邀你對戰、賽季快結束時告訴你。隨時可以在設定關掉。</Body>
      <Button label="好，通知我" onPress={() => void answer(true)} />
      <Button label="先不要" kind="quiet" onPress={() => void answer(false)} />
    </Dialog>
  );
}
