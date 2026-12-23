/**
 * Delivers paid purchases the app has not finished yet, whenever a linked player opens or returns to the app. Google
 * refunds a purchase nobody delivered within three days, so this cannot wait for the player to open the store page.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { recoverStorePurchases } from '../lib/native-iap';
import { STORE_QUERY_KEYS } from '../lib/store.logic';
import { useSession } from '../state/session';

export function StoreRecovery() {
  const userId = useSession((s) => (s.me && !s.me.isGuest ? s.me.userId : null));
  const qc = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    const run = () =>
      void recoverStorePurchases()
        .then((r) => {
          if (r && r.granted + r.refunded > 0)
            for (const key of STORE_QUERY_KEYS) void qc.invalidateQueries({ queryKey: [key] });
        })
        .catch(() => undefined);
    run();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => sub.remove();
  }, [userId, qc]);
  return null;
}
