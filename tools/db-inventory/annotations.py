"""Hand-written facts for the database inventory (DBL-01): what each table is for and what happens to it.

catalog.py reads what a database and the code can tell (columns, keys, sizes, readers, writers). This file holds what
only a person can say: why the data exists, whether it duplicates or can be derived from other data, how long it is
kept and why. generate.py joins the two into docs/DATABASE_INVENTORY.md and docs/database_inventory.csv.

Decision classes (Owner final policy, 2026-12-12 §9): KEEP, COMPACT, AGGREGATE, TTL, CACHE, REMOVE. KEEP is never just
"永久": every KEEP row has a KEEP_REASONS entry (business, function or security need), checked by generate.py.
Status: 已實作 (in main before this branch), 本 PR (in branch claude/db-lifecycle-dbl, PR #10), 提案 (needs an
Owner decision, no code), 維持 (no change needed).

Nothing is marked REMOVE only because no code reference was found: write-only tables are idempotency keys, audit
trails or finance records, and are named as such.
"""

from __future__ import annotations

FIELDS = (
    "purpose", "source", "frequency", "duplicate", "derivable", "long_term", "impact", "retention", "condition",
    "method", "backup", "privacy", "sensitive", "decision", "status", "evidence",
)


def A(purpose, source, frequency, duplicate, derivable, long_term, impact, retention, condition, method, backup,
      privacy, sensitive, decision, status, evidence=""):
    return dict(zip(FIELDS, (purpose, source, frequency, duplicate, derivable, long_term, impact, retention, condition,
                             method, backup, privacy, sensitive, decision, status, evidence)))


# Shared wording -------------------------------------------------------------------------------------------------
IMMUTABLE = "0009 觸發器禁止 UPDATE／DELETE；舊題目的判定只能依這裡"
RELEASE_ROW = "每次發布寫一次（每個發布版本一份）"
NO_PII = "不含個資"
DEL_ANON = "帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）"
FIN = "財務／退款／稽核依據"
DAILY_BACKUP = "每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）"
PERMANENT = "永久"


def _content(purpose, extra=""):
    return A(purpose, "CMS 發布（services/api/src/services/releases.ts）", RELEASE_ROW, "否（版本化，主鍵為版本 ID）",
             "否", "是：舊局、對戰、分析與重播都以版本 ID 引用", "刪除會讓舊題目無法判定或重算",
             PERMANENT, "無", "不清理", DAILY_BACKUP, NO_PII, "排名與判題依據（間接）", "KEEP", "維持",
             IMMUTABLE + extra)


def _release_projection(purpose):
    return A(purpose, "CMS 發布", RELEASE_ROW, "部分：同一題在每個發布版本各一列",
             "可由版本表＋發布單重建，但重建需要發布時的清單", "需要：舊發布版本仍可能被進行中或重連的局引用",
             "刪除生效中或近期版本會讓出題失敗", "保留生效中與最近幾個發布版本；更舊的可清理",
             "提案：發布版本被取代超過 90 天且沒有任何進行中局或對戰引用", "提案：按 release_id 整批刪除", DAILY_BACKUP,
             NO_PII, "無", "KEEP", "維持（目前每版約 2,880 列，量小；發布頻率高時再評估）")


ANNOTATIONS: dict[str, dict] = {
    # ------------------------------------------------------------------------------------------------- analytics
    "analytics.exclusions": A(
        "營運排除清單：讓測試帳號或可疑局不進入分析", "後台申請（analytics.ts）", "很少", "否", "否",
        "是（排除決定的紀錄）", "刪除會讓被排除的資料重新進入統計", PERMANENT, "無", "不清理", DAILY_BACKUP,
        "target 可能是 user_id", "稽核（排除理由）", "KEEP", "維持"),
    "analytics.job_state": A(
        "分析投影的游標", "analytics.ts", "每次投影 1 次 UPDATE", "否", "可由事實表重算", "否（只有幾列）",
        "遺失只會讓投影重跑", "固定列數", "無", "不需要", DAILY_BACKUP, NO_PII, "無", "CACHE", "維持"),
    "analytics.topic_answers": A(
        "每題作答事實（題目表現統計）", "analytics.ts 從 solo_answers＋plan 投影", "每題 1 列",
        "與 game.solo_answers 重複（加上題目版本欄位）", "在原始資料存在時可推導；原始資料清理後就不能",
        "Owner 先前要求保留長期統計", "清理會失去逐題歷史表現，主題層級統計不受影響",
        "提案：逐題明細 180 天，之後只保留按題目×日聚合", "提案：day < 今天-180 天",
        "提案：先寫入每題每日聚合表，再分批刪除", "提案：不封存（聚合已足夠）", "以 user_id 關聯；刪帳號時可刪",
        "無", "AGGREGATE", "提案（待 Owner 決定；先前決定為永久保留）",
        "Directus ana_question_stats 只用 7/30/90 天與全部的聚合"),
    "analytics.topic_daily": A(
        "每主題每日聚合", "analytics.ts", "每 10 分鐘 UPSERT", "否（聚合）", "可由 topic_runs 重算", "是",
        "清理會失去長期趨勢", PERMANENT, "無", "不清理", DAILY_BACKUP, "無個資（players 為人數）", "無", "KEEP",
        "維持"),
    "analytics.topic_runs": A(
        "每局分析事實", "analytics.ts 從 solo_runs 投影", "每局 1 列", "與 game.solo_runs 部分重複",
        "solo_runs 存在時可推導", "Owner 要求保留長期統計", "清理後無法重算 topic_daily 的長期資料",
        PERMANENT, "無", "不清理", DAILY_BACKUP, "以 user_id 關聯", "無", "KEEP", "本 PR 修正",
        "本 PR：synthetic 旗標在題目計畫清理後不會被改回（analytics.ts）"),
    # --------------------------------------------------------------------------------------------------- content
    "content.active_release": A(
        "目前生效的發布版本（單列）", "releases.ts", "每次發布", "否", "否", "是", "缺少會無法出題", "單列",
        "無", "不清理", DAILY_BACKUP, NO_PII, "無", "KEEP", "維持"),
    "content.active_release_history": A(
        "生效版本切換紀錄", "releases.ts", "每次發布或回滾", "否", "否", "是（稽核）",
        "刪除會失去回滾與退款判斷依據（credits.ts 讀取）", PERMANENT, "無", "不清理", DAILY_BACKUP,
        "actor 為員工 ID", "稽核", "KEEP", "維持"),
    "content.answer_aliases": _content("填空題可接受的同義答案"),
    "content.answer_negatives": _content("填空題明確判錯的答案"),
    "content.answer_variants": _content("作答變體：難度、作答方式、正確答案", "；本 PR 起題目計畫從這裡取難度"),
    "content.disabled_topic_tiers": A(
        "暫停的主題難度", "admin.ts", "很少", "否", "否", "生效期間", "刪除等於重新開放", "直到解除",
        "解除時刪除", "既有程式", DAILY_BACKUP, NO_PII, "無", "KEEP", "維持"),
    "content.media_versions": _content("圖片版本（R2 物件鍵、雜湊、授權）"),
    "content.prompt_versions": _content("題幹版本"),
    "content.question_versions": _content("題目版本：題目 ID、事實家族、分類、出處",
                                          "；本 PR 起題目計畫從這裡取題目 ID 與分類"),
    "content.release_announcements": _release_projection("發布版本內的公告"),
    "content.release_official_offers": _release_projection("發布版本內的官方優惠"),
    "content.release_shop_items": A(
        "發布版本內的商城物品與價格", "CMS 發布", RELEASE_ROW, "每版一份", "否", "是：訂單與報價引用價格版本",
        "刪除會失去當時價格依據", PERMANENT, "無", "不清理", DAILY_BACKUP, NO_PII, FIN, "KEEP", "維持"),
    "content.release_store_skus": A(
        "發布版本內的平台 SKU → 鑽石", "CMS 發布", RELEASE_ROW, "每版一份", "否", "是", "刪除會失去購買依據",
        PERMANENT, "無", "不清理", DAILY_BACKUP, NO_PII, FIN, "KEEP", "維持"),
    "content.release_topic_variants": _release_projection("發布版本內主題與變體的對應（出題用）"),
    "content.release_topics": _release_projection("發布版本內的主題設定"),
    "content.release_variants": _release_projection("發布版本內可出題的變體與屬性（出題篩選用）"),
    "content.releases": A(
        "發布單：清單雜湊、設定與設定雜湊", "releases.ts", "每次發布", "否", "否",
        "是：每局記錄 release_id 與 config_hash", "刪除會讓舊局無法對應規則", PERMANENT, "無", "不清理",
        DAILY_BACKUP, NO_PII, "排名、獎勵規則依據", "KEEP", "維持"),
    "content.revoked_questions": A(
        "撤下的題目（出題時排除）", "目前只由 SQL 編輯器手動寫入（無程式寫入端）", "很少", "否", "否", "是",
        "刪除等於恢復出題", PERMANENT, "無", "不清理", DAILY_BACKUP, "revoked_by 為員工 ID", "內容安全", "KEEP",
        "維持", "plans.ts、topics.ts 讀取；動態寫入需透過操作文件"),
    "content.store_sku_history": A(
        "每個 SKU 第一次出現的鑽石數（防止已上架 SKU 被改）", "releases.ts", "新 SKU 時", "否", "否", "是",
        "刪除會失去防改價保護", PERMANENT, "無", "不清理", DAILY_BACKUP, NO_PII, FIN, "KEEP", "維持"),
    "content.variant_options": _content("選擇題選項與正確標記"),
    # --------------------------------------------------------------------------------------------------- economy
    "economy.chest_awards": A(
        "關卡寶箱發放（每局每檢查點一次，冪等）", "rewards.ts", "每個檢查點 1 列", "金額也在 ledger",
        "否（breakdown 為當時隨機結果）", "是：獎勵爭議與防重複", "刪除會允許重複發放", PERMANENT, "無", "不清理",
        DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "economy.clawback_items": A(
        "追回明細", "clawback.ts", "每次追回", "否", "否", "是", "刪除會失去追回依據", PERMANENT, "無",
        "不清理（只能附加）", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持", "觸發器禁止修改與刪除"),
    "economy.credit_exchange_quotes": A(
        "遊玩額度兌換報價", "credits.ts", "每次報價", "與 credit_exchanges 部分重複", "否",
        "已使用的需要（被 credit_exchanges 引用）；過期未用的不需要", "刪除被引用的報價會違反外鍵",
        "提案：過期且未使用超過 7 天後刪除", "expires_at < now-7d AND used_at IS NULL AND 無外鍵引用",
        "提案：每分鐘分批刪除", "不需要", DEL_ANON, FIN, "TTL", "提案（DATA_RETENTION_POLICY 提案 3）"),
    "economy.credit_exchanges": A(
        "遊玩額度兌換紀錄", "credits.ts", "每次兌換", "金額也在 ledger", "否", "是", "刪除會失去兌換依據",
        PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持", "沒有程式讀取：屬財務紀錄"),
    "economy.daily_counters": A(
        "每人每日額度計數", "counters.ts", "每次計數動作", "否", "否", "只有當天與近幾天",
        "刪除當天的列會讓額度重置", "提案：day_key 早於 7 天", "day_key < 今天-7",
        "提案：每分鐘分批刪除", "不需要", DEL_ANON, "經濟防濫用", "TTL",
        "提案（需確認報表沒有讀舊 day_key；目前只讀當天）"),
    "economy.early_refunds": A(
        "比購買先到的退款通知", "iap.ts", "很少", "否", "否", "是", "刪除會讓之後到的購買無法沖銷", PERMANENT,
        "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "economy.entry_quotes": A(
        "開局費用報價", "solo.ts", "每次開局前", "與 entry_spends 部分重複", "否",
        "已使用的被 entry_spends 引用；過期未用的不需要", "刪除被引用者會違反外鍵",
        "提案：過期且未使用超過 7 天後刪除", "expires_at < now-7d AND used_at IS NULL AND 未被引用",
        "提案：每分鐘分批刪除", "不需要", DEL_ANON, FIN, "TTL", "提案（DATA_RETENTION_POLICY 提案 3）"),
    "economy.entry_spends": A(
        "開局扣額度與退款", "credits.ts", "每局 1 列", "金額也在 play_credit_ledger", "否", "是",
        "刪除會失去退款依據", PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "economy.equipment": A(
        "玩家目前裝備的外觀", "shop.ts（POST /me/equipment）", "玩家換裝時", "否", "否", "是（玩家權益）",
        "刪除會讓玩家失去設定", "每人每欄位 1 列（有界）", "無", "不清理", DAILY_BACKUP, DEL_ANON, "玩家權益",
        "KEEP", "維持", "API 內找不到讀取端；需確認 App 顯示來源，不刪"),
    "economy.inventory": A(
        "玩家擁有的物品", "shop.ts", "每次取得", "否", "否", "是", "刪除會讓玩家失去購買的物品", PERMANENT, "無",
        "不清理", DAILY_BACKUP, DEL_ANON, "玩家權益／財務", "KEEP", "維持"),
    "economy.ledger": A(
        "金幣與鑽石帳本", "wallet.ts", "每次錢包變動", "否（wallets 為快取餘額）", "否", "是",
        "刪除會失去金額依據", PERMANENT, "無", "不清理（只能附加）", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持",
        "AGENTS.md 只能附加"),
    "economy.pending_entitlements": A(
        "待領取的權益", "credits.ts", "很少", "否", "否", "是（領取或作廢前）", "刪除會讓玩家失去權益", PERMANENT,
        "無", "不清理", DAILY_BACKUP, DEL_ANON, "玩家權益", "KEEP", "維持"),
    "economy.play_credit_ledger": A(
        "遊玩額度帳本", "credits.ts", "每局與每次補充", "否", "否", "是", "刪除會失去額度依據", PERMANENT, "無",
        "不清理（只能附加）", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "economy.play_credit_lots": A(
        "遊玩額度批次（先進先出）", "credits.ts", "每次取得額度", "否", "否", "是", "刪除會讓餘額錯誤", PERMANENT,
        "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "economy.play_credit_state": A(
        "每人遊玩額度餘額與補充時間", "credits.ts", "每次扣或補", "餘額可由 ledger 推導", "部分（餘額）", "是",
        "刪除會讓餘額重置", "每人 1 列（有界）", "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "economy.price_quotes": A(
        "商城報價", "shop.ts", "每次報價", "與 shop_orders 部分重複", "否", "已使用的被引用；過期未用的不需要",
        "刪除被引用者會違反外鍵", "提案：過期且未使用超過 7 天後刪除",
        "expires_at < now-7d AND used_at IS NULL AND 未被引用", "提案：每分鐘分批刪除", "不需要", DEL_ANON, FIN,
        "TTL", "提案（DATA_RETENTION_POLICY 提案 3）"),
    "economy.refund_adjustments": A(
        "退款沖銷與欠款", "iap.ts", "每次退款", "金額也在 ledger", "否", "是", "刪除會失去退款依據", PERMANENT,
        "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持", "沒有程式讀取：屬財務紀錄"),
    "economy.shop_orders": A(
        "商城訂單", "shop.ts", "每次購買", "金額也在 ledger", "否", "是", "刪除會失去購買依據", PERMANENT, "無",
        "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持", "沒有程式讀取：屬財務紀錄"),
    "economy.store_event_inbox": A(
        "平台購買／退款通知收件匣（去重）", "iap.ts", "每則平台通知", "內容已遮蔽（payload_redacted）", "否",
        "是（平台通知重送與爭議）", "刪除會讓重送的通知再處理一次", PERMANENT, "無", "不清理", DAILY_BACKUP,
        "app_user_id 為玩家 ID；內容已遮蔽", FIN, "KEEP", "維持"),
    "economy.store_transactions": A(
        "平台購買交易", "iap.ts", "每次購買", "否", "否", "是", "刪除會失去購買與退款依據", PERMANENT, "無",
        "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "economy.wallets": A(
        "錢包餘額", "wallet.ts", "每次錢包變動", "可由 ledger 推導（快取）", "是", "是", "刪除會讓餘額錯誤",
        "每人每幣別 1 列（有界）", "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    # ------------------------------------------------------------------------------------------------------ game
    "game.activity_lock_events": A(
        "活動鎖狀態變化（除錯與爭議）", "activity-lock.ts", "每次開局、配對、結束", "否", "否",
        "否：鎖本身在 activity_reservations", "清理只影響除錯", "提案：90 天", "at < now-90d",
        "提案：每分鐘分批刪除（觸發器目前禁止刪除，需新遷移允許排程角色刪除）", "不需要", DEL_ANON, "安全（除錯）",
        "TTL", "提案（DATA_RETENTION_POLICY 提案 5）"),
    "game.activity_reservations": A(
        "每人目前的活動鎖", "activity-lock.ts", "每次開局、配對、結束", "否", "否", "只要目前狀態",
        "刪除會讓玩家同時開兩局", "每人 1 列（有界）", "無", "既有程式（狀態更新）", DAILY_BACKUP, DEL_ANON, "安全",
        "KEEP", "維持"),
    "game.blocks": A(
        "玩家封鎖名單", "player.ts", "很少", "否", "否", "是", "刪除會讓封鎖失效", PERMANENT,
        "帳號刪除時刪除（已實作）", "既有程式", DAILY_BACKUP, "帳號刪除時刪除", "安全", "KEEP", "已實作"),
    "game.leaderboard_rank_samples": A(
        "深層名次快照取樣", "leaderboards.ts", "每次重建整批替換", "可由 personal_bests／ratings 重算", "是",
        "否", "遺失只會讓深層名次暫時退回估算", "每次重建替換", "重建時", "整批替換（已實作）", "不需要",
        "以 user_id 關聯", "排名（可重建）", "CACHE", "已實作"),
    "game.leaderboard_rank_snapshots": A(
        "深層名次快照標頭", "leaderboards.ts", "每次重建", "可重建", "是", "否", "遺失會觸發重建",
        "每個排行榜 1 列", "無", "UPSERT", "不需要", NO_PII, "排名（可重建）", "CACHE", "已實作"),
    "game.level_claims": A(
        "等級里程碑獎勵領取（冪等鍵）", "rewards.ts", "每次升級里程碑", "金額也在 ledger", "否", "是",
        "刪除會允許重複領取", PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持",
        "沒有 SELECT：以 INSERT … ON CONFLICT 當冪等鍵"),
    "game.mail_campaigns": A(
        "官方信件（含獎勵）", "mail.ts、clawback.ts", "很少", "否", "否", "是", "刪除會失去發放依據", PERMANENT,
        "無", "不清理", DAILY_BACKUP, NO_PII, FIN, "KEEP", "維持"),
    "game.mail_recipients": A(
        "指定收件人", "mail.ts", "每封指定信件 × 收件人", "否", "否", "是（發放依據）", "刪除會讓指定信件失效",
        PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "game.mail_state": A(
        "玩家讀信與領取紀錄", "mail.ts", "每位玩家每封信", "金額也在 ledger", "否", "是（防重複領取、追回）",
        "刪除會允許重複領取", PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    "game.match_plans": A(
        "對戰題目計畫（含答案鍵的 jsonb）", "matches.ts", "每場對戰 1 列", "題目內容可由版本表取得",
        "部分：題目可由 variant_id 引用", "否：結算後只供除錯", "清理不影響戰績（在 matches／match_players）",
        "提案：對戰結算後 7 天（與單人題目計畫一致）", "matches.settled_at < now-7d 且沒有保留標記",
        "提案：沿用 plan-lifecycle 的分批與保留標記", "不需要", NO_PII, "答案鍵（安全）", "TTL",
        "提案（待 Owner 決定）"),
    "game.match_players": A(
        "對戰每位玩家結果", "settlement.ts", "每場 × 玩家", "否", "否", "是（戰績）", "刪除會失去戰績",
        PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, "排名、獎勵", "KEEP", "維持"),
    "game.matches": A(
        "對戰結果摘要", "settlement.ts", "每場 1 列", "否", "否", "是（戰績）", "刪除會失去戰績", PERMANENT, "無",
        "不清理", DAILY_BACKUP, NO_PII, "排名", "KEEP", "維持"),
    "game.personal_bests": A(
        "個人最高分（排行榜依據）", "solo.ts", "破紀錄時", "可由 solo_runs 推導但成本高", "部分", "是",
        "刪除會失去最高分", "每人每模式 1 列（有界）", "無", "不清理", DAILY_BACKUP, DEL_ANON, "排名", "KEEP",
        "維持"),
    "game.player_awards": A(
        "成就", "stats.ts", "解鎖時", "否", "否", "是", "刪除會失去成就", PERMANENT, "無", "不清理",
        DAILY_BACKUP, DEL_ANON, "玩家權益", "KEEP", "維持"),
    "game.player_stats": A(
        "玩家累計統計", "stats.ts", "每次結算", "可由歷史推導但歷史不永久保存", "否（原始資料會清理）", "是",
        "刪除會失去累計統計", "每人每範圍 1 列（有界）", "無", "不清理", DAILY_BACKUP, DEL_ANON, "玩家權益",
        "KEEP", "維持"),
    "game.profiles": A(
        "玩家資料", "profiles.ts 等", "每次改暱稱、XP、設定", "否", "否", "是", "刪除會讓帳號失效", "每人 1 列",
        "帳號刪除時匿名化（已實作）", "既有程式", DAILY_BACKUP, "暱稱、設定；刪帳號時匿名化", "安全（封禁）",
        "KEEP", "已實作"),
    "game.question_exposures": A(
        "出題紀錄（防重複抽題）", "solo.ts、matches.ts", "每題 1 列", "與題目計畫部分重複", "否", "否",
        "只影響防重複抽題，已證明讀到的內容不變", "30 天（出題還會讀的最多 90 天）",
        "比出題讀取範圍舊且超過 30 天，或超過 90 天", "每分鐘依玩家分頁分批刪除", "不需要（不封存）",
        DEL_ANON, "無", "TTL", "已實作（0028）", "scheduler.db.test.ts"),
    "game.rating_history": A(
        "積分變化", "settlement.ts", "每場排位 × 玩家", "否", "否", "是（排名爭議）", "刪除會失去積分依據",
        PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, "排名", "KEEP", "維持"),
    "game.ratings": A(
        "賽季積分", "settlement.ts", "每場排位", "可由 rating_history 推導", "部分", "是",
        "刪除會失去排名", "每人每賽季每模式 1 列", "無", "不清理", DAILY_BACKUP, DEL_ANON, "排名", "KEEP", "維持"),
    "game.reports": A(
        "玩家檢舉", "player.ts", "很少", "否", "否", "處理期間與之後一段時間", "清理會失去檢舉紀錄",
        "提案：處理完成後 1 年（狀態目前沒有程式更新）", "提案：status 已結案且超過 1 年",
        "提案：分批刪除", "不需要", "帳號刪除時清空 note（已實作）", "安全", "LEGAL HOLD",
        "維持（本 PR 起作為題目計畫保留條件）", "本 PR 新增 reports_context 索引"),
    "game.rooms": A(
        "自訂房間", "matches.ts", "每次建房", "否", "否", "否：關閉後無用途", "清理不影響對戰紀錄（在 matches）",
        "提案：關閉後 30 天", "status = 'CLOSED' AND expires_at < now-30d", "提案：每分鐘分批刪除", "不需要",
        "host_user_id", "無", "TTL", "提案（目前只更新狀態，不刪除，會無限成長）"),
    "game.seasons": A(
        "賽季", "tasks.ts", "每個賽季", "否", "否", "是", "刪除會失去賽季依據", PERMANENT, "無", "不清理",
        DAILY_BACKUP, NO_PII, "排名", "KEEP", "維持"),
    "game.solo_answers": A(
        "單人局逐題作答", "solo.ts", "每題 1 列", "否", "否", "180 天（之後封存到 R2）",
        "戰績、最高分、成就在 solo_runs 等表，不受影響", "180 天後封存再刪；打字原文 30 天後清空",
        "局結束超過 180 天", "封存到私有 R2、讀回驗證後刪除", "R2 封存（目前永久）",
        "打字原文 30 天清空；刪帳號時清空", "無", "COMPACT",
        "已實作（0028）；與 Owner 新原則的落差列在 §4", "archive.db.test.ts"),
    "game.solo_question_plan": A(
        "單人局題目計畫（進行中局需要）", "solo.ts（開局時寫入整局）", "每局 planned_count 列",
        "題目 ID、事實家族、難度、分類與版本表重複", "題目 ID、難度、分類可由 variant_id 推導（版本不可變）",
        "否：只在進行中、重連、結算、分析投影與 7 天除錯窗口需要", "清理不影響戰績與統計（測試證明）",
        "結算或取消後 7 天；有保留標記、未結案檢舉或客服單時延長", "見 docs/adr/0022",
        "每分鐘依局分頁分批刪除，不封存", "不需要（不封存到 R2）", "不含個資（以 run_id 關聯）", "答案順序（安全）",
        "TTL", "本 PR（0029）", "plan-lifecycle.db.test.ts；新列不再寫 question_id／difficulty／category／nonce"),
    "game.solo_runs": A(
        "單人局結果、分數、星數、結算明細", "solo.ts", "每局 1 列＋進行中多次 UPDATE", "否", "否",
        "是（玩家紀錄）", "刪除會失去戰績", PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, "排名、獎勵",
        "KEEP", "維持", "engine_state 在進行中使用；結束後是否可精簡另列提案"),
    "game.stat_events": A(
        "統計結算冪等鍵（防重複計算）", "stats.ts", "每次結算每位玩家", "否", "否",
        "只需涵蓋結算重送的時間窗", "清理後超過時間窗的重送會被重算（實際不會發生）", "提案：30 天",
        "applied_at < now-30d", "提案：每分鐘分批刪除", "不需要", DEL_ANON, "排名（冪等）", "TTL",
        "提案（DATA_RETENTION_POLICY 提案 2）", "沒有 SELECT：以 INSERT … ON CONFLICT 當冪等鍵"),
    "game.topic_progress": A(
        "主題進度與最佳星數", "solo.ts", "每局結算", "可由 solo_runs 推導", "部分", "是",
        "刪除會失去進度", "每人每主題組合 1 列（有界）", "無", "不清理", DAILY_BACKUP, DEL_ANON, "玩家權益",
        "KEEP", "維持"),
    "game.topic_rewards": A(
        "主題獎勵發放（防重複）", "rewards.ts", "每次發獎", "金額也在 ledger", "否", "是", "刪除會允許重複領獎",
        PERMANENT, "無", "不清理", DAILY_BACKUP, DEL_ANON, FIN, "KEEP", "維持"),
    # ------------------------------------------------------------------------------------------------------- ops
    "ops.account_deletion_jobs": A(
        "帳號刪除排程", "profiles.ts、tasks.ts", "每次申請", "否", "否", "是（刪除證明）",
        "刪除會失去已處理的證明", PERMANENT, "無", "不清理", DAILY_BACKUP, "以 user_id 關聯（刪除證明）",
        "隱私稽核", "KEEP", "維持"),
    "ops.action_approvals": A(
        "後台操作審核", "admin.ts", "每次審核", "否", "否", "是", "刪除會失去稽核", PERMANENT, "無",
        "不清理（只能附加）", DAILY_BACKUP, "員工 ID", "稽核", "KEEP", "維持"),
    "ops.admin_action_requests": A(
        "後台操作申請", "admin.ts", "每次申請", "否", "否", "是", "刪除會失去稽核", PERMANENT, "無", "不清理",
        DAILY_BACKUP, "員工 ID、目標玩家 ID", "稽核", "KEEP", "維持"),
    "ops.archive_batches": A(
        "封存批次紀錄", "archive.ts", "每 200 局 1 列", "否", "否", "是（封存稽核與還原索引）",
        "刪除會找不到封存檔", PERMANENT, "無", "不清理", DAILY_BACKUP, "run_ids", "稽核", "KEEP", "已實作"),
    "ops.audit_log": A(
        "稽核紀錄", "admin.ts、releases.ts 等", "每次管理動作", "否", "否", "是", "刪除會失去稽核", PERMANENT,
        "無", "不清理（只能附加）", DAILY_BACKUP, "員工 ID", "稽核", "KEEP", "維持",
        "API 沒有讀取端：由 Owner 在 SQL 編輯器查詢"),
    "ops.data_holds": A(
        "保留標記：爭議或安全案件期間延長題目計畫保存", "Owner 在 SQL 編輯器手動新增與解除（API 只能讀）", "很少",
        "否", "否", "是（案件紀錄）", "刪除會讓保留失效", PERMANENT, "無", "不清理（解除時填 released_at）",
        DAILY_BACKUP, "可能是 user_id", "安全、爭議", "LEGAL HOLD", "本 PR（0029）"),
    "ops.grant_clawbacks": A(
        "發放與追回的對應", "clawback.ts", "每次追回", "否", "否", "是", "刪除會失去追回依據", PERMANENT, "無",
        "不清理（只能附加）", DAILY_BACKUP, NO_PII, FIN, "KEEP", "維持"),
    "ops.idempotency_keys": A(
        "冪等鍵與回應快取", "lib/idempotency.ts", "每個需要冪等的請求", "回應內容重複", "否",
        "只到 expires_at", "清理後同一個鍵可重送", "到 expires_at", "expires_at <= now",
        "每分鐘分批刪除（已實作）", "不需要", "回應可能含玩家資料", "安全", "TTL", "已實作"),
    "ops.job_cursors": A(
        "清理游標", "tasks.ts、plan-lifecycle.ts", "每分鐘", "否", "可重新開始", "否", "遺失只會從頭開始",
        "固定列數", "無", "UPSERT", "不需要", NO_PII, "無", "CACHE", "已實作（0028）"),
    "ops.job_runs": A(
        "排程租約與最後結果", "tasks.ts", "每分鐘", "否", "否", "否", "遺失只會讓下一次重新取得租約", "固定列數",
        "無", "UPSERT", "不需要", NO_PII, "無", "CACHE", "已實作（0027）"),
    "ops.owner_confirmations": A(
        "Owner 自行確認後台操作", "admin.ts", "很少", "否", "否", "是", "刪除會失去稽核", PERMANENT, "無",
        "不清理（只能附加）", DAILY_BACKUP, "Owner ID", "稽核", "KEEP", "維持", "沒有程式讀取：屬稽核紀錄"),
    "ops.projection_outbox": A(
        "給 Directus 營運投影的變更佇列", "solo.ts、settlement.ts、iap.ts 等", "每局、每場、每筆購買",
        "內容與來源表重複", "可由來源表重建", "否：讀取端讀過就不需要", "清理未讀列會讓 CMS 營運資料缺漏",
        "提案：讀取端確認讀過且超過 14 天", "cursor <= 讀取端最後游標 AND created_at < now-14d",
        "提案：記錄讀取端游標後分批刪除", "不需要", "payload 可能含玩家 ID", "營運", "TTL",
        "提案（DATA_RETENTION_POLICY 提案 4；讀取端在 CMS，需與 CMS 任務協調）"),
    "ops.rate_limits": A(
        "持久限流計數", "lib/ratelimit.ts", "低頻動作", "否", "否", "1 天", "無", "1 天", "window_start < now-1d",
        "每分鐘分批刪除（已實作）", "不需要", "actor 可能是網路位址雜湊", "防濫用", "TTL", "已實作"),
    "ops.rate_limits_ephemeral": A(
        "短期限流計數（UNLOGGED）", "lib/ratelimit.ts", "每次作答等", "否", "否", "1 小時",
        "資料庫異常重啟會清空，已核准", "1 小時", "window_start < now-1h", "每分鐘分批刪除（已實作）",
        "不需要（UNLOGGED 不進備份資料）", "actor 為玩家 ID", "防濫用", "TTL", "已實作（0028）"),
    "ops.release_publish_log": A(
        "發布驗證紀錄", "releases.ts", "每次發布", "否", "否", "是（發布稽核）", "刪除會失去發布問題紀錄",
        PERMANENT, "無", "不清理", DAILY_BACKUP, NO_PII, "稽核", "KEEP", "維持", "沒有程式讀取：屬稽核紀錄"),
    "ops.runtime_flags": A(
        "營運開關", "admin.ts", "很少", "否", "否", "是", "刪除會讓開關失效", "固定列數", "到期", "既有程式",
        DAILY_BACKUP, "set_by 為員工 ID", "安全", "KEEP", "維持"),
    "ops.settlement_inbox": A(
        "對戰結算冪等收件匣", "settlement.ts", "每場對戰", "結果也在 matches", "否", "是（重送比對）",
        "刪除會允許同一場用不同內容再結算", PERMANENT, "無", "不清理", DAILY_BACKUP, NO_PII, "排名、獎勵",
        "KEEP", "維持", "result 與 matches 重複；可在之後評估只保留雜湊（COMPACT），需 Owner 決定"),
    "ops.staff": A(
        "員工與角色", "SQL 編輯器手動寫入", "很少", "否", "否", "是", "刪除會讓員工失去權限", "固定列數", "無",
        "不清理", DAILY_BACKUP, "員工 ID", "權限", "KEEP", "維持"),
    "ops.support_requests": A(
        "客服單", "player.ts", "很少", "否", "否", "處理期間與之後一段時間", "清理會失去客服紀錄",
        "提案：1 年（狀態目前沒有程式更新）", "提案：created_at < now-1y", "提案：分批刪除", "不需要",
        "刪帳號時清空 message（已實作）", "客服", "LEGAL HOLD", "維持（本 PR 起作為題目計畫保留條件）"),
    "public.schema_migrations": A(
        "已套用的遷移與檢查碼", "packages/db migrate", "每次套用遷移", "否", "否", "是", "刪除會讓遷移重跑",
        PERMANENT, "無", "不清理", DAILY_BACKUP, NO_PII, "無", "KEEP", "維持"),
}


# Stores that are not tables in the game database ----------------------------------------------------------------
# (asset, kind, purpose, writer / where, growth, retention now, decision, status, evidence)
OTHER_ASSETS = [
    ("auth.users / auth.identities", "Supabase Auth", "登入帳號與 Google／Facebook／Apple 身分", "Supabase Auth",
     "每位玩家 1 列", "永久（帳號刪除流程目前不刪 auth 帳號，由 Supabase 管理）", "KEEP", "維持",
     "備份含 auth.*（services/backup/container/backup.mjs）；是否在刪帳號時一併刪除登入帳號需 Owner 決定"),
    ("auth.sessions / auth.refresh_tokens", "Supabase Auth", "登入工作階段", "Supabase Auth",
     "每次登入", "由 Supabase 依權杖期限管理", "TTL", "維持（Supabase 管理）", "不在我們的程式範圍"),
    ("auth.audit_log_entries", "Supabase Auth", "Supabase 的登入稽核", "Supabase Auth", "每次登入事件",
     "Supabase 管理；會隨登入次數成長", "TTL", "提案：確認 Supabase 專案設定的保存期限",
     "不在本專案遷移內，不能由程式清理"),
    ("Directus 自訂 ka_*（13 個）", "Directus（CMS 資料庫）", "題庫、發布單、設定、信件草稿", "CMS 編輯",
     "隨題庫成長", "永久（內容來源）", "KEEP", "維持", "infra/directus/schema/collections.json"),
    ("Directus ops_*（7 個）", "Directus", "營運唯讀投影與後台申請", "CMS 同步自 projection_outbox", "每局、每場",
     "投影表：永久；可由遊戲資料庫重建", "CACHE", "提案：投影表只保留近期（例如 90 天），需 CMS 任務實作",
     "infra/directus/schema/collections.json；CMS 檔案由 CMS 任務負責"),
    ("Directus ana_*（4 個）", "Directus", "分析結果（每 10 分鐘或每小時同步）", "CMS 同步", "固定或每日",
     "可重建", "CACHE", "維持", "ana_topic_trend 只保留近 90 天"),
    ("Directus ka_cms_migrations / ka_cms_access_reports", "Directus", "CMS 權限遷移與每次啟動的檢查報告",
     "CMS 啟動", "每次 CMS 啟動 1 列（報告）", "永久", "TTL",
     "提案：啟動報告保留 90 天（需 CMS 任務實作）", "每次容器重啟都會寫一列"),
    ("directus_activity / directus_revisions", "Directus 系統", "CMS 每次編輯的活動與修訂", "Directus",
     "每次編輯", "目前沒有設定保存期限（環境變數未設），會無限成長", "TTL",
     "提案：在 CMS 任務中啟用 Directus 的保存期限設定（RETENTION_ENABLED 等，需依官方文件確認變數與預設值）",
     "services/cms/src/directus-env.ts 沒有 RETENTION 設定"),
    ("directus_sessions", "Directus 系統", "CMS 登入工作階段", "Directus", "每次登入",
     "依 REFRESH_TOKEN_TTL 過期", "TTL", "維持", "Directus 設定"),
    ("directus_files / directus_users / directus_roles 等", "Directus 系統", "檔案中繼資料、員工帳號、權限",
     "Directus", "很少", "永久", "KEEP", "維持", ""),
    ("Durable Object：room-do", "Durable Objects Storage", "對戰房間進行中狀態", "services/realtime",
     "每場對戰", "對戰結束後清除（以 DO 程式為準）", "TTL", "維持", "結果在遊戲資料庫結算"),
    ("Durable Object：matchmaker（queue-v2）", "Durable Objects Storage", "排位排隊", "services/realtime",
     "排隊中玩家", "離隊或配對後刪除", "TTL", "維持", ""),
    ("Durable Object：ticket-guard", "Durable Objects Storage", "連線票證防重放", "services/realtime",
     "每張票證", "票證過期後刪除", "TTL", "維持", ""),
    ("R2 quizman-media-staging（媒體）", "R2", "題目圖片（內容雜湊檔名）", "CMS 媒體處理", "隨題庫成長",
     "永久（被不可變版本引用）", "KEEP", "維持", ""),
    ("R2 archive/solo_answers/v1/", "R2", "作答明細封存", "jobs/archive.ts", "每 200 局 1 個檔",
     "目前永久", "TTL", "提案：依 Owner 新原則（不將無價值資料永久放 R2），封存檔設定期限或停止封存（§4）",
     "DATA_RETENTION_POLICY.md"),
    ("R2 quizman-cms-media", "R2", "CMS 原圖", "CMS", "隨上傳", "永久", "KEEP",
     "提案：未被任何題目版本引用的原圖可定期清理（需 CMS 任務）", ""),
    ("R2 quizman-backups", "R2／備份", "每日加密備份（遊戲＋CMS）", "services/backup",
     "每天 2 個檔", "14 天＋每月 1 日保留 6 個月", "TTL", "已實作",
     "備份大小隨資料庫成長；永久資料越少，每日備份流量越小"),
    ("Workers Logs", "Cloudflare", "Worker 執行紀錄", "Cloudflare", "每個請求取樣", "依 Cloudflare 方案",
     "TTL", "維持", "程式不記錄 service_role、權杖或答案"),
    ("記憶體快取（variant-cache、config-provider）", "Worker 記憶體", "題目與設定快取", "API Worker",
     "每個執行個體", "Worker 重啟即清空", "CACHE", "維持", ""),
]


# Final policy (Owner 2026-12-12, DBL-03..DBL-09) ------------------------------------------------------------------
# Entries written for the DBL-02 inventory are updated here to what branch claude/db-lifecycle-dbl implements.
def _set(name, **fields):
    ANNOTATIONS[name] = {**ANNOTATIONS[name], **fields}


HOLD_RULE = "結算（或取消且已退款）後；有保留標記、未結案檢舉或未結案客服單時不刪（不論多久）"
_set("game.solo_answers", long_term="否：成績、獎勵、成就、排行與分析都已寫入其他表後就沒有用途",
     retention="結算後 7 天刪除；打字原文最多 7 天", condition=HOLD_RULE + "；分析已彙總",
     method="每分鐘依局分批刪除（與題目計畫同一交易），不封存", backup="不封存到 R2（Owner 取消 180 天封存）",
     privacy="打字原文 7 天清空；刪帳號時清空", decision="TTL", status="本 PR（DBL-03）",
     evidence="lifecycle.db.test.ts")
_set("game.solo_question_plan", retention="結算後 7 天（與作答明細同一交易刪除）", condition=HOLD_RULE,
     status="本 PR（0029、DBL-03）", evidence="lifecycle.db.test.ts")
_set("analytics.topic_answers", long_term="否：30 天內提供逐題明細，之後只需要每日逐題彙總",
     retention="30 天（台北日期）", condition="該日先重建每日逐題彙總並把明細界線移過該日，之後才刪",
     method="排程每 5 分鐘一日一日處理，每批 5,000 列", backup="不需要", privacy="含 user_id：30 天後刪除",
     decision="AGGREGATE", status="本 PR（DBL-09）", evidence="analytics-detail.db.test.ts")
_set("analytics.topic_runs", long_term="是（提案待 Owner 確認）：首次遊玩、不重複玩家、首次通關次數與精通人數需要每局事實",
     privacy="以 user_id 關聯（逐局，不含逐題作答）；是否在 400 天後移除 user_id 待 Owner 決定",
     status="本 PR（新增 prompt_types，讓媒體篩選不需要明細）")
_set("game.match_plans", long_term="否：結算後只在重連與客服調查期間需要",
     retention="結算後 7 天；沒有對戰紀錄的計畫 14 天", condition="對戰或任一玩家有保留標記、未結案檢舉或客服單時不刪",
     method="排程分批刪除；新計畫只存選題與選項順序（v2），完整內容由不可變版本重建",
     decision="TTL", status="本 PR（DBL-04）", evidence="lifecycle-prune.db.test.ts；matches.db.test.ts")
_set("game.rooms", retention="關閉後 30 天", condition="status = CLOSED 且關閉超過 30 天",
     method="排程分批刪除", decision="TTL", status="本 PR（DBL-05）", evidence="lifecycle-prune.db.test.ts")
for q in ("economy.entry_quotes", "economy.price_quotes", "economy.credit_exchange_quotes"):
    _set(q, retention="過期且未使用超過 7 天後刪除", condition="used_at IS NULL AND expires_at < now()-7d（RLS 限定）",
         method="排程分批刪除；已使用的報價跟著交易紀錄永久保留", status="本 PR（DBL-05）",
         evidence="lifecycle-prune.db.test.ts；RESTRICTIVE 刪除政策")
_set("economy.daily_counters", retention="日期列 8 天後刪除；'once' 一次性發放標記永久",
     condition="day_key 為日期且早於 8 天（RLS 限定）", method="排程分批刪除", status="本 PR（DBL-05）",
     evidence="lifecycle-prune.db.test.ts")
_set("game.stat_events", long_term="否：結算本身的狀態檢查已防止重複（見 DATA_RETENTION_POLICY）",
     retention="30 天", condition="applied_at < now()-30d（RLS 限定）", method="排程分批刪除",
     status="本 PR（DBL-05）", evidence="lifecycle.db.test.ts：清除後重送同一題不會重複計分")
_set("game.activity_lock_events", retention="一般事件 90 天；管理員、封鎖與有保留標記的玩家不刪",
     condition="at < now()-90d AND actor <> 'admin' AND 沒有 USER 保留標記（觸發器與 RLS 雙重限定）",
     method="排程分批刪除；UPDATE 仍全部禁止，其他 append-only 表不變", status="本 PR（DBL-07）",
     evidence="lifecycle-prune.db.test.ts")
_set("ops.projection_outbox", retention="CMS 確認讀過且超過 14 天",
     condition="cursor <= 所有讀取端確認游標的最小值 AND created_at < now()-14d；沒有讀取端時不刪",
     method="CMS 每次讀完回報游標（/internal/ops/projection/ack），排程分批刪除；遺失時可整批重同步",
     status="本 PR（DBL-06）；單人局 'run' 列不再寫入（CMS 從未儲存）", evidence="projection.db.test.ts")
_set("game.reports", decision="KEEP", long_term="處理期間必須保留；結案後保存期待 Owner 決定（提案 1 年）",
     retention="未結案：永遠不因時間失去保護；結案後：提案 1 年", condition="提案：status 已結案且超過 1 年",
     status="維持（本 PR 起是作答明細與對戰計畫的保留條件）")
_set("ops.support_requests", decision="KEEP", long_term="處理期間必須保留；結案後保存期待 Owner 決定（提案 1 年）",
     retention="未結案：永遠不因時間失去保護；結案後：提案 1 年", condition="提案：status 已結案且超過 1 年",
     status="維持（本 PR 起是作答明細與對戰計畫的保留條件）")
_set("ops.data_holds", decision="KEEP", status="本 PR（0029、0030：可指定對戰）")
_set("ops.archive_batches", long_term="封存已取消；保留既有紀錄作為 R2 清理清冊",
     method="不清理（R2 舊封存檔依 OWNER_SETUP_REQUIRED 的清理計畫處理後，可再決定）",
     status="本 PR：寫入程式移除，執行角色改為唯讀")

_set("game.solo_runs", decision="COMPACT", long_term="是：玩家的遊玩紀錄，也是結算只做一次的依據（settled_at）",
     retention="永久保留列；經典模式結束 7 天後刪除只在遊玩中需要的引擎狀態（segment、levelMultTenths、pendingLevelClear）",
     condition=HOLD_RULE, method="與作答明細同一交易更新", status="本 PR（§9 COMPACT）",
     evidence="lifecycle.db.test.ts：歷史、統計、最高分前後相同")
ANNOTATIONS["analytics.question_daily"] = A(
    "每日逐題彙總（不含玩家 ID）：答題數、正確率、平均時間、選項分布", "analytics.rebuild_question_daily（由明細重建）",
    "每 5 分鐘重建當日受影響的主題", "否（明細刪除後是唯一來源）", "明細仍在的 30 天內可重建", "是：題目品質長期統計",
    "刪除會失去逐題長期統計", "永久（不含個資）", "無", "不清理", DAILY_BACKUP, NO_PII, "無", "KEEP", "本 PR（DBL-09）",
    "analytics-detail.db.test.ts")
ANNOTATIONS["analytics.question_daily_corrections"] = A(
    "明細刪除後的人工修正（帶正負號的差額）", "Owner 於 SQL 編輯器新增", "很少", "否", "否", "是：修正的稽核紀錄",
    "刪除會讓報表回到修正前", "永久", "無", "不清理（append-only）", DAILY_BACKUP, NO_PII, "稽核", "KEEP", "本 PR（DBL-09）",
    "analytics-detail.db.test.ts")
ANNOTATIONS["ops.projection_consumers"] = A(
    "投影讀取端最後確認的游標", "CMS 回報（/internal/ops/projection/ack）", "每次同步", "否", "否",
    "只要目前值", "刪除會停止 outbox 清理（安全方向）", "每個讀取端 1 列", "無", "不清理", DAILY_BACKUP, NO_PII, "無",
    "CACHE", "本 PR（DBL-06）", "projection.db.test.ts")
ANNOTATIONS["ops.projection_resyncs"] = A(
    "投影重同步工作（進度與紀錄）", "CMS 申請（/internal/ops/projection/resync）", "很少", "否", "否",
    "否：只需要進行中與近期紀錄", "無", "提案：完成後 90 天", "finished_at < now()-90d", "提案：排程刪除",
    "不需要", NO_PII, "無", "TTL", "本 PR（DBL-06；清理待實作）", "projection.db.test.ts")

# Why each KEEP table must stay (Owner §9: KEEP is not "forever" without a reason). generate.py refuses a KEEP row
# without one.
_CONTENT_WHY = "功能：舊局、對戰、重播與分析以不可變的版本 ID 判題與重算；刪除會讓已結算的成績無法驗證"
_FIN_WHY = "財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要"
_PLAYER_WHY = "功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料"
_RELEASE_WHY = "功能：進行中或重連的局可能引用舊發布版本；量小，發布頻率高時再評估按版本清理"
KEEP_REASONS: dict[str, str] = {
    "game.solo_runs": "功能：玩家看得到的遊玩紀錄，也是結算只做一次的依據（settled_at）",
    "analytics.exclusions": "安全與稽核：被排除的作弊或測試資料不可重新進入統計",
    "analytics.topic_daily": "功能：每日、每週、每月與全期主題統計的彙總來源（不含玩家 ID）",
    "analytics.topic_runs": "功能：不重複玩家、首次遊玩與首次通關需要逐局事實（逐題明細已改為 30 天）",
    "analytics.question_daily": "功能：逐題長期統計（正確率、時間、選項分布）的唯一來源，不含玩家 ID",
    "analytics.question_daily_corrections": "稽核：人工修正的來源與理由",
    "content.active_release": "功能：目前生效的發布版本（單列）",
    "content.active_release_history": "稽核：何時切換到哪個版本",
    "content.disabled_topic_tiers": "功能：停用中的主題難度（解除後刪除）",
    "content.release_shop_items": "財務：訂單與報價引用當時的價格版本",
    "content.release_store_skus": "財務：商店交易引用當時的商品設定",
    "content.releases": "功能與稽核：每局記錄 release_id 與 config_hash",
    "content.revoked_questions": "安全：撤回的題目不可再出現",
    "content.store_sku_history": "財務：商品價格變更紀錄",
    "economy.equipment": _PLAYER_WHY + "（每人每欄位 1 列，有界）",
    "economy.wallets": _FIN_WHY + "（每人每幣別 1 列，有界）",
    "economy.play_credit_state": _FIN_WHY + "（每人 1 列，有界）",
    "economy.pending_entitlements": _FIN_WHY + "（領取或作廢前）",
    "game.activity_reservations": "功能：一人一活動的鎖（每人 1 列，有界）",
    "game.blocks": "安全：玩家封鎖設定",
    "game.match_players": _PLAYER_WHY + "（對戰戰績）",
    "game.matches": _PLAYER_WHY + "（對戰戰績與結算防重複的主鍵）",
    "game.personal_bests": _PLAYER_WHY + "（每人每模式 1 列，有界）",
    "game.player_stats": _PLAYER_WHY + "（每人每範圍 1 列，有界）",
    "game.profiles": _PLAYER_WHY + "（刪帳號時匿名化）",
    "game.rating_history": "排名：排位分數爭議與賽季結算的依據",
    "game.ratings": "排名：目前排位分數（每人每賽季每模式 1 列）",
    "game.reports": "安全：處理中的檢舉不可因時間失去保護；結案後保存期待 Owner 決定",
    "game.seasons": "排名：賽季定義",
    "game.topic_progress": _PLAYER_WHY + "（每人每主題組合 1 列，有界）",
    "game.topic_rewards": _FIN_WHY + "（主題獎勵只發一次）",
    "game.level_claims": _FIN_WHY + "（等級獎勵只領一次）",
    "game.mail_campaigns": _FIN_WHY + "（信件附件發放）",
    "game.mail_recipients": _FIN_WHY + "（信件附件發放對象）",
    "game.mail_state": _FIN_WHY + "（防重複領取、追回）",
    "game.player_awards": _PLAYER_WHY + "（成就）",
    "ops.account_deletion_jobs": "隱私與稽核：帳號刪除的證明",
    "ops.action_approvals": "安全與稽核：雙人核准紀錄（append-only）",
    "ops.admin_action_requests": "安全與稽核：管理操作申請",
    "ops.archive_batches": "稽核：既有 R2 封存檔的清冊，清理計畫需要",
    "ops.audit_log": "安全與稽核：append-only 稽核紀錄",
    "ops.data_holds": "安全與法律：調查期間保留資料的依據",
    "ops.grant_clawbacks": _FIN_WHY,
    "ops.owner_confirmations": "稽核：Owner 確認紀錄",
    "ops.release_publish_log": "稽核：發布紀錄",
    "ops.runtime_flags": "功能：營運開關（固定列數）",
    "ops.settlement_inbox": "功能：對戰結算只做一次（重送比對）",
    "ops.staff": "安全：員工角色（固定列數）",
    "ops.support_requests": "安全：處理中的客服單不可因時間失去保護；結案後保存期待 Owner 決定",
    "public.schema_migrations": "功能：已套用的遷移與檢查碼",
}
for _n, _a in ANNOTATIONS.items():
    if _a["decision"] not in ("KEEP", "COMPACT") or _n in KEEP_REASONS:
        continue
    if _n.startswith("content.release_") and "發布版本" in _a["long_term"]:
        KEEP_REASONS[_n] = _RELEASE_WHY
    elif _n.startswith("content."):
        KEEP_REASONS[_n] = _CONTENT_WHY
    elif _n.startswith("economy."):
        KEEP_REASONS[_n] = _FIN_WHY


# Assets outside the game database, final policy (DBL-04, DBL-08, §11). Replaces the DBL-02 rows of the same name.
_ASSET_UPDATES = {
    "Directus ops_*（7 個）": ("Directus", "營運唯讀投影與後台申請", "CMS 同步自 projection_outbox", "每場對戰、每筆購買、每位改名玩家",
                           "投影表可由遊戲資料庫整批重同步（/internal/ops/projection/resync）", "CACHE",
                           "本 PR：CMS 回報游標、outbox 14 天清理、整批重同步；CMS 端保存期限提案 90 天（CMS 任務）",
                           "單人局沒有投影表（ops_runs 不存在），所以 'run' 列不再寫入"),
    "Directus ka_cms_migrations / ka_cms_access_reports": (
        "Directus", "CMS 權限遷移與每次啟動的檢查報告", "CMS 啟動", "每次 CMS 啟動 1 列（報告）", "目前永久", "TTL",
        "提案：啟動報告保留 90 天、遷移紀錄永久（CMS 任務實作）", "infra/directus/checks/retention_report.sql 可量測"),
    "directus_activity / directus_revisions": (
        "Directus 系統", "CMS 每次編輯的活動與修訂", "Directus", "每次編輯",
        "目前沒有設定（RETENTION_ENABLED 預設 false），會無限成長", "TTL",
        "提案：RETENTION_ENABLED=true、ACTIVITY_RETENTION=90d、REVISIONS_RETENTION=30d、FLOW_LOGS_RETENTION=30d"
        "（Directus 官方設定，由 Directus 自己的排程刪除；不直接刪系統表；需 CMS 任務改 services/cms/src/directus-env.ts）",
        "Directus 官方文件 Configuration › Logging › Log Retention"),
    "directus_sessions": ("Directus 系統", "CMS 登入工作階段", "Directus", "每次登入", "依 REFRESH_TOKEN_TTL 過期",
                          "TTL", "維持；過期列數以 retention_report.sql 確認", "Directus 設定"),
    "Directus ka_question_imports / ana_reports": (
        "Directus", "題目匯入暫存（含整份 CSV）與自訂分析報表（CSV 存在 CMS 媒體）", "CMS 編輯", "每次匯入或報表",
        "目前永久", "TTL", "提案：匯入完成 30 天後刪除 csv 內容；報表與其 CSV 檔 90 天（CMS 任務實作）",
        "不含玩家個資（報表是彙總）"),
    "Durable Object：room-do": ("Durable Objects Storage", "對戰房間進行中狀態", "services/realtime", "每場對戰",
                               "結束且沒有待重送結算後 24 小時刪除，只留墓碑（closed）", "TTL", "本 PR（DBL-04）",
                               "room-do.test.ts；結果在遊戲資料庫結算"),
    "R2 archive/solo_answers/v1/": ("R2", "舊的作答明細封存（Owner 已取消封存）", "已移除（jobs/archive.ts 刪除）",
                                    "不再新增", "既有檔案待清理", "REMOVE",
                                    "本 PR 停止寫入；清理計畫：Owner 核對 ops.archive_batches 清冊後只刪此前綴，不刪整個 bucket",
                                    "OWNER_SETUP_REQUIRED.md"),
    "R2 quizman-cms-media": ("R2", "CMS 原圖與報表 CSV", "CMS", "隨上傳", "永久", "KEEP",
                             "提案：未被任何題目版本或報表引用的檔案先列報告，Owner 核准後清理（CMS 任務）",
                             "retention_report.sql 列出未引用檔案（只讀）"),
    "R2 quizman-backups": ("R2／備份", "每日加密備份（遊戲＋CMS），只供災難復原", "services/backup", "每天 2 個檔",
                           "每日 14 份、每週（週日）8 份、每月（1 日）6 份；到期刪除", "TTL", "本 PR（新增每週輪替）",
                           "財務稽核依遊戲資料庫的永久財務表，不依賴舊備份"),
}
OTHER_ASSETS = [(a[0], *_ASSET_UPDATES[a[0]]) if a[0] in _ASSET_UPDATES else a for a in OTHER_ASSETS]
_have = {a[0] for a in OTHER_ASSETS}
OTHER_ASSETS += [(k, *v) for k, v in _ASSET_UPDATES.items() if k not in _have]
