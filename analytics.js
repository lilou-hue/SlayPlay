/* Shared GA4 opt-in for slayplay.io. No Google script or events before opt-in. */
(function () {
  'use strict';
  if (window.SlayPlayAnalytics
      || /^\/arcade\/(?:dont-knock-back|wet-lab)-preview(?:\/|$)/.test(location.pathname)
      || location.pathname === '/arcade/dont-knock-back/music-audition.html') return;

  const STREAM = 'G-VMLC97VBGN';
  const DISABLED = `ga-disable-${STREAM}`;
  const PREFERENCE = 'slayplay-analytics-v1';
  let choice;
  let unsavedDenial = false;
  let tagState = 'idle';
  let configured = false;
  let pending = [];
  let panelOpen = false;

  function readChoice() {
    try {
      const value = localStorage.getItem(PREFERENCE);
      if (value === 'granted' || value === 'denied') return value;
    } catch (_) { /* Storage access is optional; tracking stays off. */ }
    return null;
  }

  function clearAnalyticsCookies() {
    const domains = new Set([location.hostname]);
    if (location.hostname.endsWith('.slayplay.io')) domains.add('slayplay.io');
    for (const name of ['_ga', `_ga_${STREAM.slice(2)}`]) {
      const expired = `${name}=; Max-Age=0; Path=/`;
      // GA normally uses the site's root domain. Also remove host-only cookies.
      document.cookie = expired;
      for (const domain of domains) document.cookie = `${expired}; Domain=${domain}`;
    }
  }

  function enableTag() {
    if (tagState === 'loading' || tagState === 'ready' || !navigator.onLine) return;
    tagState = 'loading';
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${STREAM}`;
    script.addEventListener('load', () => {
      tagState = 'ready';
      syncChoice();
      if (choice === 'granted') configureTag();
    }, { once: true });
    script.addEventListener('error', () => {
      tagState = 'idle';
      pending = [];
      script.remove();
    }, { once: true });
    document.head.append(script);
  }

  function configureTag() {
    if (configured || tagState !== 'ready') return;
    configured = true;
    window.gtag('js', new Date());
    window.gtag('config', STREAM, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    const events = pending;
    pending = [];
    for (const [event, params] of events) window.gtag('event', event, params);
  }

  function applyChoice(next) {
    if (choice === next) return;
    choice = next;
    // Google's opt-out flag also stops automatic hits from an already-loaded
    // tag. Don't send a consent update on withdrawal or reload someone's game.
    window[DISABLED] = choice !== 'granted';
    if (choice === 'granted') {
      enableTag();
      configureTag();
    } else {
      pending = [];
      clearAnalyticsCookies();
    }
    render();
  }

  function syncChoice() {
    applyChoice(unsavedDenial ? 'denied' : readChoice());
  }

  window.SlayPlayAnalytics = Object.freeze({
    track(event, params = {}) {
      if (choice !== 'granted') return;
      syncChoice();
      if (choice !== 'granted') return;
      if (configured) window.gtag('event', event, params);
      else if (tagState === 'loading' && pending.length < 32) pending.push([event, params]);
    },
  });

  // A shadow root keeps the same controls usable on the arcade, standalone
  // games and the rest of the site without inheriting their button styles.
  const host = document.createElement('div');
  host.id = 'slayplay-analytics';
  const ui = host.attachShadow({ mode: 'open' });
  ui.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed;
        inset-block-end: max(.65rem, env(safe-area-inset-bottom));
        inset-inline-end: max(.65rem, env(safe-area-inset-right));
        z-index: 10000;
        max-inline-size: calc(100vw - 1.3rem);
        color-scheme: dark;
        color: #f8fafc;
        font: 400 .875rem/1.4 system-ui, sans-serif;
      }
      [hidden] { display: none !important; }
      section, button {
        box-sizing: border-box;
        background: #151b2a;
        color: inherit;
        border: 1px solid #64738b;
        border-radius: .65rem;
      }
      section { width: min(21rem, 100%); padding: .85rem; box-shadow: 0 .3rem 1.4rem #0006; }
      .heading { margin: 0 0 .25rem; font-weight: 700; }
      .description, .status { margin: 0 0 .65rem; }
      .status { color: #d2e1ff; }
      .actions { display: flex; flex-wrap: wrap; gap: .45rem; }
      button { padding: .5em .7em; min-block-size: 2.75rem; font: inherit; cursor: pointer; }
      button:hover { background: #28364d; }
      button:focus-visible, a:focus-visible { outline: 2px solid #c1dbff; outline-offset: 2px; }
      a { color: #c1dbff; }
      #settings { display: block; margin-inline-start: auto; background: #151b2a; font-size: .75rem; }
      #settings:hover { background: #28364d; }
    </style>
    <section id="preferences" aria-labelledby="analytics-title" hidden>
      <p class="heading" id="analytics-title">Analytics preferences</p>
      <p class="description">If you allow it, Google Analytics uses cookies to measure page visits and play activity across SlayPlay. <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener noreferrer">How Google uses this data</a>.</p>
      <p class="status" id="status" role="status" hidden></p>
      <div class="actions">
        <button id="allow" type="button">Allow analytics</button>
        <button id="deny" type="button">No thanks</button>
        <button id="close" type="button">Close</button>
      </div>
    </section>
    <button id="settings" type="button" aria-controls="preferences" aria-expanded="false">Analytics settings</button>`;
  const panel = ui.getElementById('preferences');
  const settings = ui.getElementById('settings');
  const allow = ui.getElementById('allow');
  const deny = ui.getElementById('deny');
  const close = ui.getElementById('close');
  const status = ui.getElementById('status');

  function render() {
    const open = panelOpen || choice === null;
    panel.hidden = !open;
    settings.hidden = open;
    settings.setAttribute('aria-expanded', String(open));
    allow.hidden = choice === 'granted';
    deny.textContent = choice === 'granted' ? 'Turn off analytics' : 'No thanks';
    close.hidden = choice === null;
    status.textContent = unsavedDenial ? 'Your browser couldn’t save this choice. Analytics is off in this tab.'
      : choice === 'granted' ? 'Analytics is on.' : choice === 'denied' ? 'Analytics is off.' : '';
    status.hidden = !status.textContent;
  }

  function closePanel() {
    panelOpen = false;
    render();
    settings.focus();
  }

  function choose(next) {
    unsavedDenial = false;
    try { localStorage.setItem(PREFERENCE, next); } catch (_) { /* Leave analytics off. */ }
    if (readChoice() !== next) {
      // If a previous opt-in exists, try to remove it even if writes fail.
      try { localStorage.removeItem(PREFERENCE); } catch (_) { /* Off locally. */ }
      unsavedDenial = true;
      panelOpen = true;
      applyChoice('denied');
      render();
      return;
    }
    applyChoice(next);
    closePanel();
  }

  allow.addEventListener('click', () => choose('granted'));
  deny.addEventListener('click', () => choose('denied'));
  close.addEventListener('click', closePanel);
  settings.addEventListener('click', () => {
    panelOpen = true;
    render();
    (allow.hidden ? deny : allow).focus();
  });
  ui.addEventListener('keydown', event => {
    // Space and arrows belong to the settings controls, not the games behind them.
    event.stopPropagation();
    if (event.key === 'Escape' && choice !== null && panelOpen) closePanel();
  });
  for (const event of ['pointerdown', 'pointerup', 'click']) {
    ui.addEventListener(event, e => e.stopPropagation());
  }

  document.body.append(host);
  syncChoice();
  window.addEventListener('pageshow', syncChoice);
  window.addEventListener('storage', event => {
    if (event.key === PREFERENCE || event.key === null) syncChoice();
  });
  window.addEventListener('online', () => {
    syncChoice();
    if (choice === 'granted') enableTag();
  });
})();
