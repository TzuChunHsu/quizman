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

const GENERATED_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const GENERATED_PAYLOAD_LENGTH = 16;

// x and x+1 are invertible modulo x^5 + x^2 + 1.
function advanceCheckState(state: number): number {
  return ((state << 1) ^ (state & 16 ? 0x25 : 0)) & 31;
}

function generatedCheckSymbol(payload: string): string | null {
  let state = 0;
  for (const symbol of payload) {
    const value = GENERATED_ALPHABET.indexOf(symbol);
    if (value < 0) return null;
    state = advanceCheckState(state) ^ value;
  }
  // Advance once more so swapping the last payload symbol with the check symbol also fails.
  return GENERATED_ALPHABET[advanceCheckState(state)]!;
}

/** For an authorized single-use issuance flow only; persist the keyed digest, never this raw value. */
export function generateRedemptionCode(): string {
  // 32 symbols divide 256 evenly: masking unbiased Web Crypto bytes gives 80 random bits.
  let payload = '';
  for (const byte of crypto.getRandomValues(new Uint8Array(GENERATED_PAYLOAD_LENGTH))) {
    payload += GENERATED_ALPHABET[byte & 31]!;
  }
  return payload + generatedCheckSymbol(payload)!;
}

/** Typo detection for generated codes only. This is not a campaign, eligibility or authorization check. */
export function isGeneratedRedemptionCode(input: string): boolean {
  const code = normalizeRedemptionCode(input);
  if (code?.length !== GENERATED_PAYLOAD_LENGTH + 1) return false;
  return generatedCheckSymbol(code.slice(0, GENERATED_PAYLOAD_LENGTH)) === code[GENERATED_PAYLOAD_LENGTH];
}
