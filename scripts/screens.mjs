// Screenshot tour of the app's web preview against the local API (scripts/dev-linux.sh web).
// Evidence for UI review only: it renders the same React Native screens through react-native-web, so native-only
// behaviour (IME, haptics, store sheets, safe-area notches) still needs devices (docs/DEVICE_TEST_PLAN.md).
//
//   node scripts/screens.mjs <outDir> [--small] [--large-text]
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Playwright is preinstalled globally in the dev container (not a project dependency); CJS resolution finds it.
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const __dirname = dirname(fileURLToPath(import.meta.url));

const [outDir = 'reports/screens'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const small = process.argv.includes('--small');
const base = process.env.KA_WEB_URL ?? 'http://127.0.0.1:8081';
const env = Object.fromEntries(
  readFileSync(join(__dirname, '../.local-dev/linux.env'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
mkdirSync(outDir, { recursive: true });

const device = small ? { ...devices['iPhone SE'] } : { ...devices['iPhone 13'] };

async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(700);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...device, deviceScaleFactor: 2, locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const shot = async (name) => {
    await settle(page);
    await page.screenshot({ path: join(outDir, `${name}.png`) });
    console.log('shot', name);
  };

  await page.goto(base + '/welcome');
  await settle(page);
  await shot('00-welcome');
  const email = page.getByPlaceholder('電子郵件');
  if (await email.count()) {
    await email.fill('player1@local.test');
    await page.getByPlaceholder('密碼').fill(env.PLAYER_PASSWORD);
    await page.getByRole('button', { name: '登入' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/welcome'), { timeout: 15000 }).catch(() => undefined);
  }
  // dismiss a first-launch overlay if one is shown
  for (const name of ['略過', '稍後再說', '知道了']) {
    const b = page.getByRole('button', { name });
    if (await b.count())
      await b
        .first()
        .click()
        .catch(() => undefined);
  }
  const tour = [
    ['01-home', '/'],
    ['02-topics', '/topics'],
    ['03-battle', '/battle'],
    ['04-shop', '/shop'],
    ['05-profile', '/profile'],
    ['06-settings', '/settings'],
    ['07-classic', '/classic'],
    ['08-achievements', '/achievements'],
    ['09-history', '/history'],
    ['10-leaderboard', '/leaderboard'],
    ['11-credits', '/credits'],
    ['12-ranked', '/ranked'],
    ['13-collection', '/collection'],
    ['14-tutorial', '/tutorial'],
    ['15-stats', '/stats'],
  ];
  for (const [name, path] of tour) {
    await page.goto(base + path);
    await shot(name);
  }
  if (errors.length) console.log('page errors:\n' + errors.join('\n'));
  await browser.close();
})();
