// Phase 1 (measure only): collects ticks from content.js into per-day totals and keeps a
// short change log so the numbers can be checked against what was really watched.
// No blocking, no Firebase yet.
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

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'tick' || !sender.tab) return;
  const now = Date.now();
  chain = chain.then(() => handleTick(msg, sender.tab.id, now)).catch(e => console.error('tick failed', e));
});
