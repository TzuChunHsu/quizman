import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import type postgres from 'postgres';

/** Repository path of the migrations; Node.js only (import.meta.dirname does not exist in Workers). */
export const MIGRATIONS_DIR = resolve(import.meta.dirname, '../../../supabase/migrations');

export function listMigrations(dir = MIGRATIONS_DIR): { name: string; sql: string; checksum: string }[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((name) => {
      const sql = readFileSync(join(dir, name), 'utf8');
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
    });
}

/** Forward-only migrations; an applied file whose checksum changed is an error (never edit applied migrations). */
export async function migrate(sql: postgres.Sql, dir = MIGRATIONS_DIR): Promise<string[]> {
  await sql`CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`;
  const applied = new Map(
    (await sql<{ name: string; checksum: string }[]>`SELECT name, checksum FROM public.schema_migrations`).map((r) => [
      r.name,
      r.checksum,
    ]),
  );
  const done: string[] = [];
  for (const m of listMigrations(dir)) {
    const prev = applied.get(m.name);
    if (prev) {
      if (prev !== m.checksum) throw new Error(`migration ${m.name} was modified after being applied`);
      continue;
    }
    await sql.begin(async (tx) => {
      await tx.unsafe(m.sql);
      await tx`INSERT INTO public.schema_migrations (name, checksum) VALUES (${m.name}, ${m.checksum})`;
    });
    done.push(m.name);
  }
  return done;
}
