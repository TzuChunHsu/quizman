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
  rarity: 'common' | 'rare' | 'epic' | 'legendary',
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
  // round 7 (Owner 2026-12-25): six themes, each also sold as a set, and two legendary animals
  ['battle-bg-after-school', 'battle_background', '放學後操場', '夕陽、跑道，還有一顆沒收的籃球。', 'common'],
  ['vs-banner-chalk-duel', 'vs_banner', '黑板對決', '粉筆灰在黑板正中央炸開。', 'common'],
  ['victory-paper-planes', 'victory_animation', '紙飛機齊飛', '一疊紙飛機繞圈衝上天。', 'common'],
  ['answer-effect-chalk-check', 'answer_effect', '粉筆大圈', '粉筆畫一個大圈，抖落一地粉筆灰。', 'common'],
  ['battle-bg-retro-tv', 'battle_background', '老攝影棚', '棚燈、收音桿和兩台老攝影機。', 'common'],
  ['vs-banner-film-duel', 'vs_banner', '膠捲對決', '兩捲電影膠捲迎面撞上。', 'common'],
  ['victory-marquee-lights', 'victory_animation', '燈牌全亮', '一圈復古燈泡依序點亮。', 'common'],
  ['answer-effect-light-bulb', 'answer_effect', '燈泡亮了', '答對的那一秒，燈泡亮了。', 'common'],
  ['battle-bg-breakfast-shop', 'battle_background', '清晨早餐店', '煎台冒著煙，蛋餅快好了。', 'common'],
  ['vs-banner-griddle-duel', 'vs_banner', '煎台對決', '荷包蛋對上蘿蔔糕。', 'common'],
  ['victory-egg-crepe-toss', 'victory_animation', '蛋餅拋接', '蛋餅在空中翻一圈，穩穩落下。', 'common'],
  ['battle-bg-south-beach', 'battle_background', '南國沙灘', '椰子樹、衝浪板和一片海。', 'rare'],
  ['vs-banner-wave-duel', 'vs_banner', '浪花對決', '兩道大浪撞在正中央。', 'rare'],
  ['victory-water-splash', 'victory_animation', '水花沖天', '水柱沖起，灑下一道彩虹。', 'rare'],
  ['answer-effect-wave-ring', 'answer_effect', '浪花圈', '一圈海浪往外推開。', 'rare'],
  ['profile-bg-coral-reef', 'profile_background', '珊瑚海底', '海龜慢慢游過珊瑚礁。', 'rare'],
  ['battle-bg-snow-cable', 'battle_background', '雪夜纜車', '纜車滑過雪山，山屋亮著燈。', 'epic'],
  ['vs-banner-ice-duel', 'vs_banner', '冰晶對決', '兩道冰柱在中央碎裂。', 'epic'],
  ['victory-snowball', 'victory_animation', '雪球紛飛', '雪球砸成一朵大雪花。', 'epic'],
  ['profile-bg-hot-spring', 'profile_background', '溫泉旅館', '紙燈籠下，一池冒煙的溫泉。', 'epic'],
  ['battle-bg-dragon-hall', 'battle_background', '金龍殿堂', '金龍盤柱，香煙繞著藻井。', 'legendary'],
  ['vs-banner-dragon-phoenix', 'vs_banner', '龍鳳對決', '金龍對朱鳳，搶同一顆寶珠。', 'legendary'],
  ['victory-golden-dragon', 'victory_animation', '金龍騰空', '金龍盤旋而上，灑下滿場金粉。', 'legendary'],
  ['answer-effect-dragon-scale', 'answer_effect', '龍鱗金光', '金鱗一片片翻開，最後閃一道光。', 'legendary'],
  ['profile-bg-cloud-palace', 'profile_background', '雲海金殿', '石橋穿過雲海，通往金色大殿。', 'legendary'],
  ['tug-pet-clouded-leopard', 'tug_pet', '雲豹', '坐著就有氣勢，咬住就不鬆口。', 'legendary'],
  ['tug-pet-blue-magpie', 'tug_pet', '台灣藍鵲', '長尾巴一甩，整條繩子跟著走。', 'legendary'],
];

/** The themes as sets: id, name, what it says on the shelf, rarity and its items. The price follows from the items. */
export const THEME_SETS: readonly (readonly [
  id: string,
  name: string,
  description: string,
  rarity: 'common' | 'rare' | 'epic' | 'legendary',
  items: readonly string[],
])[] = [
  [
    'bundle-after-school',
    '放學後校園套組',
    '操場背景、黑板橫幅、紙飛機勝利動畫與粉筆大圈特效。',
    'common',
    ['battle-bg-after-school', 'vs-banner-chalk-duel', 'victory-paper-planes', 'answer-effect-chalk-check'],
  ],
  [
    'bundle-retro-tv',
    '復古電視台套組',
    '老攝影棚背景、膠捲橫幅、燈牌勝利動畫與燈泡特效。',
    'common',
    ['battle-bg-retro-tv', 'vs-banner-film-duel', 'victory-marquee-lights', 'answer-effect-light-bulb'],
  ],
  [
    'bundle-breakfast-shop',
    '巷口早餐店套組',
    '早餐店背景、煎台橫幅與蛋餅勝利動畫。',
    'common',
    ['battle-bg-breakfast-shop', 'vs-banner-griddle-duel', 'victory-egg-crepe-toss'],
  ],
  [
    'bundle-south-beach',
    '海島夏天套組',
    '沙灘背景、浪花橫幅、水花勝利動畫、浪花圈特效與珊瑚海底玩家頁背景。',
    'rare',
    [
      'battle-bg-south-beach',
      'vs-banner-wave-duel',
      'victory-water-splash',
      'answer-effect-wave-ring',
      'profile-bg-coral-reef',
    ],
  ],
  [
    'bundle-snow-cable',
    '雪夜溫泉套組',
    '雪夜纜車背景、冰晶橫幅、雪球勝利動畫與溫泉旅館玩家頁背景。',
    'epic',
    ['battle-bg-snow-cable', 'vs-banner-ice-duel', 'victory-snowball', 'profile-bg-hot-spring'],
  ],
  [
    'bundle-dragon-hall',
    '金龍殿堂套組',
    '金龍殿堂背景、龍鳳橫幅、金龍勝利動畫、龍鱗特效與雲海金殿玩家頁背景。',
    'legendary',
    [
      'battle-bg-dragon-hall',
      'vs-banner-dragon-phoenix',
      'victory-golden-dragon',
      'answer-effect-dragon-scale',
      'profile-bg-cloud-palace',
    ],
  ],
];

/** Asset ids of every tug-of-war animal whose picture ships inside the app (apps/mobile/src/lib/tug-pets-art.ts). */
export const BUNDLED_TUG_PETS: ReadonlySet<string> = new Set([
  ...TUG_PETS.map(([key]) => `tug_pet-${key}`),
  ...PLANNED_ITEMS.filter(([, type]) => type === 'tug_pet').map(([id]) => id.replace('tug-pet-', 'tug_pet-')),
]);
