import type { Sql } from '@ka/db';
import { expect, it } from 'vitest';
import { MAIL_PAGE, mailCounts } from '../src/services/mail';
import type { ProfileRow } from '../src/services/profiles';

it('reads one compact badge aggregate without transferring mail bodies or claim result JSON', async () => {
  let query = '';
  const sql = ((parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((s, part, i) => s + part + (i < values.length ? String(values[i]) : ''), '');
    if (!/^\s*(?:WITH|SELECT)\b/.test(text)) return text;
    query = text;
    return Promise.resolve([{ unread: 4, claimable: 2 }]);
  }) as unknown as Sql;

  await expect(mailCounts(sql, { user_id: 'player' } as ProfileRow, 0)).resolves.toEqual({ unread: 4, claimable: 2 });
  expect(query).toContain('audience_cutoff');
  expect(query).toContain(`LIMIT ${MAIL_PAGE}`);
  expect(query).not.toMatch(/\bc\.(?:title|body)\b|\bs\.claim_result\b/);
});
