function parseResults(html) {
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) throw new Error('Could not read YouTube results');
  const data = JSON.parse(m[1]);
  const out = [];
  const seen = new Set();
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (o.videoRenderer) {
      const v = o.videoRenderer;
      const id = v.videoId;
      const duration = v.lengthText && v.lengthText.simpleText;
      if (duration && /^[\w-]{11}$/.test(id) && !seen.has(id)) {
        seen.add(id);
        out.push({
          id,
          title: (v.title && v.title.runs && v.title.runs[0] && v.title.runs[0].text) || id,
          duration,
          channel: (v.ownerText && v.ownerText.runs && v.ownerText.runs[0] && v.ownerText.runs[0].text) || '',
        });
      }
      return;
    }
    for (const k in o) walk(o[k]);
  })(data);
  return out.slice(0, 12);
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'openOptions') {
      chrome.runtime.openOptionsPage();
      return;
    }
    if (msg.type !== 'search' && msg.type !== 'getPanel') return;
    (async () => {
      try {
        // Read the packaged template here so it stays private to the extension.
        if (msg.type === 'getPanel') {
          const res = await fetch(chrome.runtime.getURL('panel.html'));
          if (!res.ok) throw new Error('panel.html returned ' + res.status);
          sendResponse({ ok: true, html: await res.text() });
          return;
        }
        const res = await fetch('https://www.youtube.com/results?search_query=' + encodeURIComponent(msg.query));
        if (!res.ok) throw new Error('YouTube returned ' + res.status);
        sendResponse({ ok: true, results: parseResults(await res.text()) });
      } catch (e) {
        sendResponse({ ok: false, error: String(e.message) });
      }
    })();
    return true;
  });
}

if (typeof chrome !== 'undefined' && chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener(() => {
    chrome.runtime.openOptionsPage();
  });
}
