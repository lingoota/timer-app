// Pure accounting, no chrome.* calls, so it can be unit-tested in Node.
//
// Every playing tab pings about every TICK_MS. Several tabs may play at once; the parent's
// rule is wall-clock time with any YT/IG video playing, so each bucket counts the UNION of
// time, not the sum per tab: a ping adds the time since that bucket's previous ping (capped),
// and a ping after a long silence starts a new stretch worth one tick.
export const TICK_MS = 5000;
export const MAX_GAP_MS = 8000;   // pings closer than this belong to one continuous stretch
export const BUCKETS = ['total', 'yt', 'ig', 'short'];

export function dateKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function emptyDay(date) {
  return { date, ms: { total: 0, yt: 0, ig: 0, short: 0 }, lastAt: {} };
}

export function bucketsFor(tick) {
  const b = ['total', tick.site];
  if (tick.short) b.push('short');
  return b;
}

// Returns the same day object, mutated. Non-playing ticks change nothing.
export function applyTick(day, tick, now) {
  if (!tick.playing) return day;
  for (const b of bucketsFor(tick)) {
    const last = day.lastAt[b] || 0;
    const gap = now - last;
    const add = gap >= MAX_GAP_MS || gap < 0 ? TICK_MS : gap;
    day.ms[b] += add;
    day.lastAt[b] = now;
  }
  return day;
}
