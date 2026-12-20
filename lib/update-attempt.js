// Remembers a silent-install attempt across the restart it causes.
//
// Why (2026-12-19, first fully automatic update beta.35 -> beta.36): one kid PC restarted 46
// times in 40 min, the other 8 times, every ~60 s, each start still on the old version with
// exitReason 'update'. Each cycle: the app quits for the installer -> the watchdog task
// (every minute) starts the OLD exe again -> it finds the cached download and quits to
// install again. Root cause of each failed install is not proven (watchdog racing the
// installer, or a UAC prompt nobody answered); this module fixes the loop either way:
//   1. hold: for HOLD_MS after an attempt, a watchdog launch exits at once (main.js), so the
//      installer gets the files to itself;
//   2. backoff: if the app comes back on the old version, the attempt failed -> log it and
//      stop automatic installs for a while (doubling, capped), instead of retrying every minute.
// The rest-screen "update" button (a person pressing it) is not blocked.
const fs = require('fs');
const path = require('path');

const FILE = 'update-attempt.json';
const HOLD_MS = 3 * 60 * 1000;
const BACKOFF_BASE_MS = 30 * 60 * 1000;
const BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;

class UpdateAttempt {
  constructor(userDataPath) {
    this.file = path.join(userDataPath, FILE);
    this.data = this.read();
  }

  read() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return d && typeof d === 'object' ? d : null;
    } catch (e) {
      return null;
    }
  }

  write() {
    try {
      if (this.data) fs.writeFileSync(this.file, JSON.stringify(this.data));
      else if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
    } catch (e) {
      console.error('update-attempt write failed:', e.message);
    }
  }

  // True right after an install started: a watchdog launch must not start the old app.
  holding(now = Date.now()) {
    const d = this.data;
    return !!(d && d.pending && now - d.at >= 0 && now - d.at < HOLD_MS);
  }

  // Called just before quitAndInstall.
  begin(fromVersion, toVersion, now = Date.now()) {
    const prev = this.data && this.data.to === toVersion ? this.data : null;
    this.data = {
      from: fromVersion, to: toVersion, at: now, pending: true,
      fails: prev ? prev.fails || 0 : 0,
      blockedUntil: 0,
    };
    this.write();
  }

  // Called once per start. Returns { result: 'none' | 'success' | 'failed', from, to, fails }.
  checkOnStart(currentVersion, now = Date.now()) {
    const d = this.data;
    if (!d || !d.pending) return { result: 'none' };
    if (currentVersion !== d.from) {
      const out = { result: 'success', from: d.from, to: d.to, fails: d.fails || 0 };
      this.data = null;
      this.write();
      return out;
    }
    d.pending = false;
    d.fails = (d.fails || 0) + 1;
    d.blockedUntil = now + Math.min(BACKOFF_BASE_MS * 2 ** (d.fails - 1), BACKOFF_MAX_MS);
    this.write();
    return { result: 'failed', from: d.from, to: d.to, fails: d.fails, blockedUntil: d.blockedUntil };
  }

  // Automatic installs wait until the backoff is over.
  autoInstallAllowed(now = Date.now()) {
    const d = this.data;
    return !(d && !d.pending && d.blockedUntil && now < d.blockedUntil);
  }
}

module.exports = { UpdateAttempt, HOLD_MS, BACKOFF_BASE_MS, BACKOFF_MAX_MS };
