export interface TestPki {
  rootDer: string;
  foreignRootDer: string;
  jws(payload: unknown, signer?: 'leaf' | 'int' | 'root'): string;
}
export function makeTestPki(opts?: { ocspUrl?: string }): TestPki;
export const TEST_BUNDLE_ID: string;
export const TEST_ACCOUNT_TOKEN: string;
export function testTransaction(overrides?: Record<string, unknown>): Record<string, unknown>;
export function transactionVectors(pki: TestPki): Record<string, [jws: string, expected: string]>;
