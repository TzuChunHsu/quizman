// Owner-only trigger for the API's Apple verification self-test (ADR 0030 §8). The Owner creates a row with only
// `online`; the hook signs GET /internal/iap/apple-selftest, measures the wall time seen from the CMS and writes the
// API's report back. The row carries no certificate, root, URL or date: the API refuses any other query parameter.

export const SELFTEST_COLLECTION = 'ops_iap_selftests';

/** The signed path for one run. `online` is the only input and is sent as a literal true/false. */
export function selftestPath(online) {
  return `/internal/iap/apple-selftest?online=${online === true ? 'true' : 'false'}`;
}

/** What the hook writes back: a status the Owner can read at a glance, the API's report and the wall time. */
export function selftestResult(r, wallMs) {
  const wall_ms = Math.max(0, Math.round(wallMs));
  if (r.status === 429) return { api_status: 'RATE_LIMITED', api_result: r.error ?? null, wall_ms };
  if (!r.ok) return { api_status: 'ERROR', api_result: r.error ?? { status: r.status }, wall_ms };
  const rep = r.data ?? {};
  const passed =
    rep.realChain === 'OK' && rep.foreignRoot === 'REJECTED' && (rep.ocsp === 'SKIPPED' || rep.ocsp === 'OK');
  return { api_status: passed ? 'PASSED' : 'FAILED', api_result: rep, wall_ms };
}
