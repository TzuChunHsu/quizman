/**
 * Array types, known in advance. postgres.js otherwise asks pg_catalog.pg_type for all of them on every new connection:
 * the API opens one per request, so that was one more round trip and about 11 KB for every single request (28,000 of
 * them read 13.8 million rows in the first two weeks of the closed test). The ids of the built-in types are fixed in
 * PostgreSQL's catalogue and the schema has no array of a type of its own; `array-types.db.test.ts` checks both.
 */
type Parse = (text: string) => unknown;
type Serialize = (value: unknown) => string;

const text: Parse = (x) => x;
const number: Parse = (x) => Number(x);
const plain: Serialize = (x) => String(x);
const date: Parse = (x) => new Date(x);
const iso: Serialize = (x) => (x instanceof Date ? x : new Date(x as string)).toISOString();

/** array type id → its name and how one element is read and written, the same as for the scalar type */
export const ARRAY_TYPES: Record<number, { name: string; parse: Parse; serialize: Serialize }> = {
  1000: { name: '_bool', parse: (x) => x === 't', serialize: (x) => (x === true ? 't' : 'f') },
  1005: { name: '_int2', parse: number, serialize: plain },
  1007: { name: '_int4', parse: number, serialize: plain },
  1021: { name: '_float4', parse: number, serialize: plain },
  1022: { name: '_float8', parse: number, serialize: plain },
  // same rule as the scalar: a value a JS number cannot hold is an error, never a wrong number
  1016: { name: '_int8', parse: safeBigint, serialize: plain },
  1009: { name: '_text', parse: text, serialize: plain },
  1015: { name: '_varchar', parse: text, serialize: plain },
  1231: { name: '_numeric', parse: text, serialize: plain },
  2951: { name: '_uuid', parse: text, serialize: plain },
  1010: { name: '_tid', parse: text, serialize: plain },
  // catalogue columns, read by the migration and backup tools
  1002: { name: '_char', parse: text, serialize: plain },
  1003: { name: '_name', parse: text, serialize: plain },
  1008: { name: '_regproc', parse: text, serialize: plain },
  1014: { name: '_bpchar', parse: text, serialize: plain },
  1028: { name: '_oid', parse: number, serialize: plain },
  1034: { name: '_aclitem', parse: text, serialize: plain },
  1041: { name: '_inet', parse: text, serialize: plain },
  1183: { name: '_time', parse: text, serialize: plain },
  1187: { name: '_interval', parse: text, serialize: plain },
  1270: { name: '_timetz', parse: text, serialize: plain },
  2210: { name: '_regclass', parse: text, serialize: plain },
  2211: { name: '_regtype', parse: text, serialize: plain },
  1115: { name: '_timestamp', parse: date, serialize: iso },
  1182: { name: '_date', parse: date, serialize: iso },
  1185: { name: '_timestamptz', parse: date, serialize: iso },
  199: { name: '_json', parse: JSON.parse, serialize: (x) => JSON.stringify(x) },
  3807: { name: '_jsonb', parse: JSON.parse, serialize: (x) => JSON.stringify(x) },
};

export function safeBigint(x: string): number {
  const n = Number(x);
  if (!Number.isSafeInteger(n)) throw new RangeError(`bigint out of safe range: ${x}`);
  return n;
}

export function writeArray(value: unknown, serialize: Serialize): string {
  if (!Array.isArray(value)) return String(value); // already a literal such as '{a,b}'
  const parts = value.map((x) => {
    if (Array.isArray(x)) return writeArray(x, serialize);
    if (x === undefined) throw new TypeError('undefined inside an array parameter');
    return x === null ? 'null' : `"${serialize(x).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  });
  return `{${parts.join(',')}}`;
}

/** Reads PostgreSQL's array output, e.g. `{1,NULL,"a, \"b\""}`, nested as well. */
export function readArray(source: string, parse: Parse): unknown[] {
  // '[0:2]={…}' names the bounds of an array that does not start at 1
  let i = source.indexOf('{');
  const read = (): unknown[] => {
    const out: unknown[] = [];
    i++; // the opening brace
    while (source[i] !== '}') {
      if (i >= source.length) throw new Error('unterminated array literal');
      if (source[i] === ',') i++;
      else if (source[i] === '{') out.push(read());
      else if (source[i] === '"') {
        let s = '';
        for (i++; source[i] !== '"'; i++) s += source[i] === '\\' ? source[++i] : source[i];
        i++;
        out.push(parse(s));
      } else {
        const from = i;
        while (source[i] !== ',' && source[i] !== '}') i++;
        const s = source.slice(from, i);
        out.push(s === 'NULL' ? null : parse(s));
      }
    }
    i++; // the closing brace
    return out;
  };
  return read();
}

/** The `types` option of postgres.js for all of them. */
export const arrayTypes = Object.fromEntries(
  Object.entries(ARRAY_TYPES).map(([oid, t]) => [
    t.name,
    {
      to: Number(oid),
      from: [Number(oid)],
      serialize: (x: unknown) => writeArray(x, t.serialize),
      parse: (x: string) => readArray(x, t.parse),
    },
  ]),
);
