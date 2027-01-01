// What the settings page shows and sends, without the browser (tested in ka-publish/src/settings-board.test.js).

/** The order of the page: what is changed often first, then by what it is about. */
export const AREAS = [
  { id: 'common', name: '常用', keys: ['auth.providers.', 'flags.purchases', 'shop.iap.enabled', 'shop.ads.provider'] },
  { id: 'switches', name: '開關與登入', groups: ['flags', 'global', 'auth'] },
  { id: 'solo', name: '單人玩法', groups: ['classic', 'topic'] },
  { id: 'battle', name: '對戰與排位', groups: ['ranked', 'matchmaking', 'pvp', 'quizDuel', 'rating', 'tiers'] },
  { id: 'rooms', name: '好友房與逛三園', groups: ['room', 'survival', 'social', 'emotes'] },
  { id: 'economy', name: '獎勵與經濟', groups: ['rewards', 'credits', 'missions', 'xp'] },
  { id: 'shop', name: '商城與造型', groups: ['shop', 'experience', 'cosmetics', 'user'] },
  { id: 'look', name: '畫面與文案', groups: ['copy', 'ui', 'presentation', 'resources', 'leaderboard'] },
  { id: 'bank', name: '題庫與系統', groups: ['pool', 'text', 'ops'] },
];
const GROUP_NAMES = {
  flags: '功能開關',
  global: '整體',
  auth: '登入方式',
  classic: '經典闖關',
  topic: '主題挑戰',
  ranked: '排位',
  matchmaking: '配對',
  pvp: '對戰計分',
  quizDuel: '極限攻防',
  rating: '積分與賽季',
  tiers: '段位',
  room: '好友房',
  survival: '逛三園',
  social: '好友',
  emotes: '表情',
  rewards: '獎勵',
  credits: '靈感',
  missions: '任務',
  xp: '經驗與等級',
  shop: '商城',
  experience: '造型館與回饋',
  cosmetics: '造型圖片',
  user: '暱稱',
  copy: '遊戲文案',
  ui: '介面',
  presentation: '音效與演出',
  resources: '貨幣名稱',
  leaderboard: '排行榜',
  pool: '抽題',
  text: '打字判定',
  ops: '後台同步',
};
export const groupName = (f) => GROUP_NAMES[f.group] ?? f.groupLabel;

const CHOICES = {
  'shop.ads.provider': { none: '不放廣告', mock: '測試用假廣告', admob: 'AdMob', levelplay: 'LevelPlay' },
  'user.nicknameChangeCurrency': { coins: '柯基幣', gems: '汪鑽' },
  'experience.feedback.intensity': { OFF: '關閉', SUBTLE: '輕微', STANDARD: '標準' },
  'survival.votePolicy': { MAJORITY: '過半數', UNANIMOUS: '全體同意' },
  'survival.defaultValidationMode': {
    SYSTEM_STRICT: '只認官方答案',
    SYSTEM_CONSENSUS: '玩家投票',
    SYSTEM_CHALLENGE: '先收下，可質疑',
    CUSTOM_CATEGORY: '房主自訂主題',
  },
  'room.visibilityDefault': { private: '私人', public: '公開' },
  'global.rewardTimezone': { 'Asia/Taipei': '台灣時間' },
};
const MODES = { MULTIPLE_CHOICE: '選擇題', TEXT_ENTRY: '打字題' };
const CLIMAX = { BASE_AND_SPEED: '基本分和搶快加分', BASE_ONLY: '只有基本分' };
export function choiceName(f, v) {
  return String(CHOICES[f.key]?.[v] ?? (f.key.endsWith('answerMode') ? MODES[v] : CLIMAX[v]) ?? v);
}

const COLUMNS = {
  minStreak: '連對幾題',
  multiplierTenths: '幾倍',
  pct: '百分比',
  coins: '柯基幣',
  gems: '汪鑽',
  credits: '靈感',
  plays: '玩幾場',
  start: '開始',
  end: '結束',
  times: '變幾倍',
  price: '價格',
  currency: '貨幣',
  id: '代號',
  perDay: '每天幾次',
  life: '生活',
  geography: '地理',
  science: '科學',
  history_culture: '歷史文化',
  entertainment: '娛樂',
  sports: '運動',
  technology: '科技',
  language: '語文',
  fromLevel: '第幾關起',
  'quota.EASY': '簡單幾題',
  'quota.NORMAL': '普通幾題',
  'quota.HARD': '困難幾題',
  'timeMs.MULTIPLE_CHOICE': '選擇題幾秒',
  'timeMs.TEXT_ENTRY': '打字題幾秒',
  productId: '商品代號',
  kind: '類型',
  label: '名稱',
  note: '說明',
  bonusGems: '加送汪鑽',
  itemIds: '附的造型（代號，用、分開）',
  passDays: '月卡天數',
  purchaseLimit: '每人限購（0 = 不限）',
  refTwd: '參考價（台幣）',
};
const COLUMN_CHOICES = {
  currency: { coins: '柯基幣', gems: '汪鑽' },
  kind: { STARTER: '首儲禮包', CLUB_PASS: '月卡', BUNDLE: '禮包', GEM_PACK: '汪鑽包' },
};
export const columnChoices = (c) => COLUMN_CHOICES[c] ?? null;
/** 20000 ms in a table is typed as 20 seconds, 12 tenths as 1.2 times. */
const columnScale = (c) => (/Ms(\.|$)/.test(c) ? 1000 : /Tenths$/.test(c) ? 10 : 1);
const TUPLES = {
  'matchmaking.rivals.waitSeconds': {
    columns: ['最短', '最長'],
    rows: ['青銅', '白銀', '黃金', '白金', '鑽石', '大師', '宗師'],
  },
  'matchmaking.rivals.curve': {
    columns: ['積分', '簡單 %', '普通 %', '困難 %', '選擇題毫秒', '回想毫秒', '每字毫秒', '跳過 %'],
  },
};
export const columnName = (c) => COLUMNS[c] ?? c;
export const tupleNames = (f) => TUPLES[f.key] ?? { columns: [] };
const WINDOW = { start: '20:00', end: '23:00' };

// ---- units: times are kept in milliseconds and shown as the largest unit that stays readable
const isMs = (f) => /Ms(\.|$)/.test(f.key) && f.key !== 'matchmaking.maxRttMs';
export function scaleOf(f) {
  if (!isMs(f)) return 1;
  const max = Math.max(f.max ?? 0, typeof f.default === 'number' ? f.default : 0);
  if (max >= 36_000_000 && f.default >= 3_600_000 && !(f.min > 0)) return 3_600_000;
  return max >= 600_000 && f.default >= 60_000 ? 60_000 : 1000;
}
export function unitOf(f) {
  const k = f.key;
  if (f.label.includes('（%）')) return '';
  if (isMs(f)) return { 1000: '秒', 60_000: '分鐘', 3_600_000: '小時' }[scaleOf(f)];
  if (/S$|[sS]econds$/.test(k)) return '秒';
  if (/Days$|verificationDays\./.test(k)) return '天';
  if (/Pct$/.test(k)) return '%';
  if (/Coins\./.test(k)) return '枚';
  if (f.default === null) return /credits$/.test(k) ? '點' : '';
  if (/[次幾%]|比例/.test(f.label) || typeof f.default === 'object') return '';
  if (/柯基幣/.test(f.label)) return '枚';
  if (/汪鑽/.test(f.label)) return '顆';
  return /靈感/.test(f.label) ? '點' : '';
}
const round = (n) => Math.round(n * 1000) / 1000;
export const toShown = (f, v) => (typeof v === 'number' ? round(v / scaleOf(f)) : v);
export const fromShown = (f, n) => (f.kind === 'integer' || isMs(f) ? Math.round(n * scaleOf(f)) : n * scaleOf(f));

// ---- which control a setting gets
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const cellValue = (v) =>
  ['string', 'number'].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
/** A row as its table cells: { 'quota.EASY': 4, … }. */
export const cellsOf = (row) =>
  Object.fromEntries(
    Object.entries(row).flatMap(([k, v]) =>
      isObject(v) ? Object.entries(v).map(([k2, v2]) => [`${k}.${k2}`, v2]) : [[k, v]],
    ),
  );
/** The row with one cell changed. */
export function withCell(row, column, value) {
  const [k, k2] = column.split('.');
  return { ...row, [k]: k2 ? { ...row[k], [k2]: value } : value };
}
export const cellText = (c, v) =>
  Array.isArray(v) ? v.join('、') : typeof v === 'number' ? round(v / columnScale(c)) : v;
/** What was typed into a cell, as the kind of value the cell holds; undefined while it is none. */
export function cellFrom(c, text, old) {
  if (Array.isArray(old)) return splitList(text);
  if (typeof old !== 'number') return String(text).trim();
  const n = Number(text);
  if (String(text).trim() === '' || !Number.isFinite(n)) return undefined;
  return columnScale(c) === 1 ? n : Math.round(n * columnScale(c));
}
const splitList = (text, by = /[,，、\n]/) =>
  String(text)
    .split(by)
    .map((x) => x.trim())
    .filter(Boolean);
export function controlOf(f) {
  if (f.fixed || f.inactive) return 'locked';
  if (f.kind !== 'json') return f.kind === 'integer' ? 'number' : f.kind;
  const d = f.default;
  if (d === null && f.key.endsWith('.items')) return 'words';
  if (f.key.endsWith('.windows')) return 'rows';
  if (f.key.endsWith('Until')) return 'datetime';
  if (f.key.endsWith('.items')) return 'words';
  if (typeof d === 'number') return 'number';
  if (typeof d === 'string') return 'string';
  if (Array.isArray(d)) {
    if (TUPLES[f.key]) return 'tuples';
    if (!d.length) return /Tenths$|Thresholds|Bonuses/.test(f.key) ? 'numbers' : 'words';
    if (d.every((x) => typeof x === 'number')) return 'numbers';
    if (d.every((x) => typeof x === 'string')) return f.key.startsWith('copy.') ? 'lines' : 'words';
    if (d.every((x) => isObject(x) && Object.values(cellsOf(x)).every(cellValue))) return 'rows';
  }
  if (isObject(d) && Object.values(d).every((x) => typeof x === 'number')) return 'weights';
  return 'json';
}

// ---- text forms of list values
export const listText = (f, v) =>
  (v ?? []).map((x) => toShown(f, x)).join(controlOf(f) === 'lines' ? '\n' : controlOf(f) === 'numbers' ? ', ' : '、');
/** { value } or { problem } from what was typed into a list. */
export function parseList(f, text) {
  const how = controlOf(f);
  const parts = splitList(text, how === 'lines' ? /\n/ : undefined);
  if (!parts.length && f.default === null) return { value: null };
  if (how !== 'numbers') return { value: parts };
  const numbers = parts.map(Number);
  if (numbers.some((n) => !Number.isFinite(n))) return { problem: '只能填數字，用逗號分開' };
  return { value: numbers.map((n) => (isMs(f) ? Math.round(n * scaleOf(f)) : n)) };
}
export const emptyRow = (f, rows) => {
  if (f.key.endsWith('.windows')) return { ...WINDOW };
  const last = rows[rows.length - 1] ?? f.default?.[0] ?? {};
  return JSON.parse(JSON.stringify(last)); // the page hands over reactive rows, which structuredClone refuses
};

/** A number field: { value } or { problem } from the typed text. */
export function parseNumber(f, text) {
  const t = String(text).trim();
  if (t === '') return f.default === null ? { value: null } : { problem: '請填數字' };
  const n = Number(t);
  if (!Number.isFinite(n)) return { problem: '請填數字' };
  const value = fromShown(f, n);
  if (f.kind === 'integer' && scaleOf(f) === 1 && !Number.isInteger(n)) return { problem: '請填整數' };
  if ((f.min !== undefined && value < f.min) || (f.max !== undefined && value > f.max))
    return { problem: `要在 ${rangeText(f)} 之間` };
  return { value };
}
export function rangeText(f) {
  const lo = f.min === undefined ? null : toShown(f, f.min);
  const hi = f.max === undefined ? null : toShown(f, f.max);
  if (lo === null && hi === null) return '';
  return `${lo ?? '…'}～${hi ?? '…'}`;
}

// ---- values
const sorted = (v) =>
  Array.isArray(v)
    ? v.map(sorted)
    : isObject(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sorted(v[k])]),
        )
      : v;
export const same = (a, b) => JSON.stringify(sorted(a) ?? null) === JSON.stringify(sorted(b) ?? null);

const dateText = (v) => new Date(v).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' });
/** An ISO time as the browser's date field writes it (local time), and back. */
export const toLocal = (v) =>
  v ? new Date(Date.parse(v) - new Date(v).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '';
export const fromLocal = (text) => (text ? new Date(text).toISOString() : '');

/** A value as one short line, for the default and for the list of changes. */
export function valueText(f, v) {
  if (v === null || v === undefined || v === '') return '（空白）';
  if (typeof v === 'boolean') return v ? '開' : '關';
  if (f.kind === 'enum') return choiceName(f, v);
  if (typeof v === 'number') return `${toShown(f, v)}${unitOf(f) ? ` ${unitOf(f)}` : ''}`;
  if (typeof v === 'string') return controlOf(f) === 'datetime' ? dateText(v) : v;
  if (Array.isArray(v) && !v.length) return '（空白）';
  const list = ['numbers', 'words', 'lines'].includes(controlOf(f));
  const text = list ? v.map((x) => toShown(f, x)).join('、') : JSON.stringify(v);
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

/**
 * The settings of each area, in page order: [{ id, name, blocks: [{ id, name, parts: [{ name, rows }] }] }]. 常用 repeats
 * settings of other areas, so a list that is searched or filtered goes without it.
 */
export function arrange(fields, keep = () => true, common = true) {
  const out = [];
  for (const area of AREAS) {
    const blocks = [];
    if (area.keys) {
      if (!common) continue;
      const rows = area.keys.flatMap((k) =>
        fields.filter((f) => (k.endsWith('.') ? f.key.startsWith(k) : f.key === k)),
      );
      const kept = rows.filter(keep);
      if (kept.length) blocks.push({ id: area.id, name: '', parts: [{ name: '', rows: kept }] });
    } else
      for (const g of area.groups) {
        const rows = fields.filter((f) => f.group === g && keep(f));
        if (!rows.length) continue;
        const parts = [];
        for (const name of ['', ...new Set(rows.map((f) => f.section ?? ''))].filter((x, i, a) => a.indexOf(x) === i)) {
          const r = rows.filter((f) => (f.section ?? '') === name);
          if (r.length) parts.push({ name, rows: r });
        }
        blocks.push({ id: g, name: groupName(rows[0]), parts });
      }
    if (blocks.length) out.push({ id: area.id, name: area.name, blocks });
  }
  return out;
}

/** Search in the name, its headings, the explanation and the key; every word must be found. */
export function matches(f, query) {
  const text = `${f.label} ${f.section ?? ''} ${groupName(f)} ${f.help ?? ''} ${f.key}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((w) => text.includes(w));
}

/** The body of the save for the edited values. */
export const changesOf = (edits) =>
  Object.entries(edits).map(([key, value]) => (value === null ? { key, reset: true } : { key, value }));
