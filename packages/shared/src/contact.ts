/**
 * How players reach the studio (P0-06). The in-app support ticket form is retired; players write to the studio's
 * published contact address instead. The address is the studio's existing public contact address; no new mailbox is
 * created. Owner to confirm it is the address for player support (docs/OWNER_DECISIONS.md, V2-OD-04). The mobile app
 * keeps the same values in apps/mobile/src/lib/contact.logic.ts (it does not depend on this package).
 */
export const STUDIO_CONTACT = {
  studio: 'Codegi Studio',
  email: 'hello@codegi.org',
  website: 'https://codegi.org',
} as const;
