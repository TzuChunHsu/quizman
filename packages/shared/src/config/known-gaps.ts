/**
 * Config keys that are stored, validated and publishable but that no runtime code reads yet.
 *
 * `pnpm config:coverage` fails when a key has no static read and is not listed here (a new key without a consumer),
 * and when a listed key gains a reader (the list is stale). Each entry points at docs/KNOWN_ISSUES.md. Editing one of
 * these keys in Directus today changes NOTHING in the game; the CMS field help should say so until it is wired.
 *
 * `flags.customRedeem` must stay unread: AGENTS.md invariant 8 forbids any route or entry point for custom
 * redemption codes until the Owner approves the policy gate.
 */
export interface KnownGap {
  /** exact key, or a prefix ending in '.' that covers every leaf below it */
  key: string;
  issue: string;
  reason: string;
}

export const KNOWN_UNREAD_KEYS: KnownGap[] = [
  {
    key: 'topic.enabledAnswerModesDefault.',
    issue: 'KI-CFG-01',
    reason: 'Topic answer modes come from each topic row; the default is not applied when a topic omits them.',
  },
  { key: 'pvp.tiePolicy', issue: 'KI-CFG-02', reason: 'Ties are always draws in room-core/settlement (hard-coded).' },
  {
    key: 'room.textSpeedReferenceMs',
    issue: 'KI-CFG-13',
    reason:
      'TEXT friend rooms scale against the 20 s ranked limit (40%/80%), not this 25 s reference (v1.5: 32%/64%). ' +
      'Fix awaits Owner sign-off on branch proposal/v15-room-rules.',
  },
  { key: 'room.visibilityDefault', issue: 'KI-CFG-03', reason: 'Rooms are always private (join by code/link).' },
  { key: 'room.inviteTtlMs', issue: 'KI-CFG-04', reason: 'Invite links live as long as the lobby (lobbyTtlMs).' },
  { key: 'pool.familyDedup', issue: 'KI-CFG-05', reason: 'Fact-family de-duplication is always on in plans.ts.' },
  { key: 'pool.selectionAlgorithm', issue: 'KI-CFG-05', reason: 'Only one selection algorithm exists.' },
  {
    key: 'pool.verificationDays.',
    issue: 'KI-CFG-06',
    reason:
      'Validity windows are enforced; verification age is not, because the manifest has no volatile/stable flag yet (KI-REV-07).',
  },
  { key: 'pool.minStatsN', issue: 'KI-CFG-07', reason: 'No answer-rate statistics are shown to players yet.' },
  { key: 'pool.mediaWeights.', issue: 'KI-CFG-08', reason: 'Selection does not weight TEXT/IMAGE/IMAGE_TEXT prompts.' },
  { key: 'text.defaultProfile', issue: 'KI-CFG-09', reason: "Variants without a profile fall back to 'default-v1'." },
  {
    key: 'text.hints.firstCharInPractice',
    issue: 'KI-CFG-10',
    reason: 'First-character hints are not implemented (category label and length hint are).',
  },
  {
    key: 'text.hints.firstCharInRanked',
    issue: 'KI-CFG-10',
    reason: 'First-character hints are not implemented; ranked must stay false unless the Owner approves (fairness).',
  },
  {
    key: 'flags.customRedeem',
    issue: 'KI-CFG-11',
    reason: 'Intentionally unread: custom redemption codes are P1 and gated (AGENTS.md invariant 8).',
  },
  {
    key: 'presentation.soundAssetIds',
    issue: 'KI-CFG-12',
    reason: 'No licensed sound assets are bundled; preloadAudio is never called, so only haptics play.',
  },
];

export function knownGapFor(key: string): KnownGap | undefined {
  return KNOWN_UNREAD_KEYS.find((g) => (g.key.endsWith('.') ? key.startsWith(g.key) : key === g.key));
}
