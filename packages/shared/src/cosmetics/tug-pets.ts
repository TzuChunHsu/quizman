/**
 * Tug-of-war animals (Owner 2026-12-22: other breeds and species, no recoloured corgis). Each stays a draft until its
 * sprite is delivered (docs/ART_REQUESTS.md). A cat always sits: four cats wait for a redraw for that reason. The corgi everyone starts with is not an item.
 */
export const TUG_PETS: readonly (readonly [
  id: string,
  name: string,
  description: string,
  rarity: 'common' | 'rare' | 'epic',
])[] = [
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
  ['cat-tuxedo', '賓士貓', '坐得穩穩的，兩隻前爪輪流拉。', 'rare'],
  ['cat-ragdoll', '布偶貓', '全身放軟，用體重往下墜。', 'epic'],
  ['cat-siamese', '暹羅貓', '繩子繞上前臂，邊叫邊拉。', 'epic'],
  ['cat-sphynx', '無毛貓', '沒有毛，只有肌肉。', 'epic'],
  ['black-bear', '台灣黑熊', '胸前一道白，兩掌一握就穩了。', 'epic'],
  ['leopard-cat', '石虎', '山裡來的，爪子又快又準。', 'epic'],
  ['capybara', '水豚', '表情沒變，繩子已經過來了。', 'rare'],
  ['red-panda', '小熊貓', '站起來像投降，其實在發力。', 'epic'],
  ['rabbit', '兔子', '後腿一蹬，全場安靜。', 'common'],
  ['otter', '水獺', '兩手抱繩，躺著也能拉。', 'rare'],
];
