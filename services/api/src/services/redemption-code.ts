import { hmacHex } from '@ka/shared';

/** ASCII public or generated promotional codes, independent of provider-issued offer codes. */
export function normalizeRedemptionCode(raw: string): string | null {
  if (raw.length > 64 || /[^A-Za-z0-9 -]/.test(raw)) return null;
  const code = raw.replace(/[ -]/g, '').toUpperCase();
  return /^[A-Z0-9]{8,32}$/.test(code) ? code : null;
}

/** Use a dedicated CSPRNG-generated 32-byte hex secret, never a signing or payment secret. */
export async function digestRedemptionCode(secret: string, keyVersion: number, input: string): Promise<string | null> {
  if (secret.length !== 64 || /[^a-f0-9]/.test(secret) || !Number.isSafeInteger(keyVersion) || keyVersion < 1) {
    throw new Error('Invalid redemption key configuration');
  }
  const code = normalizeRedemptionCode(input);
  return code === null ? null : hmacHex(secret, `quizman.redemption/v1:${keyVersion}:${code}`);
}
