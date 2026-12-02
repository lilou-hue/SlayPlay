'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ANALYTICS_TAG = '<script defer src="/analytics.js"></script>';

// Don't Knock Back's upstream publisher replaces this entire folder. Restore
// the site's analytics hook on the Pages checkout without touching the game
// bundle or its staging preview in the other folder.
function addAnalyticsTag(html) {
  if (html.includes(ANALYTICS_TAG)) return html;
  const endOfHead = /(^[ \t]*)?<\/head>/im;
  if (!endOfHead.test(html)) throw new Error('Expected a closing </head>');
  return html.replace(endOfHead, (_, indent = '') => `${indent}  ${ANALYTICS_TAG}\n${indent}</head>`);
}

function preparePages(root = path.join(__dirname, '..')) {
  // Serve the same arcade at the site root and the existing PWA start URL.
  const home = path.join(root, 'index.html');
  const arcadeHome = fs.readFileSync(path.join(root, 'arcade', 'index.html'), 'utf8');
  if (!fs.existsSync(home) || fs.readFileSync(home, 'utf8') !== arcadeHome) fs.writeFileSync(home, arcadeHome);

  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      if (!entry.isFile() || !file.endsWith('.html') || entry.name === 'music-audition.html') continue;
      const html = fs.readFileSync(file, 'utf8');
      const prepared = addAnalyticsTag(html);
      if (prepared !== html) fs.writeFileSync(file, prepared);
    }
  }
  visit(path.join(root, 'arcade', 'dont-knock-back'));
}

if (require.main === module) preparePages();

module.exports = { ANALYTICS_TAG, preparePages };
