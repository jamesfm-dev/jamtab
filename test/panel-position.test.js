const assert = require('assert');
const test = require('node:test');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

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

async function setupPositionEnv(stored = {}, opts = {}) {
  const els = new Map();
  const winListeners = {};
  const vvListeners = {};
  const storageListeners = [];
  const saves = [];
  const resizeObservers = [];
  let layoutWidth = opts.clientWidth ?? opts.innerWidth ?? 1280;
  let layoutHeight = opts.clientHeight ?? opts.innerHeight ?? 800;
  let innerWidth = opts.innerWidth ?? layoutWidth;
  let innerHeight = opts.innerHeight ?? layoutHeight;
  let panelWidth = opts.panelWidth ?? 280;
  let panelHeight = opts.panelHeight ?? 400;
  let collapsedHeight = opts.collapsedHeight ?? 36;
  let rectCalls = 0;

  let vvState = opts.visualViewport
    ? { offsetLeft: 0, offsetTop: 0, scale: 1, width: layoutWidth, height: layoutHeight, ...opts.visualViewport }
    : null;

  const root = {
    append(html) {
      for (const [, tag, id] of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) makeEl(tag, id);
    },
    getElementById: (id) => els.get(id) || null,
  };

  function makeEl(tag, id) {
    const children = [];
    const listeners = {};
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
      setPointerCapture() {},
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type, ev = {}) {
        for (const fn of listeners[type] || []) fn({ target: el, ...ev });
      },
      append(...nodes) { children.push(...nodes); },
      appendChild(n) { children.push(n); return n; },
      querySelector(sel) {
        if (sel === 'iframe') return children.find((c) => c.tagName === 'IFRAME') || null;
        return null;
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    };
    if (tag === 'iframe') el.contentWindow = { postMessage() {} };
    if (id === 'panel') {
      el.getBoundingClientRect = () => {
        rectCalls++;
        const rawH = el.classList.contains('collapsed') ? collapsedHeight : panelHeight;
        const maxW = el.style.maxWidth ? parseFloat(el.style.maxWidth) : Infinity;
        const maxH = el.style.maxHeight ? parseFloat(el.style.maxHeight) : Infinity;
        const w = Math.min(panelWidth, Number.isFinite(maxW) ? maxW : Infinity);
        const h = Math.min(rawH, Number.isFinite(maxH) ? maxH : Infinity);
        const left = el.style.left ? parseFloat(el.style.left) : layoutWidth - 16 - w;
        const top = el.style.top ? parseFloat(el.style.top) : layoutHeight - 16 - h;
        return { left, top, width: w, height: h };
      };
    }
    if (id) els.set(id, el);
    return el;
  }

  const docEl = makeEl('html');
  Object.defineProperties(docEl, {
    clientWidth: { get: () => layoutWidth },
    clientHeight: { get: () => layoutHeight },
  });

  const visualViewport = opts.visualViewport === false ? undefined : {
    get offsetLeft() { return vvState ? vvState.offsetLeft : 0; },
    get offsetTop() { return vvState ? vvState.offsetTop : 0; },
    get width() { return vvState ? vvState.width : layoutWidth; },
    get height() { return vvState ? vvState.height : layoutHeight; },
    get scale() { return vvState ? vvState.scale : 1; },
    addEventListener(type, fn) { (vvListeners[type] ||= []).push(fn); },
  };

  const ctx = {
    chrome: {
      storage: {
        local: {
          get: (_, cb) => cb({ jamtab: stored }),
          set: (v) => saves.push(JSON.parse(JSON.stringify(v))),
        },
        onChanged: { addListener: (fn) => storageListeners.push(fn) },
      },
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          if (msg.type === 'getPanel') return Promise.resolve({ ok: true, html: read('panel.html') });
          if (cb) cb({
            ok: true,
            results: opts.searchResults || [{ id: 'IptBgUaXPMw', title: 'Track 1', duration: '3:00', channel: 'Ch' }],
          });
        },
      },
    },
    location: { href: 'https://tabs.ultimate-guitar.com/tab/oasis/wonderwall-chords-27596', origin: 'https://tabs.ultimate-guitar.com' },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; resizeObservers.push(this); }
      observe(target) { this.target = target; }
    },
    document: {
      title: 'Wonderwall Chords by Oasis @ Ultimate-Guitar.Com',
      documentElement: docEl,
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
      createOscillator: () => ({ type: '', frequency: { value: 0 }, connect: () => ({ connect() {} }), start() {}, stop() {} }),
      createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }),
    };
  };

  ctx.window = {
    AudioContext: ctx.AudioContext,
    get innerWidth() { return innerWidth; },
    get innerHeight() { return innerHeight; },
    visualViewport,
    scrollTo() {},
    scrollBy() {},
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
  };
  ctx.addEventListener = ctx.window.addEventListener;

  vm.createContext(ctx);
  vm.runInContext(read('settings.js'), ctx);
  await vm.runInContext(read('content.js'), ctx);

  const $ = (id) => els.get(id);
  const emitWin = (type) => { for (const fn of winListeners[type] || []) fn(); };
  const emitVv = (type) => { for (const fn of vvListeners[type] || []) fn(); };

  return {
    $,
    saves,
    get rectCalls() { return rectCalls; },
    resetRectCalls() { rectCalls = 0; },
    setViewport({ cw, ch, iw, ih, vv } = {}) {
      if (cw !== undefined) layoutWidth = cw;
      if (ch !== undefined) layoutHeight = ch;
      if (iw !== undefined) innerWidth = iw;
      if (ih !== undefined) innerHeight = ih;
      if (vv !== undefined) vvState = vv ? { ...(vvState || { offsetLeft: 0, offsetTop: 0, scale: 1 }), ...vv } : null;
    },
    setPanelSize(w, h) {
      if (w !== undefined) panelWidth = w;
      if (h !== undefined) panelHeight = h;
    },
    emitWin,
    emitVv,
    triggerResizeObserver: () => { for (const ro of resizeObservers) ro.cb(); },
    emitStorage: (newValue, area = 'local') => { for (const fn of storageListeners) fn({ jamtab: { newValue } }, area); },
  };
}

test('panel position: clamps off-screen saved coords on load/reload without overwriting storage, restores when zooming out', async () => {
  // Position saved while zoomed out (2200, 1100), reloaded at 1280x800
  const s = await setupPositionEnv({ pos: { x: 2200, y: 1100 }, autoSearch: false }, {
    clientWidth: 1280,
    clientHeight: 800,
    visualViewport: false,
  });

  const p = s.$('panel');
  assert.strictEqual(p.style.left, '1000px');
  assert.strictEqual(p.style.top, '400px');
  assert.strictEqual(p.style.right, 'auto');
  assert.strictEqual(p.style.bottom, 'auto');
  assert.strictEqual(s.saves.length, 0);

  // Zooming back out to 2560x1600 restores saved position
  s.setViewport({ cw: 2560, ch: 1600 });
  s.emitWin('resize');
  assert.strictEqual(p.style.left, '2200px');
  assert.strictEqual(p.style.top, '1100px');
  assert.strictEqual(s.saves.length, 0);

  // Negative saved coordinates clamp to (0, 0) without saving
  const neg = await setupPositionEnv({ pos: { x: -120, y: -50 }, autoSearch: false }, {
    clientWidth: 1280,
    clientHeight: 800,
    visualViewport: false,
  });
  assert.strictEqual(neg.$('panel').style.left, '0px');
  assert.strictEqual(neg.$('panel').style.top, '0px');
  assert.strictEqual(neg.saves.length, 0);
});

test('panel position: uses scrollbar-aware clientWidth/Height, clamps on resize/pageshow, and bounds short viewports', async () => {
  const s = await setupPositionEnv({ pos: { x: 900, y: 300 }, autoSearch: false }, {
    clientWidth: 1265,
    clientHeight: 800,
    innerWidth: 1280,
    innerHeight: 800,
    visualViewport: false,
  });

  const p = s.$('panel');
  // 1265 - 280 = 985 > 900, so x stays 900; maxWidth uses clientWidth (1265) not innerWidth (1280)
  assert.strictEqual(p.style.left, '900px');
  assert.strictEqual(p.style.top, '300px');
  assert.strictEqual(p.style.maxWidth, '1265px');

  // Shrink viewport below panel size
  s.setViewport({ cw: 640, ch: 350, iw: 655, ih: 350 });
  s.emitWin('resize');
  assert.strictEqual(p.style.maxWidth, '640px');
  assert.strictEqual(p.style.maxHeight, '350px');
  assert.strictEqual(p.style.left, '360px'); // 640 - 280
  assert.strictEqual(p.style.top, '0px');    // 350 - min(400, 350) = 0

  // Widen back -> original saved pos returns
  s.setViewport({ cw: 1265, ch: 800, iw: 1280, ih: 800 });
  s.emitWin('resize');
  assert.strictEqual(p.style.left, '900px');
  assert.strictEqual(p.style.top, '300px');

  // pageshow re-clamps if viewport changed without resize
  s.setViewport({ cw: 500, ch: 600, iw: 515, ih: 600 });
  s.emitWin('pageshow');
  assert.strictEqual(p.style.left, '220px');
  assert.strictEqual(p.style.top, '200px');
});

test('panel position: visualViewport pinch-zoom, pan, non-thrashing page scroll, and un-pinch restore', async () => {
  const s = await setupPositionEnv({ pos: { x: 950, y: 380 }, autoSearch: false }, {
    clientWidth: 1280,
    clientHeight: 800,
    visualViewport: { offsetLeft: 0, offsetTop: 0, width: 1280, height: 800, scale: 1 },
  });
  const p = s.$('panel');
  assert.strictEqual(p.style.left, '950px');
  assert.strictEqual(p.style.top, '380px');

  // Pinch-zoom in (scale 2, visual viewport 640x400 at offset 300,150)
  s.setViewport({ vv: { offsetLeft: 300, offsetTop: 150, width: 640, height: 400, scale: 2 } });
  s.emitVv('resize');
  assert.strictEqual(p.style.maxWidth, '640px');
  assert.strictEqual(p.style.maxHeight, '400px');
  // x: min(300 + 640 - 280 = 660, 950) = 660; y: min(150 + 400 - 400 = 150, 380) = 150
  assert.strictEqual(p.style.left, '660px');
  assert.strictEqual(p.style.top, '150px');

  // Panning visualViewport shifts clamped coordinates into visible window
  s.setViewport({ vv: { offsetLeft: 500, offsetTop: 300, width: 640, height: 400, scale: 2 } });
  s.emitVv('scroll');
  assert.strictEqual(p.style.left, '860px'); // 500 + 640 - 280
  assert.strictEqual(p.style.top, '300px');

  // Normal page scroll where visualViewport metrics didn't change avoids layout measurement
  s.resetRectCalls();
  s.emitVv('scroll');
  assert.strictEqual(s.rectCalls, 0);

  // Pinch back out restores saved pos
  s.setViewport({ vv: { offsetLeft: 0, offsetTop: 0, width: 1280, height: 800, scale: 1 } });
  s.emitVv('resize');
  assert.strictEqual(p.style.left, '950px');
  assert.strictEqual(p.style.top, '380px');
  assert.strictEqual(s.saves.length, 0);

  // Default pos: null during pinch-zoom anchors bottom-right of visual viewport, then restores right/bottom on un-pinch
  const def = await setupPositionEnv({ pos: null, autoSearch: false }, {
    clientWidth: 1280,
    clientHeight: 800,
    visualViewport: { offsetLeft: 0, offsetTop: 0, width: 1280, height: 800, scale: 1 },
  });
  const dp = def.$('panel');
  assert.strictEqual(dp.style.right, '16px');
  assert.strictEqual(dp.style.bottom, '16px');

  def.setViewport({ vv: { offsetLeft: 100, offsetTop: 200, width: 640, height: 450, scale: 2 } });
  def.emitVv('resize');
  // margin 16: maxW=624, maxH=434, x = 100 + 640 - 16 - 280 = 444, y = 200 + 450 - 16 - 400 = 234
  assert.strictEqual(dp.style.left, '444px');
  assert.strictEqual(dp.style.top, '234px');
  assert.strictEqual(dp.style.right, 'auto');

  def.setViewport({ vv: { offsetLeft: 0, offsetTop: 0, width: 1280, height: 800, scale: 1 } });
  def.emitVv('resize');
  assert.strictEqual(dp.style.left, '');
  assert.strictEqual(dp.style.top, '');
  assert.strictEqual(dp.style.right, '16px');
  assert.strictEqual(dp.style.bottom, '16px');
});

test('panel position: default pos: null handles short and tiny non-pinched viewports', async () => {
  const s = await setupPositionEnv({ pos: null, autoSearch: false }, {
    clientWidth: 400,
    clientHeight: 300,
    visualViewport: false,
  });
  const p = s.$('panel');
  assert.strictEqual(p.style.right, '16px');
  assert.strictEqual(p.style.bottom, '16px');
  assert.strictEqual(p.style.maxWidth, '384px');
  assert.strictEqual(p.style.maxHeight, '284px');

  // Tiny viewport <= 32px removes margin to keep maxWidth/maxHeight non-negative
  s.setViewport({ cw: 24, ch: 24 });
  s.emitWin('resize');
  assert.strictEqual(p.style.right, '0px');
  assert.strictEqual(p.style.bottom, '0px');
  assert.strictEqual(p.style.maxWidth, '24px');
  assert.strictEqual(p.style.maxHeight, '24px');
});

test('panel position: full-panel drag clamping, pointercancel, click without move, and clamped-start drag', async () => {
  const s = await setupPositionEnv({ pos: { x: 2000, y: 1200 }, autoSearch: false }, {
    clientWidth: 1280,
    clientHeight: 800,
    visualViewport: false,
  });
  const p = s.$('panel');
  const head = s.$('head');

  // Initially clamped to (1000, 400)
  assert.strictEqual(p.style.left, '1000px');
  assert.strictEqual(p.style.top, '400px');

  // Click header without moving does not save
  head.dispatch('pointerdown', { pointerId: 1, clientX: 1020, clientY: 410 });
  head.dispatch('pointerup', { pointerId: 1 });
  assert.strictEqual(s.saves.length, 0);

  // Dragging starts from clamped rect (1000, 400) and clamps all 4 edges
  head.dispatch('pointerdown', { pointerId: 2, clientX: 1020, clientY: 410 });
  // dx=20, dy=10. Move far past bottom-right
  head.dispatch('pointermove', { pointerId: 2, clientX: 1600, clientY: 1000 });
  assert.strictEqual(p.style.left, '1000px');
  assert.strictEqual(p.style.top, '400px');

  // Move far past top-left
  head.dispatch('pointermove', { pointerId: 2, clientX: -500, clientY: -500 });
  assert.strictEqual(p.style.left, '0px');
  assert.strictEqual(p.style.top, '0px');

  // Move to valid position and end via pointercancel -> saves once
  head.dispatch('pointermove', { pointerId: 2, clientX: 220, clientY: 110 });
  assert.strictEqual(p.style.left, '200px');
  assert.strictEqual(p.style.top, '100px');
  head.dispatch('pointercancel', { pointerId: 2 });
  assert.strictEqual(s.saves.length, 1);
  assert.deepStrictEqual(s.saves[0].jamtab.pos, { x: 200, y: 100 });
});

test('panel position: collapse/expand, search height growth, ResizeObserver, and storage.onChanged clamp', async () => {
  const s = await setupPositionEnv({ pos: { x: 100, y: 760 }, collapsed: true, autoSearch: false }, {
    clientWidth: 1280,
    clientHeight: 800,
    panelHeight: 400,
    collapsedHeight: 36,
    visualViewport: false,
  });
  const p = s.$('panel');
  assert.strictEqual(p.style.top, '760px');

  // Expanding shifts upward to stay in view without overwriting S.pos.y (760)
  s.$('collapse').onclick();
  assert.strictEqual(p.style.top, '400px');
  assert.strictEqual(s.saves.at(-1).jamtab.pos.y, 760);

  // Collapsing again restores saved y = 760
  s.$('collapse').onclick();
  assert.strictEqual(p.style.top, '760px');

  // Expand back and grow panel height via search results -> re-clamps
  s.$('collapse').onclick();
  s.setPanelSize(280, 520);
  s.$('search').onclick();
  assert.strictEqual(p.style.top, '280px'); // 800 - 520

  // ResizeObserver re-clamps when height changes externally, but skips while dragging
  s.setPanelSize(280, 600);
  s.triggerResizeObserver();
  assert.strictEqual(p.style.top, '200px');

  s.$('head').dispatch('pointerdown', { pointerId: 3, clientX: 120, clientY: 210 });
  s.setPanelSize(280, 700);
  s.triggerResizeObserver();
  assert.strictEqual(p.style.top, '200px');
  s.$('head').dispatch('pointerup', { pointerId: 3 });

  // storage.onChanged with out-of-bounds pos clamps immediately
  s.emitStorage({ pos: { x: 3000, y: 3000 }, collapsed: false });
  assert.strictEqual(p.style.left, '1000px');
  assert.strictEqual(p.style.top, '100px');
});

test('panel.html layout CSS keeps panel bounded and body scrollable on short screens', () => {
  const css = read('panel.html');
  assert.match(css, /\.panel\s*\{[^}]*display:\s*flex/s);
  assert.match(css, /\.panel\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(css, /\.panel\s*\{[^}]*box-sizing:\s*border-box/s);
  assert.match(css, /\.panel\s*\{[^}]*max-width:\s*calc\(100vw - 16px\)/s);
  assert.match(css, /\.panel\s*\{[^}]*max-height:\s*calc\(100vh - 16px\)/s);
  assert.match(css, /\.head\s*\{[^}]*flex-shrink:\s*0/s);
  assert.match(css, /\.body\s*\{[^}]*min-height:\s*0/s);
  assert.match(css, /\.body\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.body\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/s);
});
