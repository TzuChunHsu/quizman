import releaseText from './release.zh-TW.json' with { type: 'json' };
// Pure manifest builder (no Directus imports) — unit tested with node:test.
// IDs of immutable game rows are DERIVED from content hashes, so editing an approved question always yields a new
// version id instead of mutating a published one.
import { readable } from './question-length.js';
import { createHash, createHmac } from 'node:crypto';
import { COSMETIC_TYPE_DATA } from './cosmetic-registry.js';

export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
}
export const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

/** sha256(canonicalJson(v)) of a large object, one list entry at a time: the whole text of a release is over 50 MB. */
export function canonicalHash(v) {
  const h = createHash('sha256');
  const keys = Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort();
  keys.forEach((k, i) => {
    h.update(`${i ? ',' : '{'}${JSON.stringify(k)}:`, 'utf8');
    if (!Array.isArray(v[k])) return h.update(canonicalJson(v[k]), 'utf8');
    h.update('[');
    v[k].forEach((x, n) => h.update(`${n ? ',' : ''}${canonicalJson(x)}`, 'utf8'));
    return h.update(']');
  });
  return h.update(keys.length ? '}' : '{}').digest('hex');
}

/** Deterministic RFC-4122-shaped UUID (v4 layout) from a name — stable across publishes for identical content. */
export function derivedUuid(...parts) {
  const h = sha256(parts.join('|'));
  const v = (parseInt(h[16], 16) & 0x3) | 0x8;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${v.toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const iso = (d) => (d ? new Date(d).toISOString() : undefined);

/** Asset version id of a ka_cosmetic_assets row: stable for the same asset id, version number and files (ASSET-06). */
export function cosmeticVersionId(row) {
  return derivedUuid('cav', row.asset_id, String(row.version), sha256(canonicalJson(row.files ?? {})));
}

/** Types the game no longer has (home themes, migration 0063). Their old rows stay in the CMS; the API refuses them. */
const REMOVED_TYPES = new Set(['home_theme']);

/**
 * Shop items in a release (ASSET-08, KI-SHOP-04). A retired item stays in the manifest so the players who own it keep
 * seeing its art, with availableTo at the moment it was retired so nobody else can buy it. Its art version stays
 * linked; a version that was retired later still renders for owners.
 */
function shopEntries(cms, now) {
  const versions = new Map((cms.cosmeticAssets ?? []).map((v) => [v.id, v]));
  const used = new Map();
  const items = cms.shopItems
    .filter((s) => (s.status === 'approved' || s.status === 'retired') && !REMOVED_TYPES.has(s.type))
    .map((s) => {
      const v = s.asset_version ? versions.get(s.asset_version) : null;
      const linked = v && (v.status === 'approved' || v.status === 'retired') && v.files ? v : null;
      if (linked) used.set(linked.id, linked);
      let availableTo = iso(s.available_to);
      if (s.status === 'retired') {
        const off = iso(s.retired_at ?? now);
        if (!availableTo || off < availableTo) availableTo = off;
      }
      return clean({
        itemId: s.id,
        type: s.type,
        name: s.name,
        description: s.description ?? '',
        rarity: s.rarity,
        currency: s.currency || undefined,
        price: s.price || undefined,
        priceVersion: s.price_version ?? 1,
        assetId: linked ? linked.asset_id : s.asset_id,
        assetVersionId: linked ? cosmeticVersionId(linked) : undefined,
        sort: s.sort ?? 0,
        availableFrom: iso(s.available_from),
        availableTo,
        isDefault: !!s.is_default,
        bundleItems: s.bundle_items ?? [],
        // operations-ready (API migration 0060): sent only when set, so older manifests keep their hash
        unlockOnly: s.unlock_only === true ? true : undefined,
        acquisition: Array.isArray(s.acquisition) && s.acquisition.length ? s.acquisition : undefined,
        shopSection: s.shop_section || undefined,
        rotationWeight: s.shop_section === 'ROTATION' && s.rotation_weight ? s.rotation_weight : undefined,
      });
    });
  const cosmeticAssets = [...used.values()]
    .sort((a, b) => (a.asset_id === b.asset_id ? a.version - b.version : a.asset_id < b.asset_id ? -1 : 1))
    .map((v) => ({
      assetVersionId: cosmeticVersionId(v),
      assetId: v.asset_id,
      version: v.version,
      type: v.type,
      files: v.files,
      render: v.render ?? {},
      minAppVersion: v.min_app_version || COSMETIC_TYPE_DATA[v.type]?.minAppVersion || '0.1.0',
      rightsRef: v.rights_ref,
    }));
  return { items, cosmeticAssets };
}
const clean = (o) => JSON.parse(JSON.stringify(o)); // drops undefined
function groupBy(rows, field) {
  const out = new Map();
  for (const r of rows) {
    const list = out.get(r[field]);
    if (list) list.push(r);
    else out.set(r[field], [r]);
  }
  return out;
}

export const QUESTION_ORIGINS = ['HUMAN', 'AI_DRAFT', 'PLACEHOLDER'];

/**
 * KI-QB-01: only a HUMAN question can be approved (QUESTION_IMPORT_SPEC.md, origin rules). `next` is the row as it
 * would be after the save (current values with the change applied). Returns a message for the editor, or null.
 * aiLive (flags.aiQuestionsLive, ADR 0038) also lets an AI_DRAFT question be approved; PLACEHOLDER never.
 */
export function originProblem(next, aiLive = false) {
  const origin = next.origin ?? 'HUMAN';
  if (!QUESTION_ORIGINS.includes(origin)) return `未知的題目來源：${origin}`;
  if (origin === 'AI_DRAFT' && aiLive) return null;
  if (origin !== 'HUMAN' && next.status === 'approved')
    return `來源為 ${origin} 的題目不能核准：請由編輯改寫、查證來源，再把來源改為「人工撰寫」`;
  return null;
}

/** ADR 0038: reviewer recorded on AI questions the CMS approves itself. */
export const AI_AUTO_REVIEWER = 'AI 自動上架';

/** ADR 0038: the AI-questions switch as the CMS config overrides hold it (cfg = {group: overrides}); default off. */
export const aiQuestionsLive = (cfg) => cfg?.flags?.aiQuestionsLive === true;

/** ADR 0039: whether approved AI multiple-choice questions may be ranked; never without aiQuestionsLive. On unless switched off. */
export const aiQuestionsRanked = (cfg) => aiQuestionsLive(cfg) && cfg?.flags?.aiQuestionsRanked !== false;

/**
 * Questions a release may carry: approved HUMAN ones, plus approved AI_DRAFT ones while the switch is on, so turning
 * it off and publishing takes every AI question out of play. PLACEHOLDER rows never (the API refuses them too).
 */
export const releasableQuestions = (questions, cfg) => {
  const aiLive = aiQuestionsLive(cfg);
  return questions.filter((q) => {
    if (q.status !== 'approved') return false;
    const origin = q.origin ?? 'HUMAN';
    return origin === 'HUMAN' || (origin === 'AI_DRAFT' && aiLive);
  });
};

/** Approved questions with no way of answering left inside the length standard; the release leaves them out. */
export function tooLongQuestions(cms) {
  const promptsOf = groupBy(cms.prompts, 'question');
  const variantsOf = groupBy(cms.variants, 'question');
  const optionsOf = groupBy(cms.options, 'variant');
  return releasableQuestions(cms.questions, cms.cfg).filter((q) => {
    const variants = variantsOf.get(q.id) ?? [];
    const textOf = new Map((promptsOf.get(q.id) ?? []).map((p) => [p.id, p.text]));
    return (
      variants.length > 0 &&
      !variants.some((v) =>
        readable(
          textOf.get(v.prompt),
          v.answer_mode === 'MULTIPLE_CHOICE' ? (optionsOf.get(v.id) ?? []).map((o) => o.text) : [],
        ),
      )
    );
  }).length;
}

/** An approved question needs a named reviewer and a verification date (drafts may leave both empty). */
export function reviewProblem(next) {
  if (next.status !== 'approved') return null;
  if (!next.verified_at || !String(next.reviewer ?? '').trim())
    return '核准前請填寫查證日期（verified_at）與審稿人（reviewer）';
  return null;
}

/**
 * One approved ka_announcements row as a release notice. V2 fields (migration 0049) are sent only when they differ
 * from the V1 behaviour, so a V1-only notice keeps the exact manifest it always had.
 */
export const announcementEntry = (mediaRef) => (a) =>
  clean({
    announcementId: a.id,
    title: a.title,
    body: a.body,
    startsAt: iso(a.starts_at),
    endsAt: iso(a.ends_at),
    linkUrl: a.link_url || undefined,
    category: a.category && a.category !== 'NOTICE' ? a.category : undefined,
    priority: a.priority ? a.priority : undefined,
    pinned: a.pinned === true ? true : undefined,
    urgent: a.urgent === true ? true : undefined,
    audience: a.audience && a.audience !== 'ALL' ? a.audience : undefined,
    platforms: Array.isArray(a.platforms) && a.platforms.length ? a.platforms : undefined,
    minAppVersion: a.min_app_version || undefined,
    maxAppVersion: a.max_app_version || undefined,
    actionScreen: a.action_screen || undefined,
    mediaVersionId: a.image ? mediaRef(a.image) : undefined,
    homeBanner: a.home_banner === true ? true : undefined,
    popup: a.popup === true ? true : undefined,
  });

/** A reward from the reward_* fields of a ka_achievements or ka_missions row; null when it pays nothing. */
export function rewardOf(row) {
  const r = clean({
    coins: row.reward_coins || undefined,
    credits: row.reward_credits || undefined,
    gems: row.reward_gems || undefined,
    items: Array.isArray(row.reward_items) && row.reward_items.length ? row.reward_items : undefined,
  });
  return Object.keys(r).length ? r : null;
}

/** Approved ka_achievements rows as the release catalog (operations-ready §1); undefined keeps the built-in ones. */
export function achievementEntries(rows = []) {
  const approved = rows.filter((a) => a.status === 'approved');
  if (!approved.length) return undefined;
  return approved
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || (a.id < b.id ? -1 : 1))
    .map((a) =>
      clean({
        id: a.id,
        version: a.version ?? 1,
        category: a.category,
        rarity: a.rarity,
        title: a.title,
        description: a.description,
        iconAssetId: a.icon_asset_id ?? '',
        hidden: a.hidden === true,
        condition: { metric: a.metric, scope: a.scope || 'ALL', target: a.target },
        reward: rewardOf(a),
        sort: a.sort ?? undefined,
      }),
    );
}

const VERSION_FREE = new Set(['version', 'sort', 'status']);
/** Whether saving these ka_achievements fields changes what players see, and no version was given with them. */
export const needsNewVersion = (payload = {}) =>
  payload.version == null && Object.keys(payload).some((k) => !VERSION_FREE.has(k));

/** Approved ka_missions rows as the release mission pool (operations-ready §3); undefined = no missions. */
export function missionEntries(rows = []) {
  const approved = rows.filter((m) => m.status === 'approved');
  if (!approved.length) return undefined;
  return approved
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((m) =>
      clean({
        missionId: m.id,
        period: m.period,
        title: m.title,
        description: m.description ?? '',
        metric: m.metric,
        scope: m.scope || 'ANY',
        target: m.target,
        reward: rewardOf(m) ?? {},
        weight: m.weight ?? 10,
        guests: m.guests !== false,
      }),
    );
}

/**
 * cms = { topics, questions, prompts, variants, options, media, shopItems, cosmeticAssets?, skus, announcements, offers,
 *         cfg: {group: overrides} }
 */
export function buildManifest(cms, release) {
  const removed = new Set(cms.shopItems.filter((s) => REMOVED_TYPES.has(s.type)).map((s) => s.id));
  // an old reward list may still name an item of a removed type; the rest of the reward stands
  const withoutRemoved = (rows) =>
    rows?.map((r) =>
      Array.isArray(r.reward_items) ? { ...r, reward_items: r.reward_items.filter((id) => !removed.has(id)) } : r,
    );
  const approvedQ = releasableQuestions(cms.questions, cms.cfg);
  const mediaById = new Map(cms.media.filter((m) => m.status === 'approved').map((m) => [m.id, m]));
  const usedMedia = new Map();
  const variantIdMap = new Map(); // cms variant id → derived immutable variant id
  const questions = [];
  const aiRanked = aiQuestionsRanked(cms.cfg);
  // ADR 0041: the `duel` tag on a topic is the only thing that puts its approved typed questions, picture or text,
  // into ranked 極限攻防. `ranked_eligible` on a variant is for multiple choice.
  const duelTopics = new Set(cms.topics.filter((t) => (t.tags ?? []).includes('duel')).map((t) => t.id));
  // indexed once: a bank of 10,000 questions has 40,000 options, and scanning them per question takes minutes
  const promptsOf = groupBy(cms.prompts, 'question');
  const variantsOf = groupBy(cms.variants, 'question');
  const optionsOf = groupBy(cms.options, 'variant');
  for (const q of approvedQ) {
    const prompts = promptsOf.get(q.id) ?? [];
    const textOf = new Map(prompts.map((p) => [p.id, p.text]));
    const variants = (variantsOf.get(q.id) ?? []).filter((v) =>
      readable(
        textOf.get(v.prompt),
        v.answer_mode === 'MULTIPLE_CHOICE' ? (optionsOf.get(v.id) ?? []).map((o) => o.text) : [],
      ),
    );
    if (!prompts.length || !variants.length) continue;
    // Version identity (KI-REV-01, ADR 0017): the question version id is derived from the WHOLE playable content
    // (prompts, answer keys, aliases, explanation, source…), and every child id is scoped to that version id. Any
    // content edit therefore yields a new version with all-new child ids, which the API requires; a re-review that
    // only changes reviewer, verified date or validity window keeps every id.
    const rawPrompts = prompts.map((p) => {
      const media = p.media ? mediaById.get(p.media) : undefined;
      if (media) usedMedia.set(media.id, media);
      return {
        cmsId: p.id,
        body: clean({
          type: p.type,
          text: p.text || undefined,
          mediaVersionId: media ? derivedUuid('mv', media.id, media.sha256) : undefined,
          instructionKey: p.instruction_key || undefined,
        }),
      };
    });
    const rawVariants = variants.map((v) => {
      const opts = (optionsOf.get(v.id) ?? []).sort((a, b) => a.option_key.localeCompare(b.option_key));
      const key =
        v.answer_mode === 'MULTIPLE_CHOICE'
          ? { options: opts.map((o) => ({ id: o.option_key, text: o.text, correct: !!o.correct })) }
          : {
              text: clean({
                canonical: v.canonical,
                aliases: v.aliases ?? [],
                negatives: v.negatives ?? [],
                // no profile → the ruleset default (text.defaultProfile override, else the schema default)
                profile: v.profile ?? cms.cfg?.text?.defaultProfile ?? 'default-v1',
                categoryLabel: v.category_label || undefined,
                lengthHint: v.length_hint || undefined,
              }),
            };
      return {
        cmsId: v.id,
        prompt: v.prompt,
        body: {
          answerMode: v.answer_mode,
          difficulty: v.difficulty,
          rankedEligible:
            v.answer_mode === 'TEXT_ENTRY'
              ? (q.topics ?? []).some((t) => duelTopics.has(t))
              : !!v.ranked_eligible && ((q.origin ?? 'HUMAN') === 'HUMAN' || aiRanked),
          ...key,
        },
      };
    });
    const content = clean({
      f: q.fact_family_id,
      c: q.category,
      lo: q.locale,
      rg: q.region,
      e: q.explanation,
      s: q.source_text,
      u: q.source_url || undefined,
      l: q.license,
      p: rawPrompts.map((p) => ({ id: p.cmsId, ...p.body })),
      v: rawVariants.map((v) => ({ id: v.cmsId, prompt: v.prompt, ...v.body })),
    });
    const qvid = derivedUuid('qv', q.id, q.version, sha256(canonicalJson(content)));
    const promptIdMap = new Map(rawPrompts.map((p) => [p.cmsId, derivedUuid('pv', qvid, p.cmsId)]));
    const outPrompts = rawPrompts.map((p) => ({ promptVersionId: promptIdMap.get(p.cmsId), ...p.body }));
    const outVariants = rawVariants.map((v) => {
      const vid = derivedUuid('var', qvid, v.cmsId);
      variantIdMap.set(v.cmsId, vid);
      const { answerMode, difficulty, rankedEligible, ...key } = v.body;
      return {
        variantId: vid,
        promptVersionId: promptIdMap.get(v.prompt),
        answerMode,
        difficulty,
        rankedEligible,
        ...key,
      };
    });
    questions.push(
      clean({
        questionVersionId: qvid,
        questionId: q.id,
        version: q.version,
        factFamilyId: q.fact_family_id,
        category: q.category,
        locale: q.locale,
        region: q.region,
        explanation: q.explanation,
        source: clean({ text: q.source_text, url: q.source_url || undefined }),
        license: q.license,
        verifiedAt: iso(q.verified_at),
        reviewer: q.reviewer,
        // review cadence only (pool.verificationDays): not part of the content, so it never changes version ids
        volatile: q.volatile ? true : undefined,
        // sent only when not HUMAN, so existing releases hash the same; the API refuses it in staging/production
        origin: q.origin && q.origin !== 'HUMAN' ? q.origin : undefined,
        validFrom: iso(q.valid_from),
        validTo: iso(q.valid_to),
        prompts: outPrompts,
        variants: outVariants,
      }),
    );
  }
  // a topic cover that is not an approved media row is left out (the topic falls back to its drawn cover)
  const mediaRef = (id) => {
    const media = id ? mediaById.get(id) : undefined;
    if (!media) return undefined;
    usedMedia.set(media.id, media);
    return derivedUuid('mv', media.id, media.sha256);
  };
  const policy = cms.cfg?.rewards?.classicV2;
  const general = (q) =>
    q.classic_eligible === true &&
    q.classic_review_status === 'approved' &&
    q.audience === 'general' &&
    q.familiarity_score >= 70 &&
    q.familiarity_score <= 100 &&
    q.knowledge_depth >= 1 &&
    q.knowledge_depth <= 3 &&
    q.editorial_quality_score >= 85 &&
    q.editorial_quality_score <= 100 &&
    !(q.niche_tags ?? []).length;
  // each topic's variants in one pass over the bank, not one pass per topic
  const questionById = new Map(approvedQ.map((q) => [q.id, q]));
  const variantsOfTopic = new Map();
  for (const v of cms.variants) {
    const q = variantIdMap.has(v.id) ? questionById.get(v.question) : undefined;
    if (!q) continue;
    const topicIds = new Set((q.topics ?? []).filter((t) => t !== policy?.topicId));
    if (policy?.topicId && general(q)) topicIds.add(policy.topicId);
    for (const t of topicIds) {
      if (!variantsOfTopic.has(t)) variantsOfTopic.set(t, []);
      variantsOfTopic.get(t).push(variantIdMap.get(v.id));
    }
  }
  const topics = cms.topics
    .filter((t) => t.status === 'approved')
    .map((t) => {
      const cover = mediaRef(t.cover);
      const variantIds = variantsOfTopic.get(t.id) ?? [];
      return clean({
        topicId: t.id,
        slug: t.slug,
        name: t.name,
        description: t.description ?? '',
        category: t.category,
        sort: t.sort ?? 0,
        // empty → omitted: the API applies the release ruleset's topic.enabledAnswerModesDefault (KI-CFG-01)
        answerModes: t.answer_modes?.length ? t.answer_modes : undefined,
        tags: t.tags ?? [],
        visibleFrom: iso(t.visible_from),
        visibleTo: iso(t.visible_to),
        variantIds,
        // covers are ordinary approved ka_media rows (content-hashed R2 keys, rights record), published with the topic
        coverMediaVersionId: cover,
        // an explicit thumbnail wins; otherwise the one the media pipeline made from the cover (never without a cover)
        coverThumbMediaVersionId: cover ? mediaRef(t.cover_thumb ?? mediaById.get(t.cover)?.thumb) : undefined,
        featuredRank: t.featured_rank || undefined,
        showPlayCount: t.show_play_count === false ? false : undefined,
        showPassRate: t.show_pass_rate === true ? true : undefined,
      });
    });
  // computed before media: a notice's picture is an approved ka_media row published with the release
  const announcements = cms.announcements.filter((a) => a.status === 'approved').map(announcementEntry(mediaRef));
  const shop = shopEntries(cms, release.now ?? Date.now());
  const config = {};
  for (const [group, overrides] of Object.entries(cms.cfg ?? {}))
    if (overrides && Object.keys(overrides).length) config[group] = overrides;
  const rest = clean({
    releaseId: release.release_id,
    seq: release.seq,
    schemaVersion: 1,
    createdAt: new Date(release.now ?? Date.now()).toISOString(),
    approvedBy: release.approvals,
    config,
    media: [...usedMedia.values()].map((m) => ({
      mediaVersionId: derivedUuid('mv', m.id, m.sha256),
      objectKey: m.object_key,
      sha256: m.sha256,
      mime: m.mime,
      width: m.width,
      height: m.height,
      bytes: m.bytes,
      alt: m.alt ?? '',
      rightsRef: m.rights_ref,
    })),
    topics,
    shopItems: shop.items,
    // only when some item uses versioned art, so a release without it hashes as before
    cosmeticAssets: shop.cosmeticAssets.length ? shop.cosmeticAssets : undefined,
    storeSkus: cms.skus.map((k) => ({
      platform: k.platform,
      productId: k.product_id,
      gems: k.gems,
      visible: k.visible !== false,
    })),
    announcements,
    officialOffers: cms.offers.map((o) =>
      clean({
        offerId: o.id,
        platform: o.platform,
        productId: o.product_id,
        displayName: o.display_name,
        startsAt: iso(o.starts_at),
        endsAt: iso(o.ends_at),
      }),
    ),
    tutorialVariantIds: [],
    achievements: achievementEntries(withoutRemoved(cms.achievements)),
    missions: missionEntries(withoutRemoved(cms.missions)),
  });
  // the questions are clean already; copying them again would hold a large bank in memory twice
  return { ...rest, questions };
}

// Must include every registry group with highRisk: true (checked by `pnpm config:coverage`). 'shop' is stricter by choice.
export const HIGH_RISK = ['matchmaking', 'pvp', 'ranked', 'rating', 'rewards', 'credits', 'shop', 'flags', 'cosmetics'];

/** Approvals: distinct users, never the creator; high-risk config changes need two. */
export function approvalProblem(release, cfgGroupsChanged, minApprovals) {
  const approvers = [...new Set(release.approvals ?? [])].filter((u) => u !== release.user_created);
  const need = Math.max(minApprovals, cfgGroupsChanged.some((g) => HIGH_RISK.includes(g)) ? 2 : 1);
  return approvers.length >= need
    ? null
    : releaseText.approvalCount.replace('{need}', String(need)).replace('{count}', String(approvers.length));
}

export function signRequest(secret, method, path, body, ts) {
  const bodyHash = sha256(body);
  return createHmac('sha256', secret).update(`${ts}.${method.toUpperCase()}.${path}.${bodyHash}`).digest('hex');
}
