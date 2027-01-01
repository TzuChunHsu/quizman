/**
 * Typed config editor fields (KI-CMS-01, takeover spec §7). One field per leaf key of the config schema, with its
 * type, bounds, choices and default, derived from GameConfigSchema itself so the editor can never drift from what the
 * server accepts. The CMS shows one form per key (ka_config_fields) and writes the value into the group's override
 * object in ka_config, which stays the only store; the server still validates the whole config on save and publish.
 *
 * Arrays and open records are edited as a whole JSON value (deepMerge replaces arrays), still checked by the server.
 * The output is committed as infra/directus/schema/config-fields.json and checked by `pnpm config:coverage`.
 */
import { z } from 'zod';
import { CONFIG_FIELD_HELP } from './field-help';
import { CONFIG_FIELD_LABELS, sectionOf } from './field-labels';
import { knownGapFor } from './known-gaps';
import { CONFIG_REGISTRY } from './registry';
import { DEFAULT_CONFIG, GameConfigSchema } from './schema';

export type EditorKind = 'integer' | 'number' | 'boolean' | 'enum' | 'string' | 'json';

export interface EditorField {
  /** dotted key, e.g. classic.revive.ad */
  key: string;
  group: string;
  groupLabel: string;
  /** zh-TW name shown in the back office (field-labels.ts) */
  label: string;
  /** heading inside the group */
  section?: string;
  highRisk: boolean;
  kind: EditorKind;
  min?: number;
  max?: number;
  choices?: (string | number | boolean)[];
  pattern?: string;
  /** a key the schema pins to one value (z.literal): shown, never editable */
  fixed?: boolean;
  /**
   * a key no runtime code reads yet (known-gaps.ts): shown with its issue id, never editable, so the back office
   * offers no control that changes nothing in the game
   */
  inactive?: string;
  /** plain-language help shown beside the field (field-help.ts) */
  help?: string;
  default: unknown;
}

type Node = {
  type?: string | string[];
  properties?: Record<string, Node>;
  additionalProperties?: Node | boolean;
  enum?: (string | number | boolean)[];
  const?: string | number | boolean;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  pattern?: string;
  anyOf?: Node[];
  allOf?: Node[];
};

const at = (obj: unknown, path: string[]) =>
  path.reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], obj);

function leaf(node: Node): Omit<EditorField, 'key' | 'group' | 'groupLabel' | 'label' | 'highRisk' | 'default'> {
  if (node.const !== undefined) return { kind: 'json', fixed: true, choices: [node.const] };
  if (node.enum) return { kind: 'enum', choices: node.enum };
  const t = Array.isArray(node.type) ? node.type.filter((x) => x !== 'null') : [node.type];
  if (t.length === 1 && (t[0] === 'integer' || t[0] === 'number')) {
    const f: ReturnType<typeof leaf> = { kind: t[0] };
    const min = node.minimum ?? node.exclusiveMinimum;
    const max = node.maximum ?? node.exclusiveMaximum;
    // z.number().int() without bounds reports the safe-integer range: not a real limit worth showing
    if (min !== undefined && Math.abs(min) < Number.MAX_SAFE_INTEGER) f.min = min;
    if (max !== undefined && Math.abs(max) < Number.MAX_SAFE_INTEGER) f.max = max;
    return f;
  }
  if (t.length === 1 && t[0] === 'boolean') return { kind: 'boolean' };
  if (t.length === 1 && t[0] === 'string')
    return node.pattern ? { kind: 'string', pattern: node.pattern } : { kind: 'string' };
  return { kind: 'json' };
}

function walk(node: Node, path: string[], out: EditorField[]) {
  const group = path[0]!;
  const reg = CONFIG_REGISTRY.find((r) => r.group === group);
  const merged = node.allOf?.length === 1 ? { ...node, ...node.allOf[0] } : node;
  if (path.join('.') !== 'rewards.classicV2' && merged.properties && merged.type === 'object' && !merged.anyOf) {
    for (const [k, child] of Object.entries(merged.properties)) walk(child, [...path, k], out);
    return;
  }
  const key = path.join('.');
  const field: EditorField = {
    key,
    group,
    groupLabel: reg?.label ?? group,
    label: CONFIG_FIELD_LABELS[key] ?? key,
    ...(sectionOf(key) ? { section: sectionOf(key) } : {}),
    highRisk: reg?.highRisk ?? true,
    ...leaf(merged),
    default: at(DEFAULT_CONFIG, path) ?? null,
  };
  const gap = knownGapFor(key);
  if (gap && !field.fixed) field.inactive = gap.issue;
  const help = CONFIG_FIELD_HELP[key];
  if (help) field.help = help;
  out.push(field);
}

export function configEditorFields(): EditorField[] {
  const root = z.toJSONSchema(GameConfigSchema, { unrepresentable: 'any', io: 'input' }) as Node;
  const out: EditorField[] = [];
  // only registered groups are editable (schemaVersion is not a group)
  for (const [group, node] of Object.entries(root.properties ?? {}))
    if (CONFIG_REGISTRY.some((r) => r.group === group)) walk(node, [group], out);
  return out;
}

/** Override object for one group with `key` set to `value` (undefined removes it), pruning empty parents. */
export function setOverride(overrides: Record<string, unknown>, key: string, value: unknown) {
  const path = key.split('.').slice(1);
  const out = structuredClone(overrides ?? {});
  const stack: Record<string, unknown>[] = [out];
  let cur = out;
  for (const p of path.slice(0, -1)) {
    const next = cur[p];
    cur[p] = next && typeof next === 'object' && !Array.isArray(next) ? next : {};
    cur = cur[p] as Record<string, unknown>;
    stack.push(cur);
  }
  const last = path[path.length - 1]!;
  if (value === undefined) delete cur[last];
  else cur[last] = value;
  for (let i = path.length - 2; i >= 0; i--) {
    const parent = stack[i]!;
    const child = parent[path[i]!] as Record<string, unknown>;
    if (child && Object.keys(child).length === 0) delete parent[path[i]!];
  }
  return out;
}
