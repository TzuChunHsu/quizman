// Screenshot tour of the app's web preview against the local API (scripts/dev-linux.sh web).
// Evidence for UI review only: it renders the same React Native screens through react-native-web, so native-only
// behaviour (IME, haptics, store sheets, safe-area notches) still needs devices (docs/DEVICE_TEST_PLAN.md).
//
//   node scripts/screens.mjs <outDir> [--small] [--large-text] [--tall]
//
// --tall uses a 2400 px high viewport so a whole scrolling screen fits in one picture (review only).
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

const tall = process.argv.includes('--tall');
const picked = small ? { ...devices['iPhone SE'] } : { ...devices['iPhone 13'] };
const device = tall ? { ...picked, viewport: { width: picked.viewport.width, height: 2400 } } : picked;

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
  // a real classic run on the synthetic release
  const click = async (name) => {
    const b = page.getByRole('button', { name, exact: false }).first();
    await b.waitFor({ timeout: 10000 });
    await b.click();
    await settle(page);
  };
  // the synthetic release's correct option text is "A<id>"; options are shuffled
  const pick = async (correct) => click(correct ? /^選項 [A-D]：A\d+/ : /^選項 [A-D]：[BCD]\d+/);
  const has = async (name) => (await page.getByRole('button', { name, exact: false }).count()) > 0;
  try {
    await page.goto(base + '/classic');
    await settle(page);
    await click('用選擇題開考');
    if (await has('回到那場考試')) {
      // a run from an earlier tour is still open: the refusal now offers the way back
      await shot('20-classic-active-run');
      await click('回到那場考試');
    } else {
      await shot('20-classic-confirm');
      await click('確認開考');
    }
    await shot('21-run-ready');
    let answered = 0;
    const seen = new Set();
    for (let step = 0; step < 40; step++) {
      if (await has('交卷看成績')) break;
      if (await has('開始作答')) {
        await click('開始作答');
        await page.waitForTimeout(1600); // 開考 stamp
        if (!seen.has('q')) {
          seen.add('q');
          await shot('22-run-question');
        }
      } else if (await has(/^選項 [A-D]：A\d+$/)) {
        // unrevealed options carry no "正確答案" suffix; answer right once, then run out of lives
        await pick(answered === 0);
        answered++;
        if (answered === 1) await shot('23-run-reveal-correct');
        if (answered === 2) await shot('24-run-reveal-wrong');
      } else if (await has('下一題')) {
        await click('下一題');
      } else break;
    }
    await shot('25-run-revive');
    await click('交卷看成績');
    await page.waitForTimeout(1800); // stamp animation
    await shot('26-run-result');
  } catch (e) {
    console.log('classic flow stopped:', String(e).split('\n')[0]);
    await shot('2x-classic-flow-stopped');
  }
  if (errors.length) console.log('page errors:\n' + errors.join('\n'));
  await browser.close();
})();
