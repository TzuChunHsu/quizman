"""Facts for the database inventory (DBL-01) that can be read from a database and from the code.

- catalog(): every table in the QuizMan schemas of a migrated PostgreSQL database: columns, keys, foreign keys,
  triggers, row-level security, grants to the runtime roles, sizes and the measured average row size.
- code_refs(): every non-test file that names a table, split into reads and writes by the SQL around the name.

Only the Python standard library and the `psql` client are used. Nothing here writes to a database.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCHEMAS = ("public", "content", "game", "economy", "ops", "analytics")
ROLES = ("ka_api", "ka_ops_reader", "ka_publisher", "ka_admin", "quizman_api")


def psql_json(sql: str) -> object:
    cmd = [os.environ.get("PSQL", "psql"), "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode:
        raise RuntimeError(res.stderr.strip())
    out = res.stdout.strip()
    return json.loads(out) if out else None


CATALOG_SQL = """
WITH t AS (
  SELECT c.oid, n.nspname AS schema, c.relname AS name, c.relpersistence, c.relrowsecurity, c.relforcerowsecurity,
         greatest(c.reltuples, 0)::bigint AS est_rows,
         pg_relation_size(c.oid) AS table_bytes, pg_indexes_size(c.oid) AS index_bytes,
         coalesce(pg_total_relation_size(c.reltoastrelid), 0) AS toast_bytes
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND n.nspname = ANY(%(schemas)s)
)
SELECT coalesce(json_agg(json_build_object(
  'schema', t.schema, 'table', t.name,
  'unlogged', t.relpersistence = 'u',
  'est_rows', t.est_rows, 'table_bytes', t.table_bytes, 'index_bytes', t.index_bytes, 'toast_bytes', t.toast_bytes,
  'rls', t.relrowsecurity, 'rls_forced', t.relforcerowsecurity,
  'columns', (SELECT json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
                                                'nullable', NOT a.attnotnull) ORDER BY a.attnum)
              FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped),
  'constraints', (SELECT json_agg(json_build_object('name', k.conname, 'type', k.contype,
                                                    'def', pg_get_constraintdef(k.oid)) ORDER BY k.contype, k.conname)
                  FROM pg_constraint k WHERE k.conrelid = t.oid AND k.contype IN ('p', 'u', 'f', 'x')),
  'referenced_by', (SELECT json_agg(DISTINCT k.conrelid::regclass::text)
                    FROM pg_constraint k WHERE k.confrelid = t.oid AND k.contype = 'f'),
  'indexes', (SELECT json_agg(i.relname ORDER BY i.relname) FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
              WHERE x.indrelid = t.oid),
  'triggers', (SELECT json_agg(g.tgname ORDER BY g.tgname) FROM pg_trigger g WHERE g.tgrelid = t.oid AND NOT g.tgisinternal),
  'policies', (SELECT json_agg(p.polname::text || ':' || p.polcmd::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid = t.oid),
  'grants', (SELECT json_object_agg(r, privs) FROM (
               SELECT r, string_agg(priv, ',' ORDER BY priv) AS privs
               FROM unnest(%(roles)s::text[]) AS r
               CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS priv
               WHERE to_regrole(r) IS NOT NULL AND has_table_privilege(r, t.oid, priv)
               GROUP BY r) g)
) ORDER BY t.schema, t.name), '[]'::json)
FROM t
"""


def _lit_array(items) -> str:
    return "ARRAY[" + ",".join("'" + s.replace("'", "''") + "'" for s in items) + "]"


def catalog(measure_rows: bool = True) -> list[dict]:
    sql = CATALOG_SQL % {"schemas": _lit_array(SCHEMAS), "roles": _lit_array(ROLES)}
    tables = psql_json(sql) or []
    if measure_rows:
        for t in tables:
            t["avg_row_bytes"] = None
            if t["est_rows"] > 0:
                q = (
                    f'SELECT json_build_object(\'n\', count(*), \'avg\', round(avg(pg_column_size(x.*)))) '
                    f'FROM (SELECT * FROM "{t["schema"]}"."{t["table"]}" LIMIT 20000) x'
                )
                m = psql_json(q)
                if m and m["n"]:
                    t["avg_row_bytes"] = int(m["avg"])
                    t["sampled_rows"] = m["n"]
    return tables


# --------------------------------------------------------------------------------------------- code references

CODE_DIRS = ("services", "packages", "tools", "infra/directus/extensions", "supabase/checks", "apps/invite-web")
SKIP_PARTS = {"node_modules", "test", "tests", "__tests__", "dist", ".wrangler", "db-inventory"}
CODE_EXT = {".ts", ".tsx", ".js", ".mjs", ".sql", ".py"}
WRITE_RE = r"(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|MERGE\s+INTO|COPY)\s+(?:ONLY\s+)?"
READ_RE = r"(?:FROM|JOIN|USING|REFERENCES|TABLE)\s+"


def _code_files():
    for d in CODE_DIRS:
        base = ROOT / d
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if not p.is_file() or p.suffix not in CODE_EXT:
                continue
            rel = p.relative_to(ROOT)
            if SKIP_PARTS & set(rel.parts) or ".test." in p.name or ".generated." in p.name:
                continue
            yield rel, p


def code_refs(names: list[str]) -> dict[str, dict[str, list[str]]]:
    """For each 'schema.table', the files (with line numbers) that write it, read it, or only name it."""
    refs = {n: {"write": {}, "read": {}, "mention": {}} for n in names}
    pats = {
        n: (
            re.compile(WRITE_RE + re.escape(n) + r"\b", re.I),
            re.compile(READ_RE + re.escape(n) + r"\b", re.I),
            re.compile(r"(?<![\w.])" + re.escape(n) + r"\b"),
        )
        for n in names
    }
    for rel, p in _code_files():
        try:
            text = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        lines = text.split("\n")
        for n, (w, r, m) in pats.items():
            if n not in text:
                continue
            for i, line in enumerate(lines, 1):
                if n not in line:
                    continue
                kind = "write" if w.search(line) else "read" if r.search(line) else "mention" if m.search(line) else None
                if kind:
                    refs[n][kind].setdefault(str(rel), []).append(i)
    out = {}
    for n, kinds in refs.items():
        out[n] = {k: [f"{f}:{','.join(map(str, ls))}" for f, ls in sorted(v.items())] for k, v in kinds.items()}
    return out
