// Screenshot tour of the app's web preview against the local API (scripts/dev-linux.sh web).
// Evidence for UI review only: it renders the same React Native screens through react-native-web, so native-only
// behaviour (IME, haptics, store sheets, safe-area notches) still needs devices (docs/DEVICE_TEST_PLAN.md).
//
//   node scripts/screens.mjs <outDir> [--small] [--tablet] [--tall] [--as=player2] [--no-room] [--no-states]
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
// --as=player2 tours as the second local account (the room flow then uses the other one)
const asArg = process.argv.find((a) => a.startsWith('--as='));
const mainPlayer = `${asArg ? asArg.slice(5) : 'player1'}@local.test`;
const otherPlayer = mainPlayer.startsWith('player1') ? 'player2@local.test' : 'player1@local.test';
const base = process.env.KA_WEB_URL ?? 'http://127.0.0.1:8081';
const env = Object.fromEntries(
  readFileSync(join(__dirname, '../.local-dev/linux.env'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
mkdirSync(outDir, { recursive: true });

const tall = process.argv.includes('--tall');
// --tablet uses an iPad Pro 11 portrait viewport (operations-ready §8: the centred content column)
const tablet = process.argv.includes('--tablet');
const picked = small
  ? { ...devices['iPhone SE'] }
  : tablet
    ? { ...devices['iPad Pro 11'] }
    : { ...devices['iPhone 13'] };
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

  const login = async (pg, who) => {
    await pg.goto(base + '/welcome');
    await settle(pg);
    const email = pg.getByPlaceholder('電子郵件');
    if (await email.count()) {
      await email.fill(who);
      await pg.getByPlaceholder('密碼').fill(env.PLAYER_PASSWORD);
      await pg.getByRole('button', { name: '登入' }).click();
      await pg.waitForURL((u) => !u.pathname.startsWith('/welcome'), { timeout: 15000 }).catch(() => undefined);
    }
    // dismiss a first-launch overlay if one is shown
    for (const name of ['略過', '稍後再說', '知道了']) {
      const b = pg.getByRole('button', { name });
      if (await b.count())
        await b
          .first()
          .click()
          .catch(() => undefined);
    }
  };
  await page.goto(base + '/welcome');
  await settle(page);
  await shot('00-welcome');
  await login(page, mainPlayer);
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
    ['13-room', '/room'],
    ['14-tutorial', '/tutorial'],
    ['15-profile-edit', '/profile-edit'],
    ['15b-mail', '/mail'],
  ];
  for (const [name, path] of tour) {
    await page.goto(base + path);
    await shot(name);
  }

  // the guest tutorial: practice only, no server calls
  try {
    await page.goto(base + '/tutorial');
    await settle(page);
    const click = async (name) => {
      const b = page.getByRole('button', { name, exact: false }).first();
      await b.waitFor({ timeout: 10000 });
      await b.click();
      await settle(page);
    };
    await click('開始練習');
    await shot('16-tutorial-question');
    await click(/^選項 [A-D]：和局/);
    await shot('17-tutorial-correct');
    await click('下一題');
    await click(/^選項 [A-D]：會，越貴加越多/);
    await shot('18-tutorial-wrong');
    await click('下一題');
    await page.getByLabel('答案').fill('考考你');
    await page.waitForTimeout(400); // past the IME settle window
    await click('送出');
    await shot('19-tutorial-typed');
    await click('看練習成績');
    await page.waitForTimeout(1500);
    await shot('19b-tutorial-done');
  } catch (e) {
    console.log('tutorial flow stopped:', String(e).split('\n')[0]);
    await shot('1x-tutorial-stopped');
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
    const start = page.getByRole('button', { name: '用選擇題開始' }).first();
    if (await start.isDisabled()) {
      // out of play credits (they regenerate on the server's schedule); balances are never edited for screenshots
      await shot('20-classic-no-credits');
      throw new Error('no play credits left; skipped the classic run');
    }
    await click('用選擇題開始');
    if (await has('回到那場考試')) {
      // a run from an earlier tour is still open: the refusal now offers the way back
      await shot('20-classic-active-run');
      await click('回到那場考試');
    } else {
      await shot('20-classic-confirm');
      await click('確認開始');
    }
    await shot('21-run-ready');
    let answered = 0;
    const seen = new Set();
    for (let step = 0; step < 40; step++) {
      if (await has('結束看成績')) break;
      if (await has('開始作答')) {
        await click('開始作答');
        await page.waitForTimeout(1600); // 讓我考考你 overlay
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
    await click('結束看成績');
    await page.waitForTimeout(1800); // stamp animation
    await shot('26-run-result');
  } catch (e) {
    console.log('classic flow stopped:', String(e).split('\n')[0]);
    await shot('2x-classic-flow-stopped');
  }

  // a friend room with two players (needs the realtime service: scripts/dev-linux.sh up)
  if (!process.argv.includes('--no-room')) {
    const ctx2 = await browser.newContext({
      ...device,
      deviceScaleFactor: 2,
      locale: 'zh-TW',
      timezoneId: 'Asia/Taipei',
    });
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => errors.push('p2: ' + String(e)));
    const shot2 = async (name) => {
      await settle(p2);
      await p2.screenshot({ path: join(outDir, `${name}.png`) });
      console.log('shot', name);
    };
    const btn = (pg, name) => pg.getByRole('button', { name, exact: false }).first();
    const answerOn = async (pg, correct) => {
      const re = correct ? /^選項 [A-D]：A\d+$/ : /^選項 [A-D]：[BCD]\d+$/;
      const b = pg.getByRole('button', { name: re }).first();
      if (await b.count()) await b.click().catch(() => undefined);
    };
    try {
      await page.goto(base + '/room');
      await settle(page);
      await shot('30-room-setup');
      await btn(page, process.env.KA_ROOM_TOPIC ?? '生活常識').click();
      await btn(page, '開房').click();
      const codeEl = page.getByLabel(/^房號 [A-Z0-9 ]+$/).first();
      await codeEl.waitFor({ timeout: 15000 });
      const code = (await codeEl.getAttribute('aria-label')).replace(/^房號 /, '').replace(/ /g, '');
      await login(p2, otherPlayer);
      await p2.goto(base + '/room');
      await settle(p2);
      await p2.getByLabel(/^房號，/).fill(code);
      await btn(p2, '加入').click();
      await btn(p2, '我準備好了').waitFor({ timeout: 15000 });
      await shot2('31-room-lobby-guest');
      await btn(p2, '我準備好了').click();
      await page.waitForTimeout(800);
      await shot('32-room-lobby-host');
      await btn(page, '開始比賽').click();
      await page
        .getByRole('button', { name: /^選項 [A-D]：/ })
        .first()
        .waitFor({ timeout: 20000 });
      await shot('33-match-question');
      await answerOn(page, true);
      await page.waitForTimeout(400);
      await shot('34-match-locked');
      await answerOn(p2, false);
      await page
        .getByText('解析')
        .or(page.getByRole('button', { name: /送出表情/ }))
        .first()
        .waitFor({ timeout: 20000 });
      await shot('35-match-reveal');
      for (let i = 0; i < 60; i++) {
        if (await page.getByText('成績公布').count()) break;
        await answerOn(page, i % 3 !== 0);
        await answerOn(p2, i % 2 === 0);
        await page.waitForTimeout(1000);
      }
      await page.getByText('成績公布').first().waitFor({ timeout: 30000 });
      await page.waitForTimeout(1500);
      await shot('36-match-end');
      await shot2('37-match-end-guest');
    } catch (e) {
      console.log('room flow stopped:', String(e).split('\n')[0]);
      await shot('3x-room-flow-stopped');
      await shot2('3x-room-flow-stopped-p2');
    }
  }

  // app-wide states, forced in the browser only (the server and its config are not touched)
  if (!process.argv.includes('--no-states')) {
    const forced = async (name, patch, abortApi = false) => {
      const c = await browser.newContext({
        ...device,
        deviceScaleFactor: 2,
        locale: 'zh-TW',
        timezoneId: 'Asia/Taipei',
      });
      const pg = await c.newPage();
      await login(pg, mainPlayer);
      await pg.route('**/v1/config', async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        Object.assign(body.data.config, patch);
        await route.fulfill({ response: res, json: body });
      });
      if (abortApi) await pg.route(/:8797\/v1\/me/, (route) => route.abort('internetdisconnected'));
      await pg.goto(base + '/');
      await settle(pg);
      if (abortApi) await pg.waitForTimeout(10000); // the client retries (3 tries, then one query retry) before it gives up
      await pg.screenshot({ path: join(outDir, `${name}.png`) });
      console.log('shot', name);
      await c.close();
    };
    await forced('40-maintenance', { maintenance: true });
    await forced('41-update-required', { minClientVersion: '99.0.0' });
    await forced('42-offline', {}, true);
  }
  if (errors.length) console.log('page errors:\n' + errors.join('\n'));
  await browser.close();
})();
