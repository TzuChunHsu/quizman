// Config check on save (KI-CMS-01). ka_config keeps one JSON override object per group; Directus cannot range-check
// inside it. Before a save, the hook builds every group as it would be after the change and asks the API, which runs
// the same resolver the publish step uses. Pure helpers here; index.js does the reads and the call.

/** rows: current ka_config rows. keys: groups being updated (empty for a create). payload: the change. */
export function configAfterSave(rows, keys, payload) {
  const byGroup = new Map(rows.map((r) => [r.group, r.overrides ?? {}]));
  if ('overrides' in payload) {
    const targets = keys.length ? keys : payload.group ? [payload.group] : [];
    for (const g of targets) byGroup.set(g, payload.overrides ?? {});
  }
  const config = {};
  for (const [g, o] of byGroup) if (o && typeof o === 'object' && Object.keys(o).length) config[g] = o;
  return config;
}

/** The editor's message for the API's errors, or null when the change is valid. */
export function configProblem(check) {
  if (!check || check.ok) return null;
  const lines = (check.errors ?? []).slice(0, 10).map((e) => `${e.path || '設定'}：${e.message}`);
  return `設定值不正確，未儲存：\n${lines.join('\n')}`;
}
