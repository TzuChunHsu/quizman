/**
 * Announcements V2 in the CMS (takeover spec §5, API migration 0049). The API refuses the same things when the
 * release is published; checking at save time tells the editor at once, in their language, which field is wrong.
 */
export const ANNOUNCEMENT_COLLECTION = 'ka_announcements';
const VERSION = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/;
const CATEGORIES = ['NOTICE', 'EVENT', 'MAINTENANCE', 'UPDATE'];
const AUDIENCES = ['ALL', 'REGISTERED', 'GUESTS'];
const PLATFORMS = ['android', 'ios'];
const ACTIONS = [
  'SHOP',
  'TOPICS',
  'BATTLE',
  'RANKED',
  'CLASSIC',
  'MAIL',
  'LEADERBOARD',
  'ACHIEVEMENTS',
  // migration 0060 (operations-ready)
  'MISSIONS',
  'WARDROBE',
  'REDEEM',
  'FRIENDS',
];

const cmp = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
};

/** zh-TW problems with one announcement row (the stored row merged with the edit); empty when it may be saved. */
export function announcementProblems(row) {
  const out = [];
  if (row.title && row.title.length > 60) out.push('標題最多 60 字');
  if (row.body && row.body.length > 1000) out.push('內容最多 1000 字');
  if (row.category && !CATEGORIES.includes(row.category)) out.push('公告類型不正確');
  if (row.audience && !AUDIENCES.includes(row.audience)) out.push('對象不正確');
  if (row.action_screen && !ACTIONS.includes(row.action_screen)) out.push('App 內頁面不在允許清單');
  if (row.priority != null && (!Number.isInteger(row.priority) || row.priority < 0 || row.priority > 100))
    out.push('排序要是 0–100 的整數');
  if (row.platforms != null && row.platforms.length) {
    if (!Array.isArray(row.platforms) || row.platforms.some((p) => !PLATFORMS.includes(p)))
      out.push('平台只能是 Android 或 iOS');
    else if (new Set(row.platforms).size !== row.platforms.length) out.push('平台重複了');
  }
  for (const [field, label] of [
    ['min_app_version', '最低版本'],
    ['max_app_version', '最高版本'],
  ])
    if (row[field] && !VERSION.test(row[field])) out.push(`${label}要寫成 1.4.0 這種格式`);
  if (
    row.min_app_version &&
    row.max_app_version &&
    VERSION.test(row.min_app_version) &&
    VERSION.test(row.max_app_version) &&
    cmp(row.min_app_version, row.max_app_version) > 0
  )
    out.push('最低版本不能高於最高版本');
  if (row.link_url && !/^https:\/\//.test(row.link_url)) out.push('外部連結必須是 https://');
  if (row.link_url && row.action_screen) out.push('外部連結和 App 內頁面只能選一個');
  if (row.urgent && !row.ends_at) out.push('緊急公告必須設定結束時間');
  if (row.popup && !row.ends_at) out.push('登入彈窗必須設定結束時間');
  if (row.starts_at && row.ends_at && !(new Date(row.starts_at) < new Date(row.ends_at)))
    out.push('結束時間要晚於開始時間');
  return out;
}

/** Who will see it, in one line, for the editor's preview. */
export function audienceSummary(row) {
  const who = { ALL: '所有玩家（含訪客）', REGISTERED: '已綁定帳號的玩家', GUESTS: '尚未綁定的訪客' }[
    row.audience ?? 'ALL'
  ];
  const where = row.platforms?.length
    ? row.platforms.map((p) => (p === 'ios' ? 'iOS' : 'Android')).join('、')
    : '所有平台';
  const versions =
    row.min_app_version && row.max_app_version
      ? `App ${row.min_app_version}–${row.max_app_version}`
      : row.min_app_version
        ? `App ${row.min_app_version} 以上`
        : row.max_app_version
          ? `App ${row.max_app_version} 以下`
          : '所有版本';
  return `${who}・${where}・${versions}`;
}
