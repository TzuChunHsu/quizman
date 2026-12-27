// Single-owner rules for content releases, rollbacks and Owner confirmations (docs/ops/SINGLE_OPERATOR_APPROVALS.md).
// Pure functions: the hook (index.js) reads the rows, asks the API for the operating mode and staff role, and calls these.
// The API decides the mode (OPERATING_MODE on the API Worker); the CMS never decides it on its own.
import { HIGH_RISK, approvalProblem, canonicalHash, canonicalJson, sha256 } from './manifest.js';

// V7 §3: a high-risk config change is level 3 (fresh TOTP, preview, confirmation), with no waiting period
export const RELEASE_COOLDOWN_MINUTES = 0;
export const OTP_REPLAY_SECONDS = 90; // one authenticator code is accepted once per user in this window

/** Config groups whose overrides differ from the last published snapshot (all present groups when there is none). */
export function changedGroups(cfg, snapshot) {
  const prev = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {};
  const keys = new Set([...Object.keys(cfg ?? {}), ...Object.keys(prev)]);
  return [...keys].filter((g) => canonicalJson(cfg?.[g] ?? null) !== canonicalJson(prev[g] ?? null)).sort();
}

/** The hash a review is about: the manifest without approvals, dated by the server-stamped date_created. */
export const contentHash = (manifest) => canonicalHash({ ...manifest, approvedBy: [] });

/**
 * What the Owner sees before confirming a release: counts per section, changed config groups, and risk. `art` is the
 * cosmetic art summary (cosmetic-assets.js artPreview) or undefined when the release has none; art that changes for
 * players who own the item makes the release high-risk (ASSET-11, docs/COSMETIC_ASSETS.md §10.4).
 */
export function releasePreview(manifest, changed, art, tooLong = 0) {
  const counts = {};
  for (const [k, v] of Object.entries(manifest ?? {})) if (Array.isArray(v)) counts[k] = v.length;
  const risky = changed.filter((g) => HIGH_RISK.includes(g));
  const artHighRisk = Boolean(art?.highRisk);
  const highRisk = risky.length > 0 || artHighRisk;
  return {
    counts,
    ...(tooLong ? { questionsTooLong: tooLong } : {}),
    changedGroups: changed,
    highRiskGroups: risky,
    highRisk,
    cooldownMinutes: highRisk ? RELEASE_COOLDOWN_MINUTES : 0,
    ...(art ? { cosmetics: art, artHighRisk } : {}),
  };
}

/** Six characters the Owner types back, tied to this release and this exact content. */
export const releasePhrase = (releaseKey, reviewHash) =>
  sha256(`${releaseKey}:${reviewHash}`).slice(0, 6).toUpperCase();

/**
 * Can the creator of this release confirm it alone? Returns a message in Traditional Chinese, or null.
 * otpVerified is true only when the hook checked a fresh authenticator code for this user just now.
 */
export const MODE_UNKNOWN_TEXT =
  '無法確認目前的營運模式（API 沒有回應或回傳了未知的模式），為了安全已拒絕這個操作，請稍後再試。';

export function releaseConfirmProblem({ release, mode, role, phrase, otpVerified, currentHash, now }) {
  if (mode !== 'SINGLE_OWNER' && mode !== 'MULTI_APPROVER') return MODE_UNKNOWN_TEXT;
  if (mode !== 'SINGLE_OWNER') return '目前是多人審批模式：發布需要另一位審核者核准，不能自己確認。';
  if (role !== 'OWNER') return '只有 Owner 可以單獨確認自己建立的發布。';
  if (release.status !== 'in_review') return '請先把發布狀態改成「送審」（in_review），再確認。';
  if (!release.review_hash || !release.confirm_phrase) return '這個發布還沒有送審摘要，請改回草稿後重新送審。';
  if (currentHash !== release.review_hash) return '送審後內容有變更，請改回草稿再重新送審，檢查新的摘要後再確認。';
  if (
    String(phrase ?? '')
      .trim()
      .toUpperCase() !== release.confirm_phrase
  )
    return '確認碼不符，請輸入發布頁面上顯示的 6 碼確認碼。';
  if (release.solo_preview?.highRisk) {
    const ready = Date.parse(release.review_started_at) + RELEASE_COOLDOWN_MINUTES * 60_000;
    if (RELEASE_COOLDOWN_MINUTES > 0 && !(now >= ready))
      return Number.isFinite(ready)
        ? `這次變更了高風險設定，需要等 ${RELEASE_COOLDOWN_MINUTES} 分鐘冷卻：${new Date(ready).toISOString()} 之後才能確認。`
        : '這次變更了高風險設定，但沒有送審時間，請改回草稿後重新送審，再等冷卻時間過後確認。';
    if (!otpVerified) return '這次變更了高風險設定，請輸入驗證器 App 上的 6 位數驗證碼。';
  }
  return null;
}

/**
 * The publish check. MULTI_APPROVER (and anything other than an Owner confirmation) keeps the original rule:
 * approvals from users other than the creator, two for high-risk groups. In SINGLE_OWNER an OWNER_CONFIRM row by the
 * creator for exactly this content also passes. An Owner confirmation is never counted as an approval.
 */
export function publishProblem({ release, approvals, cfgGroups, minApprovals, mode, currentHash }) {
  const approvers = approvals
    .filter((a) => (a.kind ?? 'APPROVAL') === 'APPROVAL')
    .map((a) => a.user_created)
    .filter(Boolean);
  const multi = approvalProblem({ ...release, approvals: approvers }, cfgGroups, minApprovals);
  if (!multi) return null;
  if (mode !== 'SINGLE_OWNER' && mode !== 'MULTI_APPROVER') return MODE_UNKNOWN_TEXT;
  if (mode !== 'SINGLE_OWNER') return multi;
  const own = approvals.filter((a) => a.kind === 'OWNER_CONFIRM' && a.user_created === release.user_created);
  if (!own.length) return multi;
  if (!own.some((a) => a.confirmed_hash === currentHash)) return '確認後內容有變更，請改回草稿、重新送審並再次確認。';
  return null;
}

// Called after publishProblem. Never count the Owner as an independent reviewer.
export function releaseSigners(release, rows, mode, hash) {
  const ids = new Set();
  for (const row of rows) {
    const id = row.user_created;
    if (!id) continue;
    if ((row.kind ?? 'APPROVAL') === 'APPROVAL' && id !== release.user_created) ids.add(id);
    if (
      mode === 'SINGLE_OWNER' &&
      row.kind === 'OWNER_CONFIRM' &&
      id === release.user_created &&
      row.confirmed_hash &&
      row.confirmed_hash === hash
    )
      ids.add(id);
  }
  return [...ids].sort();
}

/** One authenticator code, once: remembers codes per user for OTP_REPLAY_SECONDS. */
export function otpReplayGuard(clock = () => Date.now()) {
  const seen = new Map();
  return (user, otp) => {
    const now = clock();
    for (const [k, t] of seen) if (now - t > OTP_REPLAY_SECONDS * 1000) seen.delete(k);
    const key = `${user}:${otp}`;
    if (seen.has(key)) return false;
    seen.set(key, now);
    return true;
  };
}

export const OTP_FORMAT = /^\d{6}$/;

// Owner roles can create drafts but cannot supply release_id or seq. Only fill missing values.
export function draftNumberPatch(row, lastSeq) {
  if (row?.status !== 'draft') return {};
  const patch = {};
  if (!row.release_id) patch.release_id = 'qm-' + row.id;
  if (row.seq == null) {
    const next = Number(lastSeq ?? 0) + 1;
    if (!Number.isSafeInteger(next) || next < 1 || next > 2147483647)
      throw new RangeError('Release sequence is out of range');
    patch.seq = next;
  }
  return patch;
}
