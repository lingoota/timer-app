// Parent password dialog (opened by lib/maintenance.js).
// 'unlock': password -> maintenance mode. 'set': set (first time) or change the password.
(function() {
    const el = (id) => document.getElementById(id);
    const title = el('title');
    const hint = el('hint');
    const pwOld = el('pw-old');
    const pwNew = el('pw-new');
    const pwNew2 = el('pw-new2');
    const msg = el('msg');
    const btnOk = el('btn-ok');
    const btnCancel = el('btn-cancel');
    let info = null;
    let busy = false;

    // Left open on the rest overlay, it would keep the overlay from taking focus back.
    const IDLE_CLOSE_MS = 90 * 1000;
    let idleTimer = null;
    function touch() {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => window.api.send('parent-dialog-close'), IDLE_CLOSE_MS);
    }
    ['keydown', 'mousedown', 'mousemove'].forEach((ev) => document.addEventListener(ev, touch));

    function setMsg(text, ok) {
        msg.textContent = text || '';
        msg.classList.toggle('ok', !!ok);
    }
    function show(input, on) {
        input.classList.toggle('hidden', !on);
        input.value = '';
    }

    function render() {
        setMsg('');
        const unlock = info.mode === 'unlock' && info.hasPassword;
        if (unlock) {
            title.textContent = '🔧 家長維修模式';
            hint.textContent = '輸入家長密碼後，30 分鐘內不計時、不休息。結束後孩子要按「繼續使用」才會開始計時。';
            show(pwOld, true);
            pwOld.placeholder = '家長密碼';
            show(pwNew, false);
            show(pwNew2, false);
        } else {
            title.textContent = info.hasPassword ? '🔑 變更家長密碼' : '🔑 設定家長密碼';
            hint.textContent = info.mode === 'unlock'
                ? '還沒有設定家長密碼，請先設定。兩台電腦共用同一組密碼。'
                : `兩台電腦共用同一組密碼，至少 ${info.minLen} 個字。`;
            show(pwOld, info.hasPassword);
            pwOld.placeholder = '目前的家長密碼';
            show(pwNew, true);
            show(pwNew2, true);
        }
        if (info.lockedSec > 0) setMsg(`密碼錯太多次，請 ${Math.ceil(info.lockedSec / 60)} 分鐘後再試`);
        const first = [pwOld, pwNew].find((i) => !i.classList.contains('hidden'));
        if (first) first.focus();
    }

    function failText(res) {
        if (res.reason === 'wrong') return `密碼不對（還可以試 ${res.triesLeft} 次）`;
        if (res.reason === 'locked') return `密碼錯太多次，請 ${Math.ceil(res.lockedSec / 60)} 分鐘後再試`;
        if (res.reason === 'too-short') return `新密碼至少要 ${res.minLen} 個字`;
        if (res.reason === 'not-child') return '這台電腦是家長模式，不需要維修模式';
        if (res.reason === 'no-password') return '還沒有設定家長密碼';
        return '發生錯誤，請再試一次';
    }

    async function submit() {
        if (busy) return;
        busy = true;
        btnOk.disabled = true;
        try {
            const unlock = info.mode === 'unlock' && info.hasPassword;
            if (unlock) {
                const res = await window.api.invoke('parent-unlock', pwOld.value);
                if (!res.ok) {
                    setMsg(failText(res));
                    pwOld.value = '';
                    pwOld.focus();
                }
                return; // on success main closes this window
            }
            if (pwNew.value !== pwNew2.value) {
                setMsg('兩次輸入的新密碼不一樣');
                return;
            }
            const res = await window.api.invoke('parent-set-password', { oldPassword: pwOld.value, newPassword: pwNew.value });
            if (!res.ok) {
                setMsg(failText(res));
                return;
            }
            const wasUnlock = info.mode === 'unlock';
            info = await window.api.invoke('parent-dialog-info');
            if (wasUnlock) {
                info.mode = 'unlock';
                render();
                setMsg('✅ 密碼已設定，請輸入密碼進入維修模式', true);
            } else {
                setMsg('✅ 密碼已設定（另一台電腦連上網後會自動同步）', true);
                setTimeout(() => window.api.send('parent-dialog-close'), 1800);
            }
        } finally {
            busy = false;
            btnOk.disabled = false;
        }
    }

    btnOk.addEventListener('click', submit);
    btnCancel.addEventListener('click', () => window.api.send('parent-dialog-close'));
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submit();
        else if (e.key === 'Escape') window.api.send('parent-dialog-close');
    });

    async function load() {
        info = await window.api.invoke('parent-dialog-info');
        render();
    }
    window.api.on('parent-dialog-mode', () => load());
    load();
    touch();
})();
