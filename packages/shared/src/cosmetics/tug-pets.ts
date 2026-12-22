/**
 * Tug-of-war animals (Owner 2026-12-22). The `coat-*` corgis are drawn from art bundled with the app and can be
 * published now; every other animal stays a draft until its sprite is delivered (docs/ART_REQUESTS.md, part D).
 */
export const TUG_PETS: readonly (readonly [
  id: string,
  name: string,
  description: string,
  rarity: 'common' | 'rare' | 'epic',
])[] = [
  ['coat-ink', '墨夜柯基', '黑亮毛色，咬住就不放。', 'common'],
  ['coat-cocoa', '可可柯基', '巧克力毛色，力氣是甜的。', 'common'],
  ['coat-cream', '奶油柯基', '看起來軟綿綿，拉起來不客氣。', 'rare'],
  ['coat-slate', '藍灰柯基', '少見的藍灰毛色，冷靜使勁。', 'rare'],
  ['coat-sakura', '櫻花柯基', '粉色毛色，整條繩子都是春天。', 'epic'],
  ['coat-night', '星夜柯基', '夜空色的毛，越晚越有力。', 'epic'],
  ['shiba', '柴犬', '嘴咬繩、屁股後坐，一步都不讓。', 'rare'],
  ['formosan', '台灣犬', '精瘦有力，後腿一蹬就往回拉。', 'rare'],
  ['golden', '黃金獵犬', '一邊搖尾巴一邊用力拉。', 'rare'],
  ['husky', '哈士奇', '雪橇隊出身，拉東西是本能。', 'epic'],
  ['border-collie', '邊境牧羊犬', '盯著對手，抓準時機發力。', 'rare'],
  ['poodle', '貴賓犬', '造型不能亂，繩子不能放。', 'rare'],
  ['french-bulldog', '法國鬥牛犬', '重心超低，根本拉不動。', 'rare'],
  ['dachshund', '臘腸犬', '身體很長，拉力也很長。', 'common'],
  ['chihuahua', '吉娃娃', '體型最小，火氣最大。', 'common'],
  ['schnauzer', '雪納瑞', '鬍子藏住了咬緊的牙。', 'common'],
  ['dalmatian', '大麥町', '全身斑點跟著一起使勁。', 'epic'],
  ['samoyed', '薩摩耶', '笑著把你拉過來。', 'epic'],
  ['cat-orange', '橘貓', '前腳抱住繩子，整隻躺著往後滾。', 'common'],
  ['cat-tabby', '虎斑貓', '雙爪勾繩，後腳連環踢。', 'common'],
  ['cat-black', '黑貓', '爪子勾住繩子，壓低身體往後退。', 'rare'],
  ['cat-calico', '三花貓', '抱住繩子就是她的了。', 'rare'],
  ['cat-tuxedo', '賓士貓', '站起來用兩隻前爪輪流拉。', 'rare'],
  ['cat-ragdoll', '布偶貓', '全身放軟，用體重往下墜。', 'epic'],
  ['cat-siamese', '暹羅貓', '繩子繞上前臂，邊叫邊拉。', 'epic'],
  ['cat-sphynx', '無毛貓', '沒有毛，只有肌肉。', 'epic'],
];
