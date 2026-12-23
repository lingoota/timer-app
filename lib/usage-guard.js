// Usage guard: the single source of truth for rest / round / untimed / wrap-up / online-class.
// Lives in the main process and persists to disk, so reloading the renderer or restarting
// the app cannot clear a rest period (the 2026-10-24 bypass).
//
// Concepts
//   round  = untimed use + timed session (+ wrap-up). Capped at ROUND_LIMIT_SEC.
//   rest   = 1:1 with the round's total, starts when the round ends. Persisted as restEndAt.
//   class  = online-class mode: exempt from detection and totals; rest keeps counting down.
// All side effects (windows, IPC, Firebase) go through `hooks`, keeping this file testable.
const fs = require('fs');
const path = require('path');

const CFG = {
  ROUND_LIMIT_SEC: 30 * 60,
  WRAPUP_SEC: 5 * 60,
  WRAPUP_OFFER_MS: 3 * 60 * 1000,      // wrap-up must be claimed soon after time is up
  SNOOZE_MAX: 2,
  SNOOZE_MS: 5 * 60 * 1000,
  UNTIMED_CONFIRM_MS: 60 * 1000,       // continuous use before it counts as untimed
  // Getting ready (open the app, pick category and time) is not use: if the timer starts
  // within this long and no snooze was used, the untimed stretch costs no allowance.
  // Kept short on purpose: a parent who sees "not timing" for longer has a fair point.
  PREP_GRACE_SEC: 3 * 60,
  CANDIDATE_DROP_MS: 60 * 1000,        // idle gap that cancels a not-yet-confirmed candidate
  // 2026-11-14 (parent): kids felt cheated when a few minutes of clicking around cost them
  // the 30-min button. Untimed use now counts only time actually in use, and short stretches
  // that end with the kid walking away are forgiven. None of this can lower a kid's time.
  UNTIMED_IDLE_CLOSE_MS: 10 * 60 * 1000,
  // A poll counts as "in use" while the last input is this recent (reading / thinking
  // between clicks is use), or while a video is visibly playing.
  IN_USE_IDLE_SEC: 60,
  BRIEF_USE_MAX_SEC: 5 * 60,           // idle-closed untimed stretch this short is forgiven
  INPUT_SEEN_MIN_POLLS: 6,             // ~30 s of input before "touched keyboard/mouse"
  REMINDER_REPOP_MS: 30 * 1000,
  CLASS_SEC: 35 * 60,
  POST_CLASS_REST_SEC: 5 * 60,
  // 2026-12-14: the class button had become a way to skip rest (one kid, 12-08..14: 8 of 10
  // classes started during rest, one day 105 min of "class", starts like 21:19 / 21:37).
  // Engoo lessons (25-30 min, in the browser, mic + camera on) are booked on :00 / :30.
  CLASS_SLOT_MIN: 30,                  // lessons start on multiples of this (minute of the hour)
  CLASS_WINDOW_SEC: 10 * 60,           // the button works only this close to a slot start
  CLASS_MAX_PER_DAY: 2,
  CLASS_MIN_GAP_MS: 15 * 60 * 1000,    // no back-to-back classes (parent: no chaining)
  // Verification while in class: after a grace period to open the lesson room, the foreground
  // must be the browser, this app, or a note-taking app.
  // 2026-12-19 (beta.37), two false ends on the first real classes:
  //   - a kid talking in a Chrome Meet class read "no browser mic" for 3 min, so the mic is
  //     only logged now (record detail.mic), never a reason to end;
  //   - a kid taking notes in Notepad was ended as "not a browser", hence CLASS_NOTE_APPS.
  CLASS_VERIFY_GRACE_SEC: 5 * 60,
  CLASS_VERIFY_FAIL_SEC: 3 * 60,       // continuous failure before the class is ended
  CLASS_NOTE_APPS: ['notepad', 'notepad++', 'winword', 'wordpad', 'onenote', 'onenoteim', 'microsoft.notes'],
  // The lesson-room page title is not verified yet (needs a logged-in lesson). Until a real
  // class has shown it, only require "a browser"; titles seen are logged in the record.
  CLASS_REQUIRE_ENGOO_TITLE: false,
  // 2026-12-21: on the first beta.37 class a manga site was in the foreground browser and still
  // counted as class (any browser passes). Parent chose: do not end the class, log it and push
  // a Discord alert (Discord bot reads the 'class-off-topic' event from Firestore). Titles that
  // look like the lesson or lesson tools are on-topic; the rest accumulates, and after
  // CLASS_OFF_TOPIC_SEC (cumulative, whole class incl. grace) one event is logged per class.
  // The alert carries the titles so the parent judges; tune the pattern from false alarms.
  CLASS_OFF_TOPIC_SEC: 3 * 60,
  CLASS_ON_TOPIC_TITLE: /老師的課程|engoo|翻譯|translate|oxford|dictionary|字典|辭典|詞典|cambridge|搜尋|search|新分頁|new tab/i,
  // Dictionary mode (2026-12-23, parent): looking up words in our own window (lib/dict-window.js).
  // It counts as use. Its point is the rest screen: a kid about to go out can look words up
  // during rest without waiting it out. The rest is paused, not skipped: after the lookup it
  // resumes with what was left PLUS the lookup time (1:1 like any use), so starting a lookup
  // never shortens a rest. Daily caps; the window must stay in front.
  DICT_SAT_SEC: 30 * 60,
  DICT_OTHER_DAY_SEC: 15 * 60,
  DICT_AWAY_SEC: 60,
  MUSIC_BREAK_SEC: 60,                 // rest overlay steps aside once per rest to set up music
  LOCK_STREAK_SEC: 60,
  LOCK_PENALTY_SEC: 120,               // rest paused while used (+60) plus 1:1 overtime (+60)
  ACTIVE_IDLE_SEC: 5,
  POLL_EVERY_TICKS: 5,                 // activity poll every 5 s, UI tick every 1 s
  HEARTBEAT_MS: 15 * 1000,
  APP_GAP_MS: 2 * 60 * 1000,
  // Hard ceiling for any single rest. Rest is 1:1 with a round (max 30 min), so anything
  // longer is a bug. 2026-11-13: a 10 h sleep inside an untimed stretch produced a 616 min
  // rest; this ceiling makes any future accounting bug harmless.
  REST_MAX_SEC: 30 * 60,
  // Ticks run every second; a gap longer than this means the PC slept or the process froze.
  // Nothing was observed during the gap, so it must never be counted as use.
  TICK_GAP_MS: 60 * 1000,
  // Parent maintenance (password-gated, lib/parent-lock.js): guard switched off for this long.
  MAINT_SEC: 30 * 60,
};

const USER_NAMES = { user1: '品瑜', user2: '品榕' };
const USER_IDS = { user1: 'pinyu', user2: 'pinrong' };

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function dateKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function freshRound() {
  return { usedSec: 0, snoozeCount: 0 };
}
function freshState() {
  return {
    version: 1,
    identity: null,
    restEndAt: 0,
    restReason: null,           // 'round' | 'class'
    // Rest countdown finished but the kid has not pressed "繼續使用" yet. The overlay stays
    // up and nothing counts, so a video that resumes by itself behind it (kid walked away)
    // is not billed. Only a mouse click on the button ends it, not any input, so someone
    // walking past and bumping the mouse does not unlock it (parent asked 2026-12-17).
    awaitReturn: false,
    round: freshRound(),
    candidate: null,            // { firstActiveAt, lastActiveAt }
    untimed: null,              // { startAt, lastActiveAt, snoozes }
    timed: null,                // { startAt, category, totalDuration, elapsedSec }
    wrapupOffer: null,          // { until, prevUsed }
    wrapup: null,               // { startAt, endAt, prevUsed }
    cls: null,                  // { startAt, endAt, flags, badSince, badWhy, titles }
    lastClassEndAt: 0,
    classDay: null,             // { date, count } classes started today
    dict: null,                 // { startAt, endAt, fromRest, restLeftSec, awayAt }
    dictDay: null,              // { date, usedSec }
    musicBreak: null,           // { startAt, endAt } while the rest overlay is stepped aside
    musicUsedThisRest: false,
    // Parent maintenance: { startAt, endAt, pausedTimer }. Nothing counts, no rest, no overlay.
    // Ending it always lands on the "繼續使用" screen (parent chose 2026-12-19): the rest that
    // was running is dropped, and a kid who is away is not billed for a video resuming.
    maint: null,
    snoozeUntil: 0,
    lastHeartbeat: 0,
    exitReason: null,           // 'user' | 'system' | 'update'
    pendingRecords: [],
  };
}

class UsageGuard {
  constructor(hooks) {
    this.hooks = hooks;
    this.state = freshState();
    this.filePath = null;
    this.tickCount = 0;
    this.lockStreakSec = 0;
    this.reminderShowing = false;
    this.reminderHiddenAt = 0;
    this.justCompletedUntil = 0;
    this.interval = null;
    this.lastTickAt = 0;
  }

  // ---------- persistence ----------
  load(userDataPath) {
    this.filePath = path.join(userDataPath, 'usage-guard.json');
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      this.state = Object.assign(freshState(), raw);
    } catch (e) {
      this.state = freshState();
    }
  }
  save() {
    if (!this.filePath) return;
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.state));
    } catch (e) {
      console.error('usage-guard save failed:', e.message);
    }
  }

  isChild() {
    return this.state.identity === 'user1' || this.state.identity === 'user2';
  }

  // Called once at startup (after load) to settle whatever the previous run left open.
  recoverAfterStart() {
    const s = this.state;
    const now = Date.now();
    const lastHb = s.lastHeartbeat || now;
    if (!this.isChild()) {
      s.exitReason = null;
      this.save();
      return;
    }
    this.dropBogusRest(now);

    if (s.maint) {
      // Quick restart (e.g. the parent installed an update): keep maintenance going.
      if (!(now < s.maint.endAt && now - lastHb < CFG.APP_GAP_MS)) {
        this.endMaintenance('app-closed', Math.min(s.maint.endAt, lastHb));
      }
    }
    if (s.cls) {
      if (now < s.cls.endAt && now - lastHb < CFG.APP_GAP_MS) {
        // Quick restart inside the class window: keep the class going.
      } else {
        this.endClass('app-closed', Math.min(s.cls.endAt, lastHb));
      }
    }
    if (s.wrapup) this.endWrapup('app-closed', Math.min(s.wrapup.endAt, lastHb));
    if (s.dict) this.endDict('app-closed', Math.min(s.dict.endAt, lastHb));
    if (s.timed) {
      const t = s.timed;
      s.timed = null;
      this.recordTimed(t, Math.min(t.elapsedSec, t.totalDuration), lastHb, false, 'app-closed');
      s.round.usedSec += Math.min(t.elapsedSec, t.totalDuration);
      this.endRound(lastHb);
    }
    if (s.untimed) this.endRound(s.untimed.lastActiveAt);
    s.candidate = null;

    if (s.lastHeartbeat && now - s.lastHeartbeat > CFG.APP_GAP_MS &&
        s.exitReason !== 'system' && s.exitReason !== 'update') {
      this.pushRecord({
        kind: 'event', type: s.exitReason === 'user' ? '計時程式被手動退出' : '計時程式沒有在執行',
        startAt: s.lastHeartbeat, endAt: now, duration: 0, counted: false,
        flags: ['app-gap'],
      });
    }
    // Version goes on every start record so the parent can see which PC lags behind.
    this.pushRecord({
      kind: 'event', type: '程式啟動', startAt: now, endAt: now, duration: 0, counted: false,
      flags: s.exitReason === 'update' ? ['after-update'] : [],
      detail: { version: this.hooks.appVersion ? this.hooks.appVersion() : null },
    });
    s.exitReason = null;
    s.lastHeartbeat = now;
    this.save();
  }

  // Re-create mode windows after startup recovery (windows do not survive a restart).
  resumeUi() {
    const s = this.state;
    const now = Date.now();
    if (s.cls) this.hooks.showModeMini('📘 線上課', Math.ceil((s.cls.endAt - now) / 1000));
    this.refreshRestScreen();
    this.broadcast();
  }

  start() {
    if (this.interval) return;
    this.interval = setInterval(() => this.tick(), 1000);
  }

  setIdentity(identity) {
    if (this.state.identity === identity) return;
    if (this.isChild()) {
      if (this.state.maint) this.endMaintenance('identity-change');
      if (this.state.dict) this.endDict('identity-change');
      // Leaving a kid identity switches every guard off, so it goes on the kid's log.
      const now = Date.now();
      if (this.state.untimed) this.endRound(now);
      this.pushRecord({
        kind: 'event', type: `身份切換為${identity === 'parent' ? '家長模式' : (USER_NAMES[identity] || '未選擇')}`,
        startAt: now, endAt: now, duration: 0, counted: false, flags: ['identity-change'],
      });
    }
    this.state.identity = identity;
    if (!this.isChild()) {
      this.hooks.hideRest();
      this.hooks.hideReminder();
    }
    this.save();
    this.broadcast();
  }

  markExit(reason) {
    if (!this.state.exitReason || reason === 'system' || reason === 'update') {
      this.state.exitReason = reason;
    }
    this.state.lastHeartbeat = Date.now();
    this.save();
  }

  // True when restarting the app now loses nothing: resting, or no round / class /
  // wrap-up / music break in progress. Used by the silent auto-update (lib/updater.js).
  safeToRestart(now = Date.now()) {
    const s = this.state;
    if (s.musicBreak || s.wrapup || s.cls || s.timed || s.dict) return false;
    if (s.maint || this.restActive(now) || s.awaitReturn) return true;
    return !s.untimed;
  }

  // ---------- derived values ----------
  restActive(now = Date.now()) {
    return this.state.restEndAt > now;
  }
  // Rest overlay is up: counting down, or done and waiting for the "繼續使用" press.
  restScreenUp(now = Date.now()) {
    return this.restActive(now) || !!this.state.awaitReturn;
  }
  // Seconds actually in use during the open untimed stretch (gaps excluded).
  // States saved by older builds have no activeSec: fall back to the wall-clock span.
  untimedUsedSec(now = Date.now()) {
    const u = this.state.untimed;
    if (!u) return 0;
    if (typeof u.activeSec === 'number') return u.activeSec;
    return Math.max(0, Math.round((now - u.startAt) / 1000));
  }
  // Untimed seconds that count against the round. Without a snooze the first PREP_GRACE_SEC
  // are free and only the excess counts; once a snooze was used, all of it counts.
  untimedCountedSec(now = Date.now()) {
    const u = this.state.untimed;
    if (!u) return 0;
    const sec = this.untimedUsedSec(now);
    return u.snoozes === 0 ? Math.max(0, sec - CFG.PREP_GRACE_SEC) : sec;
  }
  allowanceSec(now = Date.now()) {
    return Math.max(0, CFG.ROUND_LIMIT_SEC - this.state.round.usedSec - this.untimedCountedSec(now));
  }
  mode(now = Date.now()) {
    const s = this.state;
    if (s.maint) return 'maintenance';
    if (s.dict) return 'dict';
    if (s.cls) return 'class';
    if (s.wrapup) return 'wrapup';
    // awaitReturn before timed: a timer paused for maintenance waits behind the overlay.
    if (s.awaitReturn) return 'rest';
    if (s.timed) return 'timing';
    if (this.restActive(now)) return 'rest';
    if (s.untimed) return 'untimed';
    return 'idle';
  }
  wrapupAvailable(now = Date.now()) {
    const o = this.state.wrapupOffer;
    return !!(o && now < o.until && this.restActive(now));
  }

  snapshot() {
    const now = Date.now();
    const s = this.state;
    return {
      identity: s.identity,
      active: this.isChild(),
      mode: this.mode(now),
      now,
      restEndAt: s.restEndAt,
      restRemainingSec: Math.max(0, Math.ceil((s.restEndAt - now) / 1000)),
      restReason: s.restReason,
      allowanceSec: this.allowanceSec(now),
      roundLimitSec: CFG.ROUND_LIMIT_SEC,
      roundUsedSec: s.round.usedSec + this.untimedCountedSec(now),
      snoozesLeft: Math.max(0, CFG.SNOOZE_MAX - s.round.snoozeCount),
      untimedStartAt: s.untimed ? s.untimed.startAt : null,
      wrapupAvailable: this.wrapupAvailable(now),
      wrapupOfferRemainingSec: s.wrapupOffer ? Math.max(0, Math.ceil((s.wrapupOffer.until - now) / 1000)) : 0,
      wrapupEndAt: s.wrapup ? s.wrapup.endAt : null,
      classEndAt: s.cls ? s.cls.endAt : null,
      classGate: this.classGate(now),
      classesLeftToday: Math.max(0, CFG.CLASS_MAX_PER_DAY - this.classesToday(now)),
      classVerifyFailing: s.cls && s.cls.badSince ? { why: s.cls.badWhy, sinceSec: Math.round((now - s.cls.badSince) / 1000), limitSec: CFG.CLASS_VERIFY_FAIL_SEC } : null,
      musicBreakAvailable: this.restActive(now) && !s.musicUsedThisRest && !s.musicBreak,
      musicBreakRemainingSec: s.musicBreak ? Math.max(0, Math.ceil((s.musicBreak.endAt - now) / 1000)) : 0,
      justCompleted: now < this.justCompletedUntil,
      restDone: !!s.awaitReturn && !this.restActive(now),
      maintEndAt: s.maint ? s.maint.endAt : null,
      dictGate: this.dictGate(now),
      dictEndAt: s.dict ? s.dict.endAt : null,
      dictAway: !!(s.dict && s.dict.awayAt),
    };
  }
  broadcast() {
    this.hooks.onState(this.snapshot());
  }

  // ---------- records ----------
  pushRecord(r) {
    const identity = this.state.identity;
    if (!USER_IDS[identity]) return;
    const rec = {
      id: `${r.startAt}-${r.kind}-${Math.random().toString(36).slice(2, 8)}`,
      kind: r.kind,
      type: r.type,
      user: USER_NAMES[identity],
      userId: USER_IDS[identity],
      start: hhmm(r.startAt),
      end: hhmm(r.endAt),
      startIso: new Date(r.startAt).toISOString(),
      endIso: new Date(r.endAt).toISOString(),
      dateKey: dateKey(r.endAt),
      duration: Math.max(0, Math.round(r.duration || 0)),
      counted: r.counted !== false,
      completed: r.completed !== undefined ? r.completed : null,
      endReason: r.endReason || null,
      snoozes: r.snoozes || 0,
      flags: r.flags || [],
      detail: r.detail || null,
      // Legacy fields kept so older readers (and Firestore console) still make sense.
      time: hhmm(r.endAt),
      timestamp: new Date(r.endAt).toISOString(),
    };
    this.state.pendingRecords.push(rec);
    if (this.state.pendingRecords.length > 500) this.state.pendingRecords.shift();
    this.save();
    this.hooks.emitRecord(rec);
  }
  ackRecord(id) {
    const before = this.state.pendingRecords.length;
    this.state.pendingRecords = this.state.pendingRecords.filter(r => r.id !== id);
    if (this.state.pendingRecords.length !== before) this.save();
  }
  resendPending() {
    this.state.pendingRecords.forEach(r => this.hooks.emitRecord(r));
  }

  recordTimed(t, usedSec, endAt, completed, reason) {
    if (usedSec < 5) return;
    const flags = [];
    if (reason === 'switch-class') flags.push('switch-class');
    if (reason === 'app-closed') flags.push('interrupted');
    if (reason === 'limit') flags.push('round-limit');
    this.pushRecord({
      kind: 'timed', type: t.category || '其他', startAt: t.startAt, endAt,
      duration: usedSec, counted: true, completed, endReason: reason, flags,
    });
  }

  // video-only: never really touched keyboard/mouse, detected by a playing video. A few
  // stray polls (mouse jitter) do not count as touching; see INPUT_SEEN_MIN_POLLS.
  untimedFlags(u) {
    const polls = typeof u.inputPolls === 'number' ? u.inputPolls : (u.inputSeen ? CFG.INPUT_SEEN_MIN_POLLS : 0);
    return polls < CFG.INPUT_SEEN_MIN_POLLS ? ['video-only'] : [];
  }

  closeUntimed(endAt, reason) {
    const u = this.state.untimed;
    if (!u) return;
    const sec = this.untimedUsedSec(endAt);
    this.state.untimed = null;
    this.hooks.hideReminder();
    this.reminderShowing = false;
    const flags = this.untimedFlags(u);

    // Brief use, then walked away (or the PC slept): forgiven entirely. Not while a paused
    // timer keeps the round open, so pausing cannot be used to launder untimed use.
    if ((reason === 'idle' || reason === 'sleep') && !this.state.timed && sec <= CFG.BRIEF_USE_MAX_SEC) {
      this.pushRecord({
        kind: 'untimed', type: '短暫使用（不計）', startAt: u.startAt, endAt, duration: sec,
        counted: false, endReason: reason, snoozes: u.snoozes, flags: flags.concat(['brief']),
      });
      return;
    }

    // Prep grace: without a snooze the first PREP_GRACE_SEC before starting the timer are free
    // (logged, not counted); only the excess counts.
    let counted = sec;
    if (reason === 'timer-start' && u.snoozes === 0) {
      const free = Math.min(sec, CFG.PREP_GRACE_SEC);
      counted = sec - free;
      this.pushRecord({
        kind: 'untimed', type: '準備時間', startAt: u.startAt, endAt: counted > 0 ? u.startAt + free * 1000 : endAt,
        duration: free, counted: false, endReason: reason, flags: ['prep-grace'],
      });
      if (counted <= 0) return;
    }
    this.state.round.usedSec += counted;
    this.pushRecord({
      kind: 'untimed', type: '未計時使用', startAt: counted < sec ? endAt - counted * 1000 : u.startAt, endAt,
      duration: counted, counted: true, endReason: reason, snoozes: u.snoozes, flags,
    });
  }

  // ---------- rest / round ----------
  startRest(totalSec, fromMs, reason) {
    if (totalSec <= 0) return;
    const end = fromMs + Math.min(totalSec, CFG.REST_MAX_SEC) * 1000;
    if (end > this.state.restEndAt) {
      this.state.restEndAt = end;
      this.state.restReason = reason || 'round';
    }
    this.save();
    this.hooks.onRestChanged(this.state.restEndAt);
  }
  endRound(atMs) {
    const s = this.state;
    if (s.untimed) this.closeUntimed(atMs, 'round-end');
    const used = s.round.usedSec;
    s.round = freshRound();
    s.snoozeUntil = 0;
    s.candidate = null;
    if (used > 0) this.startRest(used, atMs, 'round');
    this.save();
  }
  // A rest ending further out than the ceiling (+ lock-penalty slack) cannot be legitimate.
  isBogusRestEnd(ms, now = Date.now()) {
    return ms - now > (CFG.REST_MAX_SEC + CFG.LOCK_PENALTY_SEC) * 1000;
  }
  // Clears a rest left behind by an older build's accounting bug (local file or Firebase).
  dropBogusRest(now = Date.now()) {
    if (!this.isBogusRestEnd(this.state.restEndAt, now)) return false;
    this.pushRecord({
      kind: 'event', type: '異常休息時間已解除', startAt: now, endAt: now, duration: 0, counted: false,
      flags: ['bogus-rest'],
    });
    this.state.restEndAt = 0;
    this.state.restReason = null;
    this.state.wrapupOffer = null;
    this.save();
    this.hooks.onRestChanged(0);
    return true;
  }
  applyRemoteRest(ms) {
    // Not during a lookup: the rest is paused on purpose (Firebase may still hold the old end).
    if (!this.isChild() || typeof ms !== 'number' || this.state.maint || this.state.dict) return;
    if (this.isBogusRestEnd(ms)) return;
    if (ms > Date.now() && ms > this.state.restEndAt) {
      this.state.restEndAt = ms;
      this.state.restReason = this.state.restReason || 'round';
      this.state.round = freshRound();
      this.save();
      this.broadcast();
    }
  }

  // ---------- timer integration (called from main.js) ----------
  canStartTimer(totalDuration) {
    if (!this.isChild()) return { ok: true };
    const m = this.mode();
    if (m === 'rest') return { ok: false, reason: 'rest' };
    if (m === 'class' || m === 'wrapup' || m === 'maintenance' || m === 'dict') return { ok: false, reason: m };
    if (totalDuration > this.allowanceSec() + 30) return { ok: false, reason: 'allowance' };
    return { ok: true };
  }
  onTimerStart({ category, totalDuration }) {
    if (!this.isChild()) return;
    const now = Date.now();
    if (this.state.untimed) this.closeUntimed(now, 'timer-start');
    this.state.candidate = null;
    this.state.wrapupOffer = null;
    this.state.awaitReturn = false;
    this.state.timed = { startAt: now, category, totalDuration, elapsedSec: 0 };
    this.save();
    this.broadcast();
  }
  onTimerResume() {
    if (!this.isChild()) return;
    if (this.state.untimed) this.closeUntimed(Date.now(), 'timer-resume');
    this.state.candidate = null;
    this.save();
  }
  onTimerEnd({ completed, usedSec, reason }) {
    if (!this.isChild() || !this.state.timed) return;
    const now = Date.now();
    const t = this.state.timed;
    this.state.timed = null;
    const used = Math.min(usedSec, t.totalDuration);
    this.recordTimed(t, used, now, completed, reason);
    this.state.round.usedSec += used;
    const roundTotal = this.state.round.usedSec + this.untimedUsedSec(now);
    this.endRound(now);
    if (completed) {
      this.state.wrapupOffer = { until: now + CFG.WRAPUP_OFFER_MS, prevUsed: roundTotal };
      this.justCompletedUntil = now + 3000;
    }
    this.save();
    this.refreshRestScreen();
    this.broadcast();
  }

  // ---------- wrap-up ----------
  startWrapup() {
    if (!this.wrapupAvailable()) return false;
    const now = Date.now();
    const o = this.state.wrapupOffer;
    this.state.wrapupOffer = null;
    // Suspend the rest that the finished round just started; it restarts after wrap-up.
    this.state.restEndAt = 0;
    this.state.wrapup = { startAt: now, endAt: now + CFG.WRAPUP_SEC * 1000, prevUsed: o.prevUsed };
    this.save();
    this.hooks.hideRest();
    this.hooks.showModeMini('⏳ 收尾', CFG.WRAPUP_SEC);
    this.broadcast();
    return true;
  }
  endWrapup(reason, atMs) {
    const w = this.state.wrapup;
    if (!w) return;
    const end = atMs || Math.min(Date.now(), w.endAt);
    this.state.wrapup = null;
    const sec = Math.max(0, Math.round((end - w.startAt) / 1000));
    this.pushRecord({ kind: 'wrapup', type: '收尾', startAt: w.startAt, endAt: end, duration: sec, counted: true, endReason: reason });
    this.startRest(w.prevUsed + sec, end, 'round');
    this.hooks.hideModeMini();
    this.refreshRestScreen();
    this.broadcast();
  }

  // ---------- online class ----------
  // Next lesson slot start (ms) at or after `now - CLASS_WINDOW_SEC`, and whether `now` is
  // inside that slot's window.
  classSlot(now = Date.now()) {
    const slotMs = CFG.CLASS_SLOT_MIN * 60 * 1000;
    const win = CFG.CLASS_WINDOW_SEC * 1000;
    const d = new Date(now);
    const hourStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime();
    let slot = hourStart + Math.round((now - hourStart) / slotMs) * slotMs; // nearest slot
    if (Math.abs(now - slot) <= win) return { inWindow: true, slot };
    if (slot < now) slot += slotMs;
    return { inWindow: false, slot, opensAt: slot - win };
  }
  classesToday(now = Date.now()) {
    const c = this.state.classDay;
    return c && c.date === dateKey(now) ? c.count : 0;
  }
  // { ok } or { ok: false, reason: 'slot' | 'limit' | 'gap', opensAt? }
  classGate(now = Date.now()) {
    const s = this.state;
    if (s.cls) return { ok: true };
    if (this.classesToday(now) >= CFG.CLASS_MAX_PER_DAY) return { ok: false, reason: 'limit' };
    if (now - s.lastClassEndAt < CFG.CLASS_MIN_GAP_MS) {
      const at = s.lastClassEndAt + CFG.CLASS_MIN_GAP_MS;
      const slot = this.classSlot(at);
      return { ok: false, reason: 'gap', opensAt: slot.inWindow ? at : slot.opensAt };
    }
    const slot = this.classSlot(now);
    if (!slot.inWindow) return { ok: false, reason: 'slot', opensAt: slot.opensAt };
    return { ok: true };
  }

  startClass() {
    if (!this.isChild()) return false;
    const now = Date.now();
    const s = this.state;
    if (s.cls || s.maint || s.dict) return false;
    if (!this.classGate(now).ok) {
      this.broadcast(); // UIs re-render the disabled button with the reason
      return false;
    }
    const flags = [];
    // Decide flags before stopping the timer, which itself starts a rest.
    const wasResting = this.restActive(now) && !s.timed && !s.wrapup;
    s.awaitReturn = false;
    if (s.musicBreak) this.endMusicBreak(now);
    if (s.wrapup) this.endWrapup('switch-class');
    if (s.timed) {
      flags.push('switched-from-timer');
      this.hooks.forceStopTimer('switch-class'); // re-enters onTimerEnd synchronously
    }
    if (s.untimed) this.endRound(now);
    if (now - s.lastClassEndAt < 2 * 60 * 1000) flags.push('chained');
    else if (wasResting) flags.push('started-during-rest');
    s.wrapupOffer = null;
    s.candidate = null;
    s.cls = { startAt: now, endAt: now + CFG.CLASS_SEC * 1000, flags, badSince: 0, badWhy: null, titles: [] };
    s.classDay = { date: dateKey(now), count: this.classesToday(now) + 1 };
    // Logged at the start (not only at the end) so the parent is notified right away.
    this.pushRecord({
      kind: 'event', type: '開始線上課', startAt: now, endAt: now, duration: 0, counted: false,
      flags: ['class-start'].concat(flags),
    });
    this.save();
    this.hooks.hideReminder();
    this.reminderShowing = false;
    this.hooks.hideRest();
    this.hooks.showModeMini('📘 線上課', CFG.CLASS_SEC);
    this.broadcast();
    return true;
  }
  endClass(reason, atMs) {
    const c = this.state.cls;
    if (!c) return;
    const end = atMs || Math.min(Date.now(), c.endAt);
    this.state.cls = null;
    this.state.lastClassEndAt = end;
    const sec = Math.max(0, Math.round((end - c.startAt) / 1000));
    const failed = reason === 'verify-failed';
    // A class that failed verification was ordinary computer use: it counts toward the day
    // and is rested 1:1 like any round (startRest caps it at REST_MAX_SEC).
    const detail = {};
    if (c.titles && c.titles.length) detail.titles = c.titles;
    if (c.others && c.others.length) detail.others = c.others;
    if (c.mic && c.mic.polls) detail.mic = c.mic;
    if (c.off && c.off.titles.length) detail.offTopic = { sec: c.off.sec, titles: c.off.titles };
    const flags = failed ? c.flags.concat(['verify-failed', c.badWhy || 'unknown']) : c.flags.slice();
    if (c.mic && c.mic.polls && !c.mic.on) flags.push('mic-not-seen');
    if (c.off && c.off.sec >= CFG.CLASS_OFF_TOPIC_SEC) flags.push('off-topic');
    this.pushRecord({
      kind: 'class', type: failed ? '線上課未通過驗證' : '線上課', startAt: c.startAt, endAt: end, duration: sec,
      counted: failed, endReason: reason, flags,
      detail: Object.keys(detail).length ? detail : null,
    });
    this.startRest(failed ? Math.max(sec, CFG.POST_CLASS_REST_SEC) : CFG.POST_CLASS_REST_SEC, end, failed ? 'round' : 'class');
    this.hooks.hideModeMini();
    this.refreshRestScreen();
    this.broadcast();
  }

  // Accumulates foreground-browser time on pages that do not look like the lesson
  // (CLASS_ON_TOPIC_TITLE). Never ends the class; logs one 'class-off-topic' event per class
  // once CLASS_OFF_TOPIC_SEC is reached, which the Discord bot pushes to the parent.
  trackOffTopic(now, sig) {
    const c = this.state.cls;
    if (!c) return;
    if (!c.off) c.off = { sec: 0, titles: [], lastAt: 0, logged: false };
    const o = c.off;
    // Elapsed since the previous poll, capped so a sleep/suspend gap is not counted as browsing.
    const step = o.lastAt ? Math.min(now - o.lastAt, 15 * 1000) : 0;
    o.lastAt = now;
    const title = String(sig.fgTitle || '');
    if (sig.fgKind !== 'browser' || !title || CFG.CLASS_ON_TOPIC_TITLE.test(title)) return;
    o.sec += Math.round(step / 1000);
    const t = title.slice(0, 120);
    if (o.titles.length < 8 && !o.titles.includes(t)) o.titles.push(t);
    if (o.logged || o.sec < CFG.CLASS_OFF_TOPIC_SEC) return;
    o.logged = true;
    this.pushRecord({
      kind: 'event', type: '上課中開了不相關的網頁', startAt: now, endAt: now, duration: 0, counted: false,
      flags: ['class-off-topic'],
      detail: { classStartIso: new Date(c.startAt).toISOString(), offSec: o.sec, titles: o.titles.slice() },
    });
    this.save();
  }

  // Returns true when the class has failed verification long enough to be ended.
  // Signals come from the activity probe; null (probe not reporting) never fails a class,
  // so a broken probe cannot cut a real lesson short.
  verifyClass(now) {
    const c = this.state.cls;
    if (!c) return false;
    const sig0 = this.hooks.getClassSignals ? this.hooks.getClassSignals() : null;
    if (sig0) this.trackOffTopic(now, sig0); // runs during the grace period too
    if (now - c.startAt < CFG.CLASS_VERIFY_GRACE_SEC * 1000) return false;
    const sig = sig0;
    if (!sig) return false;
    // Mic: diagnostic only (see CLASS_NOTE_APPS comment). Counted per poll for the record.
    if (!c.mic) c.mic = { polls: 0, on: 0, diag: null };
    if (sig.micBrowser !== null && sig.micBrowser !== undefined) {
      c.mic.polls++;
      if (sig.micBrowser) c.mic.on++;
    }
    if (sig.micDiag) c.mic.diag = sig.micDiag;
    const proc = String(sig.fgProc || '').toLowerCase();
    const notes = sig.fgKind === 'other' && CFG.CLASS_NOTE_APPS.includes(proc);
    let why = null;
    if (sig.fgKind === 'other' && !notes) why = 'not-browser';
    else if (CFG.CLASS_REQUIRE_ENGOO_TITLE && sig.fgKind === 'browser' && !/engoo/i.test(sig.fgTitle || '')) why = 'not-engoo';
    if (sig.fgKind === 'browser' && sig.fgTitle && c.titles.length < 8 && !c.titles.includes(sig.fgTitle)) {
      c.titles.push(sig.fgTitle.slice(0, 120));
    }
    // Other foreground apps (notes included), so a parent can judge any end afterwards.
    if (sig.fgKind === 'other') {
      if (!c.others) c.others = [];
      const label = `${proc || '?'}: ${String(sig.fgTitle || '').slice(0, 80)}`;
      if (c.others.length < 8 && !c.others.includes(label)) c.others.push(label);
    }
    if (!why) {
      c.badSince = 0;
      c.badWhy = null;
      return false;
    }
    if (!c.badSince) c.badSince = now;
    c.badWhy = why;
    return now - c.badSince >= CFG.CLASS_VERIFY_FAIL_SEC * 1000;
  }

  // ---------- reminder actions (from renderer) ----------
  snooze() {
    const s = this.state;
    if (!s.untimed || s.round.snoozeCount >= CFG.SNOOZE_MAX) return false;
    s.round.snoozeCount++;
    s.untimed.snoozes++;
    s.snoozeUntil = Date.now() + CFG.SNOOZE_MS;
    this.reminderShowing = false;
    this.hooks.hideReminder();
    this.save();
    this.broadcast();
    return true;
  }
  reminderHidden() {
    this.reminderShowing = false;
    this.reminderHiddenAt = Date.now();
  }

  // ---------- dictionary mode (see DICT_* in CFG) ----------
  dictCapSec(now = Date.now()) {
    return new Date(now).getDay() === 6 ? CFG.DICT_SAT_SEC : CFG.DICT_OTHER_DAY_SEC;
  }
  dictUsedToday(now = Date.now()) {
    const d = this.state.dictDay;
    return d && d.date === dateKey(now) ? d.usedSec : 0;
  }
  // { ok, leftSec } or { ok: false, reason: 'limit' | 'busy', leftSec }
  dictGate(now = Date.now()) {
    const s = this.state;
    const leftSec = Math.max(0, this.dictCapSec(now) - this.dictUsedToday(now));
    if (s.dict) return { ok: true, leftSec };
    if (leftSec < 30) return { ok: false, reason: 'limit', leftSec };
    // A running timer is already use: look words up in the browser then. Class / wrap-up /
    // maintenance have their own rules and must end first.
    if (s.timed || s.cls || s.wrapup || s.maint) return { ok: false, reason: 'busy', leftSec };
    return { ok: true, leftSec };
  }
  startDict(now = Date.now()) {
    const s = this.state;
    if (!this.isChild()) return false;
    const gate = this.dictGate(now);
    if (s.dict) { this.hooks.openDict(); return true; }
    if (!gate.ok) { this.broadcast(); return false; }
    let fromRest = false;
    let restLeftSec = 0;
    if (this.restActive(now)) {
      fromRest = true;
      restLeftSec = Math.ceil((s.restEndAt - now) / 1000);
      if (s.musicBreak) this.endMusicBreak(now);
      s.restEndAt = 0; // paused; endDict puts it back with the lookup time added
      s.wrapupOffer = null;
      this.lockStreakSec = 0;
      this.hooks.onRestChanged(0);
    } else if (s.awaitReturn) {
      fromRest = true; // rest already done: only the lookup time is rested afterwards
      s.awaitReturn = false;
    } else if (s.untimed) {
      this.closeUntimed(now, 'dict');
    }
    s.candidate = null;
    s.dict = { startAt: now, endAt: now + gate.leftSec * 1000, fromRest, restLeftSec, awayAt: 0 };
    this.pushRecord({
      kind: 'event', type: '開始查單字', startAt: now, endAt: now, duration: 0, counted: false,
      flags: ['dict-start'].concat(fromRest ? ['started-during-rest'] : []),
      detail: fromRest ? { restLeftSec } : null,
    });
    this.save();
    this.hooks.hideReminder();
    this.reminderShowing = false;
    this.hooks.hideRest();
    this.hooks.openDict();
    this.broadcast();
    return true;
  }
  // reason: 'manual' | 'limit' | 'away' | 'app-closed' | 'maintenance' | 'identity-change'
  endDict(reason, atMs) {
    const s = this.state;
    const d = s.dict;
    if (!d) return false;
    const end = Math.max(d.startAt, Math.min(atMs || Date.now(), d.endAt));
    s.dict = null;
    const sec = Math.round((end - d.startAt) / 1000);
    s.dictDay = { date: dateKey(d.startAt), usedSec: (s.dictDay && s.dictDay.date === dateKey(d.startAt) ? s.dictDay.usedSec : 0) + sec };
    this.pushRecord({
      kind: 'dict', type: '查單字', startAt: d.startAt, endAt: end, duration: sec, counted: true, endReason: reason,
      flags: d.fromRest ? ['started-during-rest'] : [],
      detail: d.fromRest ? { restLeftSec: d.restLeftSec } : null,
    });
    if (this.hooks.closeDict) this.hooks.closeDict();
    if (d.fromRest) {
      // What was left of the rest plus the lookup itself (startRest caps at REST_MAX_SEC).
      const total = d.restLeftSec + sec;
      if (total > 0) this.startRest(total, end, 'round');
      else s.awaitReturn = true;
    } else {
      s.round.usedSec += sec;
      if (this.allowanceSec(end) <= 0) this.endRound(end);
    }
    this.lastTickAt = Date.now(); // the lookup was observed, not a sleep gap
    this.save();
    this.refreshRestScreen();
    this.broadcast();
    return true;
  }

  // ---------- music break (rest overlay steps aside for 60 s, once per rest) ----------
  // Listening to music is not "use", but the overlay blocks opening a music app.
  // The rest countdown keeps running; the break is logged so parents can see it.
  startMusicBreak() {
    const s = this.state;
    const now = Date.now();
    if (!this.isChild() || !this.restActive(now) || s.musicUsedThisRest || s.musicBreak) return false;
    s.musicUsedThisRest = true;
    s.musicBreak = { startAt: now, endAt: now + CFG.MUSIC_BREAK_SEC * 1000 };
    this.lockStreakSec = 0;
    this.save();
    this.hooks.hideRest();
    this.hooks.openMusicApp();
    this.broadcast();
    return true;
  }
  endMusicBreak(atMs) {
    const b = this.state.musicBreak;
    if (!b) return;
    this.state.musicBreak = null;
    const end = atMs || Date.now();
    this.pushRecord({
      kind: 'music', type: '休息中設定音樂', startAt: b.startAt, endAt: end,
      duration: Math.round((end - b.startAt) / 1000), counted: false,
    });
    this.save();
    this.refreshRestScreen();
  }

  refreshRestScreen() {
    if (!this.isChild()) return;
    const m = this.mode();
    if (m === 'rest' && !this.state.musicBreak) this.hooks.showRest();
    else this.hooks.hideRest();
  }

  // "繼續使用" on the rest overlay. Counting starts from here, via the normal poll.
  resumeFromRest() {
    const s = this.state;
    if (!s.awaitReturn || this.restActive()) return false;
    s.awaitReturn = false;
    this.save();
    this.refreshRestScreen();
    this.hooks.onRestEnded();
    this.broadcast();
    return true;
  }

  // ---------- parent maintenance (password checked in main.js / lib/parent-lock.js) ----------
  // Switches the guard off for MAINT_SEC: any rest is dropped, a running timer is paused,
  // untimed use so far stays on the round. Calling it again restarts the 30 minutes.
  startMaintenance(now = Date.now()) {
    if (!this.isChild()) return false;
    const s = this.state;
    if (s.maint) {
      s.maint.endAt = now + CFG.MAINT_SEC * 1000;
      this.save();
      this.broadcast();
      return true;
    }
    if (s.dict) this.endDict('maintenance', now); // before restWas: it may restore a paused rest
    const restWas = s.restEndAt > now ? Math.ceil((s.restEndAt - now) / 1000) : (s.awaitReturn ? 0 : null);
    if (s.musicBreak) this.endMusicBreak(now);
    if (s.cls) this.endClass('maintenance', now);
    if (s.wrapup) this.endWrapup('maintenance', now);
    if (s.untimed) this.closeUntimed(now, 'maintenance');
    s.candidate = null;
    let pausedTimer = false;
    if (s.timed && this.hooks.pauseTimer) pausedTimer = this.hooks.pauseTimer();
    s.restEndAt = 0;
    s.restReason = null;
    s.wrapupOffer = null;
    s.awaitReturn = false;
    s.musicUsedThisRest = false;
    this.lockStreakSec = 0;
    s.maint = { startAt: now, endAt: now + CFG.MAINT_SEC * 1000, pausedTimer };
    this.pushRecord({
      kind: 'event', type: '家長維修開始', startAt: now, endAt: now, duration: 0, counted: false,
      flags: ['maintenance'], detail: restWas !== null ? { restLeftSec: restWas } : null,
    });
    this.save();
    this.hooks.onRestChanged(0);
    this.hooks.hideReminder();
    this.reminderShowing = false;
    this.hooks.hideRest();
    this.broadcast();
    return true;
  }

  // reason: 'manual' | 'auto' | 'app-closed' | 'identity-change'
  endMaintenance(reason, atMs) {
    const s = this.state;
    const m = s.maint;
    if (!m) return false;
    const end = atMs || Math.min(Date.now(), m.endAt);
    s.maint = null;
    this.pushRecord({
      kind: 'event', type: '家長維修', startAt: m.startAt, endAt: end,
      duration: Math.round((end - m.startAt) / 1000), counted: false, endReason: reason,
      flags: ['maintenance'],
    });
    // Always the "繼續使用" screen. A timer paused for maintenance stays paused behind it
    // (tick only drops awaitReturn for a timer that is actually running).
    s.awaitReturn = true;
    this.lastTickAt = Date.now(); // the maintenance stretch is not a sleep gap
    this.save();
    this.refreshRestScreen();
    this.broadcast();
    return true;
  }

  // ---------- main loop ----------
  tick() {
    const s = this.state;
    const now = Date.now();
    this.tickCount++;
    const gapped = this.lastTickAt > 0 && now - this.lastTickAt > CFG.TICK_GAP_MS;
    this.lastTickAt = now;

    if (now - s.lastHeartbeat >= CFG.HEARTBEAT_MS) {
      s.lastHeartbeat = now;
      if (s.timed) s.timed.elapsedSec = this.hooks.getTimerElapsedSec();
      this.save();
    }
    if (!this.isChild()) return;

    if (s.maint) {
      if (now >= s.maint.endAt) this.endMaintenance('auto', s.maint.endAt);
      else this.broadcast();
      return;
    }

    // Woke from sleep / froze: close untimed use where it was last seen, BEFORE the poll
    // below refreshes lastActiveAt (that order caused the 10 h untimed stretch).
    if (gapped) {
      s.candidate = null;
      if (s.untimed) {
        const at = s.untimed.lastActiveAt;
        this.closeUntimed(at, 'sleep');
        if (!s.timed) {
          this.endRound(at);
          this.refreshRestScreen();
        }
      }
    }

    if (s.dict) {
      if (now >= s.dict.endAt) this.endDict('limit', s.dict.endAt);
      else if (this.tickCount % CFG.POLL_EVERY_TICKS === 0) {
        const focused = this.hooks.getDictFocused ? this.hooks.getDictFocused() : true;
        if (focused) s.dict.awayAt = 0;
        else if (!s.dict.awayAt) s.dict.awayAt = now;
        if (s.dict.awayAt && now - s.dict.awayAt >= CFG.DICT_AWAY_SEC * 1000) this.endDict('away', now);
      }
      this.broadcast();
      return;
    }
    if (s.cls) {
      if (now >= s.cls.endAt) this.endClass('auto');
      else if (this.tickCount % CFG.POLL_EVERY_TICKS === 0 && this.verifyClass(now)) this.endClass('verify-failed', now);
      else this.hooks.updateModeMini('📘 線上課', Math.ceil((s.cls.endAt - now) / 1000));
      this.broadcast();
      return;
    }
    if (s.wrapup) {
      if (now >= s.wrapup.endAt) this.endWrapup('auto');
      else this.hooks.updateModeMini('⏳ 收尾', Math.ceil((s.wrapup.endAt - now) / 1000));
      this.broadcast();
      return;
    }

    if (s.musicBreak && now >= s.musicBreak.endAt) this.endMusicBreak(s.musicBreak.endAt);

    if (s.restEndAt > 0 && now >= s.restEndAt) {
      s.restEndAt = 0;
      s.restReason = null;
      s.wrapupOffer = null;
      s.musicUsedThisRest = false;
      if (s.musicBreak) this.endMusicBreak(now);
      this.lockStreakSec = 0;
      // Keep the overlay up until the kid presses "繼續使用" (see awaitReturn).
      s.awaitReturn = true;
      this.save();
      this.refreshRestScreen();
    }
    if (s.awaitReturn) {
      const tInfo = s.timed ? this.hooks.getTimerInfo() : null;
      if (tInfo && tInfo.active && !tInfo.paused) {
        s.awaitReturn = false; // a timer got started some other way: it is use, overlay goes
        this.save();
        this.refreshRestScreen();
      } else {
        // No poll: nothing counts while the kid is away. Re-show if the window got lost.
        if (this.tickCount % CFG.POLL_EVERY_TICKS === 0) this.hooks.showRest();
        this.broadcast();
        return;
      }
    }
    if (s.wrapupOffer && now >= s.wrapupOffer.until) s.wrapupOffer = null;

    const isPollTick = this.tickCount % CFG.POLL_EVERY_TICKS === 0;
    if (isPollTick) this.poll(now);
    this.broadcast();
  }

  poll(now) {
    const s = this.state;
    const idleSec = this.hooks.getIdleSec();
    const inputActive = idleSec < CFG.ACTIVE_IDLE_SEC;
    // A visibly playing video counts as use for untimed detection only (eyes on screen,
    // hands off). Music / hidden videos do not report it; see lib/display-probe.js.
    const videoActive = this.hooks.getVideoActive ? this.hooks.getVideoActive() : false;
    const active = inputActive || videoActive;
    const timer = this.hooks.getTimerInfo();

    if (s.timed && timer.active && !timer.paused) return; // timing: nothing to detect

    if (this.restActive(now)) {
      if (s.musicBreak) return; // overlay stepped aside on purpose; no lock either
      this.hooks.showRest(); // idempotent; also restores a window that got closed somehow
      // Input only: a video still playing behind the rest overlay is not being watched.
      this.lockStreakSec = inputActive ? this.lockStreakSec + 5 : 0;
      if (this.lockStreakSec >= CFG.LOCK_STREAK_SEC) {
        this.lockStreakSec = 0;
        s.restEndAt = Math.min(s.restEndAt + CFG.LOCK_PENALTY_SEC * 1000, now + CFG.REST_MAX_SEC * 1000);
        this.pushRecord({
          kind: 'overtime', type: '休息中持續使用', startAt: now - CFG.LOCK_STREAK_SEC * 1000, endAt: now,
          duration: CFG.LOCK_STREAK_SEC, counted: true, flags: ['locked'],
        });
        this.save();
        this.hooks.onRestChanged(s.restEndAt);
        this.hooks.lockWorkstation();
      }
      return;
    }

    // Untimed detection (no timer, or timer paused).
    if (active) {
      if (s.untimed) {
        s.untimed.lastActiveAt = now;
        if (inputActive) s.untimed.inputPolls = (s.untimed.inputPolls || 0) + 1;
      } else if (s.candidate) {
        s.candidate.lastActiveAt = now;
        if (inputActive) s.candidate.inputPolls = (s.candidate.inputPolls || 0) + 1;
        if (now - s.candidate.firstActiveAt >= CFG.UNTIMED_CONFIRM_MS) {
          s.untimed = {
            startAt: s.candidate.firstActiveAt, lastActiveAt: now, snoozes: 0,
            activeSec: Math.round((now - s.candidate.firstActiveAt) / 1000),
            inputPolls: s.candidate.inputPolls || 0,
          };
          s.candidate = null;
          this.save();
        }
      } else {
        // Activity happened somewhere inside the last poll interval.
        s.candidate = { firstActiveAt: now - CFG.POLL_EVERY_TICKS * 1000, lastActiveAt: now, inputPolls: inputActive ? 1 : 0 };
      }
    } else if (s.candidate && now - s.candidate.lastActiveAt > CFG.CANDIDATE_DROP_MS) {
      s.candidate = null;
    }

    // Only time in use counts: input within IN_USE_IDLE_SEC, or a visible video.
    if (s.untimed && (idleSec < CFG.IN_USE_IDLE_SEC || videoActive)) {
      if (typeof s.untimed.activeSec !== 'number') s.untimed.activeSec = this.untimedUsedSec(now);
      else s.untimed.activeSec += CFG.POLL_EVERY_TICKS;
    }

    if (!s.untimed) return;

    if (now - s.untimed.lastActiveAt >= CFG.UNTIMED_IDLE_CLOSE_MS) {
      const at = s.untimed.lastActiveAt;
      this.closeUntimed(at, 'idle');
      if (s.timed) {
        this.save(); // paused timer keeps the round open
      } else {
        this.endRound(at);
        this.refreshRestScreen();
      }
      return;
    }

    const timedElapsed = s.timed ? timer.elapsedSec : 0;
    if (s.round.usedSec + this.untimedUsedSec(now) + timedElapsed >= CFG.ROUND_LIMIT_SEC) {
      this.closeUntimed(now, 'round-limit');
      if (s.timed) this.hooks.forceStopTimer('limit'); // ends the round via onTimerEnd
      else this.endRound(now);
      this.refreshRestScreen();
      return;
    }

    const snoozed = now < s.snoozeUntil;
    const repopReady = now - this.reminderHiddenAt >= CFG.REMINDER_REPOP_MS;
    if (!snoozed && !this.reminderShowing && repopReady) {
      this.reminderShowing = true;
      this.hooks.showReminder({
        snoozesLeft: Math.max(0, CFG.SNOOZE_MAX - s.round.snoozeCount),
        untimedSince: hhmm(s.untimed.startAt),
        allowanceMin: Math.floor(this.allowanceSec(now) / 60),
      });
    }
  }
}

module.exports = { UsageGuard, CFG };
