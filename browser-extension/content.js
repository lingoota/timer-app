// Runs in every YouTube / Instagram tab (foreground or background) and reports every
// TICK_MS whether a video is really playing here. Rule set by the parent (2026-12-07):
// only time with a playing video counts; sitting on the page without playback does not.
// "Really playing" = not paused/ended, has data, and currentTime advanced since the last
// tick (a stalled or buffering video does not count).
(() => {
  const TICK_MS = 5000;
  const SITE = location.hostname.includes('instagram.com') ? 'ig' : 'yt';
  const lastTime = new WeakMap();

  // Short-form video by URL: youtube.com/shorts/<id>, instagram.com/reel/<id> or /reels/.
  // Open question for phase 1: reels autoplaying inside the IG home feed and the Shorts
  // shelf on the YT home page keep a non-short URL; `inFeed` is logged to measure that.
  function isShortPath(path) {
    return SITE === 'yt' ? path.startsWith('/shorts/') : /^\/reels?\//.test(path);
  }

  function playingVideo() {
    let found = null;
    for (const v of document.querySelectorAll('video')) {
      const prev = lastTime.get(v);
      const now = v.currentTime;
      lastTime.set(v, now);
      // First sample of a video has no baseline; trust it if it is already past 0, otherwise
      // every stretch would lose its first tick (measured: ~10 s short per 40 s on YouTube).
      const advanced = prev === undefined ? now > 0.5 : now - prev > 0.5;
      if (!v.paused && !v.ended && v.readyState >= 2 && advanced && !found) found = v;
    }
    return found;
  }

  function tick() {
    const v = playingVideo();
    const path = location.pathname;
    const msg = {
      type: 'tick',
      site: SITE,
      playing: !!v,
      short: isShortPath(path),
      muted: v ? (v.muted || v.volume === 0) : null,
      inFeed: v ? !!v.closest('article') : null,
      path,
      visible: document.visibilityState === 'visible',
    };
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch (e) {
      // Extension reloaded / removed: this orphaned script can no longer report.
      clearInterval(timer);
    }
  }

  const timer = setInterval(tick, TICK_MS);
})();
