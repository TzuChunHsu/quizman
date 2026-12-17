const BASE = '/quizman/moderation/candidates';
const STATUSES = ['PENDING', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED', 'MERGED', 'ARCHIVED'];
const DECISIONS = STATUSES.slice(2);

function safeError(error) {
  const status = error?.response?.status;
  if (status === 409) return new Error('This candidate changed. Refresh before reviewing again.');
  if (status === 401 || status === 403) return new Error('A signed-in, linked QuizMan Owner is required.');
  if (status === 400 || status === 404) return new Error('The request is invalid or the candidate no longer exists.');
  return new Error('Moderation is unavailable. Refresh before repeating any decision.');
}

/** Uses the Data Studio’s existing authenticated client. Never takes or persists a token or actor ID. */
export function createReviewClient(api) {
  async function post(path, body) {
    try {
      return (await api.post(path, body)).data.data;
    } catch (error) {
      throw safeError(error);
    }
  }
  return {
    async list(status) {
      const filters = STATUSES.includes(status) ? { status } : {};
      return (await post(BASE + '/list', { ...filters, limit: 50 })).candidates;
    },
    /** Reviewed answers and their state against the live bank, as a private hand-off for the next bank version. */
    async exportReviewed(categoryId) {
      const id = String(categoryId ?? '').trim();
      return post(BASE + '/export', id ? { categoryId: id } : {});
    },
    async review(candidate, action) {
      if (!DECISIONS.includes(action.status)) throw new Error('Select a moderation decision.');
      const canonicalAnswerId = String(action.canonicalAnswerId ?? '').trim();
      if (action.status === 'MERGED' && !canonicalAnswerId) throw new Error('A canonical answer ID is required.');
      const body = { status: action.status, expectedRevision: candidate.revision };
      if (canonicalAnswerId && action.status === 'MERGED') body.canonicalAnswerId = canonicalAnswerId;
      const reason = String(action.reviewReason ?? '').trim();
      if (reason) body.reviewReason = reason;
      return (await post(BASE + '/' + encodeURIComponent(candidate.candidateId) + '/review', body)).candidate;
    },
  };
}

/** Counts by state and the JSON file text the offline bank builder reads (tools/question-bank merge-candidates). */
export function exportSummary(data, generatedAt = new Date().toISOString()) {
  const counts = { IN_CURRENT_BANK: 0, PENDING_NEXT_VERSION: 0, CONFLICT: 0, NO_CURRENT_BANK: 0 };
  for (const row of data.candidates) counts[row.state] = (counts[row.state] ?? 0) + 1;
  const file = JSON.stringify(
    {
      format: 'quizman-cs-reviewed-candidates',
      version: 1,
      generatedAt,
      currentVersions: data.currentVersions,
      candidates: data.candidates,
    },
    null,
    2,
  );
  return { counts, file };
}
