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
  const saves = [];
  const oscCalls = [];
  const storageListeners = [];
  const intervals = [];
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
          set: (v) => saves.push(JSON.parse(JSON.stringify(v))),
        },
        onChanged: { addListener: (fn) => storageListeners.push(fn) },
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
      get currentTime() { return now / 1000; },
      destination: {},
      resume() {},
      createOscillator() {
        let entry = null;
        const o = {
          type: '',
          frequency: { value: 0 },
          connect: () => ({ connect() {} }),
          start(t) { entry = { t, freq: o.frequency.value, stopped: false }; oscCalls.push(entry); },
          stop(when) { if (when === undefined && entry && entry.t * 1000 > now) entry.stopped = true; },
        };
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

  const advanceTime = (ms) => { now += ms; };
  const tapAt = (intervalsMs) => {
    $('tap').onclick();
    for (const dt of intervalsMs) {
      advanceTime(dt);
      $('tap').onclick();
    }
  };

  return {
    $, cmds, rawPosts, saves, oscCalls, timeouts, location: ctx.location,
    now: () => now,
    activeOscs: () => oscCalls.filter((c) => !c.stopped),
    advanceTime, advanceTimers, flushTimers, key, msg, tapAt,
    tickSpa: () => { for (const fn of intervals) fn(); },
    emitStorage: (newValue, area = 'local') => { for (const fn of storageListeners) fn({ jamtab: { newValue } }, area); },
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

test('manifest.json: version 1.6.1 and embed.js content script configuration', () => {
  assert.strictEqual(manifest.version, '1.6.1');
  const embedEntry = manifest.content_scripts.find((c) => Array.isArray(c.js) && c.js.includes('embed.js'));
  assert.ok(embedEntry);
  assert.strictEqual(embedEntry.all_frames, true);
  assert.deepStrictEqual(embedEntry.matches, ['https://www.youtube.com/embed/*']);
});

async function setupTrack(stored = {}, { ready = true, initialRate, play = false, settle = false } = {}) {
  const s = await setupContent({ beats: 2, bpm: 120, speed: 1, autoscroll: false, ...stored });
  s.$('list').children[0].onclick();
  if (ready) s.msg({ event: 'onReady' });
  if (initialRate !== undefined) s.msg({ event: 'initialDelivery', info: { playbackRate: initialRate } });
  if (play) s.$('play').onclick();
  if (settle) {
    s.msg({ event: 'onStateChange', info: 1 });
    await s.advanceTimers(350);
  }
  return s;
}

function assertClickOffsets(oscs, startMs, expected) {
  assert.deepStrictEqual(
    oscs.map((c) => Math.round((c.t - startMs / 1000) * 1000)),
    expected,
  );
}

async function assertOverlayBeats(s, beats, beatMs, { leadDelay = 100, checkHiddenBefore = false } = {}) {
  if (checkHiddenBefore) {
    await s.advanceTimers(leadDelay - 1);
    assert.strictEqual(s.$('overlay').classList.contains('on'), false);
    await s.advanceTimers(1);
  } else {
    await s.advanceTimers(leadDelay);
  }
  assert.strictEqual(s.$('overlay').classList.contains('on'), true);
  for (let b = beats; b >= 1; b -= 1) {
    assert.strictEqual(s.$('overlay').textContent, String(b));
    if (b > 1) await s.advanceTimers(beatMs);
  }
}

async function assertPlayAt(s, ms, step = 2) {
  await s.advanceTimers(ms - 1);
  assert.strictEqual(s.cmds.some((c) => c.func === 'playVideo'), false);
  await s.advanceTimers(step);
  assert.strictEqual(s.$('overlay').classList.contains('on'), false);
  assert.strictEqual(s.cmds.filter((c) => c.func === 'playVideo').length, 1);
}

function assertTapBufferReset(s, dt) {
  const before = s.saves.length;
  s.advanceTime(dt);
  s.$('tap').onclick();
  assert.strictEqual(s.saves.length, before);
}

test('tempo UI: Tap button, accessible labels, and scaling guidance', () => {
  const panel = read('panel.html');
  const options = read('options.html');
  assert.match(panel, /<input[^>]*\bid="bpm"[^>]*\bmin="40"[^>]*\bmax="240"/);
  assert.match(panel, /<button[^>]*\bid="tap"[^>]*\baria-label="Tap tempo"[^>]*>Tap<\/button>/);
  assert.match(panel, /id="tempo-hint"/);
  assert.match(options, /original 1× track BPM/i);
  assert.match(options, /0\.5×/);
});

test('speed-synced count-in scales clicks, overlay, start timing, and silent mode without changing base BPM', async () => {
  const s = await setupContent({ beats: 4, bpm: 120, speed: 0.5, autoscroll: false });
  assert.strictEqual(s.$('bpm').value, 120);
  assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 60 BPM at 0.5× (keep original BPM)');

  s.$('list').children[0].onclick();
  s.msg({ event: 'onReady' });
  s.cmds.length = 0;
  s.$('play').onclick();

  // Pass probe settle (350ms) so count-in starts cleanly at 120 * 0.5 = 60 BPM (1000ms interval, 100ms lead)
  s.msg({ event: 'onStateChange', info: 1 });
  await s.advanceTimers(350);
  const countStart = s.now();
  s.cmds.length = 0;

  assertClickOffsets(s.oscCalls, countStart, [100, 1100, 2100, 3100]);
  assert.deepStrictEqual(s.oscCalls.map((c) => c.freq), [1500, 1000, 1000, 1000]);

  await assertOverlayBeats(s, 4, 1000, { checkHiddenBefore: true });
  await assertPlayAt(s, 1000);
  assert.strictEqual(s.$('bpm').value, 120);

  // Switch to 1.5x -> 120 * 1.5 = 180 BPM (333.33ms interval); base BPM stays 120
  s.key({ code: 'Space' });
  s.$('speed').onchange({ target: { value: '1.5' } });
  assert.strictEqual(s.$('bpm').value, 120);
  assert.strictEqual(s.saves.at(-1).jamtab.bpm, 120);
  assert.strictEqual(s.saves.at(-1).jamtab.speed, 1.5);
  assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 180 BPM at 1.5× (keep original BPM)');

  s.oscCalls.length = 0;
  s.cmds.length = 0;
  const secondStart = s.now();
  s.$('play').onclick();
  assertClickOffsets(s.oscCalls, secondStart, [100, 433, 767, 1100]);
  await assertPlayAt(s, 1433);

  // Silent mode respects player onPlaybackRateChange and ignores ad rate
  const silent = await setupTrack({ bpm: 100, countInSound: false });
  silent.msg({ event: 'onPlaybackRateChange', info: 0.75 });
  assert.strictEqual(silent.$('tempo-hint').textContent, 'Count-in: 75 BPM at 0.75× (keep original BPM)');
  silent.msg({ event: 'jamtabAdState', ad: true });
  silent.msg({ event: 'onPlaybackRateChange', info: 1 });
  assert.strictEqual(silent.$('tempo-hint').textContent, 'Count-in: 75 BPM at 0.75× (keep original BPM)');
  silent.msg({ event: 'jamtabAdState', ad: false });

  silent.$('play').onclick();
  silent.msg({ event: 'onStateChange', info: 1 });
  await silent.advanceTimers(350);
  silent.cmds.length = 0;
  await assertOverlayBeats(silent, 2, 800);
  await assertPlayAt(silent, 800, 1);
  assert.strictEqual(silent.oscCalls.length, 0);
});

test('player rate delivery: ready subscription, both ready orders, infoDelivery, confirmation, and ad clearance', async () => {
  // 1. Handshake subscribes to onPlaybackRateChange; onReady -> initialDelivery at 0.5x recovers 120 BPM on 1000ms taps
  {
    const s = await setupTrack({ bpm: 100 });
    assert.ok(s.cmds.some((c) => c.func === 'addEventListener' && c.args[0] === 'onPlaybackRateChange'));

    s.msg({ event: 'initialDelivery', info: { playbackRate: 0.5 } });
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 50 BPM at 0.5× (keep original BPM)');
    s.tapAt([1000, 1000]);
    assert.strictEqual(s.$('bpm').value, 120);
    assert.strictEqual(s.saves.at(-1).jamtab.bpm, 120);

    // infoDelivery during playback at 1.5x updates rate; 333ms taps recover 120 BPM (not 180)
    s.msg({ event: 'infoDelivery', info: { playbackRate: 1.5 } });
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 180 BPM at 1.5× (keep original BPM)');
    s.tapAt([333, 334, 333]);
    assert.strictEqual(s.$('bpm').value, 120);
  }

  // 2. initialDelivery -> onReady order at 1x preference, plus infoDelivery during probing
  {
    const s = await setupContent({ beats: 2, bpm: 100, speed: 1, autoscroll: false });
    s.$('list').children[0].onclick();
    s.msg({ event: 'initialDelivery', info: { playbackRate: 1.5 } });
    s.msg({ event: 'onReady' });
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 150 BPM at 1.5× (keep original BPM)');
    s.tapAt([333, 334, 333]);
    assert.strictEqual(s.$('bpm').value, 120);

    // infoDelivery during probing updates rate before count-in starts
    s.$('play').onclick();
    s.msg({ event: 'infoDelivery', info: { playbackRate: 0.5, playerState: 1 } });
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 60 BPM at 0.5× (keep original BPM)');
    s.oscCalls.length = 0;
    await s.advanceTimers(350);
    assertClickOffsets(s.oscCalls, s.now(), [100, 1100]);
  }

  // 3. Initial default (1x) in either ready order does not override requested 0.5x until confirmed; post-confirm 1x applies
  for (const order of ['readyFirst', 'deliveryFirst']) {
    const s = await setupContent({ beats: 2, bpm: 120, speed: 0.5, autoscroll: false });
    s.$('list').children[0].onclick();
    if (order === 'readyFirst') {
      s.msg({ event: 'onReady' });
      s.msg({ event: 'initialDelivery', info: { playbackRate: 1 } });
    } else {
      s.msg({ event: 'initialDelivery', info: { playbackRate: 1 } });
      s.msg({ event: 'onReady' });
    }
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 60 BPM at 0.5× (keep original BPM)');

    // Stale 1x infoDelivery before confirmation is ignored; seed tap survives confirmation
    s.msg({ event: 'infoDelivery', info: { playbackRate: 1 } });
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 60 BPM at 0.5× (keep original BPM)');
    s.$('tap').onclick();
    s.msg({ event: 'infoDelivery', info: { playbackRate: 0.5 } });
    s.advanceTime(1000);
    s.$('tap').onclick(); // if confirmation wiped tapTimes, this would be ignored as 1st tap
    assert.strictEqual(s.saves.length, 1);
    assert.strictEqual(s.$('bpm').value, 120);

    // After confirmation, player change back to 1x via infoDelivery takes effect and keeps preference visible
    s.msg({ event: 'infoDelivery', info: { playbackRate: 1 } });
    assert.strictEqual(s.$('speed').value, '0.5');
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 120 BPM at 1× (keep original BPM)');
  }

  // 3b. Unconfirmed 0.5x request (initial, panel, settings, and ad) yields to actual 1x playback, Replay, and taps
  {
    const reportOneX = (s, count) => {
      for (let i = 1; i <= count; i += 1) {
        s.advanceTime(500);
        s.msg({ event: 'infoDelivery', info: { playbackRate: 1, currentTime: i * 0.5 } });
      }
    };
    const assertActualOneX = async (s) => {
      assert.strictEqual(s.$('speed').value, '0.5');
      assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 120 BPM at 1× (keep original BPM)');
      s.cmds.length = 0;
      s.oscCalls.length = 0;
      const replayAt = s.now();
      s.$('replay').onclick();
      assertClickOffsets(s.oscCalls, replayAt, [100, 600]);
      await assertPlayAt(s, 1100);
      s.tapAt([500, 500]);
      assert.strictEqual(s.$('bpm').value, 120);
      assert.strictEqual(s.saves.at(-1).jamtab.bpm, 120);
      assert.strictEqual(s.saves.at(-1).jamtab.speed, 0.5);
    };

    // Initial unconfirmed request through playback + 10 reports 500ms apart
    const init = await setupTrack({ speed: 0.5 }, { initialRate: 1, play: true });
    init.msg({ event: 'infoDelivery', info: { playerState: 1, playbackRate: 1 } });
    await init.flushTimers();
    reportOneX(init, 10);
    await assertActualOneX(init);

    // Panel, Settings, and ad-time unconfirmed 0.5x requests when player stays at 1x
    for (const source of ['panel', 'settings', 'ad']) {
      const s = await setupTrack({}, { initialRate: 1, play: true });
      if (source === 'ad') {
        s.msg({ event: 'infoDelivery', info: { adState: 1, playbackRate: 1, playerState: 1 } });
        s.$('speed').onchange({ target: { value: '0.5' } });
        s.$('speed').value = '0.5';
        s.msg({ event: 'infoDelivery', info: { adState: -1, playbackRate: 1 } });
        await s.flushTimers();
      } else {
        s.msg({ event: 'infoDelivery', info: { playerState: 1, playbackRate: 1 } });
        await s.flushTimers();
        if (source === 'panel') {
          s.$('speed').onchange({ target: { value: '0.5' } });
          s.$('speed').value = '0.5';
        } else {
          s.emitStorage({ beats: 2, bpm: 120, speed: 0.5, autoscroll: false });
        }
      }
      reportOneX(s, 4);
      await assertActualOneX(s);
    }
  }

  // 4. Ignore ad rates and apply returning track rate BEFORE count-in starts on the same ad-clear packet
  {
    const s = await setupTrack({}, { play: true });

    // Ad starts with ad playbackRate 1.5 -> ignored
    s.msg({ event: 'infoDelivery', info: { adState: 1, playbackRate: 1.5, playerState: 1 } });
    assert.strictEqual(s.$('tempo-hint').textContent, 'Original BPM · auto-scales with speed');
    assert.strictEqual(s.oscCalls.length, 0);

    // Ad clears on same packet as returning track rate 0.5 -> immediately runs 60 BPM count-in with zero cancellations
    s.cmds.length = 0;
    const clearAt = s.now();
    s.msg({ event: 'infoDelivery', info: { adState: -1, playbackRate: 0.5 } });
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 60 BPM at 0.5× (keep original BPM)');
    assert.strictEqual(s.oscCalls.length, 2);
    assert.strictEqual(s.activeOscs().length, 2);
    assertClickOffsets(s.activeOscs(), clearAt, [100, 1100]);
    await assertPlayAt(s, 2100);

    // video_id mismatch -> match with playbackRate on the returning packet also applies rate before count-in
    const v = await setupTrack({}, { play: true });
    v.msg({ event: 'infoDelivery', info: { videoData: { video_id: 'adVideo1234' }, playbackRate: 1.5 } });
    assert.strictEqual(v.$('tempo-hint').textContent, 'Original BPM · auto-scales with speed');
    v.msg({ event: 'infoDelivery', info: { videoData: { video_id: 'IptBgUaXPMw' }, playbackRate: 0.5 } });
    assert.strictEqual(v.$('tempo-hint').textContent, 'Count-in: 60 BPM at 0.5× (keep original BPM)');
    assert.strictEqual(v.oscCalls.length, 2);
    assert.strictEqual(v.activeOscs().length, 2);
  }
});

test('active count-in restarts cleanly on effective speed changes and ignores same-rate updates', async () => {
  // 1. Two beats at 120 BPM, then 0.5x immediately after ad clearance -> +100/+1100 clicks and +2100 play
  {
    const s = await setupTrack({}, { play: true });
    s.msg({ event: 'jamtabAdState', ad: true });

    s.cmds.length = 0;
    s.msg({ event: 'jamtabAdState', ad: false });
    assert.strictEqual(s.oscCalls.length, 2); // initial 1x clicks scheduled at +100/+600

    const changeAt = s.now();
    s.msg({ event: 'infoDelivery', info: { playbackRate: 0.5 } });
    assert.strictEqual(s.$('tempo-hint').textContent, 'Count-in: 60 BPM at 0.5× (keep original BPM)');
    assert.strictEqual(s.oscCalls.filter((c) => c.stopped).length, 2);
    assertClickOffsets(s.activeOscs(), changeAt, [100, 1100]);

    // Same-rate follow-up event does not retrigger or cancel the active count
    await s.advanceTimers(10);
    s.msg({ event: 'onPlaybackRateChange', info: 0.5 });
    assert.strictEqual(s.activeOscs().length, 2);

    await assertOverlayBeats(s, 2, 1000, { leadDelay: 90, checkHiddenBefore: true });
    await assertPlayAt(s, 1000);
  }

  // 2. Panel speed change mid-count-in clears active overlay/clicks and restarts once; cancellation still works
  {
    const s = await setupTrack({}, { play: true, settle: true });
    await s.advanceTimers(150); // past beat 1 (+100ms), before beat 2 (+600ms); overlay shows '2'
    assert.strictEqual(s.$('overlay').classList.contains('on'), true);

    s.cmds.length = 0;
    const changeAt = s.now();
    s.$('speed').onchange({ target: { value: '0.5' } });
    assert.strictEqual(s.$('overlay').classList.contains('on'), false);
    assert.strictEqual(s.oscCalls[1].stopped, true); // stale +600ms beat 2 stopped
    assertClickOffsets(s.activeOscs().slice(-2), changeAt, [100, 1100]);
    await assertPlayAt(s, 2100);

    // Pause then restart and cancel restarted count via Space
    s.key({ code: 'Space' });
    s.cmds.length = 0;
    s.$('play').onclick();
    s.$('speed').onchange({ target: { value: '1.5' } });
    s.key({ code: 'Space' });
    await s.advanceTimers(3000);
    assert.strictEqual(s.cmds.some((c) => c.func === 'playVideo'), false);
    assert.strictEqual(s.$('overlay').classList.contains('on'), false);
  }

  // 3. Settings storage.onChanged speed change mid-count-in restarts once; same-rate echo does not retrigger
  {
    const s = await setupTrack({}, { play: true, settle: true });
    s.cmds.length = 0;
    const changeAt = s.now();
    s.emitStorage({ beats: 2, bpm: 120, speed: 0.5, autoscroll: false });
    assert.strictEqual(s.oscCalls.filter((c) => c.stopped).length, 2);
    assertClickOffsets(s.activeOscs(), changeAt, [100, 1100]);

    await s.advanceTimers(50);
    s.emitStorage({ beats: 2, bpm: 120, speed: 0.5, autoscroll: false });
    assert.strictEqual(s.activeOscs().length, 2);

    await assertPlayAt(s, 2050);
  }
});

test('tap tempo estimation, rate-aware pause reset, manual/external BPM tap reset, and SPA reset', async () => {
  const s = await setupContent({ bpm: 100, speed: 1 });

  // Single tap does not alter BPM or persist; jittered taps near 120 BPM average to 120
  s.$('tap').onclick();
  assert.strictEqual(s.$('bpm').value, 100);
  assert.strictEqual(s.saves.length, 0);
  s.advanceTime(490); s.$('tap').onclick();
  s.advanceTime(515); s.$('tap').onclick();
  s.advanceTime(490); s.$('tap').onclick();
  s.advanceTime(510); s.$('tap').onclick();
  assert.strictEqual(s.$('bpm').value, 120);
  assert.strictEqual(s.saves.at(-1).jamtab.bpm, 120);

  // Zero-dt duplicate tap ignored; pause > 2000ms resets; 8-tap window shifts; clamps to [40, 240]
  const saveCount = s.saves.length;
  s.$('tap').onclick();
  assert.strictEqual(s.saves.length, saveCount);
  s.advanceTime(2500);
  s.tapAt([750, 750, 750]);
  assert.strictEqual(s.$('bpm').value, 80);
  s.advanceTime(400);
  s.tapAt(Array(7).fill(400));
  assert.strictEqual(s.$('bpm').value, 150);
  s.advanceTime(2500);
  s.tapAt([150]);
  assert.strictEqual(s.$('bpm').value, 240);
  s.advanceTime(2500);
  s.tapAt([1800]);
  assert.strictEqual(s.$('bpm').value, 40);

  // At 0.5x: seed buffer (1000ms -> 120 BPM), pause > 4000ms resets, 2400ms interval does NOT reset (yields 50 BPM)
  const slow = await setupContent({ bpm: 100, speed: 0.5 });
  slow.tapAt([1000, 1000]);
  assert.strictEqual(slow.$('bpm').value, 120);
  slow.advanceTime(4500);
  slow.tapAt([2400, 2400]);
  assert.strictEqual(slow.$('bpm').value, 50);

  // Manual BPM entry resets tap buffer (1000ms at 0.5x would save 120 if buffer was kept)
  slow.$('tap').onclick();
  slow.$('bpm').value = '300';
  slow.$('bpm').onchange({ target: slow.$('bpm') });
  assert.strictEqual(slow.$('bpm').value, 240);
  assertTapBufferReset(slow, 1000);
  assert.strictEqual(slow.$('bpm').value, 240);

  slow.$('bpm').value = '';
  slow.$('bpm').onchange({ target: slow.$('bpm') });
  assert.strictEqual(slow.$('bpm').value, 100);

  // External BPM change via storage clears pending tap; same-value storage echo preserves taps
  const ext = await setupContent({ bpm: 100, speed: 1 });
  ext.$('tap').onclick();
  ext.emitStorage({ bpm: 85, speed: 1 });
  assert.strictEqual(ext.$('bpm').value, 85);
  assertTapBufferReset(ext, 750); // 1st tap after edit: must NOT save 80
  assert.strictEqual(ext.$('bpm').value, 85);

  ext.advanceTime(2500);
  ext.tapAt([500]); // saves 120
  assert.strictEqual(ext.$('bpm').value, 120);
  ext.emitStorage({ bpm: 120, speed: 1 }); // own storage echo
  const beforeEchoTap = ext.saves.length;
  ext.advanceTime(500);
  ext.$('tap').onclick(); // continues sequence -> saves 120
  assert.strictEqual(ext.saves.length, beforeEchoTap + 1);
  assert.strictEqual(ext.$('bpm').value, 120);

  // Space on focused Tap button does not trigger global Play/Pause shortcut
  assert.strictEqual(ext.key({ code: 'Space', composedPath: () => [{ tagName: 'BUTTON', id: 'tap' }] }), false);

  // SPA navigation resets playerRate and tap buffer
  ext.$('list').children[0].onclick();
  ext.msg({ event: 'onReady' });
  ext.msg({ event: 'onPlaybackRateChange', info: 1.25 });
  assert.strictEqual(ext.$('tempo-hint').textContent, 'Count-in: 150 BPM at 1.25× (keep original BPM)');
  ext.$('tap').onclick();
  ext.location.href = 'https://tabs.ultimate-guitar.com/tab/oasis/live-forever-chords-99999';
  ext.tickSpa();
  assert.strictEqual(ext.$('tempo-hint').textContent, 'Original BPM · auto-scales with speed');
  assertTapBufferReset(ext, 500);
});
