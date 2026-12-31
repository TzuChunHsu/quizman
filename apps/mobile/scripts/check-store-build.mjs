// Evaluates app.config.js the way the production EAS build does and names the setting that is missing or wrong.
// Run it through `eas env:exec production` so the EAS variables are present. It never prints a key.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const json = (name) => JSON.parse(readFileSync(new URL('../' + name, import.meta.url), 'utf8'));
Object.assign(process.env, json('eas.json').build.production.env, { EAS_BUILD_PROFILE: 'production' });

try {
  const config = createRequire(import.meta.url)('../app.config.js')({ config: json('app.json').expo });
  if (!config.extra.levelplay) throw new Error('QUIZMAN_LEVELPLAY_MODE must be live, or the build has no ads');
  console.log('iOS bundle id:   ' + config.ios.bundleIdentifier);
  console.log('Android package: ' + config.android.package);
  console.log('Invite host:     ' + config.extra.inviteHost);
  console.log('LevelPlay: live, AdMob: ' + config.extra.admobMode);
} catch (error) {
  console.error('::error::' + error.message);
  console.error(
    'Set it in the EAS "production" environment as Plain text or Sensitive. EAS CLI cannot read Secret ones.',
  );
  process.exitCode = 1;
}
