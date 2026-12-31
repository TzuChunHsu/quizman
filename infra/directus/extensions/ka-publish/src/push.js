// 推播通知 in the CMS (ADR 0049, docs/PUSH_NOTIFICATIONS.md, services/api/src/services/push.ts).
//
// Two tables: one row of switches (ka_push_settings) and one row per notification (ka_push_notifications). Saving either
// sends it to the signed /internal/push routes first; what the API refuses is not saved. A saved change is live at once.

export const PUSH_SETTINGS = 'ka_push_settings';
export const PUSH_RULES = 'ka_push_notifications';
export const PUSH_SETTINGS_ID = 'push';
/** The three notifications schema/seed-items.json creates. */
export const PUSH_BUILT_IN = /^7a3e0073-0000-4a00-8000-/;

/** Fields the API or this file writes; editors can never set them. */
const STAMPED = ['api_state', 'api_next', 'api_report', 'api_test'];

const num = (v, d) => (v === null || v === undefined || v === '' ? d : Number(v));
const iso = (v) => (v ? new Date(v).toISOString() : null);

/** "19:00" or "19:00:00" as minutes after midnight; anything else null. */
export function minuteOf(v) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(String(v ?? '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const numbers = (v) => {
  let list = v;
  if (typeof v === 'string') {
    try {
      list = JSON.parse(v);
    } catch {
      list = [];
    }
  }
  return [...new Set((Array.isArray(list) ? list : []).map(Number).filter(Number.isInteger))].sort((a, b) => a - b);
};

export function pushSettingsFromRow(row) {
  return {
    enabled: row.enabled === true,
    dailyCap: num(row.daily_cap, 1),
    invitesCapped: row.invites_capped !== false,
    quietFrom: minuteOf(row.quiet_from) ?? 22 * 60,
    quietTo: minuteOf(row.quiet_to) ?? 9 * 60,
  };
}

/** The rule the API validates (PushRuleZ). Fields that do not belong to the kind are sent empty. */
export function pushRuleFromRow(row) {
  const clock = row.kind === 'DAILY' || row.kind === 'SEASON_END';
  const invite = row.kind === 'FRIEND_INVITE';
  const weekdays = numbers(row.weekdays);
  return {
    pushId: row.id,
    kind: row.kind,
    enabled: row.enabled === true,
    title: String(row.title ?? ''),
    body: String(row.body ?? ''),
    // an invitation always opens its room
    screen: invite ? null : row.screen || null,
    audience: invite ? 'ALL' : (row.audience ?? 'ALL'),
    platform: row.platform || null,
    idleMin: invite ? 0 : num(row.idle_min, 0),
    idleMax: invite ? null : num(row.idle_max, null),
    sendMinute: clock ? minuteOf(row.send_time) : null,
    weekdays: row.kind === 'DAILY' && weekdays.length ? weekdays : [1, 2, 3, 4, 5, 6, 7],
    daysBefore: row.kind === 'SEASON_END' ? numbers(row.days_before) : [],
    sendAt: row.kind === 'CUSTOM' ? iso(row.send_at) : null,
    startsAt: row.kind === 'DAILY' ? iso(row.starts_at) : null,
    endsAt: row.kind === 'DAILY' ? iso(row.ends_at) : null,
    priority: num(row.priority, 50),
  };
}

export function cleanPushPayload(payload) {
  const clean = { ...payload };
  for (const f of STAMPED) delete clean[f];
  return clean;
}

const FIELD = {
  title: '標題（1 到 40 字）',
  body: '內文（1 到 120 字）',
  sendMinute: '每天幾點送（要填）',
  daysBefore: '賽季結束前幾天（至少勾一個）',
  sendAt: '發送時間（要填）',
  idleMin: '最少幾天沒開',
  idleMax: '最多幾天沒開（不能比最少天數小）',
  endsAt: '結束日期（要晚於開始日期）',
  dailyCap: '每人每天最多幾則（1 到 5）',
  priority: '優先順序（0 到 100）',
};

/** Why nothing was saved, in words the Owner can act on. */
export function pushRefusalText(error) {
  if (error?.details?.reason === 'QUIET_HOURS')
    return '沒有存檔：發送時間在勿擾時段裡，請改時間，或先調整推播設定的勿擾時段。';
  if (error?.code === 'FEATURE_UNAVAILABLE') return '沒有存檔：遊戲資料庫還沒更新（0073），推播還不能用。';
  if (error?.code === 'FORBIDDEN') return '沒有存檔：只有營運者可以管理推播。';
  const issues = Array.isArray(error?.details?.issues) ? error.details.issues : [];
  const word = issues.map((i) => /unknown word (\{[^}]*\})/.exec(String(i.message))?.[1]).find(Boolean);
  if (word)
    return `沒有存檔：這種通知不能用 ${word}。每種都能用 {name}（玩家暱稱）；好友邀請可用 {friend}（邀請的人）；賽季倒數可用 {days}（剩幾天）。`;
  // the first path part is the wrapper the route adds
  const names = issues.map((i) => FIELD[String(i.path).split('.').at(-1)] ?? null).filter(Boolean);
  if (names.length) return `沒有存檔，請檢查：${[...new Set(names)].join('、')}`;
  return `沒有存檔：${String(error?.message ?? '遊戲伺服器沒有回應，請稍後再試').slice(0, 200)}`;
}

const TW = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const when = (v) => TW.format(new Date(v));
const pct = (a, b) => (b > 0 ? `${Math.round((a * 100) / b)}%` : '—');

/** What the API reported about one notification, as the three read-only lines of its row. */
export function pushRowStamp(rule, row, settings) {
  const api_state = !row.enabled ? '停用' : !settings.enabled ? '總開關關閉' : '啟用中';
  const api_next =
    row.enabled !== true
      ? '—'
      : row.kind === 'FRIEND_INVITE'
        ? '有人邀請時馬上送'
        : rule.nextAt
          ? when(rule.nextAt)
          : settings.enabled
            ? '沒有下一次'
            : '打開總開關後才會送';
  const reach = rule.reach === null || rule.reach === undefined ? '' : `・目前符合條件 ${rule.reach} 人`;
  const api_report = `送出 ${rule.sent}・打開 ${rule.opened}（${pct(rule.opened, rule.sent)}）・失敗 ${rule.failed}${reach}`;
  return { api_state, api_next, api_report };
}

export function pushSettingsReport(report) {
  const t = report.totals;
  return [
    `可以收到通知：${t.players} 人（iPhone ${t.ios} 支、Android ${t.phones - t.ios} 支）`,
    `今天送出 ${t.today} 則，打開 ${t.opened} 則（${pct(t.opened, t.today)}）`,
  ].join('\n');
}

export function pushTestText(r, code) {
  if (!r.ok) return pushRefusalText(r.error).replace('沒有存檔', '沒有寄出');
  const at = when(Date.now());
  return {
    SENT: `${at} 已寄到 ${code} 的 ${r.data.phones} 支手機`,
    NO_PLAYER: `${at} 找不到好友碼 ${code}`,
    NO_DEVICE: `${at} ${code} 還沒有開啟通知的手機：先在 App 設定裡打開通知`,
    FAILED: `${at} 寄送失敗：${r.data.error}（多半是 Apple 或 Google 的推播金鑰還沒設定）`,
  }[r.data.outcome];
}
