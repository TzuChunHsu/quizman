/**
 * Post-deploy smoke (tested in guard.test.mjs). After `wrangler deploy`, deploy.mjs calls each declared path on the
 * Worker's public URL until every one is good or the attempts run out. /health must report the commit just deployed,
 * so a smoke never passes on the previous version still served by the edge. On failure deploy.mjs rolls the Worker
 * back to the version that served before (`wrangler rollback`) and fails the build. docs/DEPLOYMENT_GATES.md
 */
import { smokeVerdict } from './guard.mjs';

export async function runSmoke(fetchFn, base, paths, commit, { attempts = 12, waitMs = 10_000, sleep } = {}) {
  const pause = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let last = 'no attempt';
  for (let i = 1; i <= attempts; i++) {
    let allGood = true;
    const notes = [];
    for (const path of paths) {
      let status = 0;
      let body = null;
      try {
        const res = await fetchFn(`${base}${path}`, { headers: { accept: 'application/json' } });
        status = res.status;
        body = await res.json().catch(() => null);
      } catch (e) {
        last = `${path} unreachable: ${e instanceof Error ? e.message : String(e)}`;
        allGood = false;
        break;
      }
      const v = smokeVerdict(path, status, body, commit);
      if (!v.good) {
        last = v.why;
        allGood = false;
        if (!v.retry) return { good: false, why: last, attempts: i };
        break;
      }
      if (v.note) notes.push(v.note);
    }
    if (allGood) return { good: true, attempts: i, notes };
    if (i < attempts) await pause(waitMs);
  }
  return { good: false, why: last, attempts };
}
