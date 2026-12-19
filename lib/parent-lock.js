// Parent password for maintenance mode (parent asked 2026-12-19: during a kid's rest the
// parent could not get at the PC to fix things).
//
// Only a salted PBKDF2 hash is kept, never the password. The record is shared by both kids'
// PCs through Firebase (field `parentLock` on users/pinyu: Firestore rules reject new
// collections and unknown user ids, probed 2026-12-19). The local copy in userData makes it
// work offline and survives until a newer record arrives (newest `updatedAt` wins).
//
// Threat model: kids who might guess or try passwords on the lock screen, not someone who
// reads Firestore with the public API key and brute-forces the hash offline. Failed tries
// are rate-limited and logged to the kid's day so the parent sees them.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ITERATIONS = 120000;
const MIN_LEN = 4;
const MAX_FAILS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;

function hashOf(password, saltHex, iter) {
  return crypto.pbkdf2Sync(String(password), Buffer.from(saltHex, 'hex'), iter, 32, 'sha256').toString('hex');
}

function validRecord(r) {
  return !!(r && typeof r.salt === 'string' && typeof r.hash === 'string' &&
    Number.isInteger(r.iter) && r.iter > 0 && typeof r.updatedAt === 'number');
}

class ParentLock {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, 'parent-lock.json');
    // record: { salt, hash, iter, updatedAt } | null; pendingUpload: record not yet in Firebase
    this.data = { record: null, pendingUpload: false, fails: 0, lockedUntil: 0 };
    try {
      Object.assign(this.data, JSON.parse(fs.readFileSync(this.filePath, 'utf8')));
    } catch (e) { /* first run */ }
    if (!validRecord(this.data.record)) this.data.record = null;
  }

  save() {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.data));
    } catch (e) {
      console.error('parent-lock save failed:', e.message);
    }
  }

  hasPassword() {
    return !!this.data.record;
  }

  lockedSec(now = Date.now()) {
    return Math.max(0, Math.ceil((this.data.lockedUntil - now) / 1000));
  }

  // -> { ok } | { ok: false, reason: 'no-password' | 'locked' | 'wrong', lockedSec?, triesLeft? }
  verify(password, now = Date.now()) {
    const r = this.data.record;
    if (!r) return { ok: false, reason: 'no-password' };
    if (this.lockedSec(now) > 0) return { ok: false, reason: 'locked', lockedSec: this.lockedSec(now) };
    const a = Buffer.from(hashOf(password, r.salt, r.iter), 'hex');
    const b = Buffer.from(r.hash, 'hex');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      this.data.fails = 0;
      this.save();
      return { ok: true };
    }
    this.data.fails++;
    if (this.data.fails >= MAX_FAILS) {
      this.data.fails = 0;
      this.data.lockedUntil = now + LOCKOUT_MS;
      this.save();
      return { ok: false, reason: 'locked', lockedSec: this.lockedSec(now), justLocked: true };
    }
    this.save();
    return { ok: false, reason: 'wrong', triesLeft: MAX_FAILS - this.data.fails };
  }

  // First set needs no old password; changing it does.
  // -> { ok, record } | { ok: false, reason: 'too-short' | 'locked' | 'wrong', ... }
  setPassword(newPassword, oldPassword, now = Date.now()) {
    if (typeof newPassword !== 'string' || newPassword.length < MIN_LEN) {
      return { ok: false, reason: 'too-short', minLen: MIN_LEN };
    }
    if (this.data.record) {
      const v = this.verify(oldPassword, now);
      if (!v.ok) return v;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const record = { salt, iter: ITERATIONS, hash: hashOf(newPassword, salt, ITERATIONS), updatedAt: now };
    this.data.record = record;
    this.data.pendingUpload = true;
    this.save();
    return { ok: true, record };
  }

  // Record read back from Firebase. Newer one wins; returns true when the local copy changed.
  applyRemote(record) {
    if (!validRecord(record)) return false;
    const cur = this.data.record;
    if (cur && cur.updatedAt >= record.updatedAt) return false;
    this.data.record = { salt: record.salt, iter: record.iter, hash: record.hash, updatedAt: record.updatedAt };
    this.data.pendingUpload = false;
    this.save();
    return true;
  }

  pendingRecord() {
    return this.data.pendingUpload ? this.data.record : null;
  }

  markUploaded(updatedAt) {
    if (this.data.record && this.data.record.updatedAt === updatedAt) {
      this.data.pendingUpload = false;
      this.save();
    }
  }
}

module.exports = { ParentLock, MIN_LEN, MAX_FAILS, LOCKOUT_MS };
