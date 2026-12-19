// The staff link (directus_users.ka_staff_id): which game staff member (ops.staff.user_id in the game database) a CMS
// account acts as. Admin actions, picture uploads and redemption campaigns are done in the API under that id, and
// the API re-checks the role, so the link is a UUID that has to exist there. Pure helpers; index.js checks a save.

export const STAFF_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STAFF_HOWTO =
  '員工編號要先在遊戲後端建立：Supabase → quizman-staging → SQL Editor 執行 ' +
  "INSERT INTO ops.staff (user_id, role) VALUES (gen_random_uuid(), 'OWNER') RETURNING user_id;" +
  '（內容編輯用 CONTENT），把回傳的 user_id 貼到這個欄位。';

/** Why an account without a link cannot do something, and how the Owner links it. */
export const unlinkedMessage = (what) =>
  `這個 CMS 帳號還沒連結員工編號（Staff ID），不能${what}。請 Owner 到「使用者目錄 → 這個帳號 → 員工編號」貼上 ops.staff 的 user_id。${STAFF_HOWTO}`;

export const STAFF_NOT_FOUND = `遊戲後端找不到這個員工編號，或這位員工已停用。${STAFF_HOWTO}`;

/**
 * A saved value, trimmed: empty clears the link (null); anything else must be a UUID. Returns { value, problem }.
 * Names, key prefixes and e-mails (the usual mistakes) get a message that says what belongs here.
 */
export function normaliseStaffId(raw) {
  if (raw === null || raw === undefined) return { value: null, problem: null };
  const value = String(raw).trim();
  if (!value) return { value: null, problem: null };
  if (!STAFF_UUID.test(value))
    return {
      value: null,
      problem: `員工編號格式不對：「${value.slice(0, 40)}」不是 UUID。這裡要貼 ops.staff 的 user_id（36 個字元，像 3f2a9c1e-5b7d-4e21-9a0c-6d8e2f4b1a73），不是名字或代號。${STAFF_HOWTO}`,
    };
  return { value: value.toLowerCase(), problem: null };
}
