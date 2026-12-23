import { TUG_PETS } from './cosmetics/tug-pets';

/**
 * Paid cosmetics planned after launch (Owner 2026-12-22: more products, with an art list). Each row is a CMS draft with
 * its launch price, and cannot go on sale before its art version is approved.
 */
export type PlannedType =
  | 'tug_pet'
  | 'answer_effect'
  | 'victory_animation'
  | 'battle_background'
  | 'vs_banner'
  | 'profile_background'
  | 'emote_pack';

export const PLANNED_ITEMS: readonly (readonly [
  id: string,
  type: PlannedType,
  name: string,
  description: string,
  rarity: 'common' | 'rare' | 'epic',
])[] = [
  ['tug-pet-panda', 'tug_pet', '貓熊', '坐著不動，就已經很難拉。', 'epic'],
  ['tug-pet-macaque', 'tug_pet', '台灣獼猴', '兩手兩腳都能抓繩子。', 'rare'],
  ['tug-pet-sika-deer', 'tug_pet', '梅花鹿', '低頭一頂，整條繩子跟著走。', 'epic'],
  ['tug-pet-pangolin', 'tug_pet', '穿山甲', '尾巴撐地，一片鱗也不退。', 'epic'],
  ['tug-pet-penguin', 'tug_pet', '企鵝', '肚子一滑，全場都在笑。', 'rare'],
  ['tug-pet-fox', 'tug_pet', '狐狸', '假裝沒力，其實在等你鬆手。', 'rare'],
  ['tug-pet-raccoon', 'tug_pet', '浣熊', '手很巧，抓到就不放。', 'common'],
  ['tug-pet-sloth', 'tug_pet', '樹懶', '反應很慢，力氣很大。', 'common'],
  ['answer-effect-sky-lantern', 'answer_effect', '天燈升空', '答對時一盞天燈往上飄。', 'epic'],
  ['answer-effect-firecracker', 'answer_effect', '鞭炮開花', '一串紅紙屑炸開來。', 'rare'],
  ['answer-effect-stamp', 'answer_effect', '蓋章過關', '一枚大紅印章蓋下去。', 'common'],
  ['answer-effect-ribbon-cannon', 'answer_effect', '彩帶砲', '兩邊噴出彩帶。', 'rare'],
  ['victory-podium-lift', 'victory_animation', '眾人抬轎', '動物們把冠軍抬起來。', 'epic'],
  ['victory-lantern-release', 'victory_animation', '千燈祈福', '滿天天燈一起升起。', 'epic'],
  ['victory-drum-roll', 'victory_animation', '擂鼓慶功', '大鼓敲三下，金光散開。', 'rare'],
  ['victory-parade-float', 'victory_animation', '遊行花車', '花車載著獎盃開過舞台。', 'epic'],
  ['battle-bg-temple-plaza', 'battle_background', '廟埕擂台', '石獅、紅燈籠和戲台。', 'epic'],
  ['battle-bg-tea-mountain', 'battle_background', '茶山晨霧', '一層一層的茶園和晨霧。', 'rare'],
  ['battle-bg-snow-peak', 'battle_background', '玉山日出', '雪線上的第一道光。', 'epic'],
  ['vs-banner-lion-dance', 'vs_banner', '舞獅對決', '紅獅對藍獅，彩球在中間。', 'epic'],
  ['vs-banner-ink-duel', 'vs_banner', '水墨對決', '兩筆濃墨迎面撞上。', 'rare'],
  ['profile-bg-old-street', 'profile_background', '老街午後', '紅磚拱廊和木頭招牌。', 'rare'],
  ['profile-bg-seaside-station', 'profile_background', '海邊小站', '月台外面就是海。', 'epic'],
  ['profile-bg-lantern-sky', 'profile_background', '天燈夜空', '山谷上空飄滿天燈。', 'epic'],
  ['emote-pack-cat-moods', 'emote_pack', '貓貓心情', '貓貓心情表情包，共 6 張。', 'rare'],
  ['emote-pack-animal-cheer', 'emote_pack', '動物啦啦隊', '動物啦啦隊表情包，共 6 張。', 'epic'],
  ['emote-pack-snack-order', 'emote_pack', '夜市點餐', '夜市點餐表情包，共 6 張。', 'common'],
];

/** Asset ids of every tug-of-war animal whose picture ships inside the app (apps/mobile/src/lib/tug-pets-art.ts). */
export const BUNDLED_TUG_PETS: ReadonlySet<string> = new Set([
  ...TUG_PETS.map(([key]) => `tug_pet-${key}`),
  ...PLANNED_ITEMS.filter(([, type]) => type === 'tug_pet').map(([id]) => id.replace('tug-pet-', 'tug_pet-')),
]);
