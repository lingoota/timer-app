// Dictionary window (2026-12-23, parent's spec in TODO "查英文單字的路徑").
// A window of our own instead of the kid's browser, so "dictionary mode" can only be a
// dictionary: no address bar, no menu (so no devtools / reload accelerators), and the
// page can only navigate inside ALLOWED_HOSTS.
//
// Layout: a local toolbar page (site buttons, time left, end button) on top, the site in a
// BrowserView below it. Only the BrowserView's MAIN frame is restricted. Sub-frames are
// left alone on purpose: the Cambridge site runs a Cloudflare check inside an iframe and
// ads live in iframes too; blocking sub-frames breaks the first, and the parent said ads
// showing is fine. An ad that opens a window is denied; one that navigates the top frame
// is blocked by will-navigate / will-redirect.
//
// Google Translate's "translate a website" mode proxies ANY site under *.translate.goog;
// that host is deliberately not allowed, otherwise Translate is a door to everything.
const path = require('path');
const { BrowserWindow, BrowserView, session } = require('electron');

const SITES = {
  oxford: 'https://www.oxfordlearnersdictionaries.com/',
  cambridge: 'https://dictionary.cambridge.org/',
  google: 'https://translate.google.com/?sl=en&tl=zh-TW',
};
// Exact hostnames (compared on the parsed URL, never substring-matched).
const ALLOWED_HOSTS = new Set([
  'www.oxfordlearnersdictionaries.com', 'oxfordlearnersdictionaries.com',
  'dictionary.cambridge.org',
  'translate.google.com',
]);
const TOOLBAR_H = 52;
const PARTITION = 'persist:dict';

function allowedUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ALLOWED_HOSTS.has(u.hostname);
  } catch (e) {
    return false;
  }
}

class DictWindow {
  constructor({ onClosedByUser }) {
    this.onClosedByUser = onClosedByUser;
    this.win = null;
    this.view = null;
    this.closingByCode = false;
    this.sessionReady = false;
  }

  prepareSession() {
    if (this.sessionReady) return;
    this.sessionReady = true;
    const ses = session.fromPartition(PARTITION);
    ses.setPermissionRequestHandler((wc, perm, cb) => cb(false)); // no mic / camera / notifications
    ses.on('will-download', (e) => e.preventDefault());
  }

  isOpen() {
    return !!(this.win && !this.win.isDestroyed());
  }
  isFocused() {
    return this.isOpen() && this.win.isFocused() && !this.win.isMinimized();
  }

  open(site = 'oxford') {
    if (this.isOpen()) {
      this.win.show();
      this.win.focus();
      return;
    }
    this.prepareSession();
    this.closingByCode = false;
    this.win = new BrowserWindow({
      width: 1100, height: 820, title: '📖 查單字', autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, '..', 'src', 'preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    this.win.setMenu(null);
    // Opened from the rest overlay (which just hid): make sure it really takes the foreground,
    // otherwise the "away > DICT_AWAY_SEC" rule would end the lookup by itself.
    this.win.once('ready-to-show', () => { this.win.show(); this.win.focus(); });
    this.win.webContents.once('did-finish-load', () => { if (this.isOpen()) this.win.focus(); });
    this.win.loadFile(path.join(__dirname, '..', 'src', 'dict-window.html'));

    this.view = new BrowserView({
      webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    this.win.setBrowserView(this.view);
    const fit = () => {
      if (!this.isOpen()) return;
      const [w, h] = this.win.getContentSize();
      this.view.setBounds({ x: 0, y: TOOLBAR_H, width: w, height: Math.max(0, h - TOOLBAR_H) });
    };
    fit();
    this.win.on('resize', fit);

    const wc = this.view.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      // Same-site "open in new tab" links: follow them in place; everything else is denied.
      if (allowedUrl(url)) wc.loadURL(url);
      return { action: 'deny' };
    });
    const guardNav = (e, url) => { if (!allowedUrl(url)) e.preventDefault(); };
    wc.on('will-navigate', guardNav);
    wc.on('will-redirect', (e, url, isInPlace, isMainFrame) => { if (isMainFrame !== false) guardNav(e, url); });
    wc.loadURL(SITES[site] || SITES.oxford);

    this.win.on('closed', () => {
      this.win = null;
      this.view = null;
      if (!this.closingByCode && this.onClosedByUser) this.onClosedByUser();
    });
  }

  go(site) {
    if (this.view && SITES[site]) this.view.webContents.loadURL(SITES[site]);
  }

  close() {
    if (!this.isOpen()) return;
    this.closingByCode = true;
    this.win.close();
  }

  sendState(snap) {
    if (this.isOpen()) this.win.webContents.send('dict-state', snap);
  }
}

module.exports = { DictWindow, allowedUrl, ALLOWED_HOSTS, SITES };
