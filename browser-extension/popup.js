import { dateKey, emptyDay } from './tally.js';

// Parent's quota (2026-12-07): YT+IG 60 min/day, of which Shorts+Reels at most 30 min.
// Shown for reference only in phase 1; nothing is blocked yet.
const ROWS = [
  ['total', 'YT＋IG 合計', 60],
  ['short', '　其中短影音', 30],
  ['yt', 'YouTube', null],
  ['ig', 'Instagram', null],
];

function fmt(ms) {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, '0')} 秒`;
}
function hhmmss(t) {
  return new Date(t).toLocaleTimeString('zh-TW', { hour12: false });
}

async function render() {
  const { days = {}, log = [], bridge = {} } = await chrome.storage.local.get(['days', 'log', 'bridge']);
  // Link to the timer app: OK when a report got through in the last 3 minutes.
  const linked = bridge.lastOkAt && Date.now() - bridge.lastOkAt < 3 * 60 * 1000;
  document.getElementById('bridge').textContent = linked
    ? `✅ 已連上計時程式（v${chrome.runtime.getManifest().version}）`
    : `⚠️ 還沒連上計時程式${bridge.lastTryAt ? '（計時程式有開嗎？）' : '（約 1 分鐘內會試）'}`;
  const day = days[dateKey(Date.now())] || emptyDay(dateKey(Date.now()));
  document.getElementById('totals').innerHTML = ROWS.map(([k, label, limit]) =>
    `<tr><td>${label}</td><td class="num">${fmt(day.ms[k])}</td><td class="num">${limit ? `/ ${limit} 分` : ''}</td></tr>`
  ).join('');
  document.getElementById('log').innerHTML = log.slice().reverse().slice(0, 80).map(e =>
    `${hhmmss(e.t)} ${e.site} ${e.playing ? '▶' : '⏸'}${e.short ? ' 短' : ''}${e.muted ? ' 靜音' : ''}${e.inFeed ? ' 動態內' : ''}${e.visible ? '' : ' 背景'} ${e.path}`
  ).map(s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')).join('<br>');
}

document.getElementById('copy').addEventListener('click', async () => {
  const data = await chrome.storage.local.get(['days', 'log']);
  await navigator.clipboard.writeText(JSON.stringify(data));
  document.getElementById('copied').textContent = '已複製';
});

render();
setInterval(render, 2000);
