(() => {
  if (document.getElementById('jamtab-host')) return;

  const YT = 'https://www.youtube.com';
  const { DEFAULTS, normalizeSettings, resolveTheme, formatSearchQuery } = globalThis.JamTabSettings;
  const SCROLL_SPEEDS = [3, 5, 8, 12, 17, 23, 30, 40, 52, 65];
  const SCROLL_MIN = 1, SCROLL_MAX = SCROLL_SPEEDS.length;
  let S = { ...DEFAULTS };
  let tracks = [];
  let sel = -1;
  let ready = false;
  let state = 'idle'; // idle | counting | playing
  let pendingPlay = false;
  let count = null; // active count-in {cancel}
  const bad = new Set(); // video ids that can't be embedded
  let audioCtx = null;
  let scrollSpeed = S.scrollSpeed;
  let loop = false;
  let ytState = -1;
  let raf = 0;
  let listenTimer = 0;
  let lastHref = location.href;
  let lastDetectedQuery = '';

  const CSS = `
  :host { all: initial; }
  .panel { --bg: #1b1d23; --fg: #eee; --head-bg: #2a2d36; --surface: #262932; --input-bg: #11131a; --border: #444;
    --btn-bg: #3a3f4b; --btn-hover: #4a5060; --sel-bg: #2d4f8f; --sel-fg: #fff; --muted: #aaa;
    --shadow: 0 6px 24px rgba(0,0,0,.5); --panel-border: transparent;
    position: fixed; z-index: 2147483646; width: 280px; background: var(--bg); color: var(--fg); font: 13px system-ui, sans-serif;
    border: 1px solid var(--panel-border); border-radius: 10px; box-shadow: var(--shadow); overflow: hidden; }
  .panel.light { --bg: #f6f7f9; --fg: #1b1d23; --head-bg: #e5e8ef; --surface: #e9ecf2; --input-bg: #ffffff; --border: #c5cbd6;
    --btn-bg: #dce0e8; --btn-hover: #cdd3df; --sel-bg: #2d5bd1; --sel-fg: #fff; --muted: #555b66;
    --shadow: 0 6px 24px rgba(0,0,0,.18); --panel-border: #c5cbd6; }
  .head { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; background: var(--head-bg); cursor: move; user-select: none; touch-action: none; font-weight: 600; }
  .head-actions { display: flex; gap: 4px; align-items: center; }
  .body { padding: 10px; display: flex; flex-direction: column; gap: 8px; }
  .panel.collapsed .body { display: none; }
  .row { display: flex; gap: 6px; align-items: center; }
  .row > input[type=text] { flex: 1; min-width: 0; }
  input, select, button { font: inherit; }
  input[type=text], input[type=number], select { background: var(--input-bg); color: var(--fg); border: 1px solid var(--border); border-radius: 4px; padding: 4px; }
  input[type=number] { width: 60px; }
  input[type=range] { flex: 1; }
  input[type=checkbox] { margin: 0; }
  button { background: var(--btn-bg); color: var(--fg); border: 0; border-radius: 4px; padding: 5px 9px; cursor: pointer; }
  button:hover:not(:disabled) { background: var(--btn-hover); }
  button:disabled { opacity: .4; cursor: default; }
  #scroll-speed { min-width: 18px; text-align: center; }
  .scroll-group { margin-left: auto; display: flex; align-items: center; gap: 4px; background: var(--surface); padding: 3px 6px; border-radius: 6px; }
  .scroll-group label { margin-right: 2px; }
  .scroll-group button { padding: 3px 8px; }
  #play { background: #1f8f4e; color: #fff; font-weight: 600; min-width: 90px; }
  #play:hover:not(:disabled) { background: #24a359; }
  .player { width: 248px; height: 140px; background: #000; border-radius: 4px; display: flex; align-items: center; justify-content: center; color: #888; overflow: hidden; }
  iframe { width: 100%; height: 100%; border: 0; }
  .list { max-height: 200px; overflow: auto; display: flex; flex-direction: column; gap: 3px; }
  .list button { text-align: left; background: var(--surface); }
  .list button.sel { background: var(--sel-bg); color: var(--sel-fg); }
  .list button.sel small { color: rgba(255,255,255,.85); }
  .list button.bad { opacity: .45; }
  .list small { display: block; color: var(--muted); }
  .status { color: var(--muted); font-size: 12px; min-height: 1em; }
  label { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
  .overlay { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; font: 800 30vh system-ui, sans-serif;
    color: #fff; text-shadow: 0 0 30px #000, 0 0 8px #000; pointer-events: none; z-index: 2147483647; }
  .overlay.on { display: flex; }`;

  const HTML = `
  <div class="panel" id="panel" style="right:16px;bottom:16px">
    <div class="head" id="head"><span>🎸 JamTab</span><div class="head-actions"><button id="settings" aria-label="Settings" title="Settings">⚙</button><button id="collapse" aria-label="Collapse">–</button></div></div>
    <div class="body">
      <div class="row"><input type="text" id="q" aria-label="Search"><button id="search">Search</button></div>
      <div class="player" id="player">Pick a track</div>
      <div class="row"><button id="play" aria-label="Play">▶ Play</button><button id="replay" aria-label="Replay" title="Replay from start (R)">↺ Replay</button><span id="time">0:00 / 0:00</span></div>
      <div class="row"><span>Vol</span><input type="range" id="vol" min="0" max="100" aria-label="Volume">
        <select id="speed" aria-label="Speed"><option>0.5</option><option>0.75</option><option>1</option><option>1.25</option><option>1.5</option></select></div>
      <div class="row"><span>Count-in</span>
        <select id="beats" aria-label="Count-in beats"><option value="0">off</option><option>2</option><option>4</option><option>8</option></select>
        <span>beats @</span><input type="number" id="bpm" min="40" max="240" aria-label="BPM"></div>
      <div class="row"><label title="Loop track (L)"><input type="checkbox" id="loop"> Loop</label>
        <div class="scroll-group" role="group" aria-label="Auto-scroll"><label><input type="checkbox" id="auto"> Auto-scroll</label>
          <button id="scroll-down" aria-label="Slower scroll" title="Slower scroll">–</button>
          <span id="scroll-speed">2</span>
          <button id="scroll-up" aria-label="Faster scroll" title="Faster scroll">+</button></div></div>
      <div class="status" id="status"></div>
      <div class="list" id="list"></div>
    </div>
  </div>
  <div class="overlay" id="overlay"></div>`;

  const host = document.createElement('div');
  host.id = 'jamtab-host';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CSS;
  const wrap = document.createElement('div');
  wrap.innerHTML = HTML; // static template, no untrusted data
  root.append(style, ...wrap.children);
  document.documentElement.appendChild(host);
  const $ = (id) => root.getElementById(id);
  const panel = $('panel');

  const save = () => chrome.storage.local.set({ jamtab: S });
  const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const setStatus = (t) => { $('status').textContent = t || ''; };

  const darkMedia = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    panel.classList.toggle('light', resolveTheme(S.theme, darkMedia ? darkMedia.matches : true) === 'light');
  }
  if (darkMedia && typeof darkMedia.addEventListener === 'function') {
    darkMedia.addEventListener('change', () => { if (S.theme === 'system') applyTheme(); });
  }

  function applyPosition() {
    if (S.pos) {
      Object.assign(panel.style, { left: S.pos.x + 'px', top: S.pos.y + 'px', right: 'auto', bottom: 'auto' });
    } else {
      Object.assign(panel.style, { left: '', top: '', right: '16px', bottom: '16px' });
    }
  }

  // ---------- song detection ----------
  function detectQuery() {
    let artist = '', song = '';
    try {
      const d = JSON.parse(document.querySelector('.js-store').dataset.content).store.page.data.tab;
      artist = d.artist_name; song = d.song_name;
    } catch (e) { /* fall through to title */ }
    if (!artist || !song) {
      const m = document.title.match(/^(.*?)\s+(?:chords|tabs?|bass|ukulele|guitar pro|power|drums?|video)\b.*?\bby\s+(.*?)\s*@/i);
      if (m) { song = m[1]; artist = m[2]; }
    }
    if (!artist && !song) song = (document.querySelector('h1') || {}).textContent || '';
    return formatSearchQuery(S.searchFormula, { artist, song });
  }

  function refreshQuery() {
    lastDetectedQuery = detectQuery();
    $('q').value = lastDetectedQuery;
  }

  // ---------- search + list ----------
  function renderList() {
    const list = $('list');
    list.textContent = '';
    tracks.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = (i === sel ? 'sel ' : '') + (bad.has(t.id) ? 'bad' : '');
      b.textContent = t.title;
      const s = document.createElement('small');
      s.textContent = `${t.channel} · ${t.duration}${bad.has(t.id) ? " (can't embed)" : ''}`;
      b.appendChild(s);
      b.onclick = () => { stopAll(); selectTrack(i); };
      list.appendChild(b);
    });
  }

  function search() {
    const query = $('q').value.trim();
    if (!query) return;
    setStatus('Searching…');
    chrome.runtime.sendMessage({ type: 'search', query }, (res) => {
      if (chrome.runtime.lastError || !res) return setStatus('Search failed: ' + ((chrome.runtime.lastError || {}).message || 'no response'));
      if (!res.ok) return setStatus('Search failed: ' + res.error);
      tracks = res.results; sel = -1; bad.clear();
      setStatus(tracks.length ? '' : 'No results');
      renderList();
    });
  }

  // ---------- YouTube embed (postMessage protocol) ----------
  const iframe = () => $('player').querySelector('iframe');
  const post = (obj) => { const f = iframe(); if (f && f.contentWindow) f.contentWindow.postMessage(JSON.stringify(obj), YT); };
  const cmd = (func, args = []) => post({ event: 'command', func, args, id: 1, channel: 'widget' });

  function selectTrack(i) {
    const t = tracks[i];
    if (!t || !/^[\w-]{11}$/.test(t.id)) return;
    sel = i; ready = false; ytState = -1;
    clearInterval(listenTimer);
    const p = $('player');
    p.textContent = '';
    const f = document.createElement('iframe');
    f.allow = 'autoplay; encrypted-media';
    f.src = `${YT}/embed/${t.id}?enablejsapi=1&playsinline=1&rel=0&origin=${encodeURIComponent(location.origin)}`;
    f.onload = () => {
      let tries = 0;
      clearInterval(listenTimer);
      listenTimer = setInterval(() => {
        if (ready || ++tries > 40) return clearInterval(listenTimer);
        post({ event: 'listening', id: 1, channel: 'widget' });
      }, 250);
    };
    p.appendChild(f);
    $('time').textContent = '0:00 / 0:00';
    renderList();
  }

  function onPlayerState(ps) {
    if (ps === ytState) return;
    ytState = ps;
    if (ps === 0 && state !== 'counting') {
      if (loop && state === 'playing') {
        replay(true);
      } else {
        stopAll(true);
        setScrollSpeed(S.scrollSpeed);
      }
    } else if (ps === 2 && state === 'playing') {
      stopAll(true);
    }
  }

  window.addEventListener('message', (e) => {
    const f = iframe();
    if (e.origin !== YT || !f || e.source !== f.contentWindow) return;
    let m;
    try { m = JSON.parse(e.data); } catch (err) { return; }
    const info = m.info;
    if (m.event === 'onReady' || m.event === 'initialDelivery') {
      if (ready) return;
      ready = true;
      cmd('setVolume', [S.volume]);
      cmd('setPlaybackRate', [S.speed]);
      if (pendingPlay) { pendingPlay = false; startPlay(); }
    } else if (m.event === 'infoDelivery' && info) {
      if (info.currentTime != null || info.duration != null) {
        const cur = info.currentTime != null ? info.currentTime : 0;
        const dur = info.duration != null ? info.duration : 0;
        $('time').textContent = `${fmt(cur)} / ${fmt(dur)}`;
      }
      if (typeof info.playerState === 'number') onPlayerState(info.playerState);
    } else if (m.event === 'onStateChange' && typeof info === 'number') {
      onPlayerState(info);
    } else if (m.event === 'onError') {
      if (tracks[sel]) bad.add(tracks[sel].id);
      setStatus("That video can't be embedded; trying the next one.");
      const next = tracks.findIndex((t) => !bad.has(t.id));
      renderList();
      if (next >= 0) selectTrack(next); else { pendingPlay = false; setStatus('No embeddable tracks found.'); }
    }
  });

  // ---------- count-in ----------
  function countIn(beats, bpm) {
    return new Promise((resolve) => {
      const interval = 60 / bpm;
      const playSound = S.countInSound && S.countInVolume > 0;
      const showOverlay = S.countInOverlay;
      const lead = 0.1;
      const t0 = playSound ? audioCtx.currentTime + lead : 0;
      const gain = S.countInVolume / 100;
      const rampEnd = Math.max(0.0001, Math.min(0.001, gain / 10));
      const timers = [];
      const oscs = [];
      const overlay = $('overlay');
      const c = {
        cancel() {
          timers.forEach(clearTimeout);
          oscs.forEach((o) => { try { o.stop(); } catch (e) { /* already stopped */ } });
          overlay.classList.remove('on');
          if (count === c) count = null;
          resolve(false);
        },
      };
      count = c;
      for (let i = 0; i < beats; i++) {
        if (playSound) {
          const at = t0 + i * interval;
          const osc = audioCtx.createOscillator();
          const g = audioCtx.createGain();
          osc.type = 'square';
          osc.frequency.value = i === 0 ? 1500 : 1000;
          g.gain.setValueAtTime(gain, at);
          g.gain.exponentialRampToValueAtTime(rampEnd, at + 0.03);
          osc.connect(g).connect(audioCtx.destination);
          osc.start(at); osc.stop(at + 0.05);
          oscs.push(osc);
        }
        const delayMs = playSound ? (t0 + i * interval - audioCtx.currentTime) * 1000 : (lead + i * interval) * 1000;
        if (showOverlay) {
          timers.push(setTimeout(() => { overlay.textContent = String(beats - i); overlay.classList.add('on'); }, delayMs));
        }
      }
      const endMs = playSound ? (t0 + beats * interval - audioCtx.currentTime) * 1000 : (lead + beats * interval) * 1000;
      timers.push(setTimeout(() => { overlay.classList.remove('on'); if (count === c) count = null; resolve(true); }, endMs));
    });
  }

  // ---------- auto-scroll & loop ----------
  function setLoop(on) {
    loop = !!on;
    $('loop').checked = loop;
  }
  function setScrollSpeed(n) {
    scrollSpeed = Math.min(SCROLL_MAX, Math.max(SCROLL_MIN, n));
    $('scroll-speed').textContent = String(scrollSpeed);
    $('scroll-down').disabled = scrollSpeed <= SCROLL_MIN;
    $('scroll-up').disabled = scrollSpeed >= SCROLL_MAX;
  }
  function startScroll() {
    if (raf) return;
    let last = performance.now();
    let acc = 0;
    const step = (now) => {
      const dt = Math.max(0, Math.min((now - last) / 1000, 0.25));
      last = now;
      acc += SCROLL_SPEEDS[scrollSpeed - 1] * dt;
      const px = Math.trunc(acc);
      if (px) { window.scrollBy(0, px); acc -= px; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  function stopScroll() {
    if (!raf) return;
    cancelAnimationFrame(raf);
    raf = 0;
  }

  // ---------- play / pause ----------
  function setUi() {
    const b = $('play');
    b.textContent = state === 'idle' ? '▶ Play' : '⏸ Pause';
    b.setAttribute('aria-label', state === 'idle' ? 'Play' : 'Pause');
  }

  function stopAll(skipPause = false) {
    pendingPlay = false;
    if (count) { count.cancel(); count = null; }
    stopScroll();
    if (state !== 'idle' && !skipPause) cmd('pauseVideo');
    state = 'idle';
    setUi();
  }

  async function startPlay(fromEnd = false) {
    if (S.beats > 0 && S.countInSound && S.countInVolume > 0) {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      audioCtx.resume();
    }
    if (sel < 0) {
      const i = tracks.findIndex((t) => !bad.has(t.id));
      if (i < 0) return setStatus('No tracks to play');
      pendingPlay = true; state = 'counting'; setUi();
      return selectTrack(i);
    }
    if (!ready) { pendingPlay = true; state = 'counting'; setUi(); return; }
    state = 'counting'; setUi();
    if (S.beats > 0 && !(await countIn(S.beats, S.bpm))) return;
    if (!fromEnd || S.beats > 0) ytState = -1;
    cmd('playVideo');
    state = 'playing'; setUi();
    if (S.autoscroll) startScroll();
  }

  const toggle = () => (state === 'idle' ? startPlay() : stopAll());

  function replay(fromEnd = false) {
    stopAll(fromEnd || S.beats === 0);
    if (sel < 0 && !tracks.some((t) => !bad.has(t.id))) return setStatus('No tracks to play');
    if (fromEnd || S.autoscroll) window.scrollTo(0, 0);
    if (ready) {
      cmd('seekTo', [0, true]);
      if (S.beats > 0) cmd('pauseVideo');
      $('time').textContent = $('time').textContent.replace(/^\d+:\d+/, '0:00');
    }
    startPlay(fromEnd);
  }

  // ---------- events ----------
  $('play').onclick = toggle;
  $('replay').onclick = () => replay();
  $('search').onclick = search;
  $('q').onkeydown = (e) => { if (e.key === 'Enter') search(); };
  $('settings').onclick = () => chrome.runtime.sendMessage({ type: 'openOptions' });
  $('collapse').onclick = () => { S.collapsed = !S.collapsed; panel.classList.toggle('collapsed', S.collapsed); $('collapse').textContent = S.collapsed ? '+' : '–'; save(); };
  $('vol').oninput = (e) => { S.volume = +e.target.value; cmd('setVolume', [S.volume]); save(); };
  $('speed').onchange = (e) => { S.speed = +e.target.value; cmd('setPlaybackRate', [S.speed]); save(); };
  $('beats').onchange = (e) => { S.beats = +e.target.value; save(); };
  $('bpm').onchange = (e) => { S.bpm = Math.min(240, Math.max(40, +e.target.value || DEFAULTS.bpm)); e.target.value = S.bpm; save(); };
  $('auto').onchange = (e) => {
    S.autoscroll = e.target.checked;
    save();
    if (state === 'playing') {
      if (S.autoscroll) startScroll(); else stopScroll();
    }
  };
  $('loop').onchange = (e) => setLoop(e.target.checked);
  $('scroll-down').onclick = () => setScrollSpeed(scrollSpeed - 1);
  $('scroll-up').onclick = () => setScrollSpeed(scrollSpeed + 1);

  window.addEventListener('keydown', (e) => {
    if (!S.shortcuts) return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.composedPath()[0];
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (e.code === 'Space') {
      if (t && t.tagName === 'BUTTON') return;
      e.preventDefault(); e.stopPropagation();
      toggle();
    } else if (!e.shiftKey && (e.key === 'r' || e.key === 'R')) {
      e.preventDefault(); e.stopPropagation();
      replay();
    } else if (!e.shiftKey && (e.key === 'l' || e.key === 'L')) {
      e.preventDefault(); e.stopPropagation();
      setLoop(!loop);
    }
  }, true);

  // drag
  let drag = null;
  $('head').addEventListener('pointerdown', (e) => {
    if (e.target.id === 'collapse' || e.target.id === 'settings' || e.target.tagName === 'BUTTON') return;
    const r = panel.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    $('head').setPointerCapture(e.pointerId);
  });
  $('head').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const x = Math.min(window.innerWidth - 40, Math.max(0, e.clientX - drag.dx));
    const y = Math.min(window.innerHeight - 30, Math.max(0, e.clientY - drag.dy));
    Object.assign(panel.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
    S.pos = { x, y };
  });
  $('head').addEventListener('pointerup', () => { if (drag) { drag = null; save(); } });

  // SPA navigation
  setInterval(() => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    stopAll();
    setScrollSpeed(S.scrollSpeed);
    setLoop(false);
    tracks = []; sel = -1; ready = false; ytState = -1; bad.clear();
    $('player').textContent = 'Pick a track';
    renderList();
    refreshQuery();
    if (S.autoSearch) search(); else setStatus('');
  }, 1000);

  function syncUiFromSettings() {
    applyTheme();
    $('vol').value = S.volume;
    $('speed').value = String(S.speed);
    $('beats').value = String(S.beats);
    $('bpm').value = S.bpm;
    $('auto').checked = S.autoscroll;
    panel.classList.toggle('collapsed', S.collapsed);
    $('collapse').textContent = S.collapsed ? '+' : '–';
    applyPosition();
  }

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.jamtab) return;
      const prev = S;
      S = normalizeSettings(changes.jamtab.newValue);
      syncUiFromSettings();
      if (ready && S.volume !== prev.volume) cmd('setVolume', [S.volume]);
      if (ready && S.speed !== prev.speed) cmd('setPlaybackRate', [S.speed]);
      if (state === 'playing' && S.autoscroll !== prev.autoscroll) {
        if (S.autoscroll) startScroll(); else stopScroll();
      }
      if (S.scrollSpeed !== prev.scrollSpeed) setScrollSpeed(S.scrollSpeed);
      if (S.searchFormula !== prev.searchFormula && $('q').value === lastDetectedQuery) refreshQuery();
    });
  }

  // ---------- init ----------
  chrome.storage.local.get('jamtab', (r) => {
    S = normalizeSettings(r && r.jamtab);
    syncUiFromSettings();
    setScrollSpeed(S.scrollSpeed);
    setLoop(false);
    refreshQuery();
    if (S.autoSearch) search();
  });
})();
