/**
 * Plain-language help for config keys whose effect is not obvious from their name, shown beside the typed editor field
 * in the back office (ka_config_fields.help_text). Player-facing wording stays in zh-TW. Every key here must exist in
 * the schema (`pnpm config:coverage` fails otherwise), so help never describes a key that is gone.
 */
export const CONFIG_FIELD_HELP: Readonly<Record<string, string>> = {
  'pvp.mc.finalBonusPoints':
    '最後一題答對才額外加固定分數，不與搶快或連對相乘；首發 1,000 分，基本分為 1,000 時尾題基本分等同加倍。',
  'pvp.text.finalBonusPoints': '打字快答最後一題的固定加分，極限攻防不使用。',
  'room.finalBonusDefault': '好友房尾題加分預設開關，房主可與連對獨立設定。',
  'ranked.scoringVersion': 'launch-v1 使用對戰計分欄位的設定，fairness-v1 保留已發布舊規則。僅能在賽季切換時變更版本。',

  'matchmaking.rivals.enabled': '先找真人，等候期滿才由系統安排對手。關閉後只等真人，不影響進行中的對局。',
  'matchmaking.rivals.curve':
    '每列依序為積分、簡單／普通／困難正確率（%）、選擇題反應、回想、每字輸入（毫秒）、不確定時跳過率（%）。積分由低到高排列。',
  'matchmaking.rivals.waitSeconds': '青銅到宗師各一組最短、最長等待秒數。',
  'rewards.classicV2': '經典大眾題庫、寶箱與重玩獎勵。機率單位為萬分之一，普通、稀有、史詩依序排列。移除覆寫即停用。',
  'rewards.tenCoinsPerCorrect':
    '單人遊戲每答對一題發多少柯基幣：經典十題、主題挑戰。生存挑戰的寶箱給得比這少時，會補到這個數。填 0 就不發。',
  'rewards.tenExtraCoinsPerCorrect': '經典十題每答對一題再多發多少柯基幣，加在上一項之上。填 0 就和主題挑戰一樣。',
  'rewards.tenFastCoins':
    '經典十題答對而且答得快，每題再多發多少柯基幣。「快」和寶箱用同一個標準：在時限的百分之幾內作答。填 0 就不發。',
  'rewards.tenAccuracy':
    '經典十題打完後，依正確率再發一次柯基幣，只發達到的最高一級。格式是 [{"pct": 正確率, "coins": 柯基幣}]，由低到高排列。',
  'user.blockedNameWords':
    '暱稱禁用詞，格式是 ["詞一", "詞二"]。髒話、冒充官方和聯絡方式已經內建，這裡只放另外要擋的詞。',
  'missions.chestNeeds': '做完幾個任務就能開寶箱，每日和每週一樣。剩下的任務還是有自己的獎勵。',
  'missions.dailyChestLuck':
    '每日寶箱的手氣：times 是柯基幣變幾倍，pct 是機率（百分比）。遊戲裡會把機率寫給玩家看。清空就沒有加倍。',
  'shop.ads.provider':
    '選 levelplay 使用 LevelPlay，admob 僅供直接串接 Google 的版本。切換前請先完成資料庫 0070、伺服器金鑰與對應 App 版本的實機驗證。none 停止新廣告，已觀看的廣告仍可在期限內領取。mock 僅供開發測試。',
  'flags.rewardedAds':
    '獎勵廣告總開關。關閉會暫停新廣告和待領獎勵。若只想停止新廣告，請將 shop.ads.provider 設為 none。',
  'shop.ads.sessionTtlMs':
    '自建立廣告工作階段開始計時，單位為毫秒。請預留廣告播放、伺服器回傳和玩家補領的時間，預設為 15 分鐘。',
  'flags.purchases':
    '商城總開關。關閉後，造型館與儲值都不能再有新的購買。已經付款的交易仍會照常入帳、退款仍會處理，已買的俱樂部月卡天數與背包物品都不受影響。',
  'shop.iap.enabled':
    '真錢儲值開關（App Store／Google Play 的汪鑽與禮包）。關閉後只停止新的儲值，造型館用柯基幣或汪鑽購買不受影響。商城總開關（flags.purchases）也必須開啟才會開放儲值。已付款的交易仍會照常入帳、退款仍會處理。',
};
