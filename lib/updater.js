// Auto-update wrapper around electron-updater.
// Why a module: the rest overlay (lib/rest-window.js) covers the main window, so the
// parent could not update right after a kid's session ended. The overlay now gets the
// same status and can trigger "download then install" in one press.
// Installing during rest is safe: restEndAt is persisted by the usage guard and the rest
// screen comes back on the next start, so the kid gains nothing by pressing it.
//
// Mandatory updates (parent asked 2026-12-15): a new version downloads in the background
// as soon as it is found and installs silently at the first moment nobody loses anything:
//   - the rest screen is up (kid is resting anyway), or
//   - within AUTO_INSTALL_STARTUP_MS of app start, or
//   - the PC has had no input for AUTO_INSTALL_IDLE_SEC,
// and in every case only when the guard says no round / class / wrap-up is in progress.
// Each start record carries the version, so a PC that never updates shows up in the log.

const CHECK_EVERY_MS = 60 * 60 * 1000;   // periodic check while the app keeps running for days
const CHECK_THROTTLE_MS = 30 * 60 * 1000; // opportunistic checks (rest screen shown) at most this often
const AUTO_INSTALL_POLL_MS = 60 * 1000;
const AUTO_INSTALL_STARTUP_MS = 10 * 60 * 1000;
const AUTO_INSTALL_IDLE_SEC = 10 * 60;

class UpdateManager {
  // getInstallContext() -> { safe, resting, idleSec }: see the header comment.
  // canAutoInstall(now) -> false while a failed attempt is backing off (lib/update-attempt.js).
  // onInstallStart(version) runs right before the app quits for the installer.
  constructor({ getMainWindow, onStatus, beforeInstall, getInstallContext, canAutoInstall, onInstallStart }) {
    this.getInstallContext = getInstallContext || null;
    this.canAutoInstall = canAutoInstall || (() => true);
    this.onInstallStart = onInstallStart || (() => {});
    this.startedAt = Date.now();
    this.getMainWindow = getMainWindow;
    this.onStatus = onStatus || (() => {});
    this.beforeInstall = beforeInstall || (() => {});
    this.updater = null;
    this.lastCheckAt = 0;
    this.installWhenReady = false;
    // state: idle | checking | available | downloading | downloaded | error
    this.status = { state: 'idle', version: null, percent: 0 };
    this.timer = null;
  }

  init() {
    const { autoUpdater } = require('electron-updater');
    this.updater = autoUpdater;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => {
      console.log('checking for update...');
    });
    autoUpdater.on('update-available', (info) => {
      console.log('update available:', info.version);
      if (this.status.state !== 'downloading' && this.status.state !== 'downloaded') {
        this.setStatus({ state: 'available', version: info.version, percent: 0 });
      }
      this.toMain('update-available', info);
      this.download();
    });
    autoUpdater.on('update-not-available', (info) => {
      console.log('already latest:', info.version);
      if (this.status.state === 'checking') this.setStatus({ state: 'idle', version: null, percent: 0 });
    });
    autoUpdater.on('error', (err) => {
      console.error('auto update error:', err);
      // A failed background check should not leave a scary button on the rest screen.
      const wasActive = this.status.state === 'downloading' || this.installWhenReady;
      this.installWhenReady = false;
      this.setStatus(wasActive
        ? { state: 'error', version: this.status.version, percent: 0 }
        : { state: this.status.version ? 'available' : 'idle', version: this.status.version, percent: 0 });
    });
    autoUpdater.on('download-progress', (p) => {
      this.setStatus({ state: 'downloading', version: this.status.version, percent: Math.round(p.percent) });
      this.toMain('download-progress', p);
    });
    autoUpdater.on('update-downloaded', (info) => {
      console.log('update downloaded:', info.version);
      this.setStatus({ state: 'downloaded', version: info.version, percent: 100 });
      this.toMain('update-downloaded', info);
      if (this.installWhenReady) this.install();
      else this.tryAutoInstall();
    });

    this.timer = setInterval(() => this.check(), CHECK_EVERY_MS);
    this.autoTimer = setInterval(() => this.tryAutoInstall(), AUTO_INSTALL_POLL_MS);
    return this;
  }

  toMain(channel, payload) {
    const w = this.getMainWindow();
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }

  setStatus(s) {
    this.status = s;
    // installing tells the rest screen whether "downloaded" means "restarting now".
    this.onStatus({ ...s, installing: this.installWhenReady });
  }

  // throttleMs > 0 skips the check when one ran recently (used by the rest screen hook).
  check(throttleMs = 0) {
    if (!this.updater) return;
    const st = this.status.state;
    if (st === 'downloading' || st === 'downloaded') return;
    const now = Date.now();
    if (throttleMs && now - this.lastCheckAt < throttleMs) return;
    this.lastCheckAt = now;
    this.updater.checkForUpdates().catch((e) => console.error('check failed:', e.message));
  }

  checkThrottled() {
    this.check(CHECK_THROTTLE_MS);
  }

  download() {
    if (!this.updater) return;
    if (this.status.state === 'downloading' || this.status.state === 'downloaded') return;
    this.setStatus({ state: 'downloading', version: this.status.version, percent: 0 });
    this.updater.downloadUpdate().catch((e) => console.error('download failed:', e.message));
  }

  // One-press path for the rest screen: download if needed, then install.
  downloadAndInstall() {
    if (this.status.state === 'downloaded') return this.install();
    this.installWhenReady = true;
    if (this.status.state === 'error') this.status.state = 'available';
    this.download();
  }

  // Returns the reason it installed, or null. Called on a timer, when a download
  // finishes, and by main when the rest screen appears.
  tryAutoInstall(now = Date.now()) {
    if (this.status.state !== 'downloaded' || !this.getInstallContext) return null;
    if (!this.canAutoInstall(now)) return null;
    let ctx;
    try { ctx = this.getInstallContext() || {}; } catch (e) { return null; }
    if (!ctx.safe) return null;
    let why = null;
    if (ctx.resting) why = 'rest';
    else if (now - this.startedAt < AUTO_INSTALL_STARTUP_MS) why = 'startup';
    else if ((ctx.idleSec || 0) >= AUTO_INSTALL_IDLE_SEC) why = 'idle';
    if (!why) return null;
    console.log('auto install:', why);
    this.install();
    return why;
  }

  install() {
    if (!this.updater) return;
    this.installWhenReady = true;
    this.onStatus({ ...this.status, installing: true });
    this.beforeInstall();
    try { this.onInstallStart(this.status.version); } catch (e) { console.error('onInstallStart failed:', e.message); }
    // isSilent=true: no installer wizard, so there is no Cancel for a kid to press.
    // isForceRunAfter=true: reopen the app after install so the rest screen comes back
    // without waiting for the watchdog task.
    this.updater.quitAndInstall(true, true);
  }
}

module.exports = { UpdateManager };
