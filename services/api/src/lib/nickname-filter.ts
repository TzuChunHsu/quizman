/**
 * Names nobody may use (App Review 1.2: names are seen by other players). Three kinds: abuse, pretending to be staff,
 * and contact details or links. A name is compared after folding, so spacing, full-width letters and digits that stand
 * for letters do not get around the list. Words that are part of ordinary names are matched only on their own.
 */
export type NameProblem = 'BLOCKED_WORD' | 'RESERVED' | 'CONTACT';

/** Matched anywhere in the folded name. */
const ANYWHERE = [
  // 辱罵與髒話
  ...['幹你', '幹妳', '幹爆', '幹死', '操你', '操妳', '操他媽', '肏', '你媽逼', '媽的逼', '他媽的', '去你媽', '草泥馬'],
  ...['機掰', '雞掰', '機八', '雞巴', '鷄巴', '雞八', '懶叫', '懶教', '膣屄', '屄', '龜頭', '王八蛋', '婊子', '賤人'],
  ...['破麻', '北七', '智障', '腦殘', '廢物', '人渣', '去死', '死全家', '全家死', '死絕', '畜生'],
  ...['ㄍㄋㄋ', 'ㄍㄋㄇ', 'ㄇㄉ', 'ㄐㄅ', 'ㄎㄅ', 'ㄌㄐ', 'ㄙㄅ'],
  // 色情
  ...['做愛', '性交', '口交', '肛交', '乳交', '打砲', '打炮', '約砲', '約炮', '援交', '強姦', '強暴', '輪姦', '迷姦'],
  ...['亂倫', '戀童', '幼女', '蘿莉控', '陰莖', '陰道', '陰蒂', '陰唇', '精液', '自慰', '手淫', '淫', '裸照', '無碼'],
  ...['奶子', '嫖', '賣春', '妓女', 'a片', '色情'],
  // 仇恨、暴力與毒品
  ...['支那', '尼哥', '黑鬼', '娘砲', '娘炮', '死同性戀', '死gay', '番仔', '納粹', '希特勒', '恐怖份子', '恐怖分子'],
  ...['殺人', '自殺', '自殘', '割腕', '砍死', '炸彈', '海洛因', '安非他命', '冰毒', '賣毒', '販毒', '搖頭丸'],
  ...['fuck', 'fuxk', 'fvck', 'motherf', 'nigger', 'nigga', 'bitch', 'cunt', 'pussy', 'whore', 'slut', 'faggot'],
  ...[
    'blowjob',
    'dildo',
    'penis',
    'vagina',
    'porn',
    'hentai',
    'hitler',
    'asshole',
    'dickhead',
    'cnmb',
    'nmsl',
    'rapist',
  ],
];
/** Matched only as a whole word: they are inside ordinary names (ashita, sigma, essex). */
const WORDS = new Set([
  ...['shit', 'dick', 'cock', 'cum', 'sex', 'ass', 'fag', 'nazi', 'rape', 'tits', 'cnm', 'kys', 'xxx', 'milf'],
]);
/** 冒充官方 */
const STAFF = ['admin', 'official', 'support', 'moderator', '官方', '客服', '管理員', '管理者', '系統公告', '小編'];
const STAFF_BRAND = ['考考你', 'quizman', 'codegi', 'knowledgearena'];
const STAFF_WORDS = new Set(['gm', 'mod', 'staff', 'system', '系統']);
/** 聯絡方式與連結 */
const CONTACT =
  /https?:|www\.|\.(com|tw|net|org|io|me|cc|gg|ly|app|xyz)\b|@[a-z0-9_.-]{3,}|(加|我的?|\b)(賴|line|微信|wechat|telegram|tg|ig|discord|dc)\s*[:：=@]|加\s*(賴|line)|09\d{2}[\s-]?\d{3}[\s-]?\d{3}/iu;

const STANDS_FOR: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  $: 's',
  '@': 'a',
  '!': 'i',
};
/** Lower case, only letters, digits and characters; look-alike digits become letters when they stand beside one. */
export function foldName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?<=[a-z])[01345$@!](?=[a-z])/gu, (c) => STANDS_FOR[c] ?? c)
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function nameProblem(name: string, extra: readonly string[] = []): NameProblem | null {
  const plain = name.normalize('NFKC').toLowerCase();
  const folded = foldName(name);
  const words = plain.split(/[^\p{L}\p{N}]+/u);
  if (CONTACT.test(plain)) return 'CONTACT';
  if (
    ANYWHERE.some((w) => folded.includes(w)) ||
    [folded, ...words].some((w) => WORDS.has(w)) ||
    extra.some((w) => foldName(w) !== '' && folded.includes(foldName(w)))
  )
    return 'BLOCKED_WORD';
  if ([...STAFF, ...STAFF_BRAND].some((w) => folded.includes(w)) || [folded, ...words].some((w) => STAFF_WORDS.has(w)))
    return 'RESERVED';
  return null;
}
