const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

function setup() {
  const els = new Map();
  const winListeners = {};
  const cmds = [];
  const scrolls = [];
  const scrollDeltas = [];
  let now = 0;
  let nextRaf = 1;
  const rafs = new Map();
  let nextTimer = 1;
  const timeouts = new Map();
  const intervals = [];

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
      disabled: false,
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

  const ctx = {
    chrome: {
      storage: { local: { get: (_, cb) => cb({ jamtab: { beats: 2, bpm: 240, autoscroll: true } }), set() {} } },
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => cb({ ok: true, results: [{ id: 'IptBgUaXPMw', title: 'Track 1', duration: '3:00', channel: 'Ch' }] }),
      },
    },
    location: { href: 'https://tabs.ultimate-guitar.com/tab/oasis/wonderwall-chords-27596', origin: 'https://tabs.ultimate-guitar.com' },
    performance: { now: () => now },
    requestAnimationFrame(fn) { const id = nextRaf++; rafs.set(id, fn); return id; },
    cancelAnimationFrame(id) { rafs.delete(id); },
    setTimeout(fn) { const id = nextTimer++; timeouts.set(id, fn); return id; },
    clearTimeout(id) { timeouts.delete(id); },
    setInterval(fn) { intervals.push(fn); return nextTimer++; },
    clearInterval() {},
    document: {
      title: 'Wonderwall Chords by Oasis @ Ultimate-Guitar.Com',
      documentElement: makeEl('html'),
      getElementById: () => null,
      querySelector: () => null,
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
    scrollBy: (x, y) => scrollDeltas.push([x, y]),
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

  const isScrolling = () => rafs.size > 0;
  const stepFrame = (ms) => {
    now += ms;
    const fns = [...rafs.values()];
    rafs.clear();
    for (const fn of fns) fn(now);
  };
  const tickSpa = () => { for (const fn of intervals) fn(); };

  return { $, cmds, scrolls, scrollDeltas, timeouts, flushTimers, key, msg, isScrolling, stepFrame, tickSpa, location: ctx.location };
}

(async () => {
  // 1. Replay from playing state: stops scroll, scrolls to top, seeks to 0, pauses for count-in, then plays & restarts scroll while preserving custom speed
  {
    const s = setup();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    await s.flushTimers();
    s.msg({ event: 'infoDelivery', info: { currentTime: 75, duration: 180 } });
    assert.strictEqual(s.$('time').textContent, '1:15 / 3:00');
    assert.strictEqual(s.isScrolling(), true);

    s.$('scroll-up').onclick();
    s.$('scroll-up').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '3');

    s.cmds.length = 0;
    s.$('replay').onclick();

    assert.strictEqual(s.isScrolling(), false, 'should stop auto-scroll before replaying');
    assert.deepStrictEqual(s.scrolls, [[0, 0]], 'should scroll page back to top when autoscroll is enabled');
    assert.strictEqual(s.$('time').textContent, '0:00 / 3:00');
    assert.deepStrictEqual(
      s.cmds.map((c) => [c.func, c.args]),
      [['pauseVideo', []], ['seekTo', [0, true]], ['pauseVideo', []]],
    );

    await s.flushTimers();
    assert.deepStrictEqual(s.cmds.slice(3).map((c) => c.func), ['playVideo']);
    assert.strictEqual(s.isScrolling(), true, 'should restart auto-scroll after count-in');
    assert.strictEqual(s.$('scroll-speed').textContent, '3', 'should preserve scroll speed across replay');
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

  // 5. Scroll speed stepper clamping & sub-pixel accumulation
  {
    const s = setup();
    assert.strictEqual(s.$('scroll-speed').textContent, '1');
    assert.strictEqual(s.$('scroll-down').disabled, true);
    assert.strictEqual(s.$('scroll-up').disabled, false);

    s.$('scroll-up').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '2');
    assert.strictEqual(s.$('scroll-down').disabled, false);

    for (let i = 0; i < 5; i++) s.$('scroll-down').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '1');
    assert.strictEqual(s.$('scroll-down').disabled, true);
    assert.strictEqual(s.$('scroll-up').disabled, false);

    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    await s.flushTimers();

    // At speed 1 (10 px/s), 16ms frames accumulate 0.16px each; 7 frames = 1.12px -> emits [0, 1]
    for (let i = 0; i < 6; i++) s.stepFrame(16);
    assert.deepStrictEqual(s.scrollDeltas, []);
    s.stepFrame(16);
    assert.deepStrictEqual(s.scrollDeltas, [[0, 1]]);

    // Bumping speed while playing takes effect immediately on subsequent frames
    for (let i = 0; i < 12; i++) s.$('scroll-up').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '10');
    assert.strictEqual(s.$('scroll-up').disabled, true);
    assert.strictEqual(s.$('scroll-down').disabled, false);

    s.scrollDeltas.length = 0;
    s.stepFrame(100); // 10 * 10 * 0.1 = 10px (plus 0.12 remainder -> 10px)
    assert.deepStrictEqual(s.scrollDeltas, [[0, 10]]);
  }

  // 6. Song end resets scroll speed and stops scrolling; stray idle playerState 0 does not clobber custom speed
  {
    const s = setup();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    await s.flushTimers();

    for (let i = 0; i < 3; i++) s.$('scroll-up').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '4');

    s.cmds.length = 0;
    s.msg({ event: 'infoDelivery', info: { playerState: 0 } });
    s.msg({ event: 'onStateChange', info: 0 });
    assert.strictEqual(s.isScrolling(), false);
    assert.strictEqual(s.$('play').textContent, '▶ Play');
    assert.strictEqual(s.cmds.some((c) => c.func === 'pauseVideo'), false);
    assert.strictEqual(s.$('scroll-speed').textContent, '1');

    // Custom speed adjusted while idle is not clobbered by duplicate playerState 0
    s.$('scroll-up').onclick();
    s.$('scroll-up').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '3');
    s.msg({ event: 'onStateChange', info: 0 });
    assert.strictEqual(s.$('scroll-speed').textContent, '3');

    // Playing again and ending resets back to 1
    s.$('play').onclick();
    await s.flushTimers();
    s.msg({ event: 'onStateChange', info: 0 });
    assert.strictEqual(s.$('scroll-speed').textContent, '1');
  }

  // 7. Pause preserves scroll speed; SPA tab switch resets it
  {
    const s = setup();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    await s.flushTimers();

    for (let i = 0; i < 3; i++) s.$('scroll-up').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '4');

    assert.strictEqual(s.key({ code: 'Space' }), true);
    assert.strictEqual(s.isScrolling(), false);
    assert.strictEqual(s.$('scroll-speed').textContent, '4');

    assert.strictEqual(s.key({ code: 'Space' }), true);
    await s.flushTimers();
    assert.strictEqual(s.isScrolling(), true);
    s.scrollDeltas.length = 0;
    s.stepFrame(100); // 4 * 10 * 0.1 = 4px
    assert.deepStrictEqual(s.scrollDeltas, [[0, 4]]);

    s.location.href = 'https://tabs.ultimate-guitar.com/tab/oasis/champagne-supernova-chords-12345';
    s.tickSpa();
    assert.strictEqual(s.isScrolling(), false);
    assert.strictEqual(s.$('scroll-speed').textContent, '1');
  }

  // 8. YouTube iframe pause stops autoscroll without resetting speed, does not cancel count-in, and beats=0 replay skips leading pauseVideo
  {
    const s = setup();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });
    s.$('play').onclick();
    await s.flushTimers();

    s.$('scroll-up').onclick();
    s.$('scroll-up').onclick();
    assert.strictEqual(s.$('scroll-speed').textContent, '3');

    s.cmds.length = 0;
    s.msg({ event: 'onStateChange', info: 2 });
    assert.strictEqual(s.isScrolling(), false);
    assert.strictEqual(s.$('play').textContent, '▶ Play');
    assert.strictEqual(s.$('scroll-speed').textContent, '3');
    assert.strictEqual(s.cmds.some((c) => c.func === 'pauseVideo'), false);

    // During count-in, playerState 2 does not cancel count-in
    s.cmds.length = 0;
    s.$('replay').onclick();
    s.msg({ event: 'onStateChange', info: 2 });
    await s.flushTimers();
    assert.strictEqual(s.cmds.some((c) => c.func === 'playVideo'), true);
    assert.strictEqual(s.isScrolling(), true);

    // With beats=0, replay skips leading pauseVideo
    s.$('beats').onchange({ target: { value: '0' } });
    s.cmds.length = 0;
    s.$('replay').onclick();
    await s.flushTimers();
    assert.deepStrictEqual(
      s.cmds.map((c) => [c.func, c.args]),
      [['seekTo', [0, true]], ['playVideo', []]],
    );
  }

  // 9. Toggling Auto-scroll checkbox mid-song starts/stops scrolling immediately
  {
    const s = setup();
    s.$('list').children[0].onclick();
    s.msg({ event: 'onReady' });

    // Toggling while idle does not start scrolling
    s.$('auto').onchange({ target: { checked: false } });
    s.$('auto').onchange({ target: { checked: true } });
    assert.strictEqual(s.isScrolling(), false);

    s.$('play').onclick();
    await s.flushTimers();
    assert.strictEqual(s.isScrolling(), true);

    s.$('auto').onchange({ target: { checked: false } });
    assert.strictEqual(s.isScrolling(), false);

    s.$('auto').onchange({ target: { checked: true } });
    assert.strictEqual(s.isScrolling(), true);
  }

  console.log('ok');
})();
