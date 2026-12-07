(() => {
  const { DEFAULTS, normalizeSettings, resolveTheme, formatSearchQuery } = globalThis.JamTabSettings;
  const PREVIEW_SONG = { artist: 'Oasis', song: 'Wonderwall' };
  const $ = (id) => document.getElementById(id);
  const darkMedia = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let S = { ...DEFAULTS };
  let savedTimer = 0;

  function applyTheme() {
    document.documentElement.dataset.theme = resolveTheme(S.theme, darkMedia ? darkMedia.matches : true);
  }

  function showSaved(msg = 'Saved') {
    const el = $('saved');
    el.textContent = msg;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { el.textContent = ''; }, 1500);
  }

  function render() {
    applyTheme();
    for (const r of document.querySelectorAll('input[name="theme"]')) {
      r.checked = r.value === S.theme;
    }
    const formulaEl = $('searchFormula');
    if (formulaEl.value !== S.searchFormula) formulaEl.value = S.searchFormula;
    const preview = formatSearchQuery(S.searchFormula, PREVIEW_SONG);
    $('searchPreview').textContent = preview ? `Preview: "${preview}"` : 'Preview: (empty)';
    $('autoSearch').checked = S.autoSearch;
    $('volume').value = S.volume;
    $('volumeVal').textContent = `${S.volume}%`;
    $('speed').value = String(S.speed);
    $('autoscroll').checked = S.autoscroll;
    $('scrollSpeed').value = S.scrollSpeed;
    $('scrollSpeedVal').textContent = String(S.scrollSpeed);
    $('beats').value = String(S.beats);
    $('bpm').value = S.bpm;
    $('countInSound').checked = S.countInSound;
    $('countInVolume').value = S.countInVolume;
    $('countInVolumeVal').textContent = `${S.countInVolume}%`;
    $('countInVolume').disabled = !S.countInSound;
    $('countInVolumeRow').classList.toggle('disabled', !S.countInSound);
    $('countInOverlay').checked = S.countInOverlay;
    $('shortcuts').checked = S.shortcuts;
    $('shortcutsList').classList.toggle('dimmed', !S.shortcuts);
  }

  function savePatch(patch, label = 'Saved') {
    S = normalizeSettings({ ...S, ...patch });
    chrome.storage.local.set({ jamtab: S });
    render();
    showSaved(label);
  }

  if (darkMedia && typeof darkMedia.addEventListener === 'function') {
    darkMedia.addEventListener('change', () => { if (S.theme === 'system') applyTheme(); });
  }

  for (const r of document.querySelectorAll('input[name="theme"]')) {
    r.addEventListener('change', () => { if (r.checked) savePatch({ theme: r.value }); });
  }
  let formulaTouched = false;
  const formulaEl = $('searchFormula');
  formulaEl.addEventListener('focus', () => { formulaTouched = true; });
  formulaEl.addEventListener('input', (e) => savePatch({ searchFormula: e.target.value }));
  for (const chip of document.querySelectorAll('[data-token]')) {
    chip.addEventListener('click', () => {
      const token = chip.dataset.token;
      const val = formulaEl.value;
      const hasPos = formulaTouched && typeof formulaEl.selectionStart === 'number';
      const start = hasPos ? formulaEl.selectionStart : val.length;
      const end = hasPos && typeof formulaEl.selectionEnd === 'number' ? formulaEl.selectionEnd : start;
      const before = val.slice(0, start);
      const after = val.slice(end);
      const prefix = before && !/\s$/.test(before) ? ' ' : '';
      const suffix = after && !/^\s/.test(after) ? ' ' : '';
      const next = before + prefix + token + suffix + after;
      const caret = before.length + prefix.length + token.length;
      formulaEl.value = next;
      formulaTouched = true;
      if (typeof formulaEl.focus === 'function') formulaEl.focus();
      if (typeof formulaEl.setSelectionRange === 'function') formulaEl.setSelectionRange(caret, caret);
      savePatch({ searchFormula: next });
    });
  }
  $('autoSearch').addEventListener('change', (e) => savePatch({ autoSearch: e.target.checked }));
  $('volume').addEventListener('input', (e) => savePatch({ volume: +e.target.value }));
  $('speed').addEventListener('change', (e) => savePatch({ speed: +e.target.value }));
  $('autoscroll').addEventListener('change', (e) => savePatch({ autoscroll: e.target.checked }));
  $('scrollSpeed').addEventListener('input', (e) => savePatch({ scrollSpeed: +e.target.value }));
  $('beats').addEventListener('change', (e) => savePatch({ beats: +e.target.value }));
  $('bpm').addEventListener('change', (e) => {
    const val = Number(e.target.value);
    const next = normalizeSettings({ ...S, bpm: Number.isFinite(val) && e.target.value !== '' ? val : DEFAULTS.bpm });
    savePatch({ bpm: next.bpm });
  });
  $('countInSound').addEventListener('change', (e) => savePatch({ countInSound: e.target.checked }));
  $('countInVolume').addEventListener('input', (e) => savePatch({ countInVolume: +e.target.value }));
  $('countInOverlay').addEventListener('change', (e) => savePatch({ countInOverlay: e.target.checked }));
  $('shortcuts').addEventListener('change', (e) => savePatch({ shortcuts: e.target.checked }));

  $('resetPos').addEventListener('click', () => {
    savePatch({ pos: null, collapsed: false }, 'Panel position reset');
  });

  $('resetAll').addEventListener('click', () => {
    if (!window.confirm('Reset all JamTab settings to defaults?')) return;
    S = { ...DEFAULTS };
    chrome.storage.local.set({ jamtab: S });
    render();
    showSaved('Settings reset');
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.jamtab) return;
      S = normalizeSettings(changes.jamtab.newValue);
      render();
    });
  }

  const ver = chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest().version : '';
  $('version').textContent = ver ? `v${ver}` : '';
  $('aboutVersion').textContent = ver ? `(v${ver})` : '';

  chrome.storage.local.get('jamtab', (r) => {
    S = normalizeSettings(r && r.jamtab);
    render();
  });
})();
