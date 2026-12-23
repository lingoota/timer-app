// Renderer side of the usage guard (lib/usage-guard.js in the main process).
// - keeps window.appState.guard in sync so the start button / time options can be gated
// - writes guard records to Firebase one at a time and acknowledges them
// - mirrors the rest end time to Firebase and reads it back on start
// - drives the 📘 online-class button and the one-line status under it
// Depends on: renderer.js (appState, appCheckStartButtonState, appShowToast, appReloadStats),
//             firebase-helpers.js (writeGuardRecord, setRestEndAt, getRestEndAt)
document.addEventListener('DOMContentLoaded', function() {
    const state = window.appState;
    const classBtn = document.getElementById('class-mode-btn');
    const statusLine = document.getElementById('guard-status-line');
    const USER_IDS = { user1: 'pinyu', user2: 'pinrong' };

    function toast(msg) {
        if (window.appShowToast) window.appShowToast(msg);
    }
    function mmss(sec) {
        const s = Math.max(0, sec);
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }
    function identity() {
        return localStorage.getItem('installedUser');
    }

    // ---------- state ----------
    window.api.on('guard-state', (snap) => {
        state.guard = snap;
        if (window.appCheckStartButtonState) window.appCheckStartButtonState();
        renderClassButton(snap);
        renderDictButton(snap);
        renderStatusLine(snap);
    });

    // ---------- dictionary button (lib/dict-window.js, guard.startDict) ----------
    const dictBtn = document.getElementById('dict-mode-btn');
    function renderDictButton(snap) {
        if (!dictBtn) return;
        const isChild = snap && snap.active;
        dictBtn.style.display = isChild ? '' : 'none';
        if (!isChild || !snap.dictGate) return;
        const g = snap.dictGate;
        if (snap.mode === 'dict') {
            dictBtn.disabled = false;
            dictBtn.textContent = '📖 結束查單字';
        } else if (!g.ok) {
            dictBtn.disabled = true;
            dictBtn.textContent = g.reason === 'limit' ? '📖 今天查單字的時間用完了' : '📖 查單字（計時中請直接用瀏覽器）';
        } else {
            dictBtn.disabled = false;
            dictBtn.textContent = `📖 查單字（今天還有 ${Math.floor(g.leftSec / 60)} 分）`;
        }
    }
    if (dictBtn) {
        dictBtn.addEventListener('click', () => {
            const snap = state.guard;
            if (!snap || !snap.active) return;
            window.api.send(snap.mode === 'dict' ? 'guard-end-dict' : 'guard-start-dict');
        });
    }

    // Why the class button does nothing right now (lesson slots, daily limit), or null.
    function classGateText(gate) {
        if (!gate || gate.ok) return null;
        if (gate.reason === 'limit') return '📘 今天的線上課已經上滿了';
        const d = new Date(gate.opensAt);
        const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        return `📘 線上課（${t} 起可以按）`;
    }
    window.appClassGateText = classGateText;

    function renderClassButton(snap) {
        if (!classBtn) return;
        const isChild = snap && snap.active;
        classBtn.parentElement.style.display = isChild ? '' : 'none';
        if (!isChild) return;
        const blocked = snap.mode !== 'class' ? classGateText(snap.classGate) : null;
        classBtn.disabled = !!blocked;
        if (snap.mode === 'class') {
            classBtn.textContent = `📘 結束線上課（剩 ${mmss(Math.ceil((snap.classEndAt - snap.now) / 1000))}）`;
            classBtn.classList.add('in-class');
        } else if (blocked) {
            confirmPending = false;
            classBtn.textContent = blocked;
            classBtn.classList.remove('in-class');
        } else if (!confirmPending) {
            classBtn.textContent = '📘 線上課';
            classBtn.classList.remove('in-class');
        }
        const reminderClassBtn = document.getElementById('reminder-class');
        if (reminderClassBtn) {
            reminderClassBtn.disabled = !!blocked;
            reminderClassBtn.textContent = blocked || '📘 我要上線上課';
        }
    }

    function renderStatusLine(snap) {
        if (!statusLine) return;
        if (!snap || !snap.active) {
            statusLine.textContent = '';
            return;
        }
        let text = '';
        if (snap.mode === 'maintenance') {
            const d = new Date(snap.maintEndAt);
            text = `🔧 家長維修中：不計時、不休息（${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 自動結束，系統匣選單可以提早結束）`;
        } else if (snap.mode === 'rest' && snap.musicBreakRemainingSec > 0) {
            text = `🎧 設定音樂中，${snap.musicBreakRemainingSec} 秒後回到休息畫面（休息還有 ${mmss(snap.restRemainingSec)}）`;
        } else if (snap.mode === 'rest' && snap.restDone) {
            text = '✅ 休息結束，按休息畫面上的「繼續使用」就可以開始';
        } else if (snap.mode === 'rest') {
            text = `😴 休息中，還有 ${mmss(snap.restRemainingSec)}`;
        } else if (snap.mode === 'class' && snap.classVerifyFailing) {
            const f = snap.classVerifyFailing;
            const what = f.why === 'no-mic' ? '沒偵測到瀏覽器在用麥克風' : f.why === 'not-browser' ? '最前面的視窗不是上課的瀏覽器或筆記' : '最前面的頁面不是 Engoo';
            text = `⚠️ ${what}，再 ${Math.max(0, f.limitSec - f.sinceSec)} 秒會結束線上課`;
        } else if (snap.mode === 'class') {
            text = '📘 線上課中：不計時、不提醒，下課後休息 5 分鐘';
        } else if (snap.mode === 'dict') {
            text = `📖 查單字中，剩 ${mmss(Math.ceil((snap.dictEndAt - snap.now) / 1000))}（算使用時間；視窗離開最前面 1 分鐘就結束）`;
        } else if (snap.mode === 'wrapup') {
            text = `⏳ 收尾中，剩 ${mmss(Math.ceil((snap.wrapupEndAt - snap.now) / 1000))}`;
        } else if (snap.roundUsedSec >= 60) {
            text = `這一輪已用 ${Math.floor(snap.roundUsedSec / 60)} 分，還可以計時 ${Math.floor((snap.allowanceSec + 30) / 60)} 分`;
        }
        statusLine.textContent = text;
    }

    // ---------- online class button ----------
    // While a timer is running, the first click only arms the button (switching ends the
    // current session), so a stray click does not cut a session short.
    let confirmPending = false;
    let confirmTimer = null;
    if (classBtn) {
        classBtn.addEventListener('click', () => {
            const snap = state.guard;
            if (!snap || !snap.active) return;
            if (snap.mode === 'class') {
                window.api.send('guard-end-class');
                return;
            }
            if (snap.mode === 'timing' && !confirmPending) {
                confirmPending = true;
                classBtn.textContent = '📘 再按一次：結束目前計時並開始線上課';
                clearTimeout(confirmTimer);
                confirmTimer = setTimeout(() => { confirmPending = false; }, 4000);
                return;
            }
            confirmPending = false;
            clearTimeout(confirmTimer);
            // main hides the main window and shows the class countdown in the mini window
            window.api.send('guard-start-class');
        });
    }

    // ---------- records ----------
    // Serial queue: one Firestore write at a time, skipping ids already in flight.
    const inFlight = new Set();
    let chain = Promise.resolve();
    let reloadTimer = null;

    window.api.on('guard-record', (rec) => {
        if (!rec || inFlight.has(rec.id)) return;
        inFlight.add(rec.id);
        chain = chain.then(async () => {
            try {
                await window.writeGuardRecord(rec);
                window.api.send('guard-record-ack', rec.id);
                document.dispatchEvent(new CustomEvent('guard-record-written', { detail: rec }));
                clearTimeout(reloadTimer);
                reloadTimer = setTimeout(() => {
                    if (window.appReloadStats) window.appReloadStats();
                }, 800);
            } catch (e) {
                console.error('❌ 寫入使用記錄失敗（稍後重送）:', e);
            } finally {
                inFlight.delete(rec.id);
            }
        });
    });

    // ---------- rest sync ----------
    window.api.on('guard-rest-sync', (ms) => {
        const userId = USER_IDS[identity()];
        if (userId && window.setRestEndAt) window.setRestEndAt(userId, ms);
    });

    window.api.on('guard-rest-ended', () => toast('休息時間結束，可以重新計時了！'));

    // ---------- browser extension totals (lib/ext-bridge.js) ----------
    // Reports arrive every minute per browser; upload a day's numbers when they changed,
    // at most every WEB_WRITE_MS, so a day of watching costs ~100 writes, not 1400.
    const WEB_WRITE_MS = 5 * 60 * 1000;
    const webWritten = {}; // `${browser}|${date}` -> { json, at }
    window.api.on('ext-report', (report) => {
        const userId = USER_IDS[identity()];
        if (!userId || !window.writeWebUsage || !report) return;
        const now = Date.now();
        for (const [date, totals] of Object.entries(report.days || {})) {
            const key = `${report.browser}|${date}`;
            const data = { ...totals, extVersion: report.extVersion, diskVersion: report.diskVersion };
            const json = JSON.stringify(data);
            const last = webWritten[key];
            if (last && (last.json === json || now - last.at < WEB_WRITE_MS)) continue;
            webWritten[key] = { json, at: now };
            window.writeWebUsage(userId, date, report.browser, data)
                .catch((e) => {
                    console.error('web usage upload failed:', e);
                    delete webWritten[key]; // retry on the next report
                });
        }
    });

    // ---------- parent password (lib/parent-lock.js) ----------
    // Main keeps the hash; this side only moves the record to and from Firebase.
    window.api.on('parent-lock-upload', (record) => {
        if (!window.setParentLock || !record) return;
        window.setParentLock(record)
            .then(() => window.api.send('parent-lock-uploaded', record.updatedAt))
            .catch((e) => console.error('parent password upload failed (retried later):', e));
    });
    async function pullParentLock() {
        if (!window.getParentLock) return;
        try {
            const rec = await window.getParentLock();
            if (rec) window.api.send('parent-lock-remote', rec);
        } catch (e) {
            console.error('parent password read failed:', e);
        }
    }

    async function pullRemoteRest() {
        const userId = USER_IDS[identity()];
        if (!userId || !window.getRestEndAt) return;
        const ms = await window.getRestEndAt(userId);
        if (ms && ms > Date.now()) window.api.send('guard-remote-rest', ms);
    }

    // ---------- start ----------
    window.api.send('guard-ready');
    window.api.invoke('guard-get-state').then((snap) => {
        state.guard = snap;
        if (window.appCheckStartButtonState) window.appCheckStartButtonState();
        renderClassButton(snap);
        renderDictButton(snap);
        renderStatusLine(snap);
    });
    pullRemoteRest();
    pullParentLock();
    // Retry records that failed to write (offline, Firebase not ready yet); also picks up a
    // password changed on the other PC.
    setInterval(() => {
        window.api.send('guard-ready');
        pullParentLock();
    }, 5 * 60 * 1000);
});
