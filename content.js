(async () => {
  if (document.getElementById('jamtab-host')) return;

  const { ok, html, error } = await chrome.runtime.sendMessage({ type: 'getPanel' });
  if (!ok) throw new Error(error);
  const template = new DOMParser().parseFromString(html, 'text/html').querySelector('template');
  if (!template) throw new Error('Missing template in panel.html');

  // Another injection may have mounted the panel while the worker was loading it.
  if (document.getElementById('jamtab-host')) return;

  const YT = 'https://www.youtube.com';
  const AD_SETTLE_MS = 350;
  const PROBE_TIMEOUT_MS = 1500;
  const PROBE_BUFFER_TIMEOUT_MS = 6000;
  const AD_STATUS = 'Ad playing… waiting for track';
  const { DEFAULTS, normalizeSettings, resolveTheme, formatSearchQuery } = globalThis.JamTabSettings;
  const SCROLL_SPEEDS = [3, 5, 8, 12, 17, 23, 30, 40, 52, 65];
  const SCROLL_MIN = 1, SCROLL_MAX = SCROLL_SPEEDS.length;
  const BPM_MIN = 40, BPM_MAX = 240;
  const TAP_MAX_SAMPLES = 8;
  const TAP_BASE_RESET_MS = 2000;
  const STALE_RATE_MS = 1000;
  const STALE_RATE_DROPS = 2;
  const PANEL_DEFAULT_MARGIN = 16;
  const PANEL_FALLBACK_WIDTH = 280;
  const PANEL_FALLBACK_HEIGHT = 400;
  const PANEL_COLLAPSED_FALLBACK_HEIGHT = 36;
  let S = { ...DEFAULTS };
  let tracks = [];
  let sel = -1;
  let ready = false;
  let state = 'idle'; // idle | probing | ad | counting | playing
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
  let playSeq = 0;
  let hasStartedTrack = false;
  let domAd = false;
  let msgAdFlag = false;
  let msgAdVideo = false;
  let probeMuted = false;
  let probeTimer = 0;
  let probeSettleTimer = 0;
  let probeSeekTo = 0;
  let probeFromEnd = false;
  let adNeedsCountIn = false;
  let adSeekTime = 0;
  let lastTrackTime = 0;
  let adStatusShown = false;
  let playerRate = null;
  let rateGuard = null;
  let countFromEnd = false;
  let tapTimes = [];
  let drag = null;
  let lastViewport = null;

  const host = document.createElement('div');
  host.id = 'jamtab-host';
  const root = host.attachShadow({ mode: 'open' });
  root.append(template.content);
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

  function getViewport() {
    const docEl = document.documentElement;
    const layoutWidth = docEl && docEl.clientWidth > 0 ? docEl.clientWidth : (window.innerWidth || 0);
    const layoutHeight = docEl && docEl.clientHeight > 0 ? docEl.clientHeight : (window.innerHeight || 0);
    const vv = window.visualViewport;
    if (vv && Number.isFinite(vv.width) && vv.width > 0 && Number.isFinite(vv.height) && vv.height > 0) {
      const left = Number.isFinite(vv.offsetLeft) ? vv.offsetLeft : 0;
      const top = Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0;
      const scale = Number.isFinite(vv.scale) && vv.scale > 0 ? vv.scale : 1;
      const pinched = scale > 1.001 || Math.abs(left) > 0.5 || Math.abs(top) > 0.5;
      return { left, top, width: vv.width, height: vv.height, scale, pinched };
    }
    return { left: 0, top: 0, width: layoutWidth, height: layoutHeight, scale: 1, pinched: false };
  }

  function getPanelSize(vp, maxW = vp.width, maxH = vp.height) {
    const rect = typeof panel.getBoundingClientRect === 'function' ? panel.getBoundingClientRect() : null;
    const rawW = rect && Number.isFinite(rect.width) && rect.width > 0
      ? rect.width
      : (panel.offsetWidth > 0 ? panel.offsetWidth : PANEL_FALLBACK_WIDTH);
    const fallbackH = S.collapsed ? PANEL_COLLAPSED_FALLBACK_HEIGHT : PANEL_FALLBACK_HEIGHT;
    const rawH = rect && Number.isFinite(rect.height) && rect.height > 0
      ? rect.height
      : (panel.offsetHeight > 0 ? panel.offsetHeight : fallbackH);
    return {
      width: maxW > 0 ? Math.min(rawW, maxW) : rawW,
      height: maxH > 0 ? Math.min(rawH, maxH) : rawH,
    };
  }

  function clampPosition(x, y, vp = getViewport(), maxW = vp.width, maxH = vp.height) {
    const { width, height } = getPanelSize(vp, maxW, maxH);
    const minX = Math.ceil(vp.left);
    const minY = Math.ceil(vp.top);
    const maxX = Math.max(minX, Math.floor(vp.left + vp.width - width));
    const maxY = Math.max(minY, Math.floor(vp.top + vp.height - height));
    return {
      x: Math.min(maxX, Math.max(minX, Math.round(x))),
      y: Math.min(maxY, Math.max(minY, Math.round(y))),
    };
  }

  function viewportChanged(a, b) {
    return !a || a.pinched !== b.pinched
      || Math.abs(a.left - b.left) > 0.5 || Math.abs(a.top - b.top) > 0.5
      || Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5;
  }

  function applyPosition() {
    const vp = getViewport();
    lastViewport = vp;
    const hasViewport = vp.width > 0 && vp.height > 0;
    if (S.pos) {
      if (hasViewport) {
        // Constrain panel size before measuring so clamping uses post-fit dimensions.
        panel.style.maxWidth = Math.floor(vp.width) + 'px';
        panel.style.maxHeight = Math.floor(vp.height) + 'px';
        const { x, y } = clampPosition(S.pos.x, S.pos.y, vp);
        Object.assign(panel.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
      } else {
        panel.style.maxWidth = '';
        panel.style.maxHeight = '';
        Object.assign(panel.style, { left: S.pos.x + 'px', top: S.pos.y + 'px', right: 'auto', bottom: 'auto' });
      }
      return;
    }
    if (hasViewport && vp.pinched) {
      const marginX = vp.width > PANEL_DEFAULT_MARGIN * 2 ? PANEL_DEFAULT_MARGIN : 0;
      const marginY = vp.height > PANEL_DEFAULT_MARGIN * 2 ? PANEL_DEFAULT_MARGIN : 0;
      const maxW = Math.max(0, Math.floor(vp.width - marginX));
      const maxH = Math.max(0, Math.floor(vp.height - marginY));
      panel.style.maxWidth = maxW + 'px';
      panel.style.maxHeight = maxH + 'px';
      const { width, height } = getPanelSize(vp, maxW, maxH);
      const { x, y } = clampPosition(vp.left + vp.width - marginX - width, vp.top + vp.height - marginY - height, vp, maxW, maxH);
      Object.assign(panel.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
      return;
    }
    const rightMargin = hasViewport && vp.width <= PANEL_DEFAULT_MARGIN * 2 ? 0 : PANEL_DEFAULT_MARGIN;
    const bottomMargin = hasViewport && vp.height <= PANEL_DEFAULT_MARGIN * 2 ? 0 : PANEL_DEFAULT_MARGIN;
    panel.style.maxWidth = hasViewport ? Math.max(0, Math.floor(vp.width - rightMargin)) + 'px' : '';
    panel.style.maxHeight = hasViewport ? Math.max(0, Math.floor(vp.height - bottomMargin)) + 'px' : '';
    Object.assign(panel.style, { left: '', top: '', right: rightMargin + 'px', bottom: bottomMargin + 'px' });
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
    if (!drag) applyPosition();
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
    hasStartedTrack = false; lastTrackTime = 0; probeMuted = false;
    playerRate = null; rateGuard = null; tapTimes = [];
    clearProbeTimers(); resetAdState();
    updateTempoHint();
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

  // ---------- ad-aware sync ----------
  const isAdActive = () => domAd || msgAdFlag || msgAdVideo;

  function clearProbeTimers() {
    clearTimeout(probeTimer); probeTimer = 0;
    clearTimeout(probeSettleTimer); probeSettleTimer = 0;
  }

  function unmuteProbe() {
    if (!probeMuted) return;
    probeMuted = false;
    cmd('unMute');
  }

  function setAdStatus(on) {
    if (on) {
      adStatusShown = true;
      setStatus(AD_STATUS);
    } else if (adStatusShown) {
      adStatusShown = false;
      setStatus('');
    }
  }

  function resetAdState() {
    domAd = false;
    msgAdFlag = false;
    msgAdVideo = false;
    adNeedsCountIn = false;
    adSeekTime = 0;
    setAdStatus(false);
  }

  function enterAdHold(needsCountIn, seekTime) {
    playSeq++;
    clearProbeTimers();
    unmuteProbe();
    if (count) { count.cancel(); count = null; }
    stopScroll();
    adNeedsCountIn = needsCountIn;
    adSeekTime = seekTime;
    state = 'ad';
    setUi();
    setAdStatus(true);
  }

  function onAdTransition(wasAd) {
    const nowAd = isAdActive();
    if (nowAd === wasAd) return;
    if (nowAd) {
      if (state === 'probing') enterAdHold(S.beats > 0, probeSeekTo);
      else if (state === 'counting') enterAdHold(S.beats > 0, lastTrackTime);
      else if (state === 'playing') enterAdHold(false, lastTrackTime);
      return;
    }
    setAdStatus(false);
    if (state !== 'ad') return;
    hasStartedTrack = true;
    const needsCount = adNeedsCountIn && S.beats > 0;
    const seekTo = adSeekTime;
    adNeedsCountIn = false;
    if (needsCount) {
      const seq = ++playSeq;
      cmd('pauseVideo');
      cmd('seekTo', [seekTo, true]);
      runCountInAndPlay(seq, false);
    } else {
      state = 'playing';
      setUi();
      if (ytState !== 1) cmd('playVideo');
      if (S.autoscroll) startScroll();
    }
  }

  function updateDomAd(ad) {
    const wasAd = isAdActive();
    const prevDom = domAd;
    domAd = !!ad;
    if (prevDom && !domAd) {
      msgAdFlag = false;
      msgAdVideo = false;
    }
    onAdTransition(wasAd);
  }

  function updateMsgAdFlags(info) {
    const trackId = tracks[sel] ? tracks[sel].id : '';
    if (typeof info.adState === 'number') {
      if (info.adState === 1 || info.adState === 2) msgAdFlag = true;
      else if (info.adState === -1 || info.adState === 0) msgAdFlag = false;
    } else if (typeof info.adState === 'boolean') {
      msgAdFlag = info.adState;
    }
    if (typeof info.isAd === 'boolean') msgAdFlag = info.isAd;
    if ('adVideoId' in info) msgAdFlag = typeof info.adVideoId === 'string' && info.adVideoId.length > 0;
    if (info.videoData && typeof info.videoData.video_id === 'string' && info.videoData.video_id && trackId) {
      msgAdVideo = info.videoData.video_id !== trackId;
    }
  }

  function processInfoPacket(info) {
    const wasAd = isAdActive();
    updateMsgAdFlags(info);
    // Apply returning track rate after ad flags clear, before onAdTransition starts count-in.
    if (!isAdActive() && 'playbackRate' in info) applyPlayerRate(info.playbackRate);
    onAdTransition(wasAd);
  }

  function onPlayerState(ps) {
    if (ps === ytState) return;
    ytState = ps;
    if (isAdActive() || state === 'ad') return;
    if (state === 'probing') {
      if (ps === 1) {
        clearTimeout(probeTimer); probeTimer = 0;
        if (!probeSettleTimer) {
          const seq = playSeq;
          probeSettleTimer = setTimeout(() => finishProbe(seq), AD_SETTLE_MS);
        }
      } else if (ps === 3 && !probeSettleTimer) {
        clearTimeout(probeTimer);
        const seq = playSeq;
        probeTimer = setTimeout(() => finishProbe(seq), PROBE_BUFFER_TIMEOUT_MS);
      }
      return;
    }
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
    if (m.event === 'jamtabAdState') {
      updateDomAd(m.ad);
      return;
    }
    const info = m.info;
    if (m.event === 'onReady' || m.event === 'initialDelivery') {
      if (!ready) {
        ready = true;
        cmd('setVolume', [S.volume]);
        cmd('addEventListener', ['onPlaybackRateChange']);
        syncRequestedSpeed(1);
        post({ event: 'jamtabProbeAd' });
      }
      if (m.event === 'initialDelivery' && info && typeof info === 'object') {
        processInfoPacket(info);
      }
      if (pendingPlay) { pendingPlay = false; startPlay(); }
    } else if (m.event === 'infoDelivery' && info && typeof info === 'object') {
      processInfoPacket(info);
      if (!isAdActive() && state !== 'ad' && state !== 'probing') {
        if (info.currentTime != null || info.duration != null) {
          const cur = info.currentTime != null ? info.currentTime : 0;
          if (info.currentTime != null) lastTrackTime = cur;
          const dur = info.duration != null ? info.duration : 0;
          $('time').textContent = `${fmt(cur)} / ${fmt(dur)}`;
        }
      }
      if (typeof info.playerState === 'number') onPlayerState(info.playerState);
    } else if (m.event === 'onStateChange' && typeof info === 'number') {
      onPlayerState(info);
    } else if (m.event === 'onPlaybackRateChange') {
      if (!isAdActive() && state !== 'ad') applyPlayerRate(info, true);
    } else if (m.event === 'onError') {
      const wasPending = pendingPlay || state === 'probing' || state === 'ad' || state === 'counting';
      clearProbeTimers(); probeMuted = false; resetAdState();
      if (tracks[sel]) bad.add(tracks[sel].id);
      setStatus("That video can't be embedded; trying the next one.");
      const next = tracks.findIndex((t) => !bad.has(t.id));
      renderList();
      if (next >= 0) {
        if (wasPending) pendingPlay = true;
        selectTrack(next);
      } else {
        stopAll(true);
        setStatus('No embeddable tracks found.');
      }
    }
  });

  // ---------- tempo & count-in ----------
  const isValidRate = (r) => typeof r === 'number' && Number.isFinite(r) && r > 0;
  const getPlaybackRate = () => (isValidRate(playerRate) ? playerRate : S.speed);
  const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

  function applyPlayerRate(rate, explicit = false) {
    if (!isValidRate(rate)) return;
    if (rateGuard) {
      // Only suppress brief initial/pre-change stale snapshots; explicit events or sustained reports win.
      if (explicit || rate !== rateGuard.rate || nowMs() >= rateGuard.until || rateGuard.drops <= 0) {
        rateGuard = null;
      } else {
        rateGuard.drops -= 1;
        return;
      }
    }
    const prevRate = getPlaybackRate();
    playerRate = rate;
    updateTempoHint();
    if (rate !== prevRate) {
      tapTimes = [];
      restartCountIfActive();
    }
  }

  function syncRequestedSpeed(prevPlayer) {
    if (!ready) {
      rateGuard = null;
      return;
    }
    const stale = prevPlayer !== null ? prevPlayer : (rateGuard ? rateGuard.rate : 1);
    rateGuard = S.speed !== stale
      ? { rate: stale, until: nowMs() + STALE_RATE_MS, drops: STALE_RATE_DROPS }
      : null;
    cmd('setPlaybackRate', [S.speed]);
  }

  function formatBpm(bpm) {
    const rounded = Math.round(bpm * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  }

  function updateTempoHint() {
    const el = $('tempo-hint');
    if (!el) return;
    const rate = getPlaybackRate();
    el.textContent = rate === 1 && S.speed === 1
      ? 'Original BPM · auto-scales with speed'
      : `Count-in: ${formatBpm(S.bpm * rate)} BPM at ${rate}× (keep original BPM)`;
  }

  function tapTempo() {
    const now = nowMs();
    const rate = getPlaybackRate();
    // Scale pause timeout below 1× so slow tracks remain tappable without triggering a reset.
    const resetMs = TAP_BASE_RESET_MS / Math.min(1, rate);
    if (tapTimes.length) {
      const dt = now - tapTimes[tapTimes.length - 1];
      if (dt <= 0) return;
      if (dt > resetMs) tapTimes = [];
    }
    tapTimes.push(now);
    if (tapTimes.length > TAP_MAX_SAMPLES) tapTimes.shift();
    if (tapTimes.length < 2) return;
    const avgMs = (tapTimes[tapTimes.length - 1] - tapTimes[0]) / (tapTimes.length - 1);
    if (!Number.isFinite(avgMs) || avgMs <= 0) return;
    // Recover original 1× track BPM from taps made at the current playback rate.
    const originalBpm = Math.round((60000 / avgMs) / rate);
    S.bpm = Math.min(BPM_MAX, Math.max(BPM_MIN, originalBpm));
    $('bpm').value = S.bpm;
    updateTempoHint();
    save();
  }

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
    playSeq++;
    pendingPlay = false;
    clearProbeTimers();
    unmuteProbe();
    if (count) { count.cancel(); count = null; }
    stopScroll();
    setAdStatus(false);
    if (state !== 'idle' && !skipPause) cmd('pauseVideo');
    state = 'idle';
    setUi();
  }

  function ensureAudioCtx() {
    if (!(S.beats > 0 && S.countInSound && S.countInVolume > 0)) return;
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume();
  }

  function restartCountIfActive() {
    if (state !== 'counting') return;
    const seq = ++playSeq;
    if (count) { count.cancel(); count = null; }
    runCountInAndPlay(seq, countFromEnd);
  }

  async function runCountInAndPlay(seq, fromEnd = false) {
    countFromEnd = fromEnd;
    state = 'counting'; setUi();
    ensureAudioCtx();
    if (S.beats > 0 && (!(await countIn(S.beats, S.bpm * getPlaybackRate())) || seq !== playSeq)) return;
    if (seq !== playSeq) return;
    if (!fromEnd || S.beats > 0) ytState = -1;
    cmd('playVideo');
    state = 'playing'; setUi();
    if (S.autoscroll) startScroll();
  }

  function finishProbe(seq) {
    if (seq !== playSeq || state !== 'probing' || isAdActive()) return;
    clearProbeTimers();
    hasStartedTrack = true;
    if (S.beats > 0) {
      cmd('pauseVideo');
      cmd('seekTo', [probeSeekTo, true]);
      unmuteProbe();
      runCountInAndPlay(seq, probeFromEnd);
    } else {
      unmuteProbe();
      state = 'playing'; setUi();
      if (S.autoscroll) startScroll();
    }
  }

  async function startPlay(fromEnd = false, forceFromZero = false) {
    ensureAudioCtx();
    if (sel < 0) {
      const i = tracks.findIndex((t) => !bad.has(t.id));
      if (i < 0) return setStatus('No tracks to play');
      pendingPlay = true; state = 'probing'; setUi();
      return selectTrack(i);
    }
    if (!ready) { pendingPlay = true; state = 'probing'; setUi(); return; }
    if (isAdActive()) {
      cmd('playVideo');
      enterAdHold(S.beats > 0, forceFromZero ? 0 : lastTrackTime);
      return;
    }
    if (!hasStartedTrack) {
      const seq = ++playSeq;
      clearProbeTimers();
      state = 'probing'; setUi();
      probeSeekTo = forceFromZero ? 0 : lastTrackTime;
      probeFromEnd = fromEnd;
      if (S.beats > 0) { probeMuted = true; cmd('mute'); }
      ytState = -1;
      cmd('playVideo');
      probeTimer = setTimeout(() => finishProbe(seq), PROBE_TIMEOUT_MS);
      return;
    }
    runCountInAndPlay(++playSeq, fromEnd);
  }

  const toggle = () => (state === 'idle' ? startPlay() : stopAll());

  function replay(fromEnd = false) {
    const ad = isAdActive();
    stopAll(fromEnd || S.beats === 0 || ad);
    if (sel < 0 && !tracks.some((t) => !bad.has(t.id))) return setStatus('No tracks to play');
    if (fromEnd || S.autoscroll) window.scrollTo(0, 0);
    if (ready && !ad) {
      lastTrackTime = 0;
      cmd('seekTo', [0, true]);
      if (S.beats > 0) cmd('pauseVideo');
      $('time').textContent = $('time').textContent.replace(/^\d+:\d+/, '0:00');
    }
    startPlay(fromEnd, true);
  }

  // ---------- events ----------
  $('play').onclick = toggle;
  $('replay').onclick = () => replay();
  $('search').onclick = search;
  $('q').onkeydown = (e) => { if (e.key === 'Enter') search(); };
  $('settings').onclick = () => chrome.runtime.sendMessage({ type: 'openOptions' });
  $('collapse').onclick = () => { S.collapsed = !S.collapsed; panel.classList.toggle('collapsed', S.collapsed); $('collapse').textContent = S.collapsed ? '+' : '–'; applyPosition(); save(); };
  $('vol').oninput = (e) => { S.volume = +e.target.value; cmd('setVolume', [S.volume]); save(); };
  $('speed').onchange = (e) => {
    const prevRate = getPlaybackRate();
    const prevPlayer = playerRate;
    S.speed = +e.target.value;
    playerRate = null;
    syncRequestedSpeed(prevPlayer);
    updateTempoHint();
    if (getPlaybackRate() !== prevRate) {
      tapTimes = [];
      restartCountIfActive();
    }
    save();
  };
  $('beats').onchange = (e) => { S.beats = +e.target.value; save(); };
  $('bpm').onchange = (e) => {
    tapTimes = [];
    S.bpm = Math.min(BPM_MAX, Math.max(BPM_MIN, +e.target.value || DEFAULTS.bpm));
    $('bpm').value = S.bpm;
    updateTempoHint();
    save();
  };
  $('tap').onclick = tapTempo;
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

  // drag & viewport sync
  $('head').addEventListener('pointerdown', (e) => {
    if (e.target.id === 'collapse' || e.target.id === 'settings' || e.target.tagName === 'BUTTON') return;
    const r = panel.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    $('head').setPointerCapture(e.pointerId);
  });
  $('head').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const vp = getViewport();
    if (vp.width > 0 && vp.height > 0) {
      panel.style.maxWidth = Math.floor(vp.width) + 'px';
      panel.style.maxHeight = Math.floor(vp.height) + 'px';
    }
    const { x, y } = clampPosition(e.clientX - drag.dx, e.clientY - drag.dy, vp);
    Object.assign(panel.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
    S.pos = { x, y };
    drag.moved = true;
  });
  const endDrag = () => {
    if (!drag) return;
    const { moved } = drag;
    drag = null;
    if (moved) save();
  };
  $('head').addEventListener('pointerup', endDrag);
  $('head').addEventListener('pointercancel', endDrag);

  const onViewportChange = () => { if (!drag) applyPosition(); };
  const onVisualViewportScroll = () => {
    if (drag) return;
    const vp = getViewport();
    if (viewportChanged(lastViewport, vp)) applyPosition();
  };
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('pageshow', onViewportChange);
  if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
    window.visualViewport.addEventListener('resize', onViewportChange);
    window.visualViewport.addEventListener('scroll', onVisualViewportScroll);
  }
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { if (!drag) applyPosition(); }).observe(panel);
  }

  // SPA navigation
  setInterval(() => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    stopAll();
    setScrollSpeed(S.scrollSpeed);
    setLoop(false);
    tracks = []; sel = -1; ready = false; ytState = -1; bad.clear();
    hasStartedTrack = false; lastTrackTime = 0; probeMuted = false;
    playerRate = null; rateGuard = null; tapTimes = [];
    clearProbeTimers(); resetAdState();
    updateTempoHint();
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
    updateTempoHint();
    $('auto').checked = S.autoscroll;
    panel.classList.toggle('collapsed', S.collapsed);
    $('collapse').textContent = S.collapsed ? '+' : '–';
    applyPosition();
  }

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.jamtab) return;
      const prev = S;
      const prevRate = getPlaybackRate();
      const prevPlayer = playerRate;
      S = normalizeSettings(changes.jamtab.newValue);
      if (S.bpm !== prev.bpm) tapTimes = [];
      if (S.speed !== prev.speed) {
        playerRate = null;
        tapTimes = [];
        syncRequestedSpeed(prevPlayer);
      }
      syncUiFromSettings();
      if (S.speed !== prev.speed && getPlaybackRate() !== prevRate) restartCountIfActive();
      if (ready && S.volume !== prev.volume) cmd('setVolume', [S.volume]);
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
})().catch((error) => console.error('JamTab failed to initialize', error));
