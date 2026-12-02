'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, after, test } = require('node:test');
const puppeteer = require('puppeteer');

const root = path.join(__dirname, '..');
const origin = 'https://slayplay.test';
const stream = 'G-VMLC97VBGN';
const files = new Set([
  '/index.html', '/analytics.js', '/arcade/arcade.js', '/arcade/index.html',
  '/arcade/i18n.js', '/arcade/arcade.css', '/arcade/leaderboard.js',
  '/arcade/no-internet/index.html', '/arcade/dont-knock-back/index.html',
  '/arcade/dont-knock-back-preview/index.html', '/arcade/wet-lab-preview/index.html',
  '/arcade/dont-knock-back/music-audition.html',
]);
let browser;

before(async () => {
  browser = await puppeteer.launch({
    headless: true,
    pipe: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
});
after(async () => { await browser?.close(); });

async function newContext(t) {
  const context = await browser.createBrowserContext();
  t.after(() => context.close());
  return context;
}

async function fixture(context, { blockTag = false, beforeTagResponse } = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const tags = [];
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  // Exercise the actual HTML and shared client on an isolated origin. Nothing
  // reaches Google (or the public leaderboard) even if the wiring is broken.
  page.on('request', async request => {
    const url = new URL(request.url());
    try {
      if (url.hostname === 'www.googletagmanager.com') {
        tags.push(url);
        if (blockTag) return await request.abort('blockedbyclient');
        if (beforeTagResponse) await beforeTagResponse;
        return await request.respond({ contentType: 'application/javascript', body: 'window.mockGoogleLoaded = true;' });
      }
      const pathname = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
      if (url.origin === origin && files.has(pathname)) {
        return await request.respond({
          contentType: { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript' }[path.extname(pathname)] + '; charset=utf-8',
          body: fs.readFileSync(path.join(root, pathname), 'utf8'),
        });
      }
      await request.abort('blockedbyclient');
    } catch (_) {
      // Interception may be cancelled by a navigation or by closing the tab.
      if (!request.isInterceptResolutionHandled()) await request.abort().catch(() => {});
    }
  });
  return { page, tags, visit: url => page.goto(origin + url, { waitUntil: 'load' }) };
}

function control(page, id) {
  return page.locator(`#slayplay-analytics >>> #${id}`);
}

function commands(page) {
  return page.evaluate(() => (window.dataLayer || []).map(command => Array.from(command)));
}

function waitForConfig(page) {
  return page.waitForFunction(id => window.dataLayer?.some(command => command[0] === 'config' && command[1] === id), {}, stream);
}

test('both arcade entrances show Don’t Knock Back on the first mobile screen', async t => {
  const { page, visit } = await fixture(await newContext(t));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'arcade/manifest.json'), 'utf8'));
  await page.setViewport({ width: 360, height: 640, isMobile: true, hasTouch: true });
  for (const entrance of ['/', manifest.start_url]) {
    await visit(entrance);
    assert.equal(page.url(), origin + entrance);
    const state = await page.$eval('#dontKnockBackPlay', link => ({
      visibleOnFirstScreen: link.getBoundingClientRect().top >= 0 && link.getBoundingClientRect().bottom <= innerHeight,
      href: link.getAttribute('href'),
      visibleCard: !!document.querySelector('.games-grid > .game-card[data-pinned]'),
      i18nLoaded: typeof I18N !== 'undefined',
    }));
    assert.deepEqual(state, { visibleOnFirstScreen: true, href: '/arcade/dont-knock-back/', visibleCard: true, i18nLoaded: true });
  }
  await Promise.all([page.waitForNavigation(), page.locator('#dontKnockBackPlay').click()]);
  assert.equal(page.url(), origin + '/arcade/dont-knock-back/');
  assert.match(await page.title(), /DON'T KNOCK BACK/);
});

test('no tracking before opt-in; one GA4 config per page and No Internet sends game_over', async t => {
  const { page, tags, visit } = await fixture(await newContext(t));
  await page.setViewport({ width: 360, height: 780, isMobile: true, hasTouch: true });
  await visit('/');
  await page.evaluate(() => window.SlayPlayAnalytics.track('discard_before_choice'));
  assert.equal(tags.length, 0);
  assert.deepEqual(await commands(page), []);
  await control(page, 'deny').click();
  await visit('/arcade/no-internet/');
  assert.equal(tags.length, 0, 'No thanks should persist between pages');
  const firstGameOver = await page.evaluate(() => {
    window.Arcade.onGameOver('no-internet', 10);
    return Date.now();
  });
  assert.deepEqual(await commands(page), []);

  await control(page, 'settings').click();
  await control(page, 'allow').click();
  await waitForConfig(page);
  assert.equal(tags.length, 1);
  assert.equal(tags[0].searchParams.get('id'), stream);
  const initial = await commands(page);
  assert.deepEqual(initial.map(command => command[0]), ['consent', 'js', 'config']);
  assert.deepEqual(initial[0].slice(1), ['default', {
    analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
  }]);
  await page.waitForFunction(last => Date.now() - last > 1000, {}, firstGameOver);
  await page.evaluate(() => window.Arcade.onGameOver('no-internet', 700));
  assert((await commands(page)).some(([type, event, params]) =>
    type === 'event' && event === 'game_over' && params.game_id === 'no-internet' && params.score === 700));

  await visit('/arcade/dont-knock-back/');
  await waitForConfig(page);
  assert.equal(tags.length, 2, 'Consent should persist on standalone pages');
  assert.equal((await commands(page)).filter(command => command[0] === 'config').length, 1);
  for (const preview of ['/arcade/dont-knock-back-preview/', '/arcade/wet-lab-preview/', '/arcade/dont-knock-back/music-audition.html']) {
    await visit(preview);
    assert.equal(tags.length, 2, preview);
    assert.deepEqual(await commands(page), [], preview);
  }
});

test('withdrawing opts out open tabs, removes GA cookies and keeps the choice on reload', async t => {
  const context = await newContext(t);
  const first = await fixture(context);
  await first.visit('/');
  await control(first.page, 'allow').click();
  await waitForConfig(first.page);
  const second = await fixture(context);
  await second.visit('/arcade/');
  await waitForConfig(second.page);

  await first.page.bringToFront();
  await first.page.evaluate(id => {
    document.cookie = '_ga=legacy-test; Path=/';
    document.cookie = `_ga_${id}=session-test; Domain=${location.hostname}; Path=/`;
    document.cookie = 'unrelated=keep; Path=/';
  }, stream.slice(2));
  await control(first.page, 'settings').click();
  await control(first.page, 'deny').click();
  for (const { page } of [first, second]) {
    await page.waitForFunction(id => window[`ga-disable-${id}`] === true, { polling: 50 }, stream);
    const before = await commands(page);
    await page.evaluate(() => window.SlayPlayAnalytics.track('discard_after_withdrawal'));
    assert.deepEqual(await commands(page), before);
    assert.equal(await page.evaluate(() => document.cookie), 'unrelated=keep');
  }
  await second.page.reload({ waitUntil: 'load' });
  assert.equal(second.tags.length, 1, 'Reload should not request Google again');
  assert.deepEqual(await commands(second.page), []);
});

test('withdrawing while Google loads discards queued events before a later opt-in', async t => {
  let finishLoading;
  const beforeTagResponse = new Promise(resolve => { finishLoading = resolve; });
  t.after(finishLoading);
  const { page, tags, visit } = await fixture(await newContext(t), { beforeTagResponse });
  await visit('/');
  await control(page, 'allow').click();
  await page.waitForFunction(() => document.querySelector('script[src^="https://www.googletagmanager.com/gtag/js"]'));
  await page.evaluate(() => window.SlayPlayAnalytics.track('discard_pending'));
  await control(page, 'settings').click();
  await control(page, 'deny').click();
  finishLoading();
  await page.waitForFunction(() => window.mockGoogleLoaded === true);
  assert.deepEqual((await commands(page)).map(command => command[0]), ['consent']);
  await control(page, 'settings').click();
  await control(page, 'allow').click();
  await waitForConfig(page);
  assert.equal(tags.length, 1);
  assert.deepEqual((await commands(page)).map(command => command[0]), ['consent', 'js', 'config']);
});

test('Google being blocked does not break the arcade or preferences', async t => {
  const { page, tags, visit } = await fixture(await newContext(t), { blockTag: true });
  await visit('/arcade/no-internet/');
  const blocked = page.waitForRequest(request => request.url().includes('googletagmanager.com/gtag/js'));
  await control(page, 'allow').click();
  await blocked;
  const result = await page.evaluate(() => window.Arcade.onGameOver('no-internet', 700));
  assert.equal(result.isNewBest, true);
  assert.equal(tags.length, 1);
  assert(!(await commands(page)).some(command => command[0] === 'config' || command[0] === 'event'));
  await control(page, 'settings').click();
  await control(page, 'deny').click();
  assert.equal(await page.evaluate(id => window[`ga-disable-${id}`], stream), true);
});

test('if consent cannot be saved, new tracking stays off', async t => {
  const { page, tags, visit } = await fixture(await newContext(t));
  await page.evaluateOnNewDocument(() => {
    Storage.prototype.setItem = () => { throw new Error('Blocked by browser'); };
  });
  await visit('/');
  await control(page, 'allow').click();
  assert.equal(tags.length, 0);
  assert.deepEqual(await commands(page), []);
  assert.equal(await page.evaluate(id => window[`ga-disable-${id}`], stream), true);
});
