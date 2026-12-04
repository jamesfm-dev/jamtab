const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

function setup() {
  const els = new Map();
  const winListeners = {};
  const cmds = [];
  const scrolls = [];
  let ugClicks = 0;
  let nextTimer = 1;
  const timeouts = new Map();

  const root = {
    append() {},
    getElementById: (id) => els.get(id) || null,
  };

  function makeEl(tag, id) {
    const children = [];
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id: id || '',
      style: {},
      textContent: '',
      value: '',
      checked: false,
      children,
      classList: {
        toggle: (c, on) => (on === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (on ? classes.add(c) : classes.delete(c))),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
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
      el.contentWindow = { postMessage: (data) => cmds.push(JSON.parse(data)) };
    }
    if (id) els.set(id, el);
    return el;
  }

  const ugBtn = { textContent: 'Auto scroll', click() { ugClicks++; } };

  const ctx = {
    chrome: {
      storage: { local: { get: (_, cb) => cb({ jamtab: { beats: 2, bpm: 240, autoscroll: true } }), set() {} } },
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => cb({ ok: true, results: [{ id: 'IptBgUaXPMw', title: 'Track 1', duration: '3:00', channel: 'Ch' }] }),
      },
    },
    location: { href: 'https://tabs.ultimate-guitar.com/tab/oasis/wonderwall-chords-27596', origin: 'https://tabs.ultimate-guitar.com' },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout(fn) { const id = nextTimer++; timeouts.set(id, fn); return id; },
    clearTimeout(id) { timeouts.delete(id); },
    setInterval: () => nextTimer++,
    clearInterval() {},
    document: {
      title: 'Wonderwall Chords by Oasis @ Ultimate-Guitar.Com',
      documentElement: makeEl('html'),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [ugBtn],
      createElement(tag) {
        const el = makeEl(tag);
        if (tag === 'div') {
          let html = '';
          Object.defineProperty(el, 'innerHTML', {
            get: () => html,
            set(v) {
              html = v;
              for (const m of v.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) makeEl(m[1], m[2]);
            },
          });
        }
        return el;
      },
    },
    window: null,
  };

  ctx.AudioContext = function AudioContext() {
    return {
      currentTime: 0,
      destination: {},
      resume() {},
      createOscillator: () => ({ type: '', frequency: { value: 0 }, connect: () => ({ connect() {} }), start() {}, stop() {} }),
      createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }),
    };
  };
  ctx.window = {
    AudioContext: ctx.AudioContext,
    innerWidth: 1280,
    innerHeight: 800,
    scrollTo: (x, y) => scrolls.push([x, y]),
    scrollBy() {},
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
  };
  ctx.addEventListener = ctx.window.addEventListener;

  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8'), ctx);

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

  return { $, cmds, scrolls, timeouts, flushTimers, key, msg, getUgClicks: () => ugClicks };
}

(async () => {
  // 1. Replay from playing state: stops scroll, scrolls to top, seeks to 0, pauses for count-in, then plays & restarts scroll
  {
    const s = setup();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    await s.flushTimers();
    s.msg({ event: 'infoDelivery', info: { currentTime: 75, duration: 180 } });
    assert.strictEqual(s.$('time').textContent, '1:15 / 3:00');
    assert.strictEqual(s.getUgClicks(), 1);

    s.cmds.length = 0;
    s.$('replay').onclick();

    assert.strictEqual(s.getUgClicks(), 2, 'should stop auto-scroll before replaying');
    assert.deepStrictEqual(s.scrolls, [[0, 0]], 'should scroll page back to top when autoscroll is enabled');
    assert.strictEqual(s.$('time').textContent, '0:00 / 3:00');
    assert.deepStrictEqual(
      s.cmds.map((c) => [c.func, c.args]),
      [['pauseVideo', []], ['seekTo', [0, true]], ['pauseVideo', []]],
    );

    await s.flushTimers();
    assert.deepStrictEqual(s.cmds.slice(3).map((c) => c.func), ['playVideo']);
    assert.strictEqual(s.getUgClicks(), 3, 'should restart auto-scroll after count-in');
  }

  // 2. When Auto-scroll is unchecked, replay does not scroll the page
  {
    const s = setup();
    s.$('auto').onchange({ target: { checked: false } });
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('replay').onclick();
    assert.deepStrictEqual(s.scrolls, []);
  }

  // 3. Keyboard shortcut: r / R works even when a button is focused; modifiers and inputs are ignored
  {
    const s = setup();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });

    assert.strictEqual(s.key({ key: 'r', composedPath: () => [{ tagName: 'BUTTON' }] }), true);
    assert.ok(s.cmds.some((c) => c.func === 'seekTo'));

    s.cmds.length = 0;
    assert.strictEqual(s.key({ key: 'R' }), true);
    assert.ok(s.cmds.some((c) => c.func === 'seekTo'));

    s.cmds.length = 0;
    assert.strictEqual(s.key({ key: 'r', ctrlKey: true }), false);
    assert.strictEqual(s.key({ key: 'r', metaKey: true }), false);
    assert.strictEqual(s.key({ key: 'R', shiftKey: true }), false);
    assert.strictEqual(s.key({ key: 'r', composedPath: () => [{ tagName: 'INPUT' }] }), false);
    assert.strictEqual(s.cmds.length, 0);
  }

  // 4. Replay mid-count-in does not lose reference to the new count-in when Space cancels it
  {
    const s = setup();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });

    s.$('play').onclick();
    s.$('replay').onclick();
    await new Promise((r) => setImmediate(r)); // drain first count-in's cancellation microtask

    assert.strictEqual(s.key({ code: 'Space' }), true);
    await s.flushTimers();
    assert.strictEqual(s.cmds.some((c) => c.func === 'playVideo'), false);
    assert.strictEqual(s.$('play').textContent, '▶ Play');
  }

  console.log('ok');
})();
