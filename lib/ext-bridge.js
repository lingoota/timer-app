// Local bridge for the browser extension (browser-extension/).
// The extension POSTs its YT / IG watching totals here every minute; the timer app then
// uploads them to Firebase with its existing pipeline, so the parent can check them
// without visiting the kid's PC (parent chose this route 2026-12-17).
//
// Listens on 127.0.0.1 only. Anything on this PC could post fake numbers; acceptable,
// the values are only compared against the timer app's own records.
// Only summary numbers are accepted (seconds per bucket), never URLs or titles.

const http = require('http');

const PORT = 47821;
const MAX_BODY = 16 * 1024;
const BROWSERS = ['chrome', 'edge'];
const BUCKETS = ['total', 'yt', 'ig', 'short'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function str(v, max = 20) {
  return typeof v === 'string' ? v.slice(0, max) : null;
}

// Returns a clean report or null.
function sanitize(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!BROWSERS.includes(raw.browser)) return null;
  const days = {};
  const keys = Object.keys(raw.days || {}).filter(k => DATE_RE.test(k)).sort().slice(-2);
  for (const k of keys) {
    const d = raw.days[k] || {};
    const out = {};
    for (const b of BUCKETS) {
      const n = Number(d[b]);
      out[b] = Number.isFinite(n) ? Math.max(0, Math.min(86400, Math.round(n))) : 0;
    }
    days[k] = out;
  }
  return {
    browser: raw.browser,
    extVersion: str(raw.extVersion),
    diskVersion: str(raw.diskVersion),
    days,
  };
}

class ExtBridge {
  constructor({ onReport, appVersion }) {
    this.onReport = onReport;
    this.appVersion = appVersion || (() => null);
    this.server = null;
    this.lastReportAt = {}; // browser -> ms, for later cross-checks
  }

  start() {
    if (this.server) return;
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.server.on('error', (e) => console.error('ext bridge error:', e.message));
    this.server.listen(PORT, '127.0.0.1', () => console.log(`ext bridge on 127.0.0.1:${PORT}`));
  }

  stop() {
    if (this.server) this.server.close();
    this.server = null;
  }

  handle(req, res) {
    const origin = req.headers.origin || '';
    // Browser pages must not be able to post; extensions send a chrome-extension:// origin.
    if (origin && !origin.startsWith('chrome-extension://')) {
      res.writeHead(403); res.end(); return;
    }
    if (req.method === 'GET' && req.url === '/ext/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ app: 'timer', version: this.appVersion() }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/ext/report') {
      res.writeHead(404); res.end(); return;
    }
    let body = '';
    let tooBig = false;
    req.on('data', (c) => {
      body += c;
      if (body.length > MAX_BODY) { tooBig = true; req.destroy(); }
    });
    req.on('end', () => {
      if (tooBig) return;
      let report = null;
      try { report = sanitize(JSON.parse(body)); } catch (e) { report = null; }
      if (!report) { res.writeHead(400); res.end(); return; }
      this.lastReportAt[report.browser] = Date.now();
      try { this.onReport(report); } catch (e) { console.error('ext report handler failed:', e.message); }
      res.writeHead(204); res.end();
    });
  }
}

module.exports = { ExtBridge, sanitize, PORT };
