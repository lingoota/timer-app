// Measure only: collects ticks from content.js into per-day totals and keeps a short
// change log so the numbers can be checked against what was really watched.
// Every minute the totals (seconds per bucket, no URLs / titles) go to the timer app on
// 127.0.0.1 (lib/ext-bridge.js), which uploads them to Firebase.
//
// Updates: this folder is shipped and replaced by the timer app's auto-update. New code
// runs after Chrome restarts. chrome.runtime.reload() was tried (2026-12-17) and left a
// command-line-loaded extension unloaded in Chromium, so it is NOT used: a silently dead
// extension is worse than a late one. Both versions are reported so a lag is visible.
import { applyTick, dateKey, emptyDay } from './tally.js';

const KEEP_DAYS = 14;
const LOG_MAX = 300;

// The service worker handles messages concurrently; storage is read-modify-write, so
// serialise every update through one chain.
let chain = Promise.resolve();

function logKey(tick) {
  return [tick.playing, tick.short, tick.muted, tick.inFeed, tick.path, tick.visible].join('|');
}

async function handleTick(tick, tabId, now) {
  const today = dateKey(now);
  const { days = {}, log = [] } = await chrome.storage.local.get(['days', 'log']);
  const { tabState = {} } = await chrome.storage.session.get('tabState');

  const day = days[today] || emptyDay(today);
  applyTick(day, tick, now);
  days[today] = day;
  for (const k of Object.keys(days).sort().slice(0, -KEEP_DAYS)) delete days[k];

  // Log only changes per tab, to keep the log readable.
  const key = logKey(tick);
  if (tabState[tabId] !== key) {
    tabState[tabId] = key;
    log.push({ t: now, tab: tabId, site: tick.site, playing: tick.playing, short: tick.short,
      muted: tick.muted, inFeed: tick.inFeed, path: tick.path, visible: tick.visible });
    if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
  }
  await chrome.storage.local.set({ days, log });
  await chrome.storage.session.set({ tabState });
}

// ---------- report to the timer app ----------
const BRIDGE_URL = 'http://127.0.0.1:47821/ext/report';
const BROWSER = /Edg\//.test(navigator.userAgent) ? 'edge' : 'chrome';

async function diskVersion() {
  try {
    const r = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    return (await r.json()).version;
  } catch (e) {
    return null;
  }
}

async function report() {
  const { days = {} } = await chrome.storage.local.get('days');
  const out = {};
  for (const k of Object.keys(days).sort().slice(-2)) {
    const ms = days[k].ms;
    out[k] = { total: ms.total / 1000, yt: ms.yt / 1000, ig: ms.ig / 1000, short: ms.short / 1000 };
  }
  const body = JSON.stringify({
    browser: BROWSER,
    extVersion: chrome.runtime.getManifest().version,
    diskVersion: await diskVersion(),
    days: out,
  });
  let ok = false;
  try {
    const r = await fetch(BRIDGE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    ok = r.ok;
  } catch (e) {
    ok = false;
  }
  const { bridge = {} } = await chrome.storage.local.get('bridge');
  bridge.lastTryAt = Date.now();
  if (ok) bridge.lastOkAt = bridge.lastTryAt;
  await chrome.storage.local.set({ bridge });
}

// Create once: re-creating on every worker wake-up would keep pushing the first fire back.
chrome.alarms.get('report').then((a) => {
  if (!a) chrome.alarms.create('report', { periodInMinutes: 1, delayInMinutes: 0.1 });
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== 'report') return;
  chain = chain.then(report).catch(e => console.error('report failed', e));
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'tick' || !sender.tab) return;
  const now = Date.now();
  chain = chain.then(() => handleTick(msg, sender.tab.id, now)).catch(e => console.error('tick failed', e));
});
