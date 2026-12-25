/**
 * Plain-language help for config keys whose effect is not obvious from their name, shown beside the typed editor field
 * in the back office (ka_config_fields.help_text). Player-facing wording stays in zh-TW. Every key here must exist in
 * the schema (`pnpm config:coverage` fails otherwise), so help never describes a key that is gone.
 */
export const CONFIG_FIELD_HELP: Readonly<Record<string, string>> = {
  'rewards.classicV2': '經典大眾題庫、寶箱與重玩獎勵。機率單位為萬分之一，普通、稀有、史詩依序排列。移除覆寫即停用。',
  'rewards.tenCoinsPerCorrect':
    '單人遊戲每答對一題發多少柯基幣：經典十題、主題挑戰，還有沒撐到第一個寶箱的生存挑戰。填 0 就不發。',
  'missions.chestNeeds': '做完幾個任務就能開寶箱，每日和每週一樣。剩下的任務還是有自己的獎勵。',
  'missions.dailyChestLuck':
    '每日寶箱的手氣：times 是柯基幣變幾倍，pct 是機率（百分比）。遊戲裡會把機率寫給玩家看。清空就沒有加倍。',
  'flags.purchases':
    '商城總開關。關閉後，造型館與儲值都不能再有新的購買。已經付款的交易仍會照常入帳、退款仍會處理，已買的俱樂部月卡天數與背包物品都不受影響。',
  'shop.iap.enabled':
    '真錢儲值開關（App Store／Google Play 的汪鑽與禮包）。關閉後只停止新的儲值，造型館用柯基幣或汪鑽購買不受影響。商城總開關（flags.purchases）也必須開啟才會開放儲值。已付款的交易仍會照常入帳、退款仍會處理。',
};
