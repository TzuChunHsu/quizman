import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

const report = readFileSync(new URL('../../../infra/directus/checks/retention_report.sql', import.meta.url), 'utf8');

// Minimal PostgreSQL fixture shaped by the repository CMS collections and pinned Directus system schema.
// No Directus scheduler, hosted connection or user data is used.
describe.skipIf(!process.env.TEST_DATABASE_URL)('read-only CMS retention report', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup('cms_retention_report');
    await h.admin.unsafe(`
      CREATE TABLE directus_activity(id int PRIMARY KEY, action text NOT NULL, "timestamp" timestamptz);
      CREATE TABLE directus_revisions(id int PRIMARY KEY, activity int REFERENCES directus_activity(id));
      CREATE TABLE directus_sessions(expires timestamptz);
      CREATE TABLE directus_notifications("timestamp" timestamptz);
      CREATE TABLE directus_files(id uuid PRIMARY KEY, filename_disk text, type text, filesize bigint, uploaded_on timestamptz);
      CREATE TABLE directus_users(avatar uuid REFERENCES directus_files(id));
      CREATE TABLE directus_settings(project_logo uuid, public_foreground uuid, public_background uuid, public_favicon uuid);
      CREATE TABLE ka_question_imports(date_created timestamptz);
      CREATE TABLE ka_cms_access_reports(ran_at timestamptz);
      CREATE TABLE ka_media(id uuid PRIMARY KEY, source uuid REFERENCES directus_files(id), thumb uuid REFERENCES ka_media(id));
      CREATE TABLE ana_reports(generated_at timestamptz, topics_csv uuid, trend_csv uuid, questions_csv uuid);
      CREATE TABLE ops_players(tombstoned bool, "cursor" bigint);
      CREATE TABLE ops_matches(LIKE ops_players);
      CREATE TABLE ops_purchases(LIKE ops_players);
      CREATE TABLE ops_reports(LIKE ops_players);

      INSERT INTO directus_activity VALUES
        (1,'update',now() - interval '91 days'), (2,'run',now() - interval '99 days'),
        (3,'run',now() - interval '31 days'), (4,'create',now() - interval '31 days'),
        (5,'run',now() - interval '29 days'), (6,'update',now() - interval '89 days');
      INSERT INTO directus_revisions VALUES (1,1),(2,3),(3,4),(4,5);
      INSERT INTO directus_sessions VALUES (now() - interval '1 day'),(now() + interval '1 day');
      INSERT INTO ops_matches VALUES (false,20),(true,26);
      INSERT INTO ops_players VALUES (true,10);
      INSERT INTO directus_files
       SELECT format('00000000-0000-4000-8000-%s', lpad(id::text,12,'0'))::uuid,
         'fixture-' || id, 'image/png', 150, now() - interval '3 days'
       FROM generate_series(1,6) AS id;
      INSERT INTO ka_media VALUES
        ('00000000-0000-4000-8000-000000000001',
         '00000000-0000-4000-8000-000000000006', NULL),
        ('10000000-0000-4000-8000-000000000005',
         '00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001');
      INSERT INTO ana_reports VALUES (now(), '00000000-0000-4000-8000-000000000003', NULL, NULL);
      INSERT INTO directus_users VALUES ('00000000-0000-4000-8000-000000000004');
      INSERT INTO directus_settings VALUES (NULL,NULL,NULL,'00000000-0000-4000-8000-000000000005');
    `);
  }, 60_000);
  afterAll(async () => h?.close());

  const fingerprint = async () =>
    (
      await h.admin`
    SELECT
      (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM directus_activity a) AS activities,
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM directus_revisions r) AS revisions,
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.expires) FROM directus_sessions s) AS sessions,
      (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM directus_files f) AS files,
      (SELECT jsonb_agg(to_jsonb(m) ORDER BY m."cursor") FROM ops_matches m) AS matches
  `
    )[0];

  async function reportRows() {
    const connection = await h.admin.reserve();
    try {
      const result = await connection.unsafe(report).simple();
      return (result as unknown as Record<string, unknown>[][]).flat();
    } finally {
      connection.release();
    }
  }

  it('separately measures activity, flow logs, revisions, sessions and projection tombstones without writes', async () => {
    const before = await fingerprint();
    const rows = await reportRows();
    expect(rows).toContainEqual({ expired_sessions: 1 });
    expect(rows).toContainEqual({ activity_over_90d: 1, flow_logs_over_30d: 2, revisions_over_30d: 3 });
    expect(rows).toContainEqual({ table_name: 'ops_matches', rows: 2, tombstoned: 1, last_cursor: 26 });
    expect(await fingerprint()).toEqual(before);
  });

  it('returns only a screening count and never mistakes a media-to-media thumbnail link for a file reference', async () => {
    const before = await fingerprint();
    const rows = await reportRows();
    expect(rows).toContainEqual({ files_without_listed_references: 1 });
    expect(rows.some((row) => 'filename_disk' in row)).toBe(false);
    expect(await fingerprint()).toEqual(before);
  });
});
