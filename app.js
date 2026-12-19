(() => {
  // Fixed drop point: 58.20 seconds
  const DROP_OFFSET_SEC = 58.2;
  const STANDBY_FADE_MS = 5000;
  const BGM_SILENCE_MS = 1000;
  const STANDBY_BGM_VOLUME = 0.05;

  // DOM Elements
  const liveClockEl = document.getElementById('liveClock');
  const videoPlayer = document.getElementById('videoPlayer');
  const standbyOverlay = document.getElementById('standbyOverlay');
  const standbyBgm = document.getElementById('standbyBgm');
  const dropBanner = document.getElementById('dropBanner');
  const preloadPercent = document.getElementById('preloadPercent');
  const preloadChorusBadge = document.getElementById('preloadChorusBadge');

  const presetNewYearBtn = document.getElementById('presetNewYearBtn');
  const newYearLabel = document.getElementById('newYearLabel');
  const preset15sBtn = document.getElementById('preset15sBtn');
  const preset1mBtn = document.getElementById('preset1mBtn');
  const customMinutesInput = document.getElementById('customMinutesInput');
  const presetCustomMinBtn = document.getElementById('presetCustomMinBtn');
  const targetDateTimeInput = document.getElementById('targetDateTimeInput');

  const startClockDisplay = document.getElementById('startClockDisplay');
  const targetClockDisplay = document.getElementById('targetClockDisplay');
  const countdownBox = document.getElementById('countdownBox');
  const countdownLabel = document.getElementById('countdownLabel');
  const countdownMain = document.getElementById('countdownMain');
  const countdownSub = document.getElementById('countdownSub');

  const armSyncBtn = document.getElementById('armSyncBtn');
  const cancelSyncBtn = document.getElementById('cancelSyncBtn');

  // State
  let syncState = 'idle'; // 'idle' | 'armed' | 'playing' | 'hit'
  let playbackStartedAtMs = 0;
  let lastHardSeekMs = 0;
  let preloadedBlobUrl = null;
  let dropBannerTimer = null;
  let preloadHideTimer = null;
  const domCache = {};

  function setTextCached(el, key, value) {
    if (domCache[key] !== value) {
      domCache[key] = value;
      el.textContent = value;
    }
  }

  async function startVideoPreload() {
    try {
      const response = await fetch('videos/inmu-king.mp4');
      if (!response.ok || !response.body) return;

      const totalBytes = Number(response.headers.get('Content-Length')) || 0;
      const reader = response.body.getReader();
      const chunks = [];
      let receivedBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        receivedBytes += value.byteLength;

        if (totalBytes > 0) {
          const percent = Math.min(99, Math.floor((receivedBytes / totalBytes) * 100));
          setTextCached(preloadPercent, 'preloadPct', `先読み中... ${percent}%`);
          // 58.2s / 242.7s is ~24%; show chorus-ready once >= 28% is buffered
          if (percent >= 28 && preloadChorusBadge.hidden) {
            preloadChorusBadge.hidden = false;
          }
        }
      }

      const blob = new Blob(chunks, { type: 'video/mp4' });
      preloadedBlobUrl = URL.createObjectURL(blob);

      preloadPercent.hidden = true;
      preloadChorusBadge.textContent = '✓ 読み込み完了';
      preloadChorusBadge.hidden = false;
      if (preloadHideTimer) clearTimeout(preloadHideTimer);
      preloadHideTimer = setTimeout(() => {
        preloadChorusBadge.hidden = true;
      }, 3500);

      if (syncState === 'idle' || syncState === 'armed') {
        const wasPaused = videoPlayer.paused;
        videoPlayer.src = preloadedBlobUrl;
        videoPlayer.load();
        if (!wasPaused) {
          videoPlayer.play().catch(() => {});
        }
      }
    } catch (err) {
      console.warn('Preload failed:', err);
    }
  }

  // Helpers
  const pad2 = (n) => String(Math.floor(n)).padStart(2, '0');

  function formatDateTimeLocal(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  }

  function formatFullClock(ms) {
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '--:--:--';
    return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatTimeOnly(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  }

  function formatDurationMs(ms, showTenths = false) {
    const clamped = Math.max(0, ms);
    const totalSec = Math.floor(clamped / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const tenths = Math.floor((clamped % 1000) / 100);

    const hms = `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}${showTenths ? '.' + tenths : ''}`;
    return days > 0 ? `${days}日 ${hms}` : hms;
  }

  function formatVideoTime(sec) {
    const s = Math.max(0, sec);
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    const whole = Math.floor(rem);
    const cs = Math.floor((rem - whole) * 100);
    return `${pad2(mins)}:${pad2(whole)}.${pad2(cs)}`;
  }

  function getNextNewYearDate() {
    const now = new Date();
    return new Date(now.getFullYear() + 1, 0, 1, 0, 0, 0, 0);
  }

  function getTargetTimestamp() {
    if (!targetDateTimeInput.value) return null;
    const d = new Date(targetDateTimeInput.value);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }

  // Presets
  function applyNewYearPreset() {
    const ny = getNextNewYearDate();
    targetDateTimeInput.value = formatDateTimeLocal(ny);
    newYearLabel.textContent = `${ny.getFullYear()}/01/01 00:00:00`;
  }

  presetNewYearBtn.addEventListener('click', () => {
    if (syncState !== 'idle') disarmSync();
    applyNewYearPreset();
  });

  preset15sBtn.addEventListener('click', () => {
    if (syncState !== 'idle') disarmSync();
    const t = new Date(Date.now() + 15 * 1000);
    targetDateTimeInput.value = formatDateTimeLocal(t);
  });

  preset1mBtn.addEventListener('click', () => {
    if (syncState !== 'idle') disarmSync();
    const t = new Date(Date.now() + 60 * 1000);
    targetDateTimeInput.value = formatDateTimeLocal(t);
  });

  presetCustomMinBtn.addEventListener('click', () => {
    const mins = Number(customMinutesInput.value);
    if (!Number.isFinite(mins) || mins <= 0) {
      alert('0より大きい分数を入力してください。');
      return;
    }
    if (syncState !== 'idle') disarmSync();
    const t = new Date(Date.now() + mins * 60 * 1000);
    targetDateTimeInput.value = formatDateTimeLocal(t);
  });

  // Sync state transitions
  function setCountdownClass(stateClass) {
    countdownBox.classList.remove('armed', 'playing', 'hit');
    if (stateClass) countdownBox.classList.add(stateClass);
  }

  function stopStandbyBgm() {
    standbyBgm.pause();
    standbyBgm.currentTime = 0;
    standbyBgm.volume = STANDBY_BGM_VOLUME;
  }

  function disarmSync() {
    syncState = 'idle';
    setCountdownClass(null);
    if (dropBannerTimer) {
      clearTimeout(dropBannerTimer);
      dropBannerTimer = null;
    }
    dropBanner.hidden = true;
    standbyOverlay.hidden = true;
    standbyOverlay.style.opacity = '1';
    videoPlayer.style.opacity = '1';
    stopStandbyBgm();
    armSyncBtn.hidden = false;
    cancelSyncBtn.hidden = true;
    armSyncBtn.disabled = false;
    videoPlayer.playbackRate = 1;
    videoPlayer.pause();
    if (preloadedBlobUrl && !videoPlayer.src.startsWith('blob:')) {
      videoPlayer.src = preloadedBlobUrl;
      videoPlayer.load();
    } else {
      videoPlayer.currentTime = 0;
    }
  }

  async function startVideoPlayback(offsetSec) {
    playbackStartedAtMs = Date.now();
    lastHardSeekMs = playbackStartedAtMs;
    videoPlayer.playbackRate = 1;
    videoPlayer.volume = 1;
    videoPlayer.muted = false;

    if (offsetSec > 0.05) {
      if (videoPlayer.readyState >= 1) {
        videoPlayer.currentTime = offsetSec;
      } else {
        const onMeta = () => {
          videoPlayer.removeEventListener('loadedmetadata', onMeta);
          videoPlayer.currentTime = Math.max(0, (Date.now() - (getTargetTimestamp() - DROP_OFFSET_SEC * 1000)) / 1000);
        };
        videoPlayer.addEventListener('loadedmetadata', onMeta);
      }
    }

    try {
      await videoPlayer.play();
    } catch (err) {
      console.warn('Playback failed:', err);
    }
  }

  function armSync() {
    const targetMs = getTargetTimestamp();
    if (!targetMs) {
      alert('目標時刻を正しく設定してください。');
      return;
    }

    const now = Date.now();
    if (targetMs <= now) {
      alert('目標時刻が過去の時刻になっています。未来の時刻を設定してください。');
      return;
    }

    // Unlock Web Audio context on user gesture to help browser permit audio
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
      }
    } catch {
      // Ignore if AudioContext is unavailable
    }

    const startMs = targetMs - DROP_OFFSET_SEC * 1000;
    dropBanner.hidden = true;
    armSyncBtn.hidden = true;
    cancelSyncBtn.hidden = false;

    if (now >= startMs) {
      // Already past ideal start time: call play() synchronously inside click handler for iOS/LINE WebView
      stopStandbyBgm();
      standbyOverlay.hidden = true;
      videoPlayer.style.opacity = '1';
      const offsetSec = Math.max(0, (now - startMs) / 1000);
      syncState = 'playing';
      setCountdownClass('playing');
      startVideoPlayback(offsetSec);
    } else {
      // Unlock video element synchronously during user gesture, then wait for startMs
      videoPlayer.muted = false;
      videoPlayer.volume = 0;
      const unlockPromise = videoPlayer.play();
      if (unlockPromise && typeof unlockPromise.then === 'function') {
        unlockPromise
          .then(() => {
            if (syncState === 'armed') {
              videoPlayer.pause();
              videoPlayer.currentTime = 0;
              videoPlayer.volume = 1;
            }
          })
          .catch(() => {
            videoPlayer.muted = false;
            videoPlayer.volume = 1;
          });
      }
      syncState = 'armed';
      setCountdownClass('armed');

      const untilStart = startMs - Date.now();
      if (untilStart >= STANDBY_FADE_MS) {
        videoPlayer.style.opacity = '0';
        standbyOverlay.hidden = false;
        standbyOverlay.style.opacity = '1';
        standbyBgm.currentTime = 0;
        standbyBgm.volume = STANDBY_BGM_VOLUME;
        standbyBgm.play().catch(() => {});
      } else {
        const ratio = Math.max(0, untilStart / STANDBY_FADE_MS);
        videoPlayer.style.opacity = String(1 - ratio);
        standbyOverlay.hidden = false;
        standbyOverlay.style.opacity = String(ratio);
        if (untilStart > BGM_SILENCE_MS) {
          const bgmRatio = (untilStart - BGM_SILENCE_MS) / (STANDBY_FADE_MS - BGM_SILENCE_MS);
          standbyBgm.currentTime = 0;
          standbyBgm.volume = STANDBY_BGM_VOLUME * bgmRatio;
          standbyBgm.play().catch(() => {});
        } else {
          stopStandbyBgm();
        }
      }
    }
  }

  armSyncBtn.addEventListener('click', armSync);
  cancelSyncBtn.addEventListener('click', disarmSync);

  // Smooth drift correction using playbackRate (avoids audio/video stutter from frequent seeks)
  function applySmoothDriftSync(nowMs, expectedVideoSec) {
    if (videoPlayer.seeking || !Number.isFinite(videoPlayer.duration)) return;
    if (expectedVideoSec >= videoPlayer.duration) return;

    // Allow 1.5s startup grace period for decoder buffering
    if (nowMs - playbackStartedAtMs < 1500) return;

    const drift = expectedVideoSec - videoPlayer.currentTime; // positive = video is behind
    const absDrift = Math.abs(drift);

    if (absDrift > 1.5 && nowMs - lastHardSeekMs > 3000) {
      videoPlayer.playbackRate = 1;
      videoPlayer.currentTime = expectedVideoSec;
      lastHardSeekMs = nowMs;
    } else if (absDrift > 0.15) {
      videoPlayer.playbackRate = drift > 0 ? 1.04 : 0.96;
    } else if (videoPlayer.playbackRate !== 1) {
      videoPlayer.playbackRate = 1;
    }
  }

  // Main animation loop
  function tick() {
    const nowMs = Date.now();
    setTextCached(liveClockEl, 'liveClock', formatTimeOnly(new Date(nowMs)));

    const targetMs = getTargetTimestamp();
    const startMs = targetMs ? targetMs - DROP_OFFSET_SEC * 1000 : null;

    setTextCached(targetClockDisplay, 'targetClock', targetMs ? formatFullClock(targetMs) : '--:--:--');
    setTextCached(startClockDisplay, 'startClock', startMs ? formatFullClock(startMs) : '--:--:--');

    if (syncState === 'idle') {
      if (!targetMs || targetMs <= nowMs) {
        setTextCached(countdownLabel, 'label', '時刻未設定 / 過去');
        setTextCached(countdownMain, 'main', '00:00:00');
        setTextCached(countdownSub, 'sub', '未来の目標時刻を設定してください');
      } else if (nowMs >= startMs) {
        const rem = formatDurationMs(targetMs - nowMs);
        setTextCached(countdownLabel, 'label', 'スタンバイ準備完了（途中から再生）');
        setTextCached(countdownMain, 'main', rem);
        setTextCached(countdownSub, 'sub', `目標時刻まであと ${rem}（押すと途中位置から即再生）`);
      } else {
        setTextCached(countdownLabel, 'label', 'スタンバイ準備完了');
        setTextCached(countdownMain, 'main', formatDurationMs(startMs - nowMs));
        setTextCached(countdownSub, 'sub', `目標到達まであと ${formatDurationMs(targetMs - nowMs)}`);
      }
    } else if (syncState === 'armed' && startMs && targetMs) {
      const untilStart = startMs - nowMs;
      if (untilStart <= 0) {
        stopStandbyBgm();
        standbyOverlay.hidden = true;
        standbyOverlay.style.opacity = '1';
        videoPlayer.style.opacity = '1';
        syncState = 'playing';
        setCountdownClass('playing');
        startVideoPlayback(Math.max(0, (nowMs - startMs) / 1000));
      } else {
        if (untilStart >= STANDBY_FADE_MS) {
          if (videoPlayer.style.opacity !== '0') videoPlayer.style.opacity = '0';
          if (standbyOverlay.hidden) standbyOverlay.hidden = false;
          if (standbyOverlay.style.opacity !== '1') standbyOverlay.style.opacity = '1';
          if (standbyBgm.volume !== STANDBY_BGM_VOLUME) {
            standbyBgm.volume = STANDBY_BGM_VOLUME;
          }
        } else {
          const ratio = untilStart / STANDBY_FADE_MS;
          videoPlayer.style.opacity = String(1 - ratio);
          if (standbyOverlay.hidden) standbyOverlay.hidden = false;
          standbyOverlay.style.opacity = String(ratio);
          if (untilStart <= BGM_SILENCE_MS) {
            if (!standbyBgm.paused) {
              stopStandbyBgm();
            }
          } else if (!standbyBgm.paused) {
            const bgmRatio = (untilStart - BGM_SILENCE_MS) / (STANDBY_FADE_MS - BGM_SILENCE_MS);
            standbyBgm.volume = Math.max(0, STANDBY_BGM_VOLUME * bgmRatio);
          }
        }
        setTextCached(countdownLabel, 'label', '再生開始まで');
        setTextCached(countdownMain, 'main', formatDurationMs(untilStart, true));
        setTextCached(countdownSub, 'sub', `目標到達まであと ${formatDurationMs(targetMs - nowMs)}`);
      }
    } else if (syncState === 'playing' && startMs && targetMs) {
      const untilTarget = targetMs - nowMs;
      const expectedVideoSec = (nowMs - startMs) / 1000;

      applySmoothDriftSync(nowMs, expectedVideoSec);

      if (untilTarget <= 0) {
        videoPlayer.playbackRate = 1;
        syncState = 'hit';
        setCountdownClass('hit');
        dropBanner.hidden = false;
        if (dropBannerTimer) clearTimeout(dropBannerTimer);
        dropBannerTimer = setTimeout(() => {
          dropBanner.hidden = true;
        }, 3500);
        setTextCached(countdownLabel, 'label', '目標到達！');
        setTextCached(countdownMain, 'main', '00:00:00.0');
        setTextCached(countdownSub, 'sub', 'ターゲット時刻に到達しました！再生を継続中');
      } else {
        setTextCached(countdownLabel, 'label', '再生中 — 目標地点まで');
        setTextCached(countdownMain, 'main', formatDurationMs(untilTarget, true));
        setTextCached(countdownSub, 'sub', `動画再生位置: ${formatVideoTime(videoPlayer.currentTime)} / 目標: ${formatVideoTime(DROP_OFFSET_SEC)}`);
      }
    } else if (syncState === 'hit') {
      if (videoPlayer.playbackRate !== 1) videoPlayer.playbackRate = 1;
      setTextCached(countdownLabel, 'label', '目標到達！');
      setTextCached(countdownMain, 'main', '00:00:00.0');
      setTextCached(countdownSub, 'sub', `動画再生位置: ${formatVideoTime(videoPlayer.currentTime)}`);
    }
  }

  // Initialize
  applyNewYearPreset();
  startVideoPreload();

  // Only use the background Web Worker when the tab is hidden or inactive
  // so it never duplicates work during normal foreground rendering
  try {
    const workerBlob = new Blob(
      ['setInterval(() => postMessage(0), 100);'],
      { type: 'application/javascript' }
    );
    const bgWorker = new Worker(URL.createObjectURL(workerBlob));
    bgWorker.onmessage = () => {
      if (document.hidden && (syncState === 'armed' || syncState === 'playing')) {
        tick();
      }
    };
  } catch {
    setInterval(() => {
      if (document.hidden && (syncState === 'armed' || syncState === 'playing')) {
        tick();
      }
    }, 100);
  }

  function rafLoop() {
    tick();
    requestAnimationFrame(rafLoop);
  }
  requestAnimationFrame(rafLoop);
})();
