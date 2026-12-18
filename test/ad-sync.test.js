const assert = require('assert');
const test = require('node:test');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const manifest = require('../manifest.json');

function makeClassList(initial = []) {
  const classes = new Set(initial);
  return {
    toggle: (c, on) => (on === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (on ? classes.add(c) : classes.delete(c))),
    add: (c) => classes.add(c),
    remove: (c) => classes.delete(c),
    contains: (c) => classes.has(c),
  };
}

async function setupContent(stored = {}) {
  const els = new Map();
  const winListeners = {};
  const cmds = [];
  const rawPosts = [];
  const oscCalls = [];
  let now = 0;
  let nextRaf = 1;
  const rafs = new Map();
  let nextTimer = 1;
  const timeouts = new Map();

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
    if (tag === 'iframe') {
      el.contentWindow = {
        postMessage(data) {
          const parsed = JSON.parse(data);
          rawPosts.push(parsed);
          if (parsed.event === 'command') cmds.push(parsed);
        },
      };
    }
    if (id) els.set(id, el);
    return el;
  }

  const ctx = {
    chrome: {
      storage: {
        local: {
          get: (_, cb) => cb({ jamtab: { beats: 2, bpm: 240, autoscroll: true, ...stored } }),
          set() {},
        },
      },
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          if (msg.type === 'getPanel') return Promise.resolve({ ok: true, html: read('panel.html') });
          if (cb) cb({ ok: true, results: [{ id: 'IptBgUaXPMw', title: 'Track 1', duration: '3:00', channel: 'Ch' }] });
        },
      },
    },
    location: { href: 'https://tabs.ultimate-guitar.com/tab/oasis/wonderwall-chords-27596', origin: 'https://tabs.ultimate-guitar.com' },
    performance: { now: () => now },
    requestAnimationFrame(fn) { const id = nextRaf++; rafs.set(id, fn); return id; },
    cancelAnimationFrame(id) { rafs.delete(id); },
    setTimeout(fn, delay = 0) {
      const id = nextTimer++;
      timeouts.set(id, { fn, fireAt: now + Math.max(0, Number(delay) || 0) });
      return id;
    },
    clearTimeout(id) { timeouts.delete(id); },
    setInterval() { return nextTimer++; },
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
      get currentTime() { return now / 1000; },
      destination: {},
      resume() {},
      createOscillator() {
        const o = { type: '', frequency: { value: 0 }, connect: () => ({ connect() {} }), start(t) { oscCalls.push(t); }, stop() {} };
        return o;
      },
      createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }),
    };
  };

  ctx.window = {
    AudioContext: ctx.AudioContext,
    innerWidth: 1280,
    innerHeight: 800,
    scrollTo() {},
    scrollBy() {},
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
  };
  ctx.addEventListener = ctx.window.addEventListener;

  vm.createContext(ctx);
  vm.runInContext(read('settings.js'), ctx);
  await vm.runInContext(read('content.js'), ctx);

  const $ = (id) => els.get(id);
  const advanceTimers = async (ms) => {
    const target = now + ms;
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timeouts.entries()) {
        if (entry.fireAt <= target && (!nextEntry || entry.fireAt < nextEntry.entry.fireAt)) {
          nextEntry = { id, entry };
        }
      }
      if (!nextEntry) break;
      timeouts.delete(nextEntry.id);
      now = nextEntry.entry.fireAt;
      nextEntry.entry.fn();
      await new Promise((r) => setImmediate(r));
    }
    now = target;
  };
  const flushTimers = async () => {
    while (timeouts.size) {
      let nextEntry = null;
      for (const [id, entry] of timeouts.entries()) {
        if (!nextEntry || entry.fireAt < nextEntry.entry.fireAt) nextEntry = { id, entry };
      }
      timeouts.delete(nextEntry.id);
      now = Math.max(now, nextEntry.entry.fireAt);
      nextEntry.entry.fn();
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
    $, cmds, rawPosts, oscCalls, timeouts,
    advanceTimers, flushTimers, key, msg,
    isScrolling: () => rafs.size > 0,
  };
}

function setupEmbed(opts = {}) {
  const search = opts.search !== undefined ? opts.search : '?origin=https%3A%2F%2Ftabs.ultimate-guitar.com';
  const referrer = opts.referrer || '';
  const topLevel = !!opts.topLevel;
  const posted = [];
  const winListeners = {};
  let observerCb = null;
  let observed = null;

  const parentWin = {
    postMessage(data, targetOrigin) {
      posted.push({ data: JSON.parse(data), targetOrigin });
    },
  };
  const playerEl = opts.playerEl === undefined
    ? { classList: makeClassList(opts.playerClasses || []) }
    : opts.playerEl;
  const overlays = opts.overlays || [];

  const ctx = {
    URL,
    URLSearchParams,
    location: { search },
    document: {
      referrer,
      body: { nodeName: 'BODY' },
      documentElement: { nodeName: 'HTML' },
      querySelector: (sel) => (sel === '.html5-video-player' ? playerEl : null),
      getElementById: (id) => (id === 'movie_player' ? playerEl : null),
      querySelectorAll: () => overlays,
    },
    MutationObserver: class {
      constructor(cb) { observerCb = cb; }
      observe(target, config) { observed = { target, config }; }
    },
    window: null,
  };

  ctx.window = {
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
  };
  ctx.window.parent = topLevel ? ctx.window : parentWin;
  ctx.addEventListener = ctx.window.addEventListener;

  vm.createContext(ctx);
  vm.runInContext(read('embed.js'), ctx);

  return {
    posted,
    parentWin,
    playerEl,
    overlays,
    observed,
    mutate: () => { if (observerCb) observerCb([]); },
    sendFromParent(payload, origin = 'https://tabs.ultimate-guitar.com', source = parentWin) {
      for (const fn of winListeners.message || []) {
        fn({ origin, source, data: typeof payload === 'string' ? payload : JSON.stringify(payload) });
      }
    },
  };
}

test('ad-aware syncing: pre-roll ad via jamtabAdState with beats > 0', async () => {
  const s = await setupContent();
  s.$('list').children[0].onclick();
  s.msg({ event: 'onReady' });
  assert.ok(s.rawPosts.some((p) => p.event === 'jamtabProbeAd'));

  s.cmds.length = 0;
  s.$('play').onclick();
  assert.deepStrictEqual(s.cmds.map((c) => c.func), ['mute', 'playVideo']);
  assert.strictEqual(s.oscCalls.length, 0);
  assert.strictEqual(s.isScrolling(), false);

  // Ad appears during probe
  s.cmds.length = 0;
  s.msg({ event: 'jamtabAdState', ad: true });
  assert.deepStrictEqual(s.cmds.map((c) => c.func), ['unMute']);
  assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');
  assert.strictEqual(s.$('play').textContent, '⏸ Pause');
  assert.strictEqual(s.oscCalls.length, 0);
  assert.strictEqual(s.$('overlay').classList.contains('on'), false);
  assert.strictEqual(s.isScrolling(), false);

  // Advancing past probe timeout does not start count-in or scrolling while ad is active
  await s.advanceTimers(2000);
  assert.strictEqual(s.oscCalls.length, 0);
  assert.strictEqual(s.isScrolling(), false);

  // Ad timestamps, ad end playerState 0, and Auto-scroll toggles are ignored during ad
  s.msg({ event: 'infoDelivery', info: { currentTime: 5, duration: 15, playerState: 1 } });
  assert.strictEqual(s.$('time').textContent, '0:00 / 0:00');
  s.msg({ event: 'onStateChange', info: 0 });
  assert.strictEqual(s.$('play').textContent, '⏸ Pause');
  s.$('auto').onchange({ target: { checked: false } });
  s.$('auto').onchange({ target: { checked: true } });
  assert.strictEqual(s.isScrolling(), false);

  // Ad finishes -> clears status, pauses, seeks to 0, runs count-in, then plays & scrolls
  s.cmds.length = 0;
  s.msg({ event: 'jamtabAdState', ad: false });
  assert.strictEqual(s.$('status').textContent, '');
  assert.deepStrictEqual(
    s.cmds.map((c) => [c.func, c.args]),
    [['pauseVideo', []], ['seekTo', [0, true]]],
  );
  assert.strictEqual(s.isScrolling(), false);

  await s.advanceTimers(150);
  assert.strictEqual(s.$('overlay').classList.contains('on'), true);
  assert.strictEqual(s.isScrolling(), false);

  s.cmds.length = 0;
  await s.flushTimers();
  assert.strictEqual(s.oscCalls.length, 2);
  assert.deepStrictEqual(s.cmds.map((c) => c.func), ['playVideo']);
  assert.strictEqual(s.isScrolling(), true);

  s.msg({ event: 'infoDelivery', info: { currentTime: 12, duration: 180 } });
  assert.strictEqual(s.$('time').textContent, '0:12 / 3:00');
});

test('ad-aware syncing: pre-roll ad with beats === 0 does not mute or run count-in', async () => {
  const s = await setupContent({ beats: 0 });
  s.$('list').children[0].onclick();
  s.msg({ event: 'onReady' });

  s.cmds.length = 0;
  s.$('play').onclick();
  assert.deepStrictEqual(s.cmds.map((c) => c.func), ['playVideo']);

  s.msg({ event: 'jamtabAdState', ad: true });
  s.msg({ event: 'infoDelivery', info: { currentTime: 7, duration: 30, playerState: 1 } });
  assert.strictEqual(s.$('time').textContent, '0:00 / 0:00');
  assert.strictEqual(s.isScrolling(), false);
  assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');

  s.cmds.length = 0;
  s.msg({ event: 'jamtabAdState', ad: false });
  assert.strictEqual(s.$('status').textContent, '');
  assert.strictEqual(s.oscCalls.length, 0);
  assert.strictEqual(s.isScrolling(), true);
  assert.strictEqual(s.cmds.some((c) => c.func === 'pauseVideo'), false);
});

test('ad-aware syncing: postMessage fallback detects adState, video_id mismatch, and adVideoId', async () => {
  // 1. adState in same infoDelivery packet as currentTime & playerState 1
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();

    s.msg({ event: 'infoDelivery', info: { adState: 1, currentTime: 4, duration: 15, playerState: 1 } });
    assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');
    assert.strictEqual(s.$('time').textContent, '0:00 / 0:00');
    await s.advanceTimers(1000);
    assert.strictEqual(s.oscCalls.length, 0);
    assert.strictEqual(s.isScrolling(), false);

    s.cmds.length = 0;
    s.msg({ event: 'infoDelivery', info: { adState: -1 } });
    assert.strictEqual(s.$('status').textContent, '');
    assert.deepStrictEqual(s.cmds.map((c) => c.func), ['pauseVideo', 'seekTo']);
    await s.flushTimers();
    assert.strictEqual(s.isScrolling(), true);
  }

  // 2. videoData.video_id mismatch -> match
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();

    s.msg({ event: 'infoDelivery', info: { videoData: { video_id: 'adVideo1234' }, currentTime: 2, duration: 15 } });
    assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');
    assert.strictEqual(s.$('time').textContent, '0:00 / 0:00');
    assert.strictEqual(s.isScrolling(), false);

    s.msg({ event: 'infoDelivery', info: { videoData: { video_id: 'IptBgUaXPMw' } } });
    assert.strictEqual(s.$('status').textContent, '');
    await s.flushTimers();
    assert.strictEqual(s.isScrolling(), true);
  }

  // 3. adVideoId set -> cleared
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();

    s.msg({ event: 'infoDelivery', info: { adVideoId: 'adVid999999' } });
    assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');
    assert.strictEqual(s.isScrolling(), false);

    s.msg({ event: 'infoDelivery', info: { adVideoId: '' } });
    assert.strictEqual(s.$('status').textContent, '');
    await s.flushTimers();
    assert.strictEqual(s.isScrolling(), true);
  }
});

test('ad-aware syncing: probe settle, ad during settle, and buffering extension', async () => {
  // 1. Fresh play with no ad: playerState 1 settles after 350ms, pauses/seeks/unmutes, then count-in -> play + scroll
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.cmds.length = 0;
    s.$('play').onclick();

    s.msg({ event: 'infoDelivery', info: { currentTime: 0.1, duration: 180, playerState: 1 } });
    await s.advanceTimers(200);
    assert.strictEqual(s.oscCalls.length, 0);
    assert.strictEqual(s.isScrolling(), false);
    assert.strictEqual(s.$('time').textContent, '0:00 / 0:00');

    s.cmds.length = 0;
    await s.advanceTimers(200); // crosses 350ms settle
    assert.deepStrictEqual(
      s.cmds.map((c) => [c.func, c.args]),
      [['pauseVideo', []], ['seekTo', [0, true]], ['unMute', []]],
    );
    assert.strictEqual(s.isScrolling(), false);

    s.cmds.length = 0;
    await s.flushTimers();
    assert.strictEqual(s.oscCalls.length, 2);
    assert.deepStrictEqual(s.cmds.map((c) => c.func), ['playVideo']);
    assert.strictEqual(s.isScrolling(), true);
  }

  // 2. Ad arriving during settle window aborts count-in and holds until ad ends
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    s.msg({ event: 'onStateChange', info: 1 });
    await s.advanceTimers(150);

    s.msg({ event: 'jamtabAdState', ad: true });
    await s.advanceTimers(500);
    assert.strictEqual(s.oscCalls.length, 0);
    assert.strictEqual(s.isScrolling(), false);
    assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');

    s.msg({ event: 'jamtabAdState', ad: false });
    await s.flushTimers();
    assert.strictEqual(s.oscCalls.length, 2);
    assert.strictEqual(s.isScrolling(), true);
  }

  // 3. playerState 3 buffering extends probe timeout to 6000ms
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    s.msg({ event: 'onStateChange', info: 3 });

    await s.advanceTimers(2000);
    assert.strictEqual(s.oscCalls.length, 0);
    assert.strictEqual(s.isScrolling(), false);

    await s.advanceTimers(4100);
    await s.flushTimers();
    assert.strictEqual(s.oscCalls.length, 2);
    assert.strictEqual(s.isScrolling(), true);
  }
});

test('ad-aware syncing: mid-roll ad stops scroll, holds time, ignores end, and resumes with speed', async () => {
  const s = await setupContent();
  s.$('list').children[0].onclick();
  s.msg({ event: 'onReady' });
  s.$('play').onclick();
  await s.flushTimers();

  for (let i = 0; i < 3; i++) s.$('scroll-up').onclick();
  assert.strictEqual(s.$('scroll-speed').textContent, '5');
  s.msg({ event: 'infoDelivery', info: { currentTime: 75, duration: 180, playerState: 1 } });
  assert.strictEqual(s.$('time').textContent, '1:15 / 3:00');
  assert.strictEqual(s.isScrolling(), true);

  // Mid-roll ad starts
  s.msg({ event: 'jamtabAdState', ad: true });
  assert.strictEqual(s.isScrolling(), false);
  assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');
  s.msg({ event: 'infoDelivery', info: { currentTime: 3, duration: 15, playerState: 0 } });
  assert.strictEqual(s.$('time').textContent, '1:15 / 3:00');
  assert.strictEqual(s.$('play').textContent, '⏸ Pause');
  assert.strictEqual(s.$('scroll-speed').textContent, '5');

  // Mid-roll ad ends -> resumes playback & scroll immediately without extra count-in
  s.cmds.length = 0;
  s.oscCalls.length = 0;
  s.msg({ event: 'jamtabAdState', ad: false });
  assert.strictEqual(s.$('status').textContent, '');
  assert.strictEqual(s.oscCalls.length, 0);
  assert.strictEqual(s.isScrolling(), true);
  assert.strictEqual(s.$('scroll-speed').textContent, '5');
  assert.deepStrictEqual(s.cmds.map((c) => c.func), ['playVideo']);
});

test('ad-aware syncing: cancel probe, resume paused ad, ad mid-count-in, and DOM clear of stale video_id', async () => {
  // 1. Cancel mid-probe unmutes and pauses without starting count-in or scroll
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    s.cmds.length = 0;

    assert.strictEqual(s.key({ code: 'Space' }), true);
    assert.deepStrictEqual(s.cmds.map((c) => c.func), ['unMute', 'pauseVideo']);
    assert.strictEqual(s.$('play').textContent, '▶ Play');
    await s.flushTimers();
    assert.strictEqual(s.oscCalls.length, 0);
    assert.strictEqual(s.isScrolling(), false);
  }

  // 2. Cancel mid-ad then press Play while ad is still active resumes ad and holds until ad ends
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    s.msg({ event: 'jamtabAdState', ad: true });

    s.$('play').onclick(); // pause during ad
    assert.strictEqual(s.$('play').textContent, '▶ Play');
    assert.strictEqual(s.$('status').textContent, '');

    s.cmds.length = 0;
    s.$('play').onclick(); // resume while domAd still true
    assert.deepStrictEqual(s.cmds.map((c) => c.func), ['playVideo']);
    assert.strictEqual(s.$('play').textContent, '⏸ Pause');
    assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');
    assert.strictEqual(s.isScrolling(), false);

    s.msg({ event: 'jamtabAdState', ad: false });
    await s.flushTimers();
    assert.strictEqual(s.oscCalls.length, 2);
    assert.strictEqual(s.isScrolling(), true);
  }

  // 3. Ad arriving mid-count-in cancels active count-in and holds until ad ends
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    await s.flushTimers();
    s.key({ code: 'Space' });
    s.oscCalls.length = 0;
    s.cmds.length = 0;

    s.$('play').onclick(); // now in counting
    await s.advanceTimers(150);
    assert.strictEqual(s.$('overlay').classList.contains('on'), true);

    s.msg({ event: 'jamtabAdState', ad: true });
    assert.strictEqual(s.$('overlay').classList.contains('on'), false);
    assert.strictEqual(s.$('status').textContent, 'Ad playing… waiting for track');
    await s.advanceTimers(1000);
    assert.strictEqual(s.cmds.some((c) => c.func === 'playVideo'), false);
    assert.strictEqual(s.isScrolling(), false);

    s.msg({ event: 'jamtabAdState', ad: false });
    await s.flushTimers();
    assert.strictEqual(s.cmds.some((c) => c.func === 'playVideo'), true);
    assert.strictEqual(s.isScrolling(), true);
  }

  // 4. DOM ad: false clears stale msgAdVideo
  {
    const s = await setupContent();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();

    s.msg({ event: 'jamtabAdState', ad: true });
    s.msg({ event: 'infoDelivery', info: { videoData: { video_id: 'adVideo1234' } } });
    s.msg({ event: 'jamtabAdState', ad: false });
    assert.strictEqual(s.$('status').textContent, '');
    await s.flushTimers();
    assert.strictEqual(s.isScrolling(), true);
  }
});

test('embed.js: origin scoping, ad class/overlay detection, transitions, and probe replies', () => {
  // Ignores top-level frame and non-UG origin
  assert.strictEqual(setupEmbed({ topLevel: true }).posted.length, 0);
  assert.strictEqual(setupEmbed({ search: '?origin=https%3A%2F%2Fexample.com' }).posted.length, 0);

  // Activates for www.ultimate-guitar.com via document.referrer fallback
  const ref = setupEmbed({ search: '', referrer: 'https://www.ultimate-guitar.com/tab/oasis/wonderwall' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ref.posted)), [
    { data: { event: 'jamtabAdState', ad: false }, targetOrigin: 'https://www.ultimate-guitar.com' },
  ]);

  // Detects .ad-showing / .ad-interrupting transitions without duplicate posts
  const e = setupEmbed();
  assert.deepStrictEqual(e.posted.map((p) => p.data), [{ event: 'jamtabAdState', ad: false }]);
  assert.ok(e.observed);

  e.mutate(); // no change -> no duplicate post
  assert.strictEqual(e.posted.length, 1);

  e.playerEl.classList.add('ad-showing');
  e.mutate();
  assert.deepStrictEqual(e.posted.at(-1).data, { event: 'jamtabAdState', ad: true });

  e.playerEl.classList.remove('ad-showing');
  e.playerEl.classList.add('ad-interrupting');
  e.mutate(); // still ad -> no duplicate
  assert.strictEqual(e.posted.length, 2);

  e.playerEl.classList.remove('ad-interrupting');
  e.mutate();
  assert.deepStrictEqual(e.posted.at(-1).data, { event: 'jamtabAdState', ad: false });

  // Visible overlay triggers ad: true; hidden / display:none overlays are ignored
  e.overlays.push({ hidden: true, style: {} }, { hidden: false, style: { display: 'none' } });
  e.mutate();
  assert.strictEqual(e.posted.length, 3);

  e.overlays.push({ hidden: false, style: { display: 'block' } });
  e.mutate();
  assert.deepStrictEqual(e.posted.at(-1).data, { event: 'jamtabAdState', ad: true });

  // Responds to jamtabProbeAd from parent, ignores untrusted origin/source
  const before = e.posted.length;
  e.sendFromParent({ event: 'jamtabProbeAd' }, 'https://evil.com');
  e.sendFromParent({ event: 'jamtabProbeAd' }, 'https://tabs.ultimate-guitar.com', {});
  assert.strictEqual(e.posted.length, before);

  e.sendFromParent({ event: 'jamtabProbeAd' });
  assert.strictEqual(e.posted.length, before + 1);
  assert.deepStrictEqual(e.posted.at(-1).data, { event: 'jamtabAdState', ad: true });
});

test('manifest.json: version 1.5.0 and embed.js content script configuration', () => {
  assert.strictEqual(manifest.version, '1.5.0');
  const embedEntry = manifest.content_scripts.find((c) => Array.isArray(c.js) && c.js.includes('embed.js'));
  assert.ok(embedEntry);
  assert.strictEqual(embedEntry.all_frames, true);
  assert.deepStrictEqual(embedEntry.matches, ['https://www.youtube.com/embed/*']);
});
