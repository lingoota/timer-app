// Parent maintenance mode: password dialog, password storage sync, tray entries.
// The guard side (what maintenance switches off) is UsageGuard.startMaintenance().
//
// Entry points: the small 🔧 on the rest overlay (rest-action 'parent') and the tray menu.
// The dialog is its own window above the rest overlay; the overlay stops stealing focus
// while it is open (RestWindows.suspendFocus).
const { BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { ParentLock, MIN_LEN } = require('./parent-lock');

class Maintenance {
  // opts: { appRoot, userDataPath, getGuard, restWindows, sendToMain, onChange }
  constructor(opts) {
    this.opts = opts;
    this.lock = new ParentLock(opts.userDataPath);
    this.win = null;
    this.mode = 'unlock'; // 'unlock' | 'set'
  }

  guard() {
    return this.opts.getGuard();
  }

  active() {
    const g = this.guard();
    return !!(g && g.state.maint);
  }

  init() {
    ipcMain.handle('parent-dialog-info', () => ({
      mode: this.mode,
      hasPassword: this.lock.hasPassword(),
      lockedSec: this.lock.lockedSec(),
      isChild: !!(this.guard() && this.guard().isChild()),
      minLen: MIN_LEN,
    }));
    ipcMain.handle('parent-unlock', (e, password) => {
      const g = this.guard();
      const res = this.lock.verify(password);
      if (!res.ok) {
        if (res.reason === 'wrong' || res.justLocked) this.logFail(res);
        return res;
      }
      if (!g || !g.isChild()) return { ok: false, reason: 'not-child' };
      g.startMaintenance();
      this.close();
      this.opts.onChange();
      return { ok: true };
    });
    ipcMain.handle('parent-set-password', (e, { oldPassword, newPassword } = {}) => {
      const res = this.lock.setPassword(newPassword, oldPassword);
      if (!res.ok) {
        if (res.reason === 'wrong' || res.justLocked) this.logFail(res);
        return res;
      }
      this.uploadPending();
      this.opts.onChange(); // tray label: 設定 -> 變更
      const g = this.guard();
      if (g && g.isChild()) {
        const now = Date.now();
        g.pushRecord({ kind: 'event', type: '家長密碼已設定', startAt: now, endAt: now, duration: 0, counted: false, flags: ['parent-password'] });
      }
      return { ok: true };
    });
    ipcMain.on('parent-dialog-close', () => this.close());
    // Renderer read the shared record from Firebase / finished uploading ours.
    ipcMain.on('parent-lock-remote', (e, record) => this.lock.applyRemote(record));
    ipcMain.on('parent-lock-uploaded', (e, updatedAt) => this.lock.markUploaded(updatedAt));
    // Renderer (re)loaded or retry tick: push a record Firebase has not got yet.
    ipcMain.on('guard-ready', () => this.uploadPending());
  }

  uploadPending() {
    const rec = this.lock.pendingRecord();
    if (rec) this.opts.sendToMain('parent-lock-upload', rec);
  }

  logFail(res) {
    const g = this.guard();
    if (!g || !g.isChild()) return;
    const now = Date.now();
    g.pushRecord({
      kind: 'event', type: res.reason === 'locked' ? '家長密碼錯太多次（鎖 5 分鐘）' : '家長密碼輸入錯誤',
      startAt: now, endAt: now, duration: 0, counted: false, flags: ['parent-password-fail'],
    });
  }

  // mode: 'unlock' (start maintenance) | 'set' (set / change the password)
  open(mode) {
    this.mode = mode;
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('parent-dialog-mode', mode);
      this.win.show();
      this.win.focus();
      return;
    }
    this.opts.restWindows.suspendFocus(true);
    const win = new BrowserWindow({
      width: 420, height: 400,
      frame: false, resizable: false, minimizable: false, maximizable: false,
      skipTaskbar: true, alwaysOnTop: true, show: false, backgroundColor: '#1b2430',
      webPreferences: {
        preload: path.join(this.opts.appRoot, 'src', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.removeMenu();
    win.setAlwaysOnTop(true, 'screen-saver', 1); // one level above the rest overlay
    win.loadFile(path.join(this.opts.appRoot, 'src', 'parent-dialog.html'));
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      win.center();
      win.show();
      win.moveTop();
      win.focus();
    });
    win.on('closed', () => {
      if (this.win === win) this.win = null;
      this.opts.restWindows.suspendFocus(false);
    });
    this.win = win;
  }

  close() {
    if (this.win && !this.win.isDestroyed()) this.win.close();
  }

  end() {
    const g = this.guard();
    if (g && g.endMaintenance('manual')) this.opts.onChange();
  }

  trayItems() {
    const g = this.guard();
    const items = [];
    if (this.active()) {
      const d = new Date(g.state.maint.endAt);
      const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      items.push({ label: `🔧 結束家長維修（${t} 會自動結束）`, click: () => this.end() });
    } else if (g && g.isChild()) {
      items.push({ label: '🔧 家長維修模式…', click: () => this.open('unlock') });
    }
    items.push({ label: this.lock.hasPassword() ? '🔑 變更家長密碼…' : '🔑 設定家長密碼…', click: () => this.open('set') });
    return items;
  }
}

module.exports = { Maintenance };
