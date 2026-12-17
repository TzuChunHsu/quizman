/**
 * Test-only Worker for test/workerd/apple-vectors.mjs (ADR 0030): runs the Apple verifier inside workerd with the
 * test PKI it is sent, and returns each outcome. Never deployed; it is not referenced by any wrangler.toml.
 */
import {
  appleSelfTest,
  createAppleVerifierWithRoots,
  type AppleVerifierConfig,
} from '../../src/services/apple/verifier';

interface Body {
  bundleId: string;
  rootDer: string;
  foreignRootDer: string;
  vectors: Record<string, [string, string]>;
  /** a chain whose OCSP responder cannot be reached, verified with online checks */
  ocsp: { rootDer: string; jws: string };
}

const der = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export default {
  async fetch(req: Request): Promise<Response> {
    const b = (await req.json()) as Body;
    const cfg: AppleVerifierConfig = { bundleId: b.bundleId, environment: 'Sandbox', onlineChecks: false };
    const show = (r: { ok: true } | { ok: false; kind: string; status: string }) =>
      r.ok ? 'OK' : `${r.kind}:${r.status}`;
    const trusted = await createAppleVerifierWithRoots([der(b.rootDer)], cfg);
    const outcomes: Record<string, string> = {};
    for (const [name, [jws]] of Object.entries(b.vectors)) outcomes[name] = show(await trusted.verifyTransaction(jws));
    const foreign = await createAppleVerifierWithRoots([der(b.foreignRootDer)], cfg);
    outcomes.foreignRoot = show(await foreign.verifyTransaction(b.vectors.genuine![0]));
    const online = await createAppleVerifierWithRoots([der(b.ocsp.rootDer)], { ...cfg, onlineChecks: true });
    outcomes.ocspUnreachable = show(await online.verifyTransaction(b.ocsp.jws));
    const selfTest = await appleSelfTest({ online: false });
    return Response.json({ outcomes, selfTest });
  },
};
