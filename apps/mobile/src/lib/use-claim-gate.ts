import { useRef, useState } from 'react';

// Two native press events can arrive before React renders the disabled button.
export function useClaimGate<T>(idle: T) {
  const locked = useRef(false);
  const [busy, setBusy] = useState<T>(idle);
  function begin(value: T) {
    if (locked.current) return false;
    locked.current = true;
    setBusy(value);
    return true;
  }
  function finish() {
    locked.current = false;
    setBusy(idle);
  }
  return { busy, begin, finish };
}
