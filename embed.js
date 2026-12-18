(() => {
  if (window.parent === window) return;

  const UG_ORIGINS = new Set([
    'https://tabs.ultimate-guitar.com',
    'https://www.ultimate-guitar.com',
  ]);

  let targetOrigin = '';
  try {
    const raw = new URLSearchParams(location.search).get('origin') || document.referrer;
    if (raw) targetOrigin = new URL(raw).origin;
  } catch (e) { /* invalid origin */ }
  if (!UG_ORIGINS.has(targetOrigin)) return;

  const AD_OVERLAY_SEL = '.ytp-ad-player-overlay, .ytp-ad-player-overlay-layout, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button';
  const isVisible = (el) => !!el && !el.hidden && (!el.style || el.style.display !== 'none');

  function isAdShowing() {
    const player = document.querySelector('.html5-video-player') || document.getElementById('movie_player');
    if (player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))) {
      return true;
    }
    for (const el of document.querySelectorAll(AD_OVERLAY_SEL)) {
      if (isVisible(el)) return true;
    }
    return false;
  }

  let lastAd = null;
  function report(force = false) {
    const ad = isAdShowing();
    if (!force && ad === lastAd) return;
    lastAd = ad;
    window.parent.postMessage(JSON.stringify({ event: 'jamtabAdState', ad }), targetOrigin);
  }

  window.addEventListener('message', (e) => {
    if (e.origin !== targetOrigin || e.source !== window.parent) return;
    let m;
    try { m = JSON.parse(e.data); } catch (err) { return; }
    if (m && m.event === 'jamtabProbeAd') report(true);
  });

  if (typeof MutationObserver === 'function') {
    const target = document.body || document.documentElement;
    if (target) {
      new MutationObserver(() => report()).observe(target, {
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden'],
        childList: true,
        subtree: true,
      });
    }
  }

  report(true);
})();
