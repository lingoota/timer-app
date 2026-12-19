document.addEventListener('DOMContentLoaded', function() {
    console.log('🚀 DOM loaded, starting app initialization...');
    
    // 更新為新的Google Apps Script Web App URL
    const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxZOZNixqmMai8690QgbuitEQKk2hZGTU4O_YFlRw_NeO2A3FfmZg5WycWwCIb8BCkf0Q/exec';
    
    // DOM 元素
    const dom = {
        timeDisplay: document.getElementById('time-display'),
        userDisplay: document.getElementById('user-display'),
        startBtn: document.getElementById('start-btn'),
        pauseBtn: document.getElementById('pause-btn'),
        resetBtn: document.getElementById('reset-btn'),
        progressBar: document.getElementById('progress-bar'),
        user1Btn: document.getElementById('user1'),
        user2Btn: document.getElementById('user2'),
        // 用戶選擇相關
        userSelectionOverlay: document.getElementById('user-selection-overlay'),
        selectUser1Btn: document.getElementById('select-user1'),
        selectUser2Btn: document.getElementById('select-user2'),
        currentUserName: document.getElementById('current-user-name'),
        userSettingsBtn: document.getElementById('user-settings'),
        // 計時提醒相關
        timerReminderOverlay: document.getElementById('timer-reminder-overlay'),
        reminderStartTimerBtn: document.getElementById('reminder-start-timer'),
        reminderSnoozeBtn: document.getElementById('reminder-snooze'),
        user1Total: document.getElementById('user1-total'),
        user2Total: document.getElementById('user2-total'),
        user1Sessions: document.getElementById('user1-sessions'),
        user2Sessions: document.getElementById('user2-sessions'),
        totalTime: document.getElementById('total-time'),
        sandAnimation: document.getElementById('sand-animation'),
        completedAnimation: document.getElementById('completed-animation'),
        timeButtons: document.querySelectorAll('.time-btn'),
        customTimeInput: document.getElementById('custom-time-input'),
        customMinutesInput: document.getElementById('custom-minutes'),
        confirmCustomTimeBtn: document.getElementById('confirm-custom-time'),
        customTimeBtn: document.querySelector('.custom-time-btn'),
        syncStatus: document.getElementById('sync-status'),
        toast: document.getElementById('toast'),
        refreshBtn: document.getElementById('refresh-btn'),
        soundToggle: document.getElementById('sound-toggle'),
        achievementBadge: document.getElementById('achievement-badge'),
        achievementText: document.getElementById('achievement-text'),
        exportBtn: document.getElementById('export-btn'),
        exportModal: document.getElementById('export-modal'),
        modalClose: document.getElementById('modal-close'),
        exportCsvBtn: document.getElementById('export-csv'),
        exportJsonBtn: document.getElementById('export-json'),
        chartsBtn: document.getElementById('charts-btn'),
        chartsModal: document.getElementById('charts-modal'),
        chartsModalClose: document.getElementById('charts-modal-close'),
        dailyPieChart: document.getElementById('daily-pie-chart'),
        userComparisonChart: document.getElementById('user-comparison-chart'),
        historyTrendChart: document.getElementById('history-trend-chart'),
        dailyChartLegend: document.getElementById('daily-chart-legend'),
        summaryPinyu: document.getElementById('summary-pinyu'),
        summaryPinrong: document.getElementById('summary-pinrong'),
        summaryTotal: document.getElementById('summary-total'),
        themeToggle: document.getElementById('theme-toggle'),
        container: document.querySelector('.container'),
        alarmStopButton: document.getElementById('alarm-stop-button'),
        stopAlarmBtn: document.getElementById('stop-alarm-btn'),
        screenOffAlarmBtn: document.getElementById('screen-off-alarm-btn'),
        screenOffBtn: document.getElementById('screen-off-btn'),
        settingsToggle: document.getElementById('settings-toggle'),
        settingsPanel: document.getElementById('settings-panel'),
    };
    
    // 狀態變數
    // 注意：v2.0.0-beta.19 起，計時 tick 由 main 進程負責（不被 Chromium 節流）
    // renderer 只持有顯示用的快照（isRunning / isPaused / timeLeft）
    const state = {
        timeLeft: 0,
        totalDuration: 0,
        isRunning: false,   // 顯示用：是否進行中（不含暫停）
        isPaused: false,    // 顯示用：是否暫停（按開始 → 視為 resume 而非新開始）
        selectedUser: null,
        selectedCategory: null,
        user1TotalTime: 0,
        user2TotalTime: 0,
        user1SessionCount: 0,
        user2SessionCount: 0,
        startTimestamp: null,
        soundEnabled: true,
        achievementTimeout: null,
        isMiniMode: false,
        isDarkMode: false,
        alarmAudio: null, // 用於追蹤警報音效
        alarmTimeout: null, // 用於自動停止1分鐘警報
        isParentMode: false,  // 新增：家長觀察模式
        guard: null, // main 進程 usage guard 的最新快照（休息／本輪額度／線上課），guard-client.js 更新
        alarmCycleTimeout: null, // 警報循環定時器
        alarmCycleActive: false, // 警報循環是否激活
        alarmCycleCount: 0, // 警報循環次數計數
        alarmCycleStartTime: null, // 警報循環開始時間（用於上限判斷）
        alarmMaxDuration: 20 * 60 * 1000, // 警報最長持續時間（20分鐘），超過自動停止避免沒人時無止盡循環
        // 用戶活動類別時間追蹤
        user1CategoryTime: {},
        user2CategoryTime: {},
    };
    
    // 暴露共享物件供拆分模組使用
    window.appDom = dom;
    window.appState = state;
    window.appScriptUrl = SCRIPT_URL;

    // 進度條設定
    const radius = 95;
    const circumference = 2 * Math.PI * radius;
    dom.progressBar.style.strokeDasharray = circumference;
    dom.progressBar.style.strokeDashoffset = circumference;
    
    // 成就系統
    const achievements = [
        { threshold: 300, message: '🌱 專注新手!', icon: '🌱' },
        { threshold: 900, message: '⭐ 專注達人!', icon: '⭐' },
        { threshold: 1800, message: '👑 專注大師!', icon: '👑' },
        { threshold: 3600, message: '🏆 專注王者!', icon: '🏆' }
    ];
    
    // 初始化
    console.log('開始初始化...');
    loadLocalBackup();
    updateStatsDisplay();
    initializeTheme();
    
    // 延遲執行用戶選擇初始化，確保DOM完全載入
    setTimeout(() => {
        console.log('開始初始化用戶選擇...');
        initializeUserSelection();
    }, 100);
    
    // 延遲載入雲端數據，讓本地數據先顯示
    setTimeout(() => {
        loadDataFromSheets();
    }, 500);
    
    // 監聽主進程的計時狀態檢查請求
    window.api.on('check-timer-status', (actionType) => {
        console.log('收到計時狀態檢查請求:', actionType, '當前計時狀態:', state.isRunning, '迷你模式:', state.isMiniMode);
        
        // 回應當前的計時狀態和操作類型
        window.api.send('timer-status-response', state.isRunning, actionType);
        
        // 根據操作類型和計時狀態決定界面行為
        if (actionType === 'close') {
            // 關閉按鈕：隱藏到工具列，不需要界面變化
            console.log('關閉按鈕：窗口將隱藏到工具列');
        } else if (actionType === 'minimize') {
            // 最小化按鈕：如果在計時，主進程會開迷你視窗
            if (state.isRunning) {
                console.log('計時運行中，主進程將開啟迷你視窗');
            } else {
                console.log('未在計時，將正常最小化到工作列');
            }
        }
    });

    // 主進程請求迷你模式的計時資料
    window.api.on('request-mini-mode-data', () => {
        if (state.isRunning && !state.isMiniMode) {
            const minutes = Math.floor(state.timeLeft / 60);
            const seconds = state.timeLeft % 60;
            const timeString = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
            const userName = state.selectedUser === 'user1' ? '品瑜' : '品榕';
            state.isMiniMode = true;
            window.api.send('enter-mini-mode', timeString, userName);
            console.log('已發送迷你模式資料');
        }
    });

    // 監聯從迷你模式恢復的事件
    window.api.on('timer-restored', () => {
        console.log('收到恢復正常模式事件');
        if (state.isMiniMode) {
            state.isMiniMode = false;
            console.log('已恢復正常模式');
        }
    });
    
    // 監聽全局快捷鍵事件
    window.api.on('global-shortcut', (action) => {
        console.log('收到全局快捷鍵事件:', action);
        
        switch (action) {
            case 'start-pause':
                handleStartPauseShortcut();
                break;
            case 'toggle-mini':
                handleToggleMiniShortcut();
                break;
            case 'reset':
                handleResetShortcut();
                break;
            case 'pause':
                // 迷你視窗的暫停/繼續
                if (state.isRunning) {
                    dom.pauseBtn.click();
                } else if (state.timeLeft > 0 && state.timeLeft < state.totalDuration) {
                    dom.startBtn.click();
                }
                break;
            case 'stop':
                // 迷你視窗的結束計時
                dom.resetBtn.click();
                break;
        }
    });
    
    // 驗證自定義時間輸入
    function validateCustomTime(minutes) {
        if (isNaN(minutes) || minutes === null || minutes === undefined) {
            showToast('請輸入有效的數字');
            return false;
        }
        
        if (minutes < 1) {
            showToast('時間不能少於1分鐘');
            return false;
        }
        
        if (minutes > 30) {
            showToast('時間不能超過30分鐘');
            return false;
        }

        // 本輪剩餘額度（扣掉未計時使用）
        const guard = state.guard && state.guard.active ? state.guard : null;
        if (guard) {
            const allowanceMin = Math.floor((guard.allowanceSec + 30) / 60);
            if (minutes > allowanceMin) {
                showToast(`這一輪只剩 ${allowanceMin} 分鐘可以用`);
                return false;
            }
        }

        return true;
    }
    
    // 檢查開始按鈕狀態
    // 休息／線上課／收尾／本輪剩餘額度都由 main 進程的 usage guard 決定（state.guard 快照），
    // renderer 不再自己記休息時間，重新載入也清不掉。
    function checkStartButtonState() {
        // 檢查基本條件
        const basicConditionsMet = state.selectedUser && state.selectedCategory && state.totalDuration > 0 && !state.isRunning;
        const guard = state.guard && state.guard.active ? state.guard : null;
        updateTimeButtonsForAllowance(guard);

        let blockedText = null;
        if (guard && !state.isPaused) {
            if (guard.mode === 'rest' && guard.restDone) {
                blockedText = '請先按休息畫面的「繼續使用」';
            } else if (guard.mode === 'rest') {
                const totalSec = guard.restRemainingSec;
                const min = Math.floor(totalSec / 60);
                const sec = totalSec % 60;
                blockedText = min > 0 ? `休息中 ${min}分${sec}秒` : `休息中 ${sec}秒`;
            } else if (guard.mode === 'class') {
                blockedText = '線上課中';
            } else if (guard.mode === 'wrapup') {
                blockedText = '收尾中';
            } else if (guard.mode === 'maintenance') {
                blockedText = '家長維修中';
            } else if (state.totalDuration > guard.allowanceSec + 30) {
                blockedText = `本輪只剩 ${Math.floor(guard.allowanceSec / 60)} 分`;
            }
        }

        if (basicConditionsMet && !blockedText) {
            dom.startBtn.disabled = false;
            dom.startBtn.classList.add('active');
            dom.startBtn.textContent = '開始';
        } else {
            dom.startBtn.disabled = true;
            dom.startBtn.classList.remove('active');
            dom.startBtn.textContent = (basicConditionsMet && blockedText) ? blockedText : '開始';
        }
    }
    window.appCheckStartButtonState = checkStartButtonState;

    // 一輪最多 30 分：已用掉的（含未計時使用）扣掉後，超過剩餘額度的時間選項變灰
    function updateTimeButtonsForAllowance(guard) {
        const allowanceMin = guard ? Math.floor((guard.allowanceSec + 30) / 60) : 30;
        dom.timeButtons.forEach(btn => {
            if (btn.dataset.max === '1') {
                updateMaxButton(btn, allowanceMin);
                return;
            }
            const m = parseInt(btn.dataset.minutes);
            if (isNaN(m)) return; // 「其他」：由輸入驗證把關
            btn.disabled = !state.isRunning && m > allowanceMin;
            btn.classList.toggle('over-allowance', m > allowanceMin);
        });
        if (dom.customMinutesInput) dom.customMinutesInput.max = String(Math.max(1, Math.min(30, allowanceMin)));
    }

    // The 30-min button becomes "最多 N分鐘" when the round has less left, so a kid never
    // drops from 30 straight to 20 after a few minutes of untimed use (2026-11-14 request).
    function updateMaxButton(btn, allowanceMin) {
        if (state.isRunning || state.isPaused) return; // a set timer keeps its duration
        const cap = Math.min(30, allowanceMin);
        const minutes = Math.max(1, cap);
        if (btn.dataset.minutes !== String(minutes)) {
            btn.dataset.minutes = String(minutes);
            btn.textContent = cap >= 30 ? '30分鐘' : `最多 ${minutes}分鐘`;
            // Already selected: follow the shrinking allowance so 開始 stays usable.
            if (btn.classList.contains('active')) {
                state.totalDuration = minutes * 60;
                state.timeLeft = state.totalDuration;
                updateDisplay();
                updateProgressBar();
            }
        }
        btn.disabled = cap < 1;
        btn.classList.toggle('over-allowance', cap < 1);
    }
    
    // 齒輪設定面板展開/收折
    if (dom.settingsToggle && dom.settingsPanel) {
        dom.settingsToggle.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            dom.settingsPanel.classList.toggle('hidden');
        });
    }

    // 點擊面板外部 → 收折面板
    document.addEventListener('click', function(e) {
        if (!dom.settingsPanel.classList.contains('hidden')) {
            // 檢查點擊是否在整個 settings-wrapper 內（包含齒輪按鈕和面板）
            const settingsWrapper = dom.settingsToggle ? dom.settingsToggle.closest('.settings-wrapper') : null;
            if (settingsWrapper && !settingsWrapper.contains(e.target)) {
                dom.settingsPanel.classList.add('hidden');
            }
        }
    });

    // 聲音控制
    dom.soundToggle.addEventListener('click', function() {
        state.soundEnabled = !state.soundEnabled;
        if (state.soundEnabled) {
            dom.soundToggle.innerHTML = '🔊<span class="feature-label">聲音</span>';
            dom.soundToggle.classList.remove('muted');
            showToast('聲音已開啟');
        } else {
            dom.soundToggle.innerHTML = '🔇<span class="feature-label">靜音</span>';
            dom.soundToggle.classList.add('muted');
            showToast('聲音已關閉');
        }
        localStorage.setItem('soundEnabled', state.soundEnabled);
    });

    // 從本地存儲載入聲音設定
    const savedSoundSetting = localStorage.getItem('soundEnabled');
    if (savedSoundSetting !== null) {
        state.soundEnabled = savedSoundSetting === 'true';
        if (!state.soundEnabled) {
            dom.soundToggle.innerHTML = '🔇<span class="feature-label">靜音</span>';
            dom.soundToggle.classList.add('muted');
        }
    }
    
    // 活動類別選擇器
    const categoryButtons = document.querySelectorAll('.category-btn');
    categoryButtons.forEach(btn => {
        btn.addEventListener('click', function() {
            if (!state.isRunning) {
                categoryButtons.forEach(b => b.classList.remove('active'));
                this.classList.add('active');
                
                state.selectedCategory = this.dataset.category;
                checkStartButtonState();
                
                if (!state.selectedUser) {
                    showToast('請選擇使用者');
                } else if (!state.selectedCategory) {
                    showToast('請選擇活動類別');
                } else if (state.totalDuration === 0) {
                    showToast('請選擇時間');
                }
            }
        });
    });
    
    // 時間選擇器
    dom.timeButtons.forEach(btn => {
        btn.addEventListener('click', function() {
            if (!state.isRunning) {
                dom.timeButtons.forEach(b => b.classList.remove('active'));
                this.classList.add('active');

                // 改變時間 → 視為新計時，清除暫停狀態
                state.isPaused = false;

                const minutesData = this.dataset.minutes;

                if (minutesData === 'custom') {
                    // 顯示自定義時間輸入框
                    dom.customTimeInput.classList.remove('hidden');
                    dom.customMinutesInput.focus();
                    // 重置計時器狀態，等待用戶輸入
                    state.totalDuration = 0;
                    state.timeLeft = 0;
                } else {
                    // 隱藏自定義時間輸入框
                    dom.customTimeInput.classList.add('hidden');

                    const minutes = parseInt(minutesData);
                    state.totalDuration = minutes * 60;
                    state.timeLeft = state.totalDuration;
                    updateDisplay();
                    updateProgressBar();
                }
                
                checkStartButtonState();
                
                if (!state.selectedUser) {
                    showToast('請選擇使用者');
                }
            }
        });
    });
    
    // 自定義時間確認按鈕
    dom.confirmCustomTimeBtn.addEventListener('click', function() {
        const customMinutes = parseInt(dom.customMinutesInput.value);

        if (validateCustomTime(customMinutes)) {
            state.isPaused = false; // 改變時間 → 視為新計時
            state.totalDuration = customMinutes * 60;
            state.timeLeft = state.totalDuration;
            updateDisplay();
            updateProgressBar();
            
            // 隱藏輸入框
            dom.customTimeInput.classList.add('hidden');
            
            // 更新「其他」按鈕顯示
            dom.customTimeBtn.textContent = `其他 (${customMinutes}分)`;
            
            checkStartButtonState();
            showToast(`已設定 ${customMinutes} 分鐘`);
        }
    });
    
    // 自定義時間輸入框 Enter 鍵支持
    dom.customMinutesInput.addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            dom.confirmCustomTimeBtn.click();
        }
    });
    
    // 自定義時間輸入框失去焦點時的處理
    dom.customMinutesInput.addEventListener('blur', function() {
        // 如果用戶點擊了其他地方，可以選擇隱藏輸入框或保持顯示
        // 這裡我們選擇保持顯示，讓用戶有機會重新輸入
    });
    
    // 舊的用戶選擇按鈕已移除，現在使用啟動時選擇 + 記憶功能
    
    // 重新整理按鈕
    dom.refreshBtn.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        
        console.log("重新載入按鈕被點擊");
        
        dom.refreshBtn.style.transform = 'rotate(360deg)';
        dom.refreshBtn.style.transition = 'transform 1s ease';
        updateSyncStatus('重新載入中...', true);
        
        // 強制從Google Sheets重新載入數據
        loadDataFromSheets();
        
        setTimeout(() => {
            dom.refreshBtn.style.transform = '';
        }, 1000);
    });
    
    // 圖表 + 匯出事件已移至 charts.js
    
    // 主題切換按鈕事件
    dom.themeToggle.addEventListener('click', function(e) {
        console.log('Theme toggle button clicked!');
        e.preventDefault();
        e.stopPropagation();
        toggleTheme();
    });
    
    // 開始按鈕（新計時 or 從暫停繼續）
    dom.startBtn.addEventListener('click', async function() {
        if (state.selectedUser && state.timeLeft > 0 && !state.isRunning) {
            stopAlarmSound(); // 停止可能在播放的警報
            const isResume = state.isPaused;
            state.isRunning = true;
            state.isPaused = false;
            dom.startBtn.disabled = true;
            dom.startBtn.classList.remove('active');
            dom.pauseBtn.disabled = false;
            dom.resetBtn.disabled = false;

            // 放大使用者名稱
            dom.userDisplay.classList.add('timing');

            dom.sandAnimation.style.display = 'block';
            startSandAnimation();

            if (state.soundEnabled) {
                playSound('start');
            }

            if (isResume) {
                // 從暫停繼續：通知 main 計時器恢復 tick，不重置 startTimestamp
                window.api.send('timer-resume');
                showToast('計時已繼續');
            } else {
                // 新開始：通知 main 啟動計時，把參數一起傳過去
                state.startTimestamp = new Date();
                window.api.send('timer-start', {
                    totalDuration: state.totalDuration,
                    user: state.selectedUser,
                    category: state.selectedCategory,
                    startTimestamp: state.startTimestamp.toISOString(),
                });
                showToast(`${state.selectedUser === 'user1' ? '品瑜' : '品榕'}的計時開始!`);
            }

            // 更新 Firebase 即時計時狀態
            const userId = state.selectedUser === 'user1' ? 'pinyu' : 'pinrong';
            if (window.updateLiveTimerStatus) {
                // resume 時 startTime 要回推（已過時間扣回去），讓家長監控算的剩餘時間正確
                const elapsedSec = state.totalDuration - state.timeLeft;
                window.updateLiveTimerStatus(userId, {
                    isRunning: true,
                    startTime: Date.now() - elapsedSec * 1000,
                    totalDuration: state.totalDuration,
                    category: state.selectedCategory
                });
            }

            // 新計時時延遲進入迷你模式（resume 時若已在迷你模式則不需要）
            if (!isResume) {
                setTimeout(() => {
                    enterMiniMode();
                }, 1000);
            }
        }
    });
    
    // 暫停按鈕（通知 main 計時器暫停，state.isPaused=true 用於下次按開始時判斷 resume）
    dom.pauseBtn.addEventListener('click', function() {
        if (state.isRunning) {
            stopAlarmSound(); // 停止可能在播放的警報
            state.isRunning = false;
            state.isPaused = true;
            window.api.send('timer-pause');

            dom.startBtn.disabled = false;
            dom.startBtn.classList.add('active');
            dom.pauseBtn.disabled = true;

            // 恢復使用者名稱大小
            dom.userDisplay.classList.remove('timing');

            dom.sandAnimation.style.display = 'none';

            if (state.soundEnabled) {
                playSound('pause');
            }

            showToast('計時已暫停');

            // 更新 Firebase 即時計時狀態（停止計時）
            const userId = state.selectedUser === 'user1' ? 'pinyu' : 'pinrong';
            if (window.updateLiveTimerStatus) {
                window.updateLiveTimerStatus(userId, { isRunning: false });
            }
        }
    });
    
    // 重置按鈕
    dom.resetBtn.addEventListener('click', function() {
        // 休息與記錄由 main 進程處理：只有進行中／暫停中的重置才算用掉時間（resetMainTimer 判斷）
        stopAlarmSound(); // 停止警報
        state.isRunning = false;
        state.isPaused = false;
        window.api.send('timer-reset');
        state.timeLeft = state.totalDuration;
        updateDisplay();
        updateProgressBar();
        
        dom.startBtn.disabled = false;
        dom.startBtn.classList.add('active');
        dom.pauseBtn.disabled = true;
        dom.resetBtn.disabled = true;
        
        // 恢復使用者名稱大小
        dom.userDisplay.classList.remove('timing');
        
        dom.sandAnimation.style.display = 'none';
        dom.completedAnimation.style.display = 'none';
        
        // 退出迷你模式
        if (state.isMiniMode) {
            exitMiniMode();
        }
        
        if (state.soundEnabled) {
            playSound('reset');
        }

        showToast('計時已重置');

        // 更新 Firebase 即時計時狀態（停止計時）
        const userId = state.selectedUser === 'user1' ? 'pinyu' : 'pinrong';
        if (window.updateLiveTimerStatus) {
            window.updateLiveTimerStatus(userId, { isRunning: false });
        }
    });

    // 停止警報按鈕
    dom.stopAlarmBtn.addEventListener('click', function() {
        stopAlarmSound();
        showToast('警報已停止');
    });

    // 關閉螢幕按鈕（警報區域）
    if (dom.screenOffAlarmBtn) {
        dom.screenOffAlarmBtn.addEventListener('click', function() {
            stopAlarmSound();
            window.api.send('turn-off-screen');
            showToast('螢幕已關閉，動滑鼠或按鍵盤即可恢復');
        });
    }

    // 關閉螢幕按鈕（計時器旁）
    if (dom.screenOffBtn) {
        dom.screenOffBtn.addEventListener('click', function() {
            window.api.send('turn-off-screen');
            showToast('螢幕已關閉，動滑鼠或按鍵盤即可恢復');
        });
    }

    // 主計時 tick 由 main 進程廣播（不被 Chromium 節流）
    // renderer 收到 tick 後只負責更新顯示
    window.api.on('timer-tick', (payload) => {
        if (!payload) return;
        state.timeLeft = payload.remainingSec;
        updateDisplay();
        updateProgressBar();
        if (state.isRunning && !state.isPaused) {
            updateSandAnimation();
        }
    });

    // 計時完成（由 main 主動觸發，視窗置頂與恢復已由 main 處理）
    window.api.on('timer-completed', (snapshot) => {
        if (!snapshot) return;
        state.isRunning = false;
        state.isPaused = false;
        state.timeLeft = 0;

        // 恢復使用者名稱大小
        dom.userDisplay.classList.remove('timing');

        const completedUser = snapshot.user;

        // 休息、記錄（含開始／結束時間）都由 main 進程的 usage guard 處理：
        // 它會發 guard-record 給 guard-client.js 寫進 Firebase，寫完再重新載入統計。
        // 時間到的提醒改由全螢幕休息畫面負責，不再跑 20 分鐘的循環警報。

        checkAchievements();

        dom.sandAnimation.style.display = 'none';
        dom.completedAnimation.style.display = 'block';
        dom.completedAnimation.classList.add('fade-in-out');

        dom.startBtn.disabled = true;
        dom.startBtn.classList.remove('active');
        dom.pauseBtn.disabled = true;
        dom.resetBtn.disabled = false;

        // 更新 Firebase 即時計時狀態（計時完成）
        const userId = completedUser === 'user1' ? 'pinyu' : 'pinrong';
        if (window.updateLiveTimerStatus) {
            window.updateLiveTimerStatus(userId, { isRunning: false });
        }

        playCompletionEffect();

        showToast('時間到! 🎉');

        setTimeout(() => {
            dom.completedAnimation.style.display = 'none';
            dom.completedAnimation.classList.remove('fade-in-out');
        }, 2000);
    });

    // 從迷你視窗暫停 → 同步主視窗 UI
    window.api.on('timer-paused-by-mini', () => {
        if (state.isRunning) {
            state.isRunning = false;
            state.isPaused = true;
            dom.startBtn.disabled = false;
            dom.startBtn.classList.add('active');
            dom.pauseBtn.disabled = true;
            dom.userDisplay.classList.remove('timing');
            dom.sandAnimation.style.display = 'none';
            if (state.soundEnabled) playSound('pause');
            showToast('計時已暫停');
            const userId = state.selectedUser === 'user1' ? 'pinyu' : 'pinrong';
            if (window.updateLiveTimerStatus) {
                window.updateLiveTimerStatus(userId, { isRunning: false });
            }
        }
    });

    // 從迷你視窗繼續 → 同步主視窗 UI
    window.api.on('timer-resumed-by-mini', () => {
        if (state.isPaused) {
            state.isRunning = true;
            state.isPaused = false;
            dom.startBtn.disabled = true;
            dom.startBtn.classList.remove('active');
            dom.pauseBtn.disabled = false;
            dom.userDisplay.classList.add('timing');
            dom.sandAnimation.style.display = 'block';
            startSandAnimation();
            if (state.soundEnabled) playSound('start');
            showToast('計時已繼續');
            const userId = state.selectedUser === 'user1' ? 'pinyu' : 'pinrong';
            if (window.updateLiveTimerStatus) {
                const elapsedSec = state.totalDuration - state.timeLeft;
                window.updateLiveTimerStatus(userId, {
                    isRunning: true,
                    startTime: Date.now() - elapsedSec * 1000,
                    totalDuration: state.totalDuration,
                    category: state.selectedCategory,
                });
            }
        }
    });

    // 從迷你視窗結束 → 同步主視窗 UI（main 已重置 timer + 恢復視窗 + 記錄與休息）
    window.api.on('timer-stopped-by-mini', () => syncStoppedUi('計時已結束'));

    // main 的 usage guard 強制結束計時（切換線上課／本輪已滿 30 分）
    window.api.on('timer-stopped-by-guard', (reason) => {
        syncStoppedUi(reason === 'switch-class' ? '已結束計時，切換到線上課' : '這一輪已滿 30 分鐘，計時結束');
    });

    // main 拒絕開始（休息中／超過本輪額度）：把剛切成「計時中」的 UI 還原
    window.api.on('timer-start-refused', (reason) => {
        const msg = { rest: '還在休息時間，不能開始計時', allowance: '超過這一輪剩下的時間', class: '線上課中', wrapup: '收尾中' };
        syncStoppedUi(msg[reason] || '現在不能開始計時', { silent: true });
    });

    function syncStoppedUi(toastText, opts = {}) {
        // main 已經關掉計時用的迷你視窗（線上課會另開自己的倒數）
        state.isMiniMode = false;
        state.isRunning = false;
        state.isPaused = false;
        state.timeLeft = state.totalDuration;
        updateDisplay();
        updateProgressBar();

        dom.startBtn.disabled = false;
        dom.startBtn.classList.add('active');
        dom.pauseBtn.disabled = true;
        dom.resetBtn.disabled = true;
        dom.userDisplay.classList.remove('timing');
        dom.sandAnimation.style.display = 'none';
        dom.completedAnimation.style.display = 'none';
        if (state.soundEnabled && !opts.silent) playSound('reset');
        showToast(toastText);

        const userId = state.selectedUser === 'user1' ? 'pinyu' : 'pinrong';
        if (window.updateLiveTimerStatus) {
            window.updateLiveTimerStatus(userId, { isRunning: false });
        }
        checkStartButtonState();
    }

    // 更新顯示（主視窗顯示用，迷你視窗的時間由 main 進程直接廣播）
    function updateDisplay() {
        const minutes = Math.floor(state.timeLeft / 60);
        const seconds = state.timeLeft % 60;
        const timeString = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        dom.timeDisplay.textContent = timeString;
    }
    
    // 更新進度條
    function updateProgressBar() {
        const progress = state.timeLeft / state.totalDuration;
        const offset = circumference - (progress * circumference);
        dom.progressBar.style.strokeDashoffset = offset;
    }
    
    // 沙漏動畫
    function startSandAnimation() {
        const topSand = document.querySelector('.top-sand');
        const bottomSand = document.querySelector('.bottom-sand');
        
        topSand.style.height = '25px';
        bottomSand.style.height = '0px';
        
        animateSandParticles();
    }
    
    function updateSandAnimation() {
        const topSand = document.querySelector('.top-sand');
        const bottomSand = document.querySelector('.bottom-sand');
        
        const progress = 1 - (state.timeLeft / state.totalDuration);
        const maxHeight = 25;  // 配合新的沙漏尺寸
        const topHeight = maxHeight * (1 - progress);
        const bottomHeight = maxHeight * progress;
        
        topSand.style.height = `${topHeight}px`;
        bottomSand.style.height = `${bottomHeight}px`;
    }
    
    function animateSandParticles() {
        if (!state.isRunning) return;
        
        const particle = document.querySelector('.sand-particle');
        particle.style.animation = 'none';
        void particle.offsetWidth;
        particle.style.animation = 'fallingSand 1s linear';
        
        setTimeout(() => {
            if (state.isRunning) {
                animateSandParticles();
            }
        }, 300);
    }
    
    // 播放完成效果
    function playCompletionEffect() {
        dom.timeDisplay.classList.add('pulse');
        setTimeout(() => {
            dom.timeDisplay.classList.remove('pulse');
        }, 2000);
    }
    
    // 音效播放
    function playSound(type) {
        if (!state.soundEnabled) return;

        // 如果是新的音效請求，先停止可能正在播放的警報
        if (type !== 'complete') {
            stopAlarmSound();
        }

        try {
            const audioContext = new (window.AudioContext || window.webkitAudioContext)();

            // 視窗被遮擋時 AudioContext 可能是 suspended → 強制 resume 才能發聲
            // resume() 是 async 但不需 await，瀏覽器會自行處理
            if (audioContext.state === 'suspended') {
                audioContext.resume().catch(e => console.warn('AudioContext resume 失敗:', e));
            }

            if (type === 'complete') {
                // 如果已經有警報在播放，則不重複啟動
                if (state.alarmAudio && state.alarmAudio.context.state === 'running') {
                    return;
                }

                // 創建一個持續的警報音
                const oscillator = audioContext.createOscillator();
                const gainNode = audioContext.createGain();
                oscillator.connect(gainNode);
                gainNode.connect(audioContext.destination);

                oscillator.type = 'sine'; // 使用正弦波，聲音較柔和
                oscillator.frequency.setValueAtTime(880, audioContext.currentTime); // A5 音高
                gainNode.gain.setValueAtTime(0.15, audioContext.currentTime); // 設定音量

                // 創建一個重複的節奏
                const interval = setInterval(() => {
                    oscillator.frequency.setValueAtTime(880, audioContext.currentTime);
                    setTimeout(() => {
                        oscillator.frequency.setValueAtTime(660, audioContext.currentTime);
                    }, 150);
                }, 300);

                oscillator.start();

                // 設定1分鐘後自動停止警報
                const alarmTimeout = setTimeout(() => {
                    // 自動停止警報（不觸發冷卻期）
                    if (state.alarmAudio) {
                        if (state.alarmAudio.context) {
                            state.alarmAudio.context.close();
                        }
                        if (state.alarmAudio.interval) {
                            clearInterval(state.alarmAudio.interval);
                        }
                        state.alarmAudio = null;
                    }
                    state.alarmTimeout = null;

                    // 警報上限檢查：循環超過 alarmMaxDuration（20分鐘）就自動停止，
                    // 避免家裡沒人時警報無止盡循環、視窗一直跳上來
                    const alarmElapsed = state.alarmCycleStartTime ? (Date.now() - state.alarmCycleStartTime) : 0;
                    const alarmCapReached = alarmElapsed >= state.alarmMaxDuration;

                    // 如果警報循環激活且未達上限，30秒後重新啟動警報
                    if (state.alarmCycleActive && !alarmCapReached) {
                        state.alarmCycleCount++;
                        showToast('警報音效已停止，30秒後將重新提醒');
                        state.alarmCycleTimeout = setTimeout(() => {
                            if (state.alarmCycleActive) {
                                console.log('循環警報重新啟動，第 ' + (state.alarmCycleCount + 1) + ' 次');
                                // 第 2 次循環起，強制視窗置頂
                                if (state.alarmCycleCount >= 1) {
                                    window.api.send('force-window-top');
                                }
                                playSound('complete');
                            }
                        }, 30000); // 30秒後重新啟動
                    } else {
                        // 達上限或循環已關閉 → 收尾停止（休息倒數不受影響，仍在背景跑）
                        if (alarmCapReached) {
                            console.log('警報已達 20 分鐘上限，自動停止');
                            showToast('警報已響 20 分鐘，自動停止（休息倒數仍在進行）');
                        } else {
                            showToast('警報音效已自動停止');
                        }
                        state.alarmCycleActive = false;
                        state.alarmCycleCount = 0;
                        state.alarmCycleStartTime = null;
                        window.api.send('cancel-always-on-top');
                        hideAlarmStopButton();
                    }
                }, 60000); // 60秒 = 1分鐘

                // 將音訊上下文、計時器和自動停止計時器存儲起來
                state.alarmAudio = { context: audioContext, interval: interval };
                state.alarmTimeout = alarmTimeout;

                // 顯示可手動停止警報的提示
                showAlarmStopButton();
                return; // 直接返回，不執行後續的單次音效
            }

            // 對於 start, pause, reset，播放短暫的提示音
            const oscillator = audioContext.createOscillator();
            const gainNode = audioContext.createGain();
            oscillator.connect(gainNode);
            gainNode.connect(audioContext.destination);

            let frequency, duration;
            switch(type) {
                case 'start':
                    frequency = 800;
                    duration = 0.2;
                    break;
                case 'pause':
                    frequency = 400;
                    duration = 0.1;
                    break;
                case 'reset':
                    frequency = 300;
                    duration = 0.15;
                    break;
            }

            oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
            gainNode.gain.setValueAtTime(0.1, audioContext.currentTime);
            gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + duration);

            oscillator.start(audioContext.currentTime);
            oscillator.stop(audioContext.currentTime + duration);

        } catch (e) {
            console.log('音效播放失敗:', e);
        }
    }

    // 停止警報音效的函數
    function stopAlarmSound() {
        if (state.alarmAudio) {
            if (state.alarmAudio.context) {
                state.alarmAudio.context.close();
            }
            if (state.alarmAudio.interval) {
                clearInterval(state.alarmAudio.interval);
            }
            state.alarmAudio = null;
        }
        
        // 清除自動停止計時器
        if (state.alarmTimeout) {
            clearTimeout(state.alarmTimeout);
            state.alarmTimeout = null;
        }
        
        // 清除循環警報計時器
        if (state.alarmCycleTimeout) {
            clearTimeout(state.alarmCycleTimeout);
            state.alarmCycleTimeout = null;
        }
        
        // 註：休息冷卻期已在計時完成當下（timer-completed）啟動，
        // 按掉警報只負責停止聲音，不再重複觸發休息。
        
        // 停止警報循環，重置計數器
        state.alarmCycleActive = false;
        state.alarmCycleCount = 0;
        state.alarmCycleStartTime = null;
        // 取消視窗置頂
        window.api.send('cancel-always-on-top');
        
        // 隱藏停止警報按鈕
        hideAlarmStopButton();
    }
    
    // 顯示停止警報按鈕
    function showAlarmStopButton() {
        dom.alarmStopButton.classList.remove('hidden');
        setTimeout(() => {
            dom.alarmStopButton.classList.add('show');
        }, 10);
    }
    
    // 隱藏停止警報按鈕
    function hideAlarmStopButton() {
        dom.alarmStopButton.classList.remove('show');
        setTimeout(() => {
            dom.alarmStopButton.classList.add('hidden');
        }, 300); // 等待動畫完成
    }
    
    // 成就檢查
    function checkAchievements() {
        const currentUserTime = state.selectedUser === 'user1' ? state.user1TotalTime : state.user2TotalTime;
        
        for (let achievement of achievements) {
            if (currentUserTime >= achievement.threshold && currentUserTime - state.totalDuration < achievement.threshold) {
                showAchievement(achievement.message);
                break;
            }
        }
    }
    
    // 顯示成就
    function showAchievement(message) {
        dom.achievementText.textContent = message;
        dom.achievementBadge.classList.add('show');
        
        if (state.achievementTimeout) {
            clearTimeout(state.achievementTimeout);
        }
        
        state.achievementTimeout = setTimeout(() => {
            dom.achievementBadge.classList.remove('show');
        }, 5000);
    }
    
    // 更新統計顯示
    function updateStatsDisplay() {
        dom.user1Total.textContent = formatTotalTime(state.user1TotalTime);
        dom.user2Total.textContent = formatTotalTime(state.user2TotalTime);
        dom.user1Sessions.textContent = `(${state.user1SessionCount}次)`;
        dom.user2Sessions.textContent = `(${state.user2SessionCount}次)`;
        dom.totalTime.textContent = formatTotalTime(state.user1TotalTime + state.user2TotalTime);
    }
    
    // 格式化時間
    function formatTotalTime(seconds) {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        
        if (hours > 0) {
            return `${hours}小時${minutes}分鐘`;
        } else {
            return `${minutes}分鐘`;
        }
    }
    
    // Toast 通知
    function showToast(message, duration = 3000) {
        dom.toast.textContent = message;
        dom.toast.classList.add('show');

        setTimeout(() => {
            dom.toast.classList.remove('show');
        }, duration);
    }
    window.appShowToast = showToast;
    
    // 本地數據管理
    function saveLocalBackup() {
        try {
            const today = getTodayDate();
            const data = {
                date: today,
                user1Total: state.user1TotalTime,
                user2Total: state.user2TotalTime,
                user1Sessions: state.user1SessionCount,
                user2Sessions: state.user2SessionCount,
                user1CategoryTime: state.user1CategoryTime,
                user2CategoryTime: state.user2CategoryTime
            };
            localStorage.setItem('timerData', JSON.stringify(data));
            console.log("Saved local backup:", data);
        } catch (e) {
            console.error('保存本地數據失敗:', e);
        }
    }
    
    function loadLocalBackup() {
        try {
            const data = JSON.parse(localStorage.getItem('timerData'));
            const today = getTodayDate();
            
            console.log("Loading local backup for date:", today);
            console.log("Local data:", data);
            
            if (data && data.date === today) {
                state.user1TotalTime = data.user1Total || 0;
                state.user2TotalTime = data.user2Total || 0;
                state.user1SessionCount = data.user1Sessions || 0;
                state.user2SessionCount = data.user2Sessions || 0;
                state.user1CategoryTime = data.user1CategoryTime || {};
                state.user2CategoryTime = data.user2CategoryTime || {};
                console.log("Loaded local data:", {
                    user1Total: state.user1TotalTime,
                    user2Total: state.user2TotalTime,
                    user1Sessions: state.user1SessionCount,
                    user2Sessions: state.user2SessionCount,
                    user1CategoryTime: state.user1CategoryTime,
                    user2CategoryTime: state.user2CategoryTime
                });
            } else {
                console.log("No local data for today or data is for different date, resetting...");
                state.user1TotalTime = 0;
                state.user2TotalTime = 0;
                state.user1SessionCount = 0;
                state.user2SessionCount = 0;
                state.user1CategoryTime = {};
                state.user2CategoryTime = {};
                saveLocalBackup();
            }
            updateStatsDisplay();
        } catch (e) {
            console.error('載入本地數據失敗:', e);
            state.user1TotalTime = 0;
            state.user2TotalTime = 0;
            state.user1SessionCount = 0;
            state.user2SessionCount = 0;
            state.user1CategoryTime = {};
            state.user2CategoryTime = {};
            updateStatsDisplay();
        }
    }
    
    // 從 Firebase 載入數據 (新版)
    // silent: periodic / after-write refreshes, no toast.
    let statsLoading = false;
    async function loadDataFromSheets(silent = false) {
        if (statsLoading) return;
        statsLoading = true;
        updateSyncStatus('正在載入...', true);

        console.log("=== 載入 Firebase 數據 ===");

        try {
            // 取得今天的統計數據
            const todayStats = await getTodayStats();
            console.log("Firebase 今日統計:", todayStats);

            // 更新品瑜的數據
            state.user1TotalTime = todayStats.pinyu.totalTime;
            state.user1CategoryTime = todayStats.pinyu.activities;

            // 更新品榕的數據
            state.user2TotalTime = todayStats.pinrong.totalTime;
            state.user2CategoryTime = todayStats.pinrong.activities;

            // 當天計時次數：只算正式計時（未計時、收尾、線上課、事件記錄不算一次）
            const isTimed = window.isTimedRecord || (() => true);
            state.user1SessionCount = todayStats.pinyu.records.filter(isTimed).length;
            state.user2SessionCount = todayStats.pinrong.records.filter(isTimed).length;

            console.log('Firebase 同步完成:', {
                user1: { time: state.user1TotalTime, sessions: state.user1SessionCount },
                user2: { time: state.user2TotalTime, sessions: state.user2SessionCount }
            });

            updateStatsDisplay();
            saveLocalBackup();

            updateSyncStatus('已同步 ☁️');
            if (!silent) showToast('已從 Firebase 載入今日使用記錄');
        } catch (error) {
            // Keep the last good numbers on screen; the sync warning tells how old they are.
            updateSyncStatus('載入錯誤');
            if (!silent) showToast('Firebase 載入失敗，使用本地備份');
            console.error('Error in loadDataFromFirebase:', error);
        } finally {
            statsLoading = false;
            updateSyncWarning();
        }
    }

    // 記錄寫入改由 guard-client.js 處理（main 進程 usage guard 產生記錄 → 寫 Firebase → 回 ack）
    window.appReloadStats = () => loadDataFromSheets(true);

    // Stats used to reload only at startup and after a record was written, so a stuck write
    // froze them for days and they never rolled over at midnight. Reload on a timer too.
    const STATS_RELOAD_MS = 2 * 60 * 1000;
    const SYNC_WARN_AFTER_MS = 5 * 60 * 1000;
    const appStartedAt = Date.now();
    setInterval(() => loadDataFromSheets(true), STATS_RELOAD_MS);

    function updateSyncWarning() {
        const el = document.getElementById('sync-warning');
        if (!el || !window.firebaseStaleMs) return;
        const stale = window.firebaseStaleMs();
        const sinceStart = Date.now() - appStartedAt;
        if (stale <= SYNC_WARN_AFTER_MS || sinceStart <= SYNC_WARN_AFTER_MS) {
            el.classList.add('hidden');
            return;
        }
        const minutes = Math.floor(Math.min(stale, sinceStart) / 60000);
        el.textContent = `⚠️ 已經 ${minutes} 分鐘連不上雲端，下面的數字可能不是最新的`;
        el.classList.remove('hidden');
    }
    setInterval(updateSyncWarning, 30 * 1000);

    // 更新同步狀態
    function updateSyncStatus(status, isLoading = false) {
        if (isLoading) {
            dom.syncStatus.innerHTML = `${status} <span style="animation: spin 1s linear infinite;">⟳</span>`;
        } else {
            dom.syncStatus.textContent = status;
        }
    }
    
    // 格式化時間為Google Sheets格式
    function formatTimeForSheets(date) {
        return date.toLocaleTimeString('zh-TW', { 
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    }
    
    // 獲取今天日期
    function getTodayDate() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}/${month}/${day}`;
    }
    
    // 載入活動類別數據 (Firebase 版本已整合到 loadDataFromSheets，不再需要此函數)
    async function loadCategoryDataFromSheets() {
        // Firebase 版本不需要單獨載入活動類別數據
        // getTodayStats() 已經包含所有活動分類資訊
        console.log("使用 Firebase 版本，活動類別數據已整合");
        return;
        console.log("=== 載入活動類別數據 ===");
        
        const today = getTodayDate();
        const timestamp = new Date().getTime();
        
        // 嘗試不同的可能action名稱
        const possibleActions = [
            'getCategoryData',
            'getTodayCategory', 
            'getCategoryBreakdown',
            'getDetailedData',
            'getTodayDetails'
        ];
        
        for (const action of possibleActions) {
            try {
                const url = `${SCRIPT_URL}?action=${action}&date=${encodeURIComponent(today)}&_=${timestamp}`;
                console.log(`嘗試載入活動類別數據 - Action: ${action}`);
                console.log(`URL: ${url}`);
                
                const result = await window.api.invoke('fetch-google-script', url);
                console.log(`${action} 回應:`, result);
                console.log(`${action} 回應詳細數據:`, result.data);
                
                if (result.success && result.data && result.data.result === 'success') {
                    // 檢查是否包含活動類別數據
                    if (result.data.user1CategoryData || result.data.user2CategoryData || 
                        result.data.categoryData || result.data.categories) {
                        console.log('成功找到活動類別數據!', result.data);
                        
                        // 處理返回的活動類別數據
                        processCategoryData(result.data);
                        return; // 成功載入，退出循環
                    }
                }
            } catch (error) {
                console.log(`${action} 請求失敗:`, error.message);
            }
        }
        
        console.log('所有活動類別數據載入嘗試都失敗，可能Google Apps Script不支持活動類別查詢');
        
        // 暫時解決方案：為現有數據創建示例活動類別分佈
        createFallbackCategoryData();
    }
    
    // 處理活動類別數據
    function processCategoryData(data) {
        console.log('處理活動類別數據:', data);
        
        // 根據不同的數據格式進行處理
        if (data.user1CategoryData) {
            state.user1CategoryTime = data.user1CategoryData;
        }
        if (data.user2CategoryData) {
            state.user2CategoryTime = data.user2CategoryData;
        }
        
        // 其他可能的數據格式
        if (data.categoryData) {
            if (data.categoryData.user1) {
                state.user1CategoryTime = data.categoryData.user1;
            }
            if (data.categoryData.user2) {
                state.user2CategoryTime = data.categoryData.user2;
            }
        }
        
        console.log('更新後的活動類別數據:', {
            user1CategoryTime: state.user1CategoryTime,
            user2CategoryTime: state.user2CategoryTime
        });
        
        // 保存到本地
        saveLocalBackup();
        showToast('已載入活動類別數據');
    }
    
    // 暫時解決方案：為現有數據創建示例活動類別分佈
    function createFallbackCategoryData() {
        console.log('=== 創建示例活動類別數據 ===');
        
        // 檢查是否已經有活動類別數據，避免覆蓋
        const user1HasCategoryData = Object.keys(state.user1CategoryTime).length > 0;
        const user2HasCategoryData = Object.keys(state.user2CategoryTime).length > 0;
        
        if (user1HasCategoryData && user2HasCategoryData) {
            console.log('已有活動類別數據，跳過創建示例數據');
            return;
        }
        
        // 為品瑜創建示例分佈
        if (state.user1TotalTime > 0 && !user1HasCategoryData) {
            console.log('為品瑜創建示例活動類別分佈');
            const user1Distribution = {
                '學習': Math.floor(state.user1TotalTime * 0.4), // 40%
                'YouTube': Math.floor(state.user1TotalTime * 0.25), // 25% 
                '查資料': Math.floor(state.user1TotalTime * 0.15), // 15%
                '遊戲': Math.floor(state.user1TotalTime * 0.12), // 12%
                '看漫畫': Math.floor(state.user1TotalTime * 0.08) // 8%
            };
            
            // 調整最後一項確保總和正確
            const distributionTotal = Object.values(user1Distribution).reduce((sum, val) => sum + val, 0);
            const remainder = state.user1TotalTime - distributionTotal;
            user1Distribution['學習'] += remainder;
            
            state.user1CategoryTime = user1Distribution;
            console.log('品瑜示例活動分佈:', user1Distribution);
        }
        
        // 為品榕創建示例分佈
        if (state.user2TotalTime > 0 && !user2HasCategoryData) {
            console.log('為品榕創建示例活動類別分佈');
            const user2Distribution = {
                '遊戲': Math.floor(state.user2TotalTime * 0.35), // 35%
                'YouTube': Math.floor(state.user2TotalTime * 0.3), // 30%
                '學習': Math.floor(state.user2TotalTime * 0.2), // 20%
                '查資料': Math.floor(state.user2TotalTime * 0.1), // 10%
                '其他': Math.floor(state.user2TotalTime * 0.05) // 5%
            };
            
            // 調整最後一項確保總和正確
            const distributionTotal = Object.values(user2Distribution).reduce((sum, val) => sum + val, 0);
            const remainder = state.user2TotalTime - distributionTotal;
            user2Distribution['遊戲'] += remainder;
            
            state.user2CategoryTime = user2Distribution;
            console.log('品榕示例活動分佈:', user2Distribution);
        }
        
        // 保存示例數據
        saveLocalBackup();
        showToast('已創建示例活動類別數據');
        
        console.log('最終活動類別數據:', {
            user1CategoryTime: state.user1CategoryTime,
            user2CategoryTime: state.user2CategoryTime
        });
    }

    // 手動載入數據的方法（備用）
    window.manualLoadData = function() {
        console.log("手動載入數據...");
        loadDataFromSheets();
    };
    
    // 手動載入活動類別數據的方法
    window.manualLoadCategoryData = function() {
        console.log("手動載入活動類別數據...");
        loadCategoryDataFromSheets();
    };
    
    // 主題切換
    function toggleTheme() {
        state.isDarkMode = !state.isDarkMode;
        document.documentElement.setAttribute('data-theme', state.isDarkMode ? 'dark' : 'light');
        localStorage.setItem('theme', state.isDarkMode ? 'dark' : 'light');
        dom.themeToggle.innerHTML = state.isDarkMode ? "☀️<span class=\"feature-label\">白字</span>" : "🌙<span class=\"feature-label\">黑字</span>";
        // 重新渲染圖表以更新顏色
        if (dom.chartsModal.classList.contains('hidden') === false) {
            window.renderCharts();
        }
    }
    
    function initializeTheme() {
        const savedTheme = localStorage.getItem('theme');
        if (savedTheme) {
            state.isDarkMode = savedTheme === 'dark';
        } else {
            // 根據系統偏好設定預設主題
            state.isDarkMode = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        }
        document.documentElement.setAttribute('data-theme', state.isDarkMode ? 'dark' : 'light');
        dom.themeToggle.innerHTML = state.isDarkMode ? "☀️<span class=\"feature-label\">白字</span>" : "🌙<span class=\"feature-label\">黑字</span>";
    }
    
    // 快捷鍵處理函數
    function handleStartPauseShortcut() {
        if (state.isRunning) {
            dom.pauseBtn.click();
        } else {
            dom.startBtn.click();
        }
    }
    
    function handleToggleMiniShortcut() {
        if (state.isMiniMode) {
            exitMiniMode();
        } else {
            enterMiniMode();
        }
    }
    
    function handleResetShortcut() {
        dom.resetBtn.click();
    }
    
    // 迷你模式進入/退出邏輯（使用獨立迷你視窗）
    function enterMiniMode() {
        if (!state.isMiniMode && state.isRunning) {
            console.log('請求進入迷你視窗模式');
            const minutes = Math.floor(state.timeLeft / 60);
            const seconds = state.timeLeft % 60;
            const timeString = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
            const userName = state.selectedUser === 'user1' ? '品瑜' : '品榕';
            state.isMiniMode = true;
            window.api.send('enter-mini-mode', timeString, userName);
        }
    }

    function exitMiniMode() {
        if (state.isMiniMode) {
            console.log('請求退出迷你視窗模式');
            state.isMiniMode = false;
            window.api.send('exit-mini-mode');
        }
    }

    // === 身份綁定系統 ===

    // 初始化用戶選擇（身份綁定）
    function initializeUserSelection() {
        console.log('=== 初始化身份綁定系統 ===');

        // 優先檢查新的 installedUser，再向下相容舊的 rememberedUser
        let installedUser = localStorage.getItem('installedUser');
        if (!installedUser) {
            const rememberedUser = localStorage.getItem('rememberedUser');
            if (rememberedUser) {
                // 將舊的 rememberedUser 遷移為 installedUser
                console.log('🔄 遷移舊的 rememberedUser:', rememberedUser);
                localStorage.setItem('installedUser', rememberedUser);
                localStorage.removeItem('rememberedUser');
                installedUser = rememberedUser;
            }
        }
        console.log('已綁定身份:', installedUser);

        if (installedUser) {
            // 已有綁定身份，直接設定
            setSelectedUser(installedUser);
            hideUserSelection();

            // 通知主進程身份（用於閒置偵測）
            window.api.send('user-identity', installedUser);

            // 小孩身份才定期回報計時狀態
            if (installedUser === 'user1' || installedUser === 'user2') {
                startTimerStatusReporting();
            }
        } else {
            // 首次使用，顯示身份選擇
            console.log('👋 首次使用，顯示身份選擇');
            showUserSelection();
        }

        // 綁定事件監聽器
        setupUserSelectionEvents();
        // 綁定提醒對話框事件
        setupReminderEvents();
        console.log('身份綁定初始化完成');
    }
    
    // 顯示用戶選擇界面
    function showUserSelection() {
        dom.userSelectionOverlay.classList.remove('hidden');
    }
    
    // 隱藏用戶選擇界面
    function hideUserSelection() {
        dom.userSelectionOverlay.classList.add('hidden');
    }

    // 隱藏計時器控制按鈕（家長模式使用）
    function hideTimerControls() {
        const timerControls = document.querySelector('.timer-controls');
        const categorySelection = document.querySelector('.category-selection');
        const durationControls = document.querySelector('.duration-controls');

        if (timerControls) timerControls.style.display = 'none';
        if (categorySelection) categorySelection.style.display = 'none';
        if (durationControls) durationControls.style.display = 'none';

        console.log('✅ 已隱藏計時器控制按鈕');
    }

    // 顯示計時器控制按鈕（一般使用者模式）
    function showTimerControls() {
        const timerControls = document.querySelector('.timer-controls');
        const categorySelection = document.querySelector('.category-selection');
        const durationControls = document.querySelector('.duration-controls');

        if (timerControls) timerControls.style.display = 'flex';
        if (categorySelection) categorySelection.style.display = 'block';
        if (durationControls) durationControls.style.display = 'flex';

        // 停止家長模式監控
        stopParentLiveMonitor();

        console.log('✅ 已顯示計時器控制按鈕');
    }

    // 顯示家長儀表板（觀察模式）
    async function showParentDashboard() {
        console.log('📊 載入家長儀表板...');

        try {
            // 顯示即時狀態區域
            const liveStatusDiv = document.getElementById('parent-live-status');
            if (liveStatusDiv) {
                liveStatusDiv.style.display = 'block';
            }

            // 載入今日統計資料
            const todayStats = await getTodayStats();

            // 顯示品瑜的資料
            const pinyuTime = todayStats.pinyu.totalTime || 0;
            const pinyuActivities = todayStats.pinyu.records || [];

            // 顯示品榕的資料
            const pinrongTime = todayStats.pinrong.totalTime || 0;
            const pinrongActivities = todayStats.pinrong.records || [];

            console.log('📊 品瑜今日使用:', pinyuTime, '分鐘');
            console.log('📊 品榕今日使用:', pinrongTime, '分鐘');

            // 更新統計顯示
            updateStatsDisplay();

            // 開始監控即時計時狀態
            startParentLiveMonitor();

            // 顯示提示訊息
            showToast('家長模式：可查看兩位孩子的使用資料');

            console.log('✅ 家長儀表板載入完成');
        } catch (error) {
            console.error('❌ 載入家長儀表板失敗:', error);
            showToast('載入資料失敗，請稍後再試', 'error');
        }
    }

    // 家長模式即時監控
    let parentLiveMonitorInterval = null;

    function startParentLiveMonitor() {
        // 立即更新一次
        updateParentLiveStatus();

        // 每秒更新一次
        if (parentLiveMonitorInterval) {
            clearInterval(parentLiveMonitorInterval);
        }

        parentLiveMonitorInterval = setInterval(() => {
            updateParentLiveStatus();
        }, 1000);

        console.log('✅ 家長模式即時監控已啟動');
    }

    function stopParentLiveMonitor() {
        if (parentLiveMonitorInterval) {
            clearInterval(parentLiveMonitorInterval);
            parentLiveMonitorInterval = null;
            console.log('✅ 家長模式即時監控已停止');
        }

        // 隱藏即時狀態區域
        const liveStatusDiv = document.getElementById('parent-live-status');
        if (liveStatusDiv) {
            liveStatusDiv.style.display = 'none';
        }
    }

    async function updateParentLiveStatus() {
        const liveStatusContent = document.getElementById('live-status-content');
        if (!liveStatusContent) return;

        try {
            // 從 Firebase 取得即時計時狀態
            const liveStatus = await window.getLiveTimerStatus();

            let activeTimer = null;

            // 檢查品瑜是否正在計時
            if (liveStatus.pinyu && liveStatus.pinyu.isRunning) {
                activeTimer = {
                    ...liveStatus.pinyu,
                    userName: '品瑜',
                    userClass: 'user1-color'
                };
            }
            // 檢查品榕是否正在計時
            else if (liveStatus.pinrong && liveStatus.pinrong.isRunning) {
                activeTimer = {
                    ...liveStatus.pinrong,
                    userName: '品榕',
                    userClass: 'user2-color'
                };
            }

            if (activeTimer) {
                // 計算剩餘時間
                // totalDuration 從 Firebase 讀取，單位是秒（state.totalDuration = minutes * 60）
                const elapsed = Date.now() - activeTimer.startTime;
                const totalMs = activeTimer.totalDuration * 1000;
                const remaining = Math.max(0, totalMs - elapsed);
                const remainingMinutes = Math.floor(remaining / 60000);
                const remainingSeconds = Math.floor((remaining % 60000) / 1000);

                // 計算進度
                const progress = Math.min(100, Math.floor((elapsed / totalMs) * 100));

                liveStatusContent.innerHTML = `
                    <div class="active-timer-info">
                        <div class="timer-user ${activeTimer.userClass}">
                            👤 ${activeTimer.userName} 正在計時
                        </div>
                        <div class="timer-category">
                            📋 ${activeTimer.category}
                        </div>
                        <div class="timer-progress ${activeTimer.userClass}">
                            ${String(remainingMinutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}
                        </div>
                        <div class="timer-remaining">
                            剩餘時間 ${remainingMinutes} 分 ${remainingSeconds} 秒 (${progress}%)
                        </div>
                    </div>
                `;
            } else {
                liveStatusContent.innerHTML = `
                    <div class="no-active-timer">目前沒有人在計時</div>
                `;
            }
        } catch (error) {
            console.error('❌ 更新即時計時狀態失敗:', error);
            liveStatusContent.innerHTML = `
                <div class="no-active-timer">目前沒有人在計時</div>
            `;
        }
    }

    function getOtherUserTimerData(userId) {
        try {
            const savedState = localStorage.getItem(`timerState_${userId}`);
            if (savedState) {
                const data = JSON.parse(savedState);
                return data;
            }
        } catch (error) {
            console.error(`讀取 ${userId} 計時資料失敗:`, error);
        }
        return null;
    }

    // 設置選中的用戶
    function setSelectedUser(user) {
        console.log('=== 設置用戶 ===');
        console.log('用戶ID:', user);

        state.selectedUser = user;

        // 家長模式處理
        if (user === 'parent') {
            state.isParentMode = true;
            const userName = '家長模式';
            console.log('用戶名稱:', userName);

            // 更新當前用戶顯示
            if (dom.currentUserName) {
                dom.currentUserName.textContent = userName;
                console.log('更新當前用戶顯示:', userName);
            }

            // 更新用戶顯示區域
            if (dom.userDisplay) {
                dom.userDisplay.textContent = '觀察模式';
                dom.userDisplay.className = 'user-display parent-color';
                console.log('更新用戶顯示區域為觀察模式');
            }

            // 隱藏計時器控制按鈕
            hideTimerControls();
            // 顯示家長儀表板
            showParentDashboard();

            console.log('家長模式設置完成');
            return;
        }

        // 一般使用者模式
        state.isParentMode = false;
        const userName = user === 'user1' ? '品瑜' : '品榕';
        console.log('用戶名稱:', userName);

        // 顯示計時器控制按鈕
        showTimerControls();

        // 更新當前用戶顯示
        if (dom.currentUserName) {
            dom.currentUserName.textContent = userName;
            console.log('更新當前用戶顯示:', userName);
        } else {
            console.error('currentUserName 元素不存在');
        }

        // 更新用戶顯示區域
        if (dom.userDisplay) {
            dom.userDisplay.textContent = userName;
            dom.userDisplay.className = `user-display ${user}-color`;
            console.log('更新用戶顯示區域');
        } else {
            console.error('userDisplay 元素不存在');
        }

        // 更新進度條顏色
        if (dom.progressBar) {
            const computedStyle = getComputedStyle(document.documentElement);
            const userColor = computedStyle.getPropertyValue(`--${user}-color`).trim();
            dom.progressBar.setAttribute('stroke', userColor);
            console.log('更新進度條顏色:', userColor);
        } else {
            console.error('progressBar 元素不存在');
        }

        // 檢查開始按鈕狀態
        console.log('當前狀態:', {
            selectedUser: state.selectedUser,
            selectedCategory: state.selectedCategory,
            totalDuration: state.totalDuration,
            isRunning: state.isRunning
        });
        checkStartButtonState();

        console.log('用戶設置完成:', userName);
    }
    
    // 設置用戶選擇事件監聽器
    function setupUserSelectionEvents() {
        // 品瑜按鈕
        if (dom.selectUser1Btn) {
            dom.selectUser1Btn.addEventListener('click', () => {
                selectAndBindIdentity('user1');
            });
        }

        // 品榕按鈕
        if (dom.selectUser2Btn) {
            dom.selectUser2Btn.addEventListener('click', () => {
                selectAndBindIdentity('user2');
            });
        }

        // 家長模式按鈕
        const parentBtn = document.getElementById('select-parent');
        if (parentBtn) {
            parentBtn.addEventListener('click', () => {
                selectAndBindIdentity('parent');
            });
        }

        // 用戶設定按鈕（切換使用者）
        if (dom.userSettingsBtn) {
            dom.userSettingsBtn.addEventListener('click', () => {
                // 休息／線上課／收尾／計時中不能換身份（換成家長模式會停用所有防堵）
                const guard = state.guard && state.guard.active ? state.guard : null;
                // Parent maintenance is password-gated, so switching is allowed then.
                if (guard && !['idle', 'untimed', 'maintenance'].includes(guard.mode)) {
                    showToast('現在不能切換身份（休息、上課或計時中）');
                    return;
                }
                console.log('👤 用戶設定按鈕被點擊，重新顯示身份選擇');
                clearInstalledUser();
            });
        }
    }

    // 選擇並綁定身份
    function selectAndBindIdentity(identity) {
        console.log('🔒 綁定身份:', identity);

        // 永久儲存
        localStorage.setItem('installedUser', identity);

        // 設定開機自啟動（小孩身份才啟用）
        const isChild = (identity === 'user1' || identity === 'user2');
        window.api.send('set-auto-launch', isChild);

        // 設定用戶
        setSelectedUser(identity);
        hideUserSelection();

        // 通知主進程身份
        window.api.send('user-identity', identity);

        // 小孩身份才回報計時狀態
        if (isChild) {
            startTimerStatusReporting();
        }

        const nameMap = { user1: '品瑜', user2: '品榕', parent: '家長模式' };
        showToast(`已綁定身份：${nameMap[identity]}`);
    }

    // 清除已綁定的身份（用於切換使用者）
    function clearInstalledUser() {
        localStorage.removeItem('installedUser');
        state.selectedUser = null;
        if (dom.currentUserName) dom.currentUserName.textContent = '未選擇';
        showUserSelection();
    }

    // 定期回報計時狀態給主進程（防止重複啟動）
    let timerStatusInterval = null;
    function startTimerStatusReporting() {
        if (timerStatusInterval) return;
        timerStatusInterval = setInterval(() => {
            window.api.send('timer-running-status', state.isRunning);
        }, 3000);
    }

    // === 計時提醒系統 ===

    // 綁定提醒對話框事件
    function setupReminderEvents() {
        // 監聽主進程的提醒事件（payload：snoozesLeft / untimedSince / allowanceMin）
        window.api.on('show-timer-reminder', (payload) => {
            console.log('⏰ 收到計時提醒', payload);
            const info = payload || { snoozesLeft: 0 };
            if (dom.reminderSnoozeBtn) {
                // 每一輪最多 2 次，用完只剩「開始計時」
                dom.reminderSnoozeBtn.style.display = info.snoozesLeft > 0 ? '' : 'none';
                dom.reminderSnoozeBtn.textContent = `💤 稍後提醒（5分鐘後，剩 ${info.snoozesLeft} 次）`;
            }
            const subtitle = document.getElementById('reminder-subtitle');
            if (subtitle) {
                subtitle.textContent = info.untimedSince
                    ? `從 ${info.untimedSince} 開始用電腦，還沒開始計時喔！這段時間會記成「未計時使用」並算進今天的時間。`
                    : '你已經使用電腦超過 1 分鐘了，還沒開始計時喔！';
            }
            const allowance = document.getElementById('reminder-allowance');
            if (allowance) {
                allowance.textContent = typeof info.allowanceMin === 'number'
                    ? `這一輪還可以計時 ${info.allowanceMin} 分鐘` : '';
            }
            if (dom.timerReminderOverlay) {
                dom.timerReminderOverlay.classList.remove('hidden');
            }
        });

        // main 關閉提醒（已開始計時、進入線上課、未計時結案）
        window.api.on('hide-timer-reminder', () => {
            if (dom.timerReminderOverlay) {
                dom.timerReminderOverlay.classList.add('hidden');
            }
        });

        // 「開始計時」按鈕：只關掉提醒讓孩子去選時間；30 秒內沒開始會再跳出來
        if (dom.reminderStartTimerBtn) {
            dom.reminderStartTimerBtn.addEventListener('click', () => {
                if (dom.timerReminderOverlay) {
                    dom.timerReminderOverlay.classList.add('hidden');
                }
                window.api.send('guard-reminder-hidden');
            });
        }

        // 「稍後提醒」按鈕
        if (dom.reminderSnoozeBtn) {
            dom.reminderSnoozeBtn.addEventListener('click', () => {
                if (dom.timerReminderOverlay) {
                    dom.timerReminderOverlay.classList.add('hidden');
                }
                window.api.send('snooze-reminder');
                showToast('5 分鐘後會再提醒你');
            });
        }

        // 「線上課」按鈕（提醒視窗內）
        const reminderClassBtn = document.getElementById('reminder-class');
        if (reminderClassBtn) {
            reminderClassBtn.addEventListener('click', () => {
                if (dom.timerReminderOverlay) {
                    dom.timerReminderOverlay.classList.add('hidden');
                }
                window.api.send('guard-start-class');
            });
        }
    }

    // 暴露給全局使用（調試用）
    window.clearInstalledUser = clearInstalledUser;
});