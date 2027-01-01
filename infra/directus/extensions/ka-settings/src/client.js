// Everything the page asks the CMS for, through the signed-in Data Studio client. Publishing takes the same three steps
// as the forms under 內容發布 (draft, review, the Owner's confirmation), so every check of that path still applies.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIELDS = 'id,release_id,status,review_text,confirm_phrase,solo_preview,result_text';

export const messageOf = (e) =>
  e?.response?.data?.errors?.[0]?.message ??
  (e?.response ? '後台沒有回應，請稍後再試。' : (e?.message ?? '連線中斷。'));

export function createClient(api, wait = sleep) {
  const data = async (p) => (await p).data.data;
  const release = (id) => data(api.get(`/items/ka_releases/${id}`, { params: { fields: FIELDS } }));
  /** Asks until `done` says so; a lost connection is tried again, since the work goes on without the page. */
  async function until(id, done, { every = 3000, alive = () => true } = {}) {
    for (let lost = 0; alive(); ) {
      try {
        const r = await release(id);
        lost = 0;
        if (done(r)) return r;
      } catch (e) {
        if (++lost > 20) throw e;
      }
      await wait(every);
    }
    return null;
  }
  return {
    load: () => data(api.get('/quizman/settings')),
    save: (changes, reason) => data(api.post('/quizman/settings', { changes, reason })),
    /** A publish that was confirmed and is still running, for example after the page was reloaded. */
    running: async () =>
      (
        await data(
          api.get('/items/ka_releases', {
            params: {
              fields: 'id,date_created',
              filter: { status: { _eq: 'approved' } },
              sort: '-date_created',
              limit: 1,
            },
          }),
        )
      ).filter((r) => Date.now() - Date.parse(r.date_created) < 3_600_000)[0]?.id ?? null,
    /** The review of everything that would go out: { ok, release } with the code, or { ok: false } with the reason. */
    async review(notes, opts) {
      const draft = await data(api.post('/items/ka_releases', { status: 'draft', activate: true, notes }));
      await until(draft.id, (r) => r.release_id, { ...opts, every: 1000 });
      await api.patch(`/items/ka_releases/${draft.id}`, { status: 'in_review' });
      const r = await until(draft.id, (x) => x.status !== 'in_review' || x.confirm_phrase, opts);
      return r && { ok: r.status === 'in_review', release: r };
    },
    confirm: (id, code, otp) =>
      api.post('/items/ka_release_approvals', {
        release: id,
        confirm_phrase: code.trim().toUpperCase(),
        ...(otp ? { otp: otp.trim() } : {}),
      }),
    finished: (id, opts) => until(id, (r) => r.status === 'published' || r.status === 'failed', opts),
  };
}
