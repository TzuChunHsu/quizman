/** The native SDK has one process-wide login. Hold it through the entire native purchase, not just login. */
export function createPurchaseAccountGate(
  sdk: { configure(userId: string): void; logIn(userId: string): Promise<unknown> },
  isActive: (userId: string) => boolean,
) {
  let configured = false;
  let selected: string | undefined;
  let tail = Promise.resolve();
  return <T>(userId: string, run: (assertActive: () => void) => Promise<T>, signal?: AbortSignal): Promise<T> => {
    const result = tail.then(async () => {
      const assertActive = () => {
        if (signal?.aborted) throw new Error('購買資料讀取已取消。');
        if (!isActive(userId)) throw new Error('帳號已變更，請重新確認。');
      };
      assertActive();
      if (!configured) {
        sdk.configure(userId);
        configured = true;
        selected = userId;
      } else if (selected !== userId) {
        // A failed native login can leave its identity uncertain. Re-select before the next operation.
        selected = undefined;
        await sdk.logIn(userId);
        selected = userId;
      }
      assertActive();
      return run(assertActive);
    });
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
