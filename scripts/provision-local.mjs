import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../.local-dev/settings.json', import.meta.url);
const settings = JSON.parse(readFileSync(file, 'utf8'));
settings.anonKey = 'quizman-local-public'; // Supabase client configuration, not an access token
settings.composeProject ??= `ka-windows-${randomBytes(4).toString('hex')}`;
settings.playerIds ??= settings.playerEmails.map(() => randomUUID());
settings.players = settings.playerEmails.map((email, index) => {
  const salt = randomBytes(16);
  const passwordHash = scryptSync(settings.playerPasswords[index], salt, 64).toString('hex');
  return { id: settings.playerIds[index], email, salt: salt.toString('hex'), passwordHash };
});
writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
