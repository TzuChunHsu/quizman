/**
 * The columns each list opens with. Without a shared preset Directus picks the first few fields, which left 每日經濟 with
 * a currency, a date and an id but no amounts (Owner 2026-12-23). Only a list nobody has a shared default for is set.
 */

/** Match rows the CMS keeps (ops_matches is a copy; game.matches in the game database is the record). */
export const MATCH_ROWS_KEPT = 20_000;

const LISTS = {
  ka_topics: [['name', 'category', 'answer_modes', 'featured_rank', 'status'], 'sort'],
  ka_question_imports: [['title', 'status', 'report', 'date_created'], '-date_created'],
  ka_media: [['thumb', 'kind', 'alt', 'process_note', 'status']],
  ka_survival_drafts: [['name', 'slug', 'total', 'revision', 'date_created'], '-date_created'],
  ka_shop_items: [['name', 'type', 'rarity', 'currency', 'price', 'shop_section', 'status'], 'sort'],
  ka_cosmetic_assets: [['name', 'type', 'asset_id', 'version', 'job_status', 'status']],
  ka_store_products: [['label', 'kind', 'ref_twd', 'gems', 'bonus_gems', 'status'], 'sort'],
  ka_store_skus: [['product_id', 'platform', 'gems', 'visible'], 'gems'],
  ka_official_offers: [['display_name', 'platform', 'product_id', 'starts_at', 'ends_at']],
  ka_achievements: [['title', 'category', 'target', 'reward_coins', 'reward_gems', 'status'], 'sort'],
  ka_missions: [['title', 'period', 'target', 'reward_coins', 'reward_gems', 'status'], 'period'],
  ka_announcements: [['title', 'category', 'starts_at', 'ends_at', 'pinned', 'status'], '-starts_at'],
  ka_mail_campaigns: [['title', 'kind', 'audience', 'starts_at', 'expires_at', 'api_status'], '-starts_at'],
  ka_redeem_campaigns: [['title', 'code_type', 'starts_at', 'ends_at', 'total_limit', 'api_status'], '-starts_at'],
  ka_referral_campaigns: [['title', 'starts_at', 'ends_at', 'api_status'], '-starts_at'],
  ka_push_notifications: [['title', 'kind', 'enabled', 'api_state', 'api_next', 'api_report'], '-priority'],
  ka_push_settings: [['enabled', 'daily_cap', 'quiet_from', 'quiet_to', 'api_report']],
  ops_question_reports: [
    ['question_text', 'reason', 'same_question', 'reported_at', 'status', 'decision'],
    '-reported_at',
  ],
  ops_player_reports: [
    ['reported_name', 'reason', 'total_reports', 'reported_at', 'status', 'decision'],
    '-reported_at',
  ],
  ops_players: [['id', 'payload'], '-cursor'],
  ops_matches: [['id', 'payload'], '-cursor'],
  ops_purchases: [['id', 'payload'], '-cursor'],
  ops_reports: [['id', 'payload'], '-cursor'],
  ops_admin_requests: [['action', 'target_id', 'reason', 'api_status']],
  ops_iap_transactions: [
    ['purchased_at', 'product_id', 'environment', 'status_label', 'needs_review'],
    '-purchased_at',
  ],
  ops_iap_notifications: [['received_at', 'notification_type', 'subtype', 'outcome_label', 'detail'], '-received_at'],
  ops_iap_testers: [['nickname', 'note', 'active', 'added_at']],
  ana_kpi: [['board_label', 'label', 'display', 'status', 'note'], 'sort'],
  ana_activity: [['day', 'dau', 'dau_guests', 'dau_registered', 'wau', 'mau'], '-day'],
  ana_economy_daily: [['day', 'currency_label', 'source_label', 'credited', 'debited', 'net', 'entries'], '-day'],
  ana_topic_stats: [
    ['topic_name', 'window', 'answer_mode', 'difficulty', 'players', 'started', 'pass_rate', 'accuracy'],
  ],
  ana_topic_trend: [['day', 'topic_name', 'players', 'started', 'completed', 'pass_rate'], '-day'],
  ana_question_stats: [
    ['question', 'window', 'answered', 'accuracy', 'avg_answer_s', 'reports', 'flags'],
    '-flag_count',
  ],
  ana_cosmetic_usage: [['id', 'item_type', 'owners', 'equipped', 'on_sale'], '-owners'],
  ana_reports: [['name', 'from_day', 'to_day', 'topic', 'status', 'generated_at'], '-generated_at'],
};

/** The layout of the ka-settings extension: it opens the page with all settings instead of a list of keys. */
export const SETTINGS_LAYOUT = 'ka-settings-open';

export const LIST_COLLECTIONS = [...Object.keys(LISTS), 'ka_config_fields'];

export function listDefaults(collection) {
  if (collection === 'ka_config_fields')
    return { collection, bookmark: null, user: null, role: null, layout: SETTINGS_LAYOUT };
  const [fields, sort] = LISTS[collection];
  return {
    collection,
    bookmark: null,
    user: null,
    role: null,
    layout: 'tabular',
    layout_query: { tabular: { fields, limit: 50, page: 1, ...(sort ? { sort: [sort] } : {}) } },
  };
}

/** Collections of LISTS with no shared default yet. */
export const missingListDefaults = (shared) => {
  const have = new Set(shared.filter((p) => !p.bookmark).map((p) => p.collection));
  return LIST_COLLECTIONS.filter((c) => !have.has(c));
};
