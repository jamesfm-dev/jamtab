const assert = require('assert');
const test = require('node:test');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const manifest = require('../manifest.json');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function makeClassList() {
  const classes = new Set();
  return {
    toggle: (c, on) => (on === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (on ? classes.add(c) : classes.delete(c))),
    add: (c) => classes.add(c),
    remove: (c) => classes.delete(c),
    contains: (c) => classes.has(c),
  };
}

async function setupContent(stored = {}, opts = {}) {
  const els = new Map();
  const winListeners = {};
  const storageListeners = [];
  const mediaListeners = [];
  const sentMsgs = [];
  const saves = [];
  const oscCalls = [];
  const gainCalls = [];
  const timeouts = new Map();
  const intervals = [];
  let nextTimer = 1;
  let prefersDark = opts.prefersDark !== undefined ? opts.prefersDark : true;

  const root = {
    append(html) {
      for (const [, tag, id] of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) makeEl(tag, id);
    },
    getElementById: (id) => els.get(id) || null,
  };

  function makeEl(tag, id) {
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      id: id || '',
      style: {},
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      children,
      classList: makeClassList(),
      attachShadow: () => root,
      setAttribute() {},
      addEventListener() {},
      append(...nodes) { children.push(...nodes); },
      appendChild(n) { children.push(n); return n; },
      querySelector(sel) {
        if (sel === 'iframe') return children.find((c) => c.tagName === 'IFRAME') || null;
        return null;
      },
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
    };
    if (tag === 'iframe') el.contentWindow = { postMessage() {} };
    if (id) els.set(id, el);
    return el;
  }

  const ctx = {
    chrome: {
      storage: {
        local: {
          get: (_, cb) => cb({ jamtab: stored }),
          set: (v) => saves.push(v),
        },
        onChanged: { addListener: (fn) => storageListeners.push(fn) },
      },
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          if (msg.type === 'getPanel') return Promise.resolve({ ok: true, html: read('panel.html') });
          sentMsgs.push(msg);
          if (cb) cb({ ok: true, results: [{ id: 'IptBgUaXPMw', title: 'T1', duration: '3:00', channel: 'Ch' }] });
        },
      },
    },
    location: { href: 'https://tabs.ultimate-guitar.com/tab/oasis/wonderwall-chords-27596', origin: 'https://tabs.ultimate-guitar.com' },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout(fn) { const id = nextTimer++; timeouts.set(id, fn); return id; },
    clearTimeout(id) { timeouts.delete(id); },
    setInterval(fn) { intervals.push(fn); return nextTimer++; },
    clearInterval() {},
    document: {
      title: 'Wonderwall Chords by Oasis @ Ultimate-Guitar.Com',
      documentElement: makeEl('html'),
      getElementById: () => null,
      querySelector: () => null,
      createElement: makeEl,
    },
    DOMParser: class {
      parseFromString(html) {
        const match = html.match(/<template>(.*?)<\/template>/s);
        return { querySelector: (sel) => sel === 'template' && match && { content: match[1] } };
      }
    },
    window: null,
  };

  ctx.AudioContext = function AudioContext() {
    return {
      currentTime: 0,
      destination: {},
      resume() {},
      createOscillator() {
        const o = { type: '', frequency: { value: 0 }, connect: () => ({ connect() {} }), start(t) { oscCalls.push({ o, t }); }, stop() {} };
        return o;
      },
      createGain() {
        return {
          gain: {
            setValueAtTime: (v, t) => gainCalls.push({ v, t }),
            exponentialRampToValueAtTime() {},
          },
          connect() {},
        };
      },
    };
  };

  ctx.window = {
    AudioContext: ctx.AudioContext,
    innerWidth: 1280,
    innerHeight: 800,
    scrollTo() {},
    scrollBy() {},
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
    matchMedia: () => ({
      get matches() { return prefersDark; },
      addEventListener(type, fn) { if (type === 'change') mediaListeners.push(fn); },
    }),
  };
  ctx.addEventListener = ctx.window.addEventListener;

  vm.createContext(ctx);
  vm.runInContext(read('settings.js'), ctx);
  await vm.runInContext(read('content.js'), ctx);

  const $ = (id) => els.get(id);
  const flushTimers = async () => {
    while (timeouts.size) {
      const batch = [...timeouts.entries()];
      timeouts.clear();
      for (const [, fn] of batch) fn();
      await new Promise((r) => setImmediate(r));
    }
  };
  const key = (props) => {
    let prevented = false;
    const ev = {
      repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
      composedPath: () => [null],
      preventDefault() { prevented = true; },
      stopPropagation() {},
      ...props,
    };
    for (const fn of winListeners.keydown || []) fn(ev);
    return prevented;
  };
  const msg = (payload) => {
    const f = $('player').querySelector('iframe');
    for (const fn of winListeners.message || []) {
      fn({ origin: 'https://www.youtube.com', source: f.contentWindow, data: JSON.stringify(payload) });
    }
  };

  return {
    $, sentMsgs, saves, oscCalls, gainCalls, flushTimers, key, msg,
    location: ctx.location,
    tickSpa: () => { for (const fn of intervals) fn(); },
    emitStorage: (newValue, area = 'local') => { for (const fn of storageListeners) fn({ jamtab: { newValue } }, area); },
    setSystemDark: (dark) => { prefersDark = dark; for (const fn of mediaListeners) fn({ matches: dark }); },
  };
}

function setupOptions(stored = {}, opts = {}) {
  const els = new Map();
  const storageListeners = [];
  const saves = [];
  const confirms = [];
  let confirmResult = opts.confirmResult !== undefined ? opts.confirmResult : true;
  let prefersDark = opts.prefersDark !== undefined ? opts.prefersDark : true;

  function makeOptEl(id, extra = {}) {
    const listeners = {};
    const el = {
      id,
      value: '',
      checked: false,
      disabled: false,
      textContent: '',
      classList: makeClassList(),
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type, ev = {}) { for (const fn of listeners[type] || []) fn({ target: el, ...ev }); },
      ...extra,
    };
    els.set(id, el);
    return el;
  }

  for (const id of [
    'version', 'aboutVersion', 'saved', 'searchFormula', 'searchPreview', 'autoSearch',
    'volume', 'volumeVal', 'speed', 'autoscroll', 'scrollSpeed', 'scrollSpeedVal',
    'beats', 'bpm', 'countInSound', 'countInVolume', 'countInVolumeVal', 'countInVolumeRow',
    'countInOverlay', 'shortcuts', 'shortcutsList', 'resetPos', 'resetAll',
  ]) makeOptEl(id);

  Object.assign(els.get('searchFormula'), {
    selectionStart: 0,
    selectionEnd: 0,
    focused: false,
    focus() { this.focused = true; },
    setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; },
  });

  const themeRadios = ['system', 'light', 'dark'].map((v) => makeOptEl(`theme-${v}`, { value: v }));
  const tokenChips = ['{artist}', '{song}'].map((t, i) => makeOptEl(`chip-${i}`, { dataset: { token: t } }));
  const docEl = { dataset: {} };

  const ctx = {
    chrome: {
      runtime: { getManifest: () => manifest },
      storage: {
        local: {
          get: (_, cb) => cb({ jamtab: stored }),
          set: (v) => saves.push(v),
        },
        onChanged: { addListener: (fn) => storageListeners.push(fn) },
      },
    },
    document: {
      documentElement: docEl,
      getElementById: (id) => els.get(id) || null,
      querySelectorAll: (sel) => {
        if (sel === 'input[name="theme"]') return themeRadios;
        if (sel === '[data-token]') return tokenChips;
        return [];
      },
    },
    window: {
      confirm: (msg) => { confirms.push(msg); return confirmResult; },
      matchMedia: () => ({ get matches() { return prefersDark; }, addEventListener() {} }),
    },
    setTimeout,
    clearTimeout,
  };

  vm.createContext(ctx);
  vm.runInContext(read('settings.js'), ctx);
  vm.runInContext(read('options.js'), ctx);

  return {
    $: (id) => els.get(id),
    themeRadios,
    tokenChips,
    docEl,
    saves,
    confirms,
    setConfirmResult: (v) => { confirmResult = v; },
    emitStorage: (newValue, area = 'local') => { for (const fn of storageListeners) fn({ jamtab: { newValue } }, area); },
  };
}

test('settings', { timeout: 2000 }, async () => {
  // 1. settings.js: normalization, clamping, searchFormula/migration, formatSearchQuery, resolveTheme
  {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(read('settings.js'), ctx);
    const { DEFAULTS, normalizeSettings, resolveTheme, formatSearchQuery } = ctx.JamTabSettings;

    const plain = (v) => JSON.parse(JSON.stringify(v));
    assert.deepStrictEqual(plain(normalizeSettings(null)), plain(DEFAULTS));
    assert.deepStrictEqual(plain(normalizeSettings('bad')), plain(DEFAULTS));
    assert.strictEqual(DEFAULTS.searchFormula, '{artist} {song} guitar backing track');

    const custom = normalizeSettings({
      theme: 'bogus',
      searchFormula: '',
      autoSearch: false,
      volume: 150,
      speed: 2.0,
      autoscroll: 'yes',
      scrollSpeed: null,
      beats: 3,
      bpm: 10,
      countInSound: false,
      countInVolume: -5,
      countInOverlay: false,
      shortcuts: false,
      pos: { x: 120, y: NaN },
      collapsed: true,
    });
    assert.strictEqual(custom.theme, 'system');
    assert.strictEqual(custom.searchFormula, '');
    assert.strictEqual(custom.autoSearch, false);
    assert.strictEqual(custom.volume, 100);
    assert.strictEqual(custom.speed, 1);
    assert.strictEqual(custom.autoscroll, true);
    assert.strictEqual(custom.scrollSpeed, 2);
    assert.strictEqual(custom.beats, 4);
    assert.strictEqual(custom.bpm, 40);
    assert.strictEqual(custom.countInSound, false);
    assert.strictEqual(custom.countInVolume, 0);
    assert.strictEqual(custom.countInOverlay, false);
    assert.strictEqual(custom.shortcuts, false);
    assert.strictEqual(custom.pos, null);
    assert.strictEqual(custom.collapsed, true);

    assert.strictEqual(normalizeSettings({ searchFormula: 123 }).searchFormula, DEFAULTS.searchFormula);
    assert.strictEqual(normalizeSettings({ searchSuffix: '' }).searchFormula, '{artist} {song}');
    assert.strictEqual(normalizeSettings({ searchSuffix: 'karaoke' }).searchFormula, '{artist} {song} karaoke');
    assert.strictEqual(
      normalizeSettings({ searchFormula: '{song} - {artist}', searchSuffix: 'karaoke' }).searchFormula,
      '{song} - {artist}',
    );

    assert.strictEqual(
      formatSearchQuery(DEFAULTS.searchFormula, { artist: 'Oasis', song: 'Wonderwall' }),
      'Oasis Wonderwall guitar backing track',
    );
    assert.strictEqual(
      formatSearchQuery('backing track {song} - {artist} acoustic', { artist: 'Oasis', song: 'Wonderwall' }),
      'backing track Wonderwall - Oasis acoustic',
    );
    assert.strictEqual(
      formatSearchQuery('{SONG} by {Artist}', { artist: 'Oasis', song: 'Wonderwall' }),
      'Wonderwall by Oasis',
    );
    assert.strictEqual(
      formatSearchQuery('{artist} {song}', { artist: 'Ke$ha', song: 'TiK ToK $&' }),
      'Ke$ha TiK ToK $&',
    );
    assert.strictEqual(
      formatSearchQuery('{artist} {song}', { artist: '{song}', song: 'Wonderwall' }),
      '{song} Wonderwall',
    );
    assert.strictEqual(
      formatSearchQuery('{artist} {song} guitar', { artist: '', song: 'Wonderwall' }),
      'Wonderwall guitar',
    );
    assert.strictEqual(formatSearchQuery('   ', { artist: 'Oasis', song: 'Wonderwall' }), '');
    assert.strictEqual(formatSearchQuery('blues jam in Am', { artist: 'Oasis', song: 'Wonderwall' }), 'blues jam in Am');

    assert.deepStrictEqual(JSON.parse(JSON.stringify(normalizeSettings({ pos: { x: 10, y: 20 } }).pos)), { x: 10, y: 20 });
    assert.strictEqual(resolveTheme('system', true), 'dark');
    assert.strictEqual(resolveTheme('system', false), 'light');
    assert.strictEqual(resolveTheme('light', true), 'light');
    assert.strictEqual(resolveTheme('dark', false), 'dark');
  }

  // 2. background.js: settings entry points and packaged panel loading
  {
    let opened = 0;
    let onMsg = null;
    let onClick = null;
    const ctx = {
      fetch: async (url) => {
        assert.strictEqual(url, 'chrome-extension://jamtab/panel.html');
        return new Response(read('panel.html'));
      },
      chrome: {
        runtime: {
          getURL: (file) => `chrome-extension://jamtab/${file}`,
          openOptionsPage: () => { opened++; },
          onMessage: { addListener: (fn) => { onMsg = fn; } },
        },
        action: { onClicked: { addListener: (fn) => { onClick = fn; } } },
      },
    };
    vm.createContext(ctx);
    vm.runInContext(read('background.js'), ctx);

    assert.strictEqual(onMsg({ type: 'openOptions' }, {}, () => {}), undefined);
    assert.strictEqual(opened, 1);
    onClick();
    assert.strictEqual(opened, 2);

    const getPanel = () => new Promise((resolve) => {
      assert.strictEqual(onMsg({ type: 'getPanel' }, {}, resolve), true);
    });
    const panel = await getPanel();
    assert.strictEqual(panel.ok, true);
    assert.strictEqual(panel.html, read('panel.html'));

    ctx.fetch = async () => new Response(null, { status: 404 });
    const failure = await getPanel();
    assert.strictEqual(failure.ok, false);
    assert.match(failure.error, /404/);
  }

  // 3. content.js: theme resolution, live OS change, and storage.onChanged sync
  {
    const s = await setupContent({ theme: 'system' }, { prefersDark: false });
    assert.strictEqual(s.$('panel').classList.contains('light'), true);

    s.setSystemDark(true);
    assert.strictEqual(s.$('panel').classList.contains('light'), false);

    s.emitStorage({ theme: 'light' });
    assert.strictEqual(s.$('panel').classList.contains('light'), true);

    s.emitStorage({ theme: 'dark' });
    assert.strictEqual(s.$('panel').classList.contains('light'), false);
  }

  // 4. content.js: searchFormula, legacy searchSuffix migration, empty query, live sync, and autoSearch: false
  {
    const s = await setupContent({ searchFormula: 'backing track {song} - {artist}', autoSearch: false });
    assert.strictEqual(s.$('q').value, 'backing track Wonderwall - Oasis');
    assert.strictEqual(s.sentMsgs.some((m) => m.type === 'search'), false);

    s.location.href = 'https://tabs.ultimate-guitar.com/tab/oasis/live-forever-chords-99999';
    s.tickSpa();
    assert.strictEqual(s.sentMsgs.some((m) => m.type === 'search'), false);

    s.$('settings').onclick();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(s.sentMsgs)), [{ type: 'openOptions' }]);

    // Legacy searchSuffix migrates automatically
    const migrated = await setupContent({ searchSuffix: '', autoSearch: false });
    assert.strictEqual(migrated.$('q').value, 'Oasis Wonderwall');

    // Empty searchFormula skips autoSearch
    const empty = await setupContent({ searchFormula: '', autoSearch: true });
    assert.strictEqual(empty.$('q').value, '');
    assert.strictEqual(empty.sentMsgs.some((m) => m.type === 'search'), false);

    // Live storage.onChanged updates untouched query, but preserves user-edited query
    const live = await setupContent({ autoSearch: false });
    assert.strictEqual(live.$('q').value, 'Oasis Wonderwall guitar backing track');
    live.emitStorage({ searchFormula: '{song} by {artist}', autoSearch: false });
    assert.strictEqual(live.$('q').value, 'Wonderwall by Oasis');

    live.$('q').value = 'my manual query';
    live.emitStorage({ searchFormula: '{artist} only', autoSearch: false });
    assert.strictEqual(live.$('q').value, 'my manual query');
  }

  // 5. content.js: custom default scrollSpeed & storage.onChanged preservation vs update
  {
    const s = await setupContent({ scrollSpeed: 6 });
    assert.strictEqual(s.$('scroll-speed').textContent, '6');

    s.$('scroll-up').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '7');

    // Unrelated settings change keeps session scrollSpeed
    s.emitStorage({ scrollSpeed: 6, theme: 'light' });
    assert.strictEqual(s.$('scroll-speed').textContent, '7');

    // Track end resets to configured default (6)
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    await s.flushTimers();
    s.msg({ event: 'onStateChange', info: 0 });
    assert.strictEqual(s.$('scroll-speed').textContent, '6');

    // Updating scrollSpeed in settings updates panel live
    s.emitStorage({ scrollSpeed: 4 });
    assert.strictEqual(s.$('scroll-speed').textContent, '4');
  }

  // 6. content.js: count-in sound/volume/overlay & shortcuts toggle
  {
    const silent = await setupContent({ beats: 2, bpm: 240, countInSound: false, countInOverlay: false });
    silent.$('list').children[0].onclick();
    silent.msg({ event: 'onReady' });
    silent.$('play').onclick();
    await silent.flushTimers();
    assert.strictEqual(silent.oscCalls.length, 0);
    assert.strictEqual(silent.$('overlay').textContent, '');

    const customVol = await setupContent({ beats: 2, bpm: 240, countInSound: true, countInVolume: 75 });
    customVol.$('list').children[0].onclick();
    customVol.msg({ event: 'onReady' });
    customVol.$('play').onclick();
    await customVol.flushTimers();
    assert.strictEqual(customVol.oscCalls.length, 2);
    assert.strictEqual(customVol.gainCalls[0].v, 0.75);

    const noKeys = await setupContent({ shortcuts: false });
    assert.strictEqual(noKeys.key({ code: 'Space' }), false);
    assert.strictEqual(noKeys.key({ key: 'r' }), false);
    assert.strictEqual(noKeys.key({ key: 'l' }), false);
  }

  // 7. content.js: pos reset via storage.onChanged
  {
    const s = await setupContent({ pos: { x: 100, y: 80 }, collapsed: true });
    assert.strictEqual(s.$('panel').style.left, '100px');
    assert.strictEqual(s.$('panel').classList.contains('collapsed'), true);

    s.emitStorage({ pos: null, collapsed: false });
    assert.strictEqual(s.$('panel').style.right, '16px');
    assert.strictEqual(s.$('panel').style.bottom, '16px');
    assert.strictEqual(s.$('panel').classList.contains('collapsed'), false);
  }

  // 8. options.js: renders version/settings, searchFormula & chips, preserves pos/collapsed, resetPos, resetAll, live sync
  {
    const o = setupOptions({
      theme: 'light',
      searchFormula: 'karaoke {song} - {artist}',
      countInSound: false,
      pos: { x: 42, y: 84 },
      collapsed: true,
    });
    assert.strictEqual(o.$('version').textContent, `v${manifest.version}`);
    assert.strictEqual(o.$('aboutVersion').textContent, `(v${manifest.version})`);
    assert.strictEqual(o.docEl.dataset.theme, 'light');
    assert.strictEqual(o.$('searchFormula').value, 'karaoke {song} - {artist}');
    assert.strictEqual(o.$('searchPreview').textContent, 'Preview: "karaoke Wonderwall - Oasis"');
    assert.strictEqual(o.$('countInVolume').disabled, true);
    assert.strictEqual(o.themeRadios.find((r) => r.value === 'light').checked, true);

    // Typing in searchFormula saves and updates preview (including empty)
    o.$('searchFormula').value = '';
    o.$('searchFormula').dispatch('input');
    assert.strictEqual(o.saves.at(-1).jamtab.searchFormula, '');
    assert.strictEqual(o.$('searchPreview').textContent, 'Preview: (empty)');

    o.$('searchFormula').value = 'karaoke';
    o.$('searchFormula').dispatch('input');
    assert.strictEqual(o.saves.at(-1).jamtab.searchFormula, 'karaoke');
    assert.strictEqual(o.$('searchPreview').textContent, 'Preview: "karaoke"');

    // Clicking a token chip before focusing appends with smart spacing
    const [artistChip, songChip] = o.tokenChips;
    songChip.dispatch('click');
    assert.strictEqual(o.$('searchFormula').value, 'karaoke {song}');
    assert.strictEqual(o.$('searchFormula').focused, true);
    assert.strictEqual(o.$('searchFormula').selectionStart, 14);
    assert.strictEqual(o.$('searchFormula').selectionEnd, 14);
    assert.strictEqual(o.saves.at(-1).jamtab.searchFormula, 'karaoke {song}');
    assert.strictEqual(o.$('searchPreview').textContent, 'Preview: "karaoke Wonderwall"');

    // Clicking a token chip with cursor at start inserts prefix with trailing space
    o.$('searchFormula').value = '{artist} {song}';
    o.$('searchFormula').dispatch('focus');
    o.$('searchFormula').setSelectionRange(0, 0);
    songChip.dispatch('click');
    assert.strictEqual(o.$('searchFormula').value, '{song} {artist} {song}');
    assert.strictEqual(o.$('searchFormula').selectionStart, 6);
    assert.strictEqual(o.saves.at(-1).jamtab.searchFormula, '{song} {artist} {song}');

    // Replacing a selected range replaces without extra spaces
    o.$('searchFormula').value = 'prefix {song}';
    o.$('searchFormula').dispatch('focus');
    o.$('searchFormula').setSelectionRange(0, 6);
    artistChip.dispatch('click');
    assert.strictEqual(o.$('searchFormula').value, '{artist} {song}');
    assert.strictEqual(o.$('searchPreview').textContent, 'Preview: "Oasis Wonderwall"');

    // Changing volume preserves pos & collapsed
    o.$('volume').value = '55';
    o.$('volume').dispatch('input');
    assert.strictEqual(o.saves.at(-1).jamtab.volume, 55);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(o.saves.at(-1).jamtab.pos)), { x: 42, y: 84 });
    assert.strictEqual(o.saves.at(-1).jamtab.collapsed, true);

    // Reset panel position only clears pos & collapsed
    o.$('resetPos').dispatch('click');
    assert.strictEqual(o.saves.at(-1).jamtab.pos, null);
    assert.strictEqual(o.saves.at(-1).jamtab.collapsed, false);
    assert.strictEqual(o.saves.at(-1).jamtab.volume, 55);

    // Reset all respects confirm() === false
    const saveCount = o.saves.length;
    o.setConfirmResult(false);
    o.$('resetAll').dispatch('click');
    assert.strictEqual(o.confirms.length, 1);
    assert.strictEqual(o.saves.length, saveCount);

    // Reset all restores defaults when confirmed
    o.setConfirmResult(true);
    o.$('resetAll').dispatch('click');
    assert.strictEqual(o.saves.at(-1).jamtab.theme, 'system');
    assert.strictEqual(o.saves.at(-1).jamtab.searchFormula, '{artist} {song} guitar backing track');
    assert.strictEqual(o.saves.at(-1).jamtab.volume, 80);

    // Live storage.onChanged updates UI including searchFormula & preview
    o.emitStorage({ theme: 'dark', searchFormula: '{song} {artist} acoustic', countInSound: true, countInVolume: 65 });
    assert.strictEqual(o.docEl.dataset.theme, 'dark');
    assert.strictEqual(o.$('searchFormula').value, '{song} {artist} acoustic');
    assert.strictEqual(o.$('searchPreview').textContent, 'Preview: "Wonderwall Oasis acoustic"');
    assert.strictEqual(o.$('countInVolume').disabled, false);
    assert.strictEqual(o.$('countInVolumeVal').textContent, '65%');
  }

  console.log('ok');
});
