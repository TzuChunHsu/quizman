import { signRequest } from './manifest.js';

const API = '/internal/admin/survival/candidates';
const CMS = '/quizman/moderation/candidates';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DECISIONS = ['APPROVED', 'REJECTED', 'MERGED', 'ARCHIVED'];
const STATUSES = ['PENDING', 'NEEDS_REVIEW', ...DECISIONS];
const LIST_KEYS = ['status', 'categoryId', 'limit'];
const EXPORT_KEYS = ['categoryId'];
const BANK_STATES = ['IN_CURRENT_BANK', 'PENDING_NEXT_VERSION', 'CONFLICT', 'NO_CURRENT_BANK'];
const REVISION = /^(?:PENDING|NEEDS_REVIEW|APPROVED|REJECTED|MERGED|ARCHIVED):[0-9]{1,20}$/;
const REVIEW_KEYS = ['status', 'expectedRevision', 'reviewReason', 'canonicalAnswerId', 'sourceReference'];
const own = (data, allowed) =>
  !!data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).every((key) => allowed.includes(key));
const optionalText = (value, min, max) =>
  value === undefined || (typeof value === 'string' && value.trim().length >= min && value.length <= max);
const uuid = (value) => typeof value === 'string' && UUID.test(value);

function sanitizedCandidate(row) {
  if (
    !row ||
    !uuid(row.candidateId) ||
    !STATUSES.includes(row.status) ||
    typeof row.revision !== 'string' ||
    !REVISION.test(row.revision) ||
    !row.revision.startsWith(row.status + ':')
  )
    throw new Error('Invalid moderation response');
  const text = (value, bound) => (typeof value === 'string' ? value.slice(0, bound) : null);
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  return {
    candidateId: row.candidateId,
    categoryId: text(row.categoryId, 64),
    normalizedAnswer: text(row.normalizedAnswer, 512),
    displayAnswer: text(row.displayAnswer, 512),
    status: row.status,
    revision: row.revision,
    acceptedCount: count(row.acceptedCount),
    distinctMatchCount: count(row.distinctMatchCount),
    distinctAccountCount: count(row.distinctAccountCount),
    distinctGroupHashCount: count(row.distinctGroupHashCount),
    bankVersion: count(row.bankVersion),
    reviewReason: text(row.reviewReason, 500),
    canonicalAnswerId: text(row.canonicalAnswerId, 128),
    sourceReference: text(row.sourceReference, 500),
  };
}

function sanitizedExport(row) {
  if (
    !row ||
    !uuid(row.candidateId) ||
    !['APPROVED', 'MERGED'].includes(row.status) ||
    !BANK_STATES.includes(row.state)
  )
    throw new Error('Invalid export response');
  const text = (value, bound) => (typeof value === 'string' ? value.slice(0, bound) : null);
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  return {
    candidateId: row.candidateId,
    categoryId: text(row.categoryId, 64),
    status: row.status,
    displayAnswer: text(row.displayAnswer, 512),
    canonicalAnswerId: text(row.canonicalAnswerId, 128),
    reviewedAt: text(row.reviewedAt, 40),
    distinctMatchCount: count(row.distinctMatchCount),
    distinctAccountCount: count(row.distinctAccountCount),
    state: row.state,
    detail: text(row.detail, 200),
  };
}

function sanitizedVersions(versions) {
  const out = {};
  for (const [id, version] of Object.entries(versions ?? {}).slice(0, 200))
    if (/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) out[id] = Number.isSafeInteger(version) && version > 0 ? version : null;
  return out;
}

function error(res, status, code, message) {
  return res.status(status).json({ errors: [{ message, extensions: { code } }] });
}

/** Register after Directus authentication/schema middleware; confidential credentials never enter the browser. */
export function mountCandidateModeration(app, { readStaff, env, request = fetch, now = Date.now }) {
  async function send(req, res, operation) {
    res.set('Cache-Control', 'private, no-store');
    const user = req.accountability?.user;
    if (!uuid(user)) return error(res, 401, 'AUTH_REQUIRED', 'Sign in to Directus.');
    if (!req.is('application/json')) return error(res, 415, 'JSON_REQUIRED', 'Send JSON.');
    // Disallow cross-origin cookie requests even if the instance later relaxes CORS.
    if (req.get('Origin')) {
      try {
        if (req.get('Origin') !== new URL(env.PUBLIC_URL).origin)
          return error(res, 403, 'FORBIDDEN', 'Moderation requires the CMS origin.');
      } catch {
        return error(res, 403, 'FORBIDDEN', 'Moderation requires the CMS origin.');
      }
    }
    const input = req.body;
    let path;
    if (operation === 'list') {
      if (
        !own(input, LIST_KEYS) ||
        (input.status !== undefined && !STATUSES.includes(input.status)) ||
        !optionalText(input.categoryId, 1, 64) ||
        (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 200))
      )
        return error(res, 400, 'INVALID_INPUT', 'Invalid candidate filters.');
      path = `${API}/list`;
    } else if (operation === 'export') {
      if (!own(input, EXPORT_KEYS) || !optionalText(input.categoryId, 1, 64))
        return error(res, 400, 'INVALID_INPUT', 'Invalid export filters.');
      path = `${API}/export`;
    } else {
      if (
        !uuid(req.params.candidateId) ||
        !own(input, REVIEW_KEYS) ||
        !DECISIONS.includes(input.status) ||
        typeof input.expectedRevision !== 'string' ||
        !REVISION.test(input.expectedRevision) ||
        !optionalText(input.reviewReason, 0, 500) ||
        !optionalText(input.sourceReference, 0, 500) ||
        !optionalText(input.canonicalAnswerId, 1, 128) ||
        (input.status === 'MERGED' && input.canonicalAnswerId === undefined)
      )
        return error(res, 400, 'INVALID_INPUT', 'Invalid candidate decision.');
      path = `${API}/${req.params.candidateId}/review`;
    }

    try {
      const staff = await readStaff(user);
      if (staff?.status !== 'active' || !uuid(staff.ka_staff_id))
        return error(res, 403, 'FORBIDDEN', 'An active linked owner is required.');
      if (!env.KA_API_URL || !env.KA_PUBLISH_SIGNING_SECRET)
        return error(res, 503, 'MODERATION_UNAVAILABLE', 'Moderation is unavailable.');

      // The Game API authorizes active OWNER at this signed, scoped endpoint on every request.
      const body = JSON.stringify({ ...input, staffId: staff.ka_staff_id });
      const ts = now();
      const response = await request(`${String(env.KA_API_URL).replace(/[/]+$/, '')}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-KA-Timestamp': String(ts),
          'X-KA-Signature': signRequest(env.KA_PUBLISH_SIGNING_SECRET, 'POST', path, body, ts),
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        if (response.status === 403) return error(res, 403, 'FORBIDDEN', 'An active linked owner is required.');
        if (response.status === 404) return error(res, 404, 'NOT_FOUND', 'Candidate not found.');
        if (response.status === 400) return error(res, 400, 'INVALID_INPUT', 'Invalid moderation input.');
        if (response.status === 409) return error(res, 409, 'CONFLICT', 'Candidate changed. Refresh before retrying.');
        return error(
          res,
          503,
          'MODERATION_UNAVAILABLE',
          'Moderation is unavailable. Refresh before repeating a decision.',
        );
      }
      const { data } = await response.json();
      const result =
        operation === 'list'
          ? {
              candidates: data.candidates.slice(0, input.limit ?? 50).map(sanitizedCandidate),
            }
          : operation === 'export'
            ? {
                // Reviewer identities stay in the Game DB audit trail; the hand-off file carries none.
                candidates: data.candidates.slice(0, 1000).map(sanitizedExport),
                currentVersions: sanitizedVersions(data.currentVersions),
              }
            : { candidate: sanitizedCandidate(data.candidate) };
      return res.json({ data: result });
    } catch {
      // Do not return upstream internals, customer data or secrets. A failed acknowledgement must not be retried here.
      return error(
        res,
        503,
        'MODERATION_UNAVAILABLE',
        'Moderation is unavailable. Refresh before repeating a decision.',
      );
    }
  }
  app.post(`${CMS}/list`, (req, res) => send(req, res, 'list'));
  app.post(`${CMS}/export`, (req, res) => send(req, res, 'export'));
  app.post(`${CMS}/:candidateId/review`, (req, res) => send(req, res, 'review'));
}
