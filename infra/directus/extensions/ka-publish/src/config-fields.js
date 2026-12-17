// Typed config editor (KI-CMS-01, takeover spec §7). ka_config_fields holds one row per config key, generated from the
// server's schema (schema/config-fields.json, written by `pnpm config:coverage`). A row stores no value: reads fill the
// typed inputs from the group's override in ka_config, and a save writes the override back into ka_config with the
// editor's own permissions. ka_config stays the only store, and its save check and the publish step still validate
// the whole config on the server. Pure helpers here; index.js does the reads and writes.

export const FIELDS_COLLECTION = 'ka_config_fields';
export const VALUE_FIELDS = [
  'value_integer',
  'value_number',
  'value_boolean',
  'value_choice',
  'value_text',
  'value_json',
];
const VALUE_FOR_KIND = {
  integer: 'value_integer',
  number: 'value_number',
  boolean: 'value_boolean',
  enum: 'value_choice',
  string: 'value_text',
  json: 'value_json',
};
const DEFAULT_LABEL = '（使用預設）';

const show = (v) => (v === undefined ? '' : JSON.stringify(v));

export function rangeText(f) {
  if (f.fixed) return `固定為 ${show(f.choices?.[0])}，不能修改`;
  if (f.kind === 'enum') return `選項：${(f.choices ?? []).join('、')}`;
  if (f.kind === 'integer' || f.kind === 'number') {
    const unit = f.kind === 'integer' ? '整數' : '數字';
    if (f.min !== undefined && f.max !== undefined) return `${unit} ${f.min}～${f.max}`;
    if (f.min !== undefined) return `${unit}，至少 ${f.min}`;
    if (f.max !== undefined) return `${unit}，最多 ${f.max}`;
    return unit;
  }
  if (f.kind === 'boolean') return '開／關';
  if (f.kind === 'string') return f.pattern ? `文字，格式 ${f.pattern}` : '文字';
  return '整段 JSON（陣列或物件整個取代）';
}

/** Projection rows (metadata only) for the generated fields file. */
export function fieldRows(file) {
  return (file?.fields ?? []).map((f) => ({
    key: f.key,
    group: f.group,
    group_label: f.groupLabel,
    kind: f.fixed ? 'fixed' : f.kind,
    range_text: rangeText(f),
    default_text: show(f.default ?? undefined) || '（無，選填）',
    high_risk: !!f.highRisk,
  }));
}

export function readPath(obj, path) {
  return path.reduce((o, p) => (o && typeof o === 'object' && !Array.isArray(o) ? o[p] : undefined), obj);
}

/** Override object for one group with `key` set to `value` (undefined removes it), pruning empty parents. */
export function setOverride(overrides, key, value) {
  const path = key.split('.').slice(1);
  const out = structuredClone(overrides ?? {});
  const stack = [out];
  let cur = out;
  for (const p of path.slice(0, -1)) {
    const next = cur[p];
    cur[p] = next && typeof next === 'object' && !Array.isArray(next) ? next : {};
    cur = cur[p];
    stack.push(cur);
  }
  const last = path[path.length - 1];
  if (value === undefined) delete cur[last];
  else cur[last] = value;
  for (let i = path.length - 2; i >= 0; i--) {
    const child = stack[i][path[i]];
    if (child && Object.keys(child).length === 0) delete stack[i][path[i]];
  }
  return out;
}

/** Fill a read row's typed inputs and current value from the group overrides (only fields the reader selected). */
export function fillRow(row, field, overridesByGroup) {
  if (!row || !field) return row;
  const cur = readPath(overridesByGroup.get(field.group) ?? {}, field.key.split('.').slice(1));
  const value = cur === undefined ? field.default : cur;
  const out = { ...row };
  if ('current_text' in out) out.current_text = cur === undefined ? DEFAULT_LABEL : show(cur);
  if ('use_default' in out) out.use_default = cur === undefined;
  const target = VALUE_FOR_KIND[field.kind];
  for (const v of VALUE_FIELDS) if (v in out) out[v] = v === target && !field.fixed ? (value ?? null) : null;
  return out;
}

/**
 * The value a save sets, from the typed input that matches the field's kind. Returns { value } (undefined = back to
 * the default) or { problem } with the editor's message. Bounds are checked here for a quick message; the server
 * checks again on save and publish.
 */
export function valueFromPayload(field, payload) {
  if (!field) return { problem: '找不到這個設定鍵，請重新整理頁面。' };
  if (field.fixed) return { problem: `${field.key} 是固定值，不能修改。` };
  if (payload.use_default === true) return { value: undefined };
  const input = VALUE_FOR_KIND[field.kind];
  const others = VALUE_FIELDS.filter((v) => v !== input && payload[v] !== undefined && payload[v] !== null);
  if (others.length) return { problem: `${field.key} 只能用「${input}」欄位設定。` };
  if (!(input in payload)) return null; // nothing about the value changed
  let v = payload[input];
  if (v === null || v === '') return { problem: `${field.key} 不能空白；要回到預設值請勾選「使用預設」。` };
  if (field.kind === 'integer' || field.kind === 'number') {
    v = Number(v);
    if (!Number.isFinite(v) || (field.kind === 'integer' && !Number.isInteger(v)))
      return { problem: `${field.key} 必須是${field.kind === 'integer' ? '整數' : '數字'}。` };
    if (field.min !== undefined && v < field.min) return { problem: `${field.key} 不能小於 ${field.min}。` };
    if (field.max !== undefined && v > field.max) return { problem: `${field.key} 不能大於 ${field.max}。` };
  }
  if (field.kind === 'boolean' && typeof v !== 'boolean') return { problem: `${field.key} 只能是開或關。` };
  if (field.kind === 'enum' && !(field.choices ?? []).includes(v))
    return { problem: `${field.key} 只能是：${(field.choices ?? []).join('、')}。` };
  if (field.kind === 'string') {
    v = String(v);
    if (field.pattern && !new RegExp(field.pattern).test(v)) return { problem: `${field.key} 格式不正確。` };
  }
  if (field.kind === 'json' && typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return { problem: `${field.key} 不是有效的 JSON。` };
    }
  }
  return { value: v };
}

/**
 * Plan a save of `keys` with `payload`: per group, the new override object. Returns { problem } or
 * { groups: Map<group, overrides>, reason }.
 */
export function planFieldSave(keys, payload, fieldsByKey, overridesByGroup) {
  const reason = String(payload.change_reason ?? '').trim();
  const touchesValue = payload.use_default !== undefined || VALUE_FIELDS.some((v) => v in payload);
  if (!touchesValue) return { groups: new Map(), reason };
  if (!reason) return { problem: '請填寫修改原因。' };
  const groups = new Map();
  for (const key of keys) {
    const field = fieldsByKey.get(key);
    const r = valueFromPayload(field, payload);
    if (r === null) continue;
    if (r.problem) return { problem: r.problem };
    const base = groups.get(field.group) ?? overridesByGroup.get(field.group) ?? {};
    groups.set(field.group, setOverride(base, key, r.value));
  }
  return { groups, reason };
}

/** What a field row keeps after a save: only the reason; values live in ka_config. */
export function storedPayload(payload) {
  const out = { ...payload };
  for (const v of [...VALUE_FIELDS, 'use_default', 'current_text']) delete out[v];
  return out;
}
