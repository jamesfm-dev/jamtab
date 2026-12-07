(() => {
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];
  const BEATS = [0, 2, 4, 8];
  const THEMES = ['system', 'dark', 'light'];
  const DEFAULTS = {
    theme: 'system',
    searchFormula: '{artist} {song} guitar backing track',
    autoSearch: true,
    volume: 80,
    speed: 1,
    autoscroll: true,
    scrollSpeed: 2,
    beats: 4,
    bpm: 100,
    countInSound: true,
    countInVolume: 40,
    countInOverlay: true,
    shortcuts: true,
    pos: null,
    collapsed: false,
  };

  function clampInt(val, min, max, fallback) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    return Math.min(max, Math.max(min, Math.round(val)));
  }

  function normalizeSettings(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = { ...DEFAULTS };
    out.theme = THEMES.includes(r.theme) ? r.theme : DEFAULTS.theme;
    out.searchFormula = typeof r.searchFormula === 'string'
      ? r.searchFormula
      : (typeof r.searchSuffix === 'string'
        ? `{artist} {song} ${r.searchSuffix}`.replace(/\s+/g, ' ').trim()
        : DEFAULTS.searchFormula);
    for (const k of ['autoSearch', 'autoscroll', 'countInSound', 'countInOverlay', 'shortcuts', 'collapsed']) {
      out[k] = typeof r[k] === 'boolean' ? r[k] : DEFAULTS[k];
    }
    out.volume = clampInt(r.volume, 0, 100, DEFAULTS.volume);
    out.speed = typeof r.speed === 'number' && SPEEDS.includes(r.speed) ? r.speed : DEFAULTS.speed;
    out.scrollSpeed = clampInt(r.scrollSpeed, 1, 10, DEFAULTS.scrollSpeed);
    out.beats = typeof r.beats === 'number' && BEATS.includes(r.beats) ? r.beats : DEFAULTS.beats;
    out.bpm = clampInt(r.bpm, 40, 240, DEFAULTS.bpm);
    out.countInVolume = clampInt(r.countInVolume, 0, 100, DEFAULTS.countInVolume);
    out.pos = r.pos && typeof r.pos === 'object' && typeof r.pos.x === 'number' && Number.isFinite(r.pos.x) && typeof r.pos.y === 'number' && Number.isFinite(r.pos.y)
      ? { x: r.pos.x, y: r.pos.y }
      : null;
    return out;
  }

  function resolveTheme(theme, prefersDark) {
    if (theme === 'light' || theme === 'dark') return theme;
    return prefersDark ? 'dark' : 'light';
  }

  function formatSearchQuery(formula, vars = {}) {
    const tpl = typeof formula === 'string' ? formula : DEFAULTS.searchFormula;
    const map = { artist: String(vars.artist || ''), song: String(vars.song || '') };
    return tpl
      .replace(/\{(artist|song)\}/gi, (_, k) => map[k.toLowerCase()])
      .replace(/\s+/g, ' ')
      .trim();
  }

  globalThis.JamTabSettings = { DEFAULTS, SPEEDS, BEATS, THEMES, normalizeSettings, resolveTheme, formatSearchQuery };
})();
