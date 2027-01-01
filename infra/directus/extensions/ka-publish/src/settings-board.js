// 設定總覽 (the ka-settings app module, docs/SETTINGS_BOARD.md): every setting on one page. Two routes behind the signed-in
// CMS user: one read of all settings with the saved and the live value, and one save of many changes. Nothing new is
// stored: the values live in ka_config, and the same rules apply as in the one-by-one editor (src/config-fields.js):
// the editor's own permissions, locked keys, and the API's check of the whole config, which here runs once for the whole
// save, so a change that needs two settings at once can be made.
import { configProblem } from './config.js';
import { readPath, setOverride, valueFromPayload, VALUE_FOR_KIND } from './config-fields.js';

export const SETTINGS_ROUTE = '/quizman/settings';
const MAX_CHANGES = 200;
const MAX_REASON = 500;

const same = (a, b) => JSON.stringify(sorted(a) ?? null) === JSON.stringify(sorted(b) ?? null);
/** Key order does not make a value different. */
function sorted(v) {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sorted(v[k])]),
    );
  return v;
}

/** All settings for the page. `live`: the config players have now ({ releaseId, config }), null when unknown. */
export function settingsList(fields, overridesByGroup, live) {
  return fields.map((f) => {
    const path = f.key.split('.').slice(1);
    const own = readPath(overridesByGroup.get(f.group) ?? {}, path);
    const row = { ...f, value: own === undefined ? f.default : own, changed: own !== undefined };
    if (live?.config) {
      row.live = readPath(live.config[f.group] ?? {}, path) ?? null;
      row.unpublished = !f.inactive && !f.fixed && !same(row.live, row.value);
    }
    return row;
  });
}

/**
 * The override objects a save writes: [{ key, value }] or [{ key, reset: true }]. A value equal to the default removes
 * the override, so "changed" always means different from the default.
 */
export function planSave(changes, fieldsByKey, overridesByGroup) {
  if (!Array.isArray(changes) || !changes.length) return { problem: '沒有要儲存的變更。' };
  if (changes.length > MAX_CHANGES) return { problem: `一次最多儲存 ${MAX_CHANGES} 項，請分次儲存。` };
  const groups = new Map();
  const keys = [];
  for (const change of changes) {
    const field = typeof change?.key === 'string' ? fieldsByKey.get(change.key) : null;
    const input = field && VALUE_FOR_KIND[field.kind];
    const r = valueFromPayload(field, change?.reset === true ? { use_default: true } : { [input]: change?.value });
    if (r?.problem) return { problem: field ? `「${field.label}」：${r.problem}` : r.problem };
    const value = same(r.value, field.default) ? undefined : r.value;
    groups.set(
      field.group,
      setOverride(groups.get(field.group) ?? overridesByGroup.get(field.group) ?? {}, field.key, value),
    );
    keys.push(field.key);
  }
  return { groups, keys };
}

/** What goes into the change history of each group. */
export function saveReason(reason, keys, fieldsByKey) {
  const own = typeof reason === 'string' ? reason.trim().slice(0, MAX_REASON) : '';
  const names = keys.map((k) => fieldsByKey.get(k).label).join('、');
  return `設定總覽：${own ? `${own}（${names}）` : names}`.slice(0, 2000);
}

/** Directus refuses with 403; guard.js, which stands in for rules Directus cannot hold, with a reason about the role. */
const refusedByRole = (e) =>
  e?.status === 403 || e?.code === 'FORBIDDEN' || /你的角色/.test(e?.extensions?.reason ?? '');

const overridesOf = (rows) => new Map(rows.map((r) => [r.group, r.overrides ?? {}]));

/**
 * deps: { ItemsService, getSchema, database, configFields() → Map(key → field), signedFetch(method, path, body), logger,
 *         checkedConfig: WeakSet of transactions whose config the save filter of ka_config need not check again }
 */
export function mountSettings(app, deps) {
  const { ItemsService, getSchema, database, configFields, signedFetch, logger, checkedConfig } = deps;
  const fail = (res, status, message) => res.status(status).json({ errors: [{ message }] });

  const route = (handler) => async (req, res) => {
    res.set?.('Cache-Control', 'no-store');
    if (!req.accountability?.user) return fail(res, 401, '請先登入後台。');
    try {
      await handler(req, res, { schema: await getSchema(), accountability: req.accountability });
    } catch (e) {
      const status = e?.status ?? e?.extensions?.status;
      if (refusedByRole(e) || status === 403) return fail(res, 403, e.say ?? '你的角色不能看或修改這些設定。');
      if (e?.extensions?.reason) return fail(res, 400, e.extensions.reason);
      logger.error(`ka-publish settings: ${e?.stack ?? e}`);
      return fail(res, 500, '設定暫時無法讀寫，請稍後再試。');
    }
  };

  app.get(
    SETTINGS_ROUTE,
    route(async (req, res, ctx) => {
      // with the user's own permissions: a role that cannot read ka_config gets no settings either
      const rows = await new ItemsService('ka_config', ctx).readByQuery({ limit: -1, fields: ['group', 'overrides'] });
      const r = await signedFetch('GET', '/internal/config-live').catch((e) => ({ ok: false, error: e }));
      if (!r.ok) logger.warn(`ka-publish settings: live config unknown: ${r.error?.message ?? r.status}`);
      const live = r.ok ? r.data : null;
      res.json({
        data: {
          fields: settingsList([...(await configFields()).values()], overridesOf(rows), live),
          live: live ? { releaseId: live.releaseId } : null,
        },
      });
    }),
  );

  app.post(
    SETTINGS_ROUTE,
    route(async (req, res, ctx) => {
      const fields = await configFields();
      // the rows are locked from the read to the write, so two saves at once never undo each other
      const problem = await database.transaction(async (trx) => {
        const rows = (await trx('ka_config').select('group', 'overrides').orderBy('group').forUpdate()).map((r) => ({
          ...r,
          overrides: typeof r.overrides === 'string' ? JSON.parse(r.overrides) : r.overrides,
        }));
        const plan = planSave(req.body?.changes, fields, overridesOf(rows));
        if (plan.problem) return plan.problem;
        const after = new Map([...overridesOf(rows), ...plan.groups]);
        const config = Object.fromEntries([...after].filter(([, o]) => Object.keys(o).length));
        const check = await signedFetch('POST', '/internal/config-check', { config }).catch((e) => ({
          ok: false,
          error: e,
        }));
        // as in the one-by-one editor: the publish checks again, so a save does not depend on the game server
        if (!check.ok) logger.warn(`ka-publish: config check unavailable, save allowed: ${check.error?.message ?? ''}`);
        const wrong = check.ok ? configProblem(check.data) : null;
        if (wrong) return wrong;
        // the writes below go through every rule of the CMS with the editor's own account (guard.js checks the role in the
        // save event); only the check of each group by itself is left out, the whole config was checked just now
        checkedConfig.add(trx);
        const change_reason = saveReason(req.body?.reason, plan.keys, fields);
        const own = new ItemsService('ka_config', { ...ctx, knex: trx });
        const system = new ItemsService('ka_config', { schema: ctx.schema, knex: trx });
        const existing = new Set(rows.map((r) => r.group));
        for (const [group, overrides] of plan.groups) {
          // an empty row first, so the change itself is an update checked against the editor's own rules
          if (!existing.has(group))
            await system.createOne(
              { group, overrides: {}, change_reason: '（設定總覽建立空白群組列）' },
              { emitEvents: false },
            );
          try {
            await own.updateOne(group, { overrides, change_reason });
          } catch (e) {
            if (!refusedByRole(e)) throw e;
            const name = plan.keys.map((k) => fields.get(k)).find((f) => f.group === group).groupLabel;
            throw Object.assign(new Error(`role may not change ${group}`), {
              status: 403,
              say: `你的角色不能修改「${name}」的設定，請 Owner 修改。這次全部都沒有儲存。`,
            });
          }
        }
        return null;
      });
      if (problem) return fail(res, 400, problem);
      res.json({ data: { saved: req.body.changes.length } });
    }),
  );
}
