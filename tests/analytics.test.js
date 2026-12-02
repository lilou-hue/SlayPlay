'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { ANALYTICS_TAG, preparePages } = require('../tools/prepare-pages');

const root = path.join(__dirname, '..');
const previews = ['arcade/wet-lab-preview/', 'arcade/dont-knock-back-preview/'];

function* htmlFiles(dir, prefix = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    if (entry.isDirectory()) yield* htmlFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`);
    if (entry.isFile() && entry.name.endsWith('.html')) yield `${prefix}${entry.name}`;
  }
}

test('public pages have exactly one consent hook; previews and legacy direct tags are excluded', () => {
  const pages = [...htmlFiles(root)];
  assert(pages.includes('index.html'));
  assert(pages.includes('arcade/dont-knock-back/index.html'));
  for (const file of pages) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    const isPreview = previews.some(prefix => file.startsWith(prefix)) || file === 'arcade/dont-knock-back/music-audition.html';
    assert.doesNotMatch(html, /googletagmanager\.com|google-analytics\.com|\bgtag\s*\(/i, file);
    assert.equal((html.match(/\/analytics\.js\b/g) || []).length, isPreview ? 0 : 1, file);
    if (!isPreview) assert(html.includes(ANALYTICS_TAG), file);
  }
  assert(fs.existsSync(path.join(root, 'analytics.js')));
  const worker = fs.readFileSync(path.join(root, 'arcade/sw.js'), 'utf8');
  assert.match(worker, /['"]\/analytics\.js['"]/);
});

test('the homepage and installed app open the same arcade', () => {
  const arcade = fs.readFileSync(path.join(root, 'arcade/index.html'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'arcade/manifest.json'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), arcade);
  assert.equal(manifest.start_url, '/arcade/');
  assert.equal(manifest.scope, '/arcade/');
  assert.match(arcade, /href="\/arcade\/dont-knock-back\/"[^>]+id="dontKnockBackPlay"/);
  assert.match(arcade, /href="\/seran\/map\.html"/);
  assert.match(fs.readFileSync(path.join(root, 'seran/map.html'), 'utf8'), /src="\/seran\/viewer\.js"/);
});

test('Pages publishes the arcade at root and restores the hook after game rebuilds', t => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'slayplay-pages-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const production = path.join(fixture, 'arcade', 'dont-knock-back');
  const preview = `${production}-preview`;
  const html = '<!doctype html><html><head><title>Don’t Knock Back</title></head><body></body></html>';
  for (const dir of [production, preview]) {
    fs.mkdirSync(path.join(dir, 'extras'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    fs.writeFileSync(path.join(dir, 'extras', 'credits.html'), html);
  }
  fs.writeFileSync(path.join(production, 'music-audition.html'), html);
  const arcade = '<title>SlayPlay Arcade</title>';
  fs.writeFileSync(path.join(fixture, 'arcade', 'index.html'), arcade);
  fs.writeFileSync(path.join(fixture, 'index.html'), '<title>Old homepage</title>');
  preparePages(fixture);
  preparePages(fixture);
  assert.equal(fs.readFileSync(path.join(fixture, 'index.html'), 'utf8'), arcade);
  for (const file of ['index.html', 'extras/credits.html']) {
    assert.equal(fs.readFileSync(path.join(production, file), 'utf8').split(ANALYTICS_TAG).length, 2);
    assert.equal(fs.readFileSync(path.join(preview, file), 'utf8'), html);
  }
  assert.equal(fs.readFileSync(path.join(production, 'music-audition.html'), 'utf8'), html);
});
