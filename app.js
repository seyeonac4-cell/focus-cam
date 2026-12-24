/* 🍅 토마토 순공 — focus-cam PWA (독립 앱)
 * 카메라 영상은 100% 기기 안에서만 판독합니다. 서버 전송·저장 없음.
 *
 * 감지 엔진 (자동 폴백):
 *  1) @mediapipe/tasks-vision FaceLandmarker  → '정밀 얼굴·시선 AI'
 *  2) window.FaceDetector                     → '얼굴 감지'
 *  3) Canvas 피부톤/중앙 영역 기본 감지        → '기본 자리 감지'
 *  4) 카메라 꺼짐/권한 거부/미지원              → '수동 타이머'
 */
(() => {
  'use strict';

  /* ============================== 상수 ============================== */
  const STORE = 'focuscam:v1:';
  const AWAY_LIMIT_SEC = 30;
  const FEED_COST = 5;
  const RING_CIRC = 2 * Math.PI * 88; // r=88
  const SAVE_TICK_EVERY = 8;          // 250ms × 8 = 2초마다 저장

  const PROFILES = [
    { id: 'yunjin',    name: '윤진', emoji: '🌸' },
    { id: 'hyeongwon', name: '형원', emoji: '⭐' },
    { id: 'mom',       name: '엄마', emoji: '🌿' },
  ];
  const PETS = [
    { id: 'rabbit',  name: '아기 토끼', emoji: '🐰', cost: 0,   starter: true },
    { id: 'shiba',   name: '시바견',   emoji: '🐕', cost: 30 },
    { id: 'cat',     name: '고양이',   emoji: '🐱', cost: 50 },
    { id: 'penguin', name: '펭귄',     emoji: '🐧', cost: 70 },
    { id: 'owl',     name: '부엉이',   emoji: '🦉', cost: 90 },
    { id: 'panda',   name: '판다',     emoji: '🐼', cost: 120 },
  ];
  const GOALS = [
    { sec: 600,  label: '10분 열공' },
    { sec: 1800, label: '30분 열공' },
    { sec: 3600, label: '1시간 열공' },
  ];
  const SUBJECTS = ['국어', '영어', '수학', '독서', '자율'];
  const MASK_CHOICES = ['', '🍅', '🐱', '🐰', '🐻'];
  const ENGINE_LABEL = {
    loading: '감지 준비 중…',
    mediapipe: '정밀 얼굴·시선 AI',
    facedetector: '얼굴 감지',
    basic: '기본 자리 감지',
    manual: '수동 타이머',
  };

  /* ============================== DOM ============================== */
  const $ = (id) => document.getElementById(id);
  const camStage = $('camStage');
  const video = $('camVideo');
  const camPlaceholder = $('camPlaceholder');
  const camNote = $('camNote');
  const camMask = $('camMask');
  const engineBadge = $('engineBadge');
  const attendBadge = $('attendBadge');
  const awayCountdown = $('awayCountdown');
  const camToggle = $('camToggle');
  const goalTag = $('goalTag');
  const timerClock = $('timerClock');
  const clockSub = $('clockSub');
  const ringWrap = $('ringWrap');
  const ringFg = $('ringFg');
  const growStage = $('growStage');
  const ringPct = $('ringPct');
  const banner = $('banner');
  const goalChips = $('goalChips');
  const subjectChips = $('subjectChips');
  const btnMain = $('btnMain');
  const btnPause = $('btnPause');
  const btnEnd = $('btnEnd');
  const todayLine = $('todayLine');
  const noiseChips = $('noiseChips');
  const tomatoCount = $('tomatoCount');
  const topCount = $('topCount');
  const petAvatar = $('petAvatar');
  const petName = $('petName');
  const petLevel = $('petLevel');
  const petGauge = $('petGauge');
  const petExp = $('petExp');
  const feedBtn = $('feedBtn');
  const petGrid = $('petGrid');
  const statToday = $('statToday');
  const statStreak = $('statStreak');
  const statTomato = $('statTomato');
  const heatHead = $('heatHead');
  const heatmap = $('heatmap');
  const weekBars = $('weekBars');
  const sessionCount = $('sessionCount');
  const sessionList = $('sessionList');
  const toastWrap = $('toastWrap');

  /* ============================== 날짜/포맷 유틸 ============================== */
  const pad2 = (n) => String(n).padStart(2, '0');
  function dateKey(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    return `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`;
  }
  function fmtMinutes(sec) {
    const m = Math.floor(sec / 60);
    if (m === 0 && sec >= 5) return '1분 미만';
    return `${m}분`;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ============================== 저장 (프로필별 분리) ============================== */
  function defaultData() {
    return {
      v: 1,
      tomatoes: 0,
      secondsByDate: {},
      totalFocusSec: 0,
      sessions: [],
      pets: { rabbit: { owned: true, level: 1, exp: 0 } },
      activePet: 'rabbit',
      mask: '🍅',
      noise: 'off',
      goalSec: 600,
      subject: '자율',
    };
  }
  function mergeData(raw) {
    const d = defaultData();
    if (!raw || typeof raw !== 'object') return d;
    d.tomatoes = Number(raw.tomatoes) || 0;
    d.secondsByDate = raw.secondsByDate && typeof raw.secondsByDate === 'object' ? raw.secondsByDate : {};
    d.totalFocusSec = Number(raw.totalFocusSec) || 0;
    d.sessions = Array.isArray(raw.sessions) ? raw.sessions.filter((s) => s && s.ts) : [];
    d.pets = raw.pets && typeof raw.pets === 'object' ? raw.pets : {};
    if (!d.pets.rabbit) d.pets.rabbit = { owned: true, level: 1, exp: 0 };
    for (const p of PETS) {
      const st = d.pets[p.id];
      if (st) {
        st.owned = true;
        st.level = Math.max(1, Number(st.level) || 1);
        st.exp = Math.max(0, Number(st.exp) || 0);
      }
    }
    d.activePet = d.pets[raw.activePet] ? raw.activePet : 'rabbit';
    d.mask = MASK_CHOICES.includes(raw.mask) ? raw.mask : '🍅';
    d.noise = ['off', 'rain', 'wind', 'tick'].includes(raw.noise) ? raw.noise : 'off';
    d.goalSec = Number(raw.goalSec) || 600;
    d.subject = SUBJECTS.includes(raw.subject) ? raw.subject : '자율';
    return d;
  }
  function loadData(id) {
    try {
      const raw = localStorage.getItem(STORE + 'data:' + id);
      if (raw) return mergeData(JSON.parse(raw));
    } catch (e) { /* 손상된 저장은 기본값으로 */ }
    return defaultData();
  }
  let profileId = (() => {
    try {
      const p = localStorage.getItem(STORE + 'profile');
      if (PROFILES.some((x) => x.id === p)) return p;
    } catch (e) { /* */ }
    return 'yunjin';
  })();
  let data = loadData(profileId);

  function saveData() {
    try { localStorage.setItem(STORE + 'data:' + profileId, JSON.stringify(data)); } catch (e) { /* 저장소 꽉 참 등 */ }
  }
  const activeKey = () => STORE + 'active:' + profileId;
  function saveActive() {
    try {
      if (state === 'idle' && elapsedSec < 1) { localStorage.removeItem(activeKey()); return; }
      localStorage.setItem(activeKey(), JSON.stringify({
        goalSec, subject, elapsedSec, credited, goalReached,
        savedAt: startedAt || Date.now(),
      }));
    } catch (e) { /* */ }
  }
  function clearActive() {
    try { localStorage.removeItem(activeKey()); } catch (e) { /* */ }
  }

  /* ============================== 타이머 상태 ============================== */
  let state = 'idle';            // idle | running | paused | autoAway | hidden
  let goalSec = data.goalSec || 600;
  let subject = data.subject || '자율';
  let elapsedSec = 0;
  let credited = 0;              // 이번 세션에서 이미 지급한 토마토 수
  let goalReached = false;
  let startedAt = 0;
  let lastTickMs = 0;
  let awaySince = null;          // performance.now() 기준
  let awayEvents = 0;
  let hiddenEvents = 0;
  let hiddenSec = 0;
  let awayTotalSec = 0;
  let hiddenAt = 0;
  let saveCounter = 0;
  let activeTab = 'focus';

  function restoreActive() {
    try {
      const raw = localStorage.getItem(activeKey());
      if (!raw) return false;
      const a = JSON.parse(raw);
      if (a && Number(a.elapsedSec) >= 5) {
        goalSec = Number(a.goalSec) || goalSec;
        subject = SUBJECTS.includes(a.subject) ? a.subject : subject;
        elapsedSec = Number(a.elapsedSec) || 0;
        credited = Number(a.credited);
        if (!Number.isFinite(credited)) credited = Math.floor(elapsedSec / 60);
        goalReached = !!a.goalReached || elapsedSec >= goalSec;
        startedAt = Number(a.savedAt) || Date.now();
        state = 'paused';
        return true;
      }
      clearActive();
    } catch (e) { /* */ }
    return false;
  }

  function resetRuntime() {
    state = 'idle';
    elapsedSec = 0;
    credited = 0;
    goalReached = false;
    startedAt = 0;
    awaySince = null;
    awayEvents = 0;
    hiddenEvents = 0;
    hiddenSec = 0;
    awayTotalSec = 0;
    saveCounter = 0;
  }

  /* ============================== 토스트/효과 ============================== */
  function toast(msg, kind) {
    if (!toastWrap) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'ok' ? ' ok' : '');
    el.textContent = msg;
    toastWrap.appendChild(el);
    setTimeout(() => { try { el.remove(); } catch (e) { /* */ } }, 2700);
    while (toastWrap.children.length > 3) toastWrap.firstChild.remove();
  }
  function floatTomato(n) {
    try {
      const r = topCount.getBoundingClientRect();
      const el = document.createElement('div');
      el.className = 'float-tom';
      el.textContent = `+${n} 🍅`;
      el.style.left = Math.max(6, r.left - 34) + 'px';
      el.style.top = (r.top + 12) + 'px';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 1200);
    } catch (e) { /* */ }
  }

  /* ============================== 타이머 동작 ============================== */
  function awardTomatoes(n) {
    if (n <= 0) return;
    data.tomatoes += n;
    saveData();
    tomatoCount.textContent = String(data.tomatoes);
    statTomato.textContent = `${data.tomatoes}개`;
    floatTomato(n);
    renderPets();
  }

  function onGoalReached() {
    goalReached = true;
    chime();
    toast('🎉 목표 달성! 계속 이어서 집중할 수 있어요', 'ok');
    saveActive();
  }

  function startOrResume() {
    if (state !== 'idle' && state !== 'paused') return;
    ensureAC(); // 목표 알림음용 오디오 잠금 해제
    if (state === 'idle') {
      if (elapsedSec === 0) {
        awayEvents = 0; hiddenEvents = 0; hiddenSec = 0; awayTotalSec = 0;
        credited = 0; goalReached = false;
      }
      startedAt = startedAt || Date.now();
    }
    const wasElapsed = elapsedSec;
    state = 'running';
    lastTickMs = performance.now();
    awaySince = (engine !== 'manual' && engine !== 'loading' && attention === false) ? lastTickMs : null;
    saveCounter = 0;
    saveActive();
    updateTimerUI();
    updateCamStatus();
    toast(wasElapsed > 0 ? '이어서 집중 시작! 🍅' : '집중 시작! 화이팅 🍅', 'ok');
  }

  function pauseManual() {
    if (state !== 'running') return;
    state = 'paused';
    awaySince = null;
    saveData();
    saveActive();
    updateTimerUI();
    updateCamStatus();
    toast('잠깐 멈췄어요 ⏸');
  }

  function manualResume() {
    if (state !== 'autoAway') return;
    state = 'running';
    lastTickMs = performance.now();
    attOkStreak = 0;
    awaySince = (engine !== 'manual' && attention === false) ? lastTickMs : null;
    saveActive();
    updateTimerUI();
    updateCamStatus();
    toast('다시 집중 시작! 🍅', 'ok');
  }

  function endSession() {
    if (state === 'idle' && elapsedSec === 0) return;
    const dur = Math.round(elapsedSec);
    if (dur >= 5) {
      data.sessions.unshift({
        ts: startedAt || Date.now(),
        dur,
        subject,
        goalSec,
        tomatoes: credited,
        awayEvents,
        hiddenEvents,
        hiddenSec: Math.round(hiddenSec),
        awaySec: Math.round(awayTotalSec),
        goalReached,
      });
      if (data.sessions.length > 200) data.sessions.length = 200;
    }
    saveData();
    clearActive();
    resetRuntime();
    renderAll();
    if (dur >= 5) {
      const m = Math.floor(dur / 60), s = dur % 60;
      toast(`수고했어요! ${m > 0 ? `${m}분${s ? ` ${s}초` : ''}` : `${s}초`} 집중 🍅`, 'ok');
    } else {
      toast('타이머를 멈췄어요');
    }
  }

  function resumeFromAuto(silent) {
    if (state !== 'autoAway') return;
    state = 'running';
    lastTickMs = performance.now();
    awaySince = null;
    attOkStreak = 0;
    saveActive();
    updateTimerUI();
    updateCamStatus();
    if (!silent) toast('다시 집중 시작! 🍅', 'ok');
  }

  function enterAutoAway() {
    if (state !== 'running') return;
    awayEvents++;
    state = 'autoAway';
    attOkStreak = 0;
    saveActive();
    updateTimerUI();
    updateCamStatus();
    toast('잠깐! 집중이 멈췄어요 😴');
  }

  /* ============================== 타이머 렌더 ============================== */
  function calcStage() {
    if (goalReached || elapsedSec >= goalSec) return 4;
    const p = goalSec > 0 ? elapsedSec / goalSec : 0;
    if (p < 0.25) return 0;
    if (p < 0.5) return 1;
    if (p < 0.75) return 2;
    return 3;
  }

  function updateBanner() {
    let cls = '', html = '';
    if (state === 'autoAway') {
      cls = 'warning';
      html = '<b>잠깐! 집중이 멈췄어요</b><small>자리로 돌아오면 다시 시작돼요 🍅</small>';
    } else if (state === 'running' && goalReached) {
      cls = 'success';
      html = '🎉 목표 달성! 계속 집중하면 연장 기록돼요';
    } else if (state === 'paused') {
      cls = 'info';
      html = '⏸ 잠깐 멈췄어요. 다시 시작을 눌러 주세요';
    } else if (state === 'running' && awaySince != null && engine !== 'manual') {
      const left = Math.max(0, Math.ceil(AWAY_LIMIT_SEC - (performance.now() - awaySince) / 1000));
      cls = 'warning';
      html = `👀 자리로 돌아와 주세요 · <b>${left}초 뒤 멈춰요</b>`;
    }
    if (!html) {
      if (!banner.hidden) { banner.hidden = true; banner.className = 'banner'; banner.textContent = ''; }
      return;
    }
    if (banner.hidden) banner.hidden = false;
    const wantClass = 'banner ' + cls;
    if (banner.className !== wantClass) banner.className = wantClass;
    if (banner.dataset.html !== html) { banner.innerHTML = html; banner.dataset.html = html; }
  }

  function updateTimerUI() {
    const g = GOALS.find((x) => x.sec === goalSec);
    const goalLabel = g ? g.label : `${Math.round(goalSec / 60)}분 열공`;
    const tagTxt = goalReached ? goalLabel + ' · 연장' : goalLabel;
    if (goalTag.textContent !== tagTxt) goalTag.textContent = tagTxt;

    if (goalReached) {
      const over = Math.max(0, elapsedSec - goalSec);
      timerClock.textContent = '+' + fmtClock(over);
      clockSub.textContent = '연장 집중 중';
    } else {
      timerClock.textContent = fmtClock(goalSec - elapsedSec);
      clockSub.textContent = '남은 시간';
    }

    const p = goalSec > 0 ? Math.min(1, elapsedSec / goalSec) : 0;
    ringFg.style.strokeDashoffset = String(RING_CIRC * (1 - p));
    ringWrap.classList.toggle('done', goalReached);
    const pctTxt = Math.round(p * 100) + '%';
    if (ringPct.textContent !== pctTxt) ringPct.textContent = pctTxt;
    const stg = String(calcStage());
    if (growStage.dataset.stage !== stg) growStage.dataset.stage = stg;

    const todaySec = data.secondsByDate[dateKey()] || 0;
    const line = `오늘 ${fmtMinutes(todaySec)} 집중 · 🍅 ${data.tomatoes}개`;
    if (todayLine.textContent !== line) todayLine.textContent = line;

    updateBanner();
    updateButtons();
  }

  function updateButtons() {
    const inSession = state === 'running' || state === 'paused' || state === 'autoAway' || state === 'hidden';
    const showMain = state === 'idle' || state === 'paused' || state === 'autoAway';
    const showPause = state === 'running';
    const showEnd = inSession || (state === 'idle' && elapsedSec > 0);
    btnMain.hidden = !showMain;
    btnPause.hidden = !showPause;
    btnEnd.hidden = !showEnd;

    let mainTxt = '▶ 집중 시작';
    if (state === 'paused') mainTxt = '▶ 이어서 계속하기';
    else if (state === 'autoAway') mainTxt = '▶ 계속하기';
    else if (state === 'idle' && elapsedSec > 0) mainTxt = '▶ 이어서 계속하기';
    if (btnMain.textContent !== mainTxt) btnMain.textContent = mainTxt;
    if (btnEnd.textContent !== (state === 'autoAway' ? '■ 그만두기' : '■ 끝내기')) {
      btnEnd.textContent = state === 'autoAway' ? '■ 그만두기' : '■ 끝내기';
    }
    for (const b of goalChips.querySelectorAll('button')) b.disabled = inSession;
    for (const b of subjectChips.querySelectorAll('button')) b.disabled = inSession;
  }

  /* ============================== 카메라 & 감지 엔진 ============================== */
  let camOn = false;
  let camBusy = false;
  let camFailedOnce = false;
  let engine = 'manual';          // loading | mediapipe | facedetector | basic | manual
  let attention = null;           // null | true | false
  let attOkStreak = 0;
  let lastMetrics = null;

  let camStream = null;
  let faceLandmarker = null;
  let fdDetector = null;
  let engineToken = 0;
  let detectTimer = null;
  let detectBusy = false;
  let lastMpTs = 0;
  let mpFailCount = 0;
  let fdFailCount = 0;

  // 기본(Canvas) 감지용
  const bcv = document.createElement('canvas');
  bcv.width = 64; bcv.height = 48;
  const bctx = bcv.getContext('2d', { willReadFrequently: true });

  const MP_VERSION = '0.10.14';
  const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
  const MP_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
  const MP_TIMEOUT_MS = 9000;

  let mpLogFiltered = false;
  function installMpLogFilter() {
    if (mpLogFiltered) return;
    mpLogFiltered = true;
    const origErr = console.error.bind(console);
    console.error = (...args) => {
      let s = '';
      try { s = args.map(String).join(' '); } catch (e) { /* */ }
      // MediaPipe WASM 내부의 TFLite INFO 로그는 error 채널로 찍히지만 오류가 아님
      if (/TensorFlow Lite|XNNPACK|^INFO:/i.test(s)) return;
      origErr(...args);
    };
  }

  async function initMediapipe() {
    if (faceLandmarker) return faceLandmarker;
    installMpLogFilter();
    const mod = await import(`${MP_BASE}/vision_bundle.mjs`);
    const fileset = await mod.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: MP_MODEL, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
    });
    try {
      return await mod.FaceLandmarker.createFromOptions(fileset, opts('GPU'));
    } catch (e) {
      return await mod.FaceLandmarker.createFromOptions(fileset, opts('CPU'));
    }
  }

  async function initFaceDetector() {
    if (!('FaceDetector' in window)) return null;
    try {
      const fd = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      if (typeof fd.detect !== 'function') return null;
      return fd;
    } catch (e) { return null; }
  }

  function startDetectTimer() {
    if (detectTimer) return;
    detectTimer = setInterval(detectOnce, 220);
  }
  function stopDetectTimer() {
    if (detectTimer) { clearInterval(detectTimer); detectTimer = null; }
    detectBusy = false;
  }

  async function startCamera() {
    if (camBusy || camOn) return;
    camBusy = true;
    updateCamStatus();
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      camBusy = false;
      onCameraFail('이 브라우저에서는 카메라를 쓸 수 없어요. 수동 순공 모드로 이어갈게요.');
      return;
    }
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
    } catch (err) {
      camBusy = false;
      const nm = (err && err.name) || '';
      let msg = '카메라를 켤 수 없어요. 수동 순공 모드로 이어갈게요.';
      if (nm === 'NotAllowedError' || nm === 'SecurityError' || nm === 'PermissionDeniedError') {
        msg = '카메라 권한이 꺼져 있어요. 수동 순공 모드로 이어갈게요.';
      } else if (nm === 'NotFoundError' || nm === 'DevicesNotFoundError' || nm === 'OverconstrainedError') {
        msg = '카메라를 찾지 못했어요. 수동 순공 모드로 이어갈게요.';
      } else if (nm === 'NotReadableError' || nm === 'TrackStartError') {
        msg = '다른 앱이 카메라를 쓰고 있어요. 수동 순공 모드로 이어갈게요.';
      } else if (nm === 'NotSupportedError') {
        msg = '카메라 권한을 확인해 주세요. 수동 순공 모드로 이어갈게요.';
      }
      onCameraFail(msg);
      return;
    }
    camBusy = false;
    camFailedOnce = false;
    camStream = stream;
    camOn = true;
    camNote.hidden = true;
    video.srcObject = stream;
    try { await video.play(); } catch (e) { /* 자동재생 실패해도 스트림은 붙어 있음 */ }

    engine = 'loading';
    attention = null; attOkStreak = 0;
    engineToken++;
    const token = engineToken;
    renderMaskDefault();
    updateCamStatus();
    updateTimerUI();
    startDetectTimer();
    runEnginePipeline(token);
  }

  function onCameraFail(msg) {
    camOn = false;
    camFailedOnce = true;
    engine = 'manual';
    attention = null;
    awaySince = null;
    attOkStreak = 0;
    if (state === 'autoAway') resumeFromAuto(true);
    camNote.textContent = msg;
    camNote.hidden = false;
    updateCamStatus();
    updateTimerUI();
    toast(msg);
  }

  function stopCamera() {
    engineToken++;
    stopDetectTimer();
    if (camStream) {
      try { camStream.getTracks().forEach((t) => t.stop()); } catch (e) { /* */ }
      camStream = null;
    }
    try { video.srcObject = null; } catch (e) { /* */ }
    camOn = false;
    engine = 'manual';
    attention = null;
    awaySince = null;
    attOkStreak = 0;
    lastMetrics = null;
    clearMaskBox();
    if (state === 'autoAway') resumeFromAuto(true);
    updateCamStatus();
    updateTimerUI();
  }

  async function runEnginePipeline(token) {
    // 1순위: MediaPipe 얼굴 랜드마크 (시선·고개 각도)
    const mpPromise = initMediapipe();
    mpPromise.catch(() => { /* 늦은 거부는 아래에서 처리 */ });
    let timer = null;
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('vision-timeout')), MP_TIMEOUT_MS); });
    try {
      const lm = await Promise.race([mpPromise, timeout]);
      clearTimeout(timer);
      if (token !== engineToken || !camOn) return;
      faceLandmarker = lm;
      engine = 'mediapipe';
      mpFailCount = 0;
      updateCamStatus();
    } catch (e) {
      clearTimeout(timer);
      if (token !== engineToken || !camOn) return;
      // 2순위: 내장 FaceDetector
      const fd = await initFaceDetector();
      if (token !== engineToken || !camOn) return;
      if (fd) {
        fdDetector = fd;
        engine = 'facedetector';
        fdFailCount = 0;
      } else {
        engine = 'basic';
      }
      updateCamStatus();
      // 느리게라도 MediaPipe가 준비되면 자동 업그레이드
      mpPromise.then((lm) => {
        if (!lm || token !== engineToken || !camOn || engine === 'mediapipe') return;
        faceLandmarker = lm;
        engine = 'mediapipe';
        mpFailCount = 0;
        updateCamStatus();
        toast('정밀 얼굴·시선 AI로 바뀌었어요 🔍', 'ok');
      }).catch(() => {});
    }
  }

  function fallbackToBasic() {
    engine = 'basic';
    fdDetector = null;
    updateCamStatus();
    toast('기본 자리 감지로 전환했어요');
  }

  function detectOnce() {
    if (!camOn || video.readyState < 2 || !video.videoWidth) return;
    if (engine === 'mediapipe' && faceLandmarker) detectMediapipe();
    else if (engine === 'facedetector' && fdDetector && !detectBusy) detectFD();
    else if (engine === 'basic') detectBasic();
  }

  function detectMediapipe() {
    const ts = performance.now();
    if (ts <= lastMpTs) return;
    lastMpTs = ts;
    let res = null;
    try {
      res = faceLandmarker.detectForVideo(video, ts);
    } catch (err) {
      mpFailCount++;
      if (mpFailCount >= 3) fallbackToBasic();
      return;
    }
    mpFailCount = 0;
    if (res && res.faceLandmarks && res.faceLandmarks.length) {
      const m = analyzeLandmarks(res.faceLandmarks[0]);
      lastMetrics = m;
      if (data.mask) updateMaskBox(m.box);
      setAttention(m.attentive);
    } else {
      lastMetrics = null;
      renderMaskDefault();
      setAttention(false);
    }
  }

  // 얼굴 랜드마크로 고개 좌우(yaw)·위아래(pitch)·눈동자 시선 계산
  function analyzeLandmarks(lm) {
    const nose = lm[1], L = lm[33], R = lm[263], chin = lm[152];
    const minX = Math.min(L.x, R.x), maxX = Math.max(L.x, R.x);
    const r = (nose.x - minX) / Math.max(1e-5, maxX - minX); // 0.5 = 정면
    const yawOff = Math.abs(r - 0.5);
    const eyeY = (L.y + R.y) / 2;
    const vert = (nose.y - eyeY) / Math.max(1e-5, chin.y - eyeY); // 정면 ~0.45, 위 보면 작아짐

    // 눈동자(홍채 468·473)가 눈꼬리(33·133, 263·362) 사이에서 어디에 있는지.
    // 정면일 때 약 0.43~0.45 에서 시작하므로 그 값을 중심으로 편차를 잰다.
    let gazeDev = 0, gaze = 0.44;
    if (lm[468] && lm[473] && lm[133] && lm[362]) {
      const dL = lm[133].x - lm[33].x;
      const dR = lm[362].x - lm[263].x;
      const gL = Math.abs(dL) > 1e-4 ? (lm[468].x - lm[33].x) / dL : 0.44;
      const gR = Math.abs(dR) > 1e-4 ? (lm[473].x - lm[263].x) / dR : 0.44;
      gaze = (gL + gR) / 2;
      gazeDev = Math.abs(gaze - 0.44);
    }

    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    for (let i = 0; i < lm.length; i++) {
      const p = lm[i];
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    const box = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };

    // 책상 아래(아래쪽)를 보는 건 공부 중 자연스러운 자세라 허용.
    // 고개를 크게 옆으로 돌리거나(yaw), 위로 크게 들거나, 눈동자를 옆으로 크게 굴리면 딴짓으로 판단.
    const attentive = yawOff <= 0.14 && vert >= 0.12 && gazeDev <= 0.20;
    return {
      engine: 'mediapipe',
      r: +r.toFixed(3), yawOff: +yawOff.toFixed(3),
      vert: +vert.toFixed(3), gaze: +gaze.toFixed(3), gazeDev: +gazeDev.toFixed(3),
      attentive, box,
    };
  }

  async function detectFD() {
    detectBusy = true;
    try {
      const faces = await fdDetector.detect(video);
      if (!camOn || engine !== 'facedetector') return;
      fdFailCount = 0;
      if (faces && faces.length) {
        const bb = faces[0].boundingBox;
        const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
        const box = {
          cx: (bb.x + bb.width / 2) / vw,
          cy: (bb.y + bb.height / 2) / vh,
          w: bb.width / vw,
          h: bb.height / vh,
        };
        lastMetrics = { engine: 'facedetector', box };
        if (data.mask) updateMaskBox(box);
        setAttention(true);
      } else {
        lastMetrics = null;
        renderMaskDefault();
        setAttention(false);
      }
    } catch (err) {
      fdFailCount++;
      if (fdFailCount >= 2) { fdDetector = null; fallbackToBasic(); }
    } finally {
      detectBusy = false;
    }
  }

  // 100% 오프라인 폴백: 중앙 영역 피부톤 비율로 사람이 있는지만 대략 감지
  function detectBasic() {
    if (!bctx) return;
    let d = null;
    try {
      bctx.drawImage(video, 0, 0, 64, 48);
      d = bctx.getImageData(0, 0, 64, 48).data;
    } catch (e) { return; }
    let skin = 0, total = 0;
    for (let y = 6; y < 44; y++) {
      for (let x = 14; x < 50; x++) {
        const i = (y * 64 + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const rule = (r > 70 && g > 32 && b > 18 && r > g && r > b && (mx - mn) > 16 && (r - g) > 10 && (r - b) > 18 && Math.abs(g - b) < 70);
        if (rule) skin++;
        total++;
      }
    }
    const ratio = total ? skin / total : 0;
    const present = ratio >= 0.07;
    lastMetrics = { engine: 'basic', skinRatio: +ratio.toFixed(3), present };
    setAttention(present);
  }

  function setAttention(ok) {
    const prev = attention;
    attention = ok;
    if (ok) attOkStreak++; else attOkStreak = 0;

    if (state === 'autoAway') {
      if (ok && attOkStreak >= 2) resumeFromAuto();
    } else if (state === 'running') {
      if (ok) {
        if (awaySince != null) { awaySince = null; }
      } else if (awaySince == null) {
        awaySince = performance.now();
      }
    }
    if (prev !== ok || state === 'autoAway') updateCamStatus();
  }

  /* ---------- 얼굴 가리기 마스크 위치 ---------- */
  function renderMaskDefault() {
    camMask.removeAttribute('style');
    camMask.dataset.tracked = '';
    const val = data.mask || '';
    camMask.hidden = !(camOn && val);
    if (val) camMask.textContent = val;
  }
  function clearMaskBox() {
    renderMaskDefault();
  }
  function updateMaskBox(box) {
    if (!box || !camOn) return;
    const val = data.mask || '';
    if (!val) { camMask.hidden = true; return; }
    const rect = camStage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const vw = video.videoWidth || 4, vh = video.videoHeight || 3;
    const scale = Math.max(rect.width / vw, rect.height / vh); // object-fit: cover
    const dw = vw * scale, dh = vh * scale;
    const ox = (rect.width - dw) / 2, oy = (rect.height - dh) / 2;
    const px = ox + (1 - box.cx) * dw; // 미리보기는 좌우 반전(거울)
    const py = oy + box.cy * dh;
    const size = Math.max(44, Math.min(rect.height * 0.95, box.w * dw * 1.5));
    camMask.hidden = false;
    camMask.textContent = val;
    camMask.style.left = (px / rect.width * 100).toFixed(2) + '%';
    camMask.style.top = (py / rect.height * 100).toFixed(2) + '%';
    camMask.style.width = size.toFixed(0) + 'px';
    camMask.style.height = size.toFixed(0) + 'px';
    camMask.style.fontSize = Math.round(size * 0.82) + 'px';
    camMask.dataset.tracked = '1';
  }

  /* ---------- 카메라 UI 상태 ---------- */
  function updateCamStatus() {
    const label = ENGINE_LABEL[engine] || ENGINE_LABEL.manual;
    if (engineBadge.textContent !== label) engineBadge.textContent = label;
    const cls = 'badge engine ' + engine;
    if (engineBadge.className !== cls) engineBadge.className = cls;

    const detecting = camOn && (engine === 'mediapipe' || engine === 'facedetector' || engine === 'basic');
    if (detecting) {
      attendBadge.hidden = false;
      if (attention === null) {
        attendBadge.textContent = '확인 중…';
        attendBadge.className = 'badge attend';
      } else if (attention) {
        attendBadge.textContent = '● 집중 확인';
        attendBadge.className = 'badge attend ok';
      } else {
        attendBadge.textContent = '● 자리 비움';
        attendBadge.className = 'badge attend warn';
      }
    } else {
      attendBadge.hidden = true;
    }

    if (state === 'running' && awaySince != null && camOn && engine !== 'manual' && engine !== 'loading') {
      const left = Math.max(1, Math.ceil(AWAY_LIMIT_SEC - (performance.now() - awaySince) / 1000));
      const txt = `😴 ${left}초 뒤 잠깐 멈춰요`;
      if (awayCountdown.textContent !== txt) awayCountdown.textContent = txt;
      awayCountdown.hidden = false;
    } else {
      awayCountdown.hidden = true;
    }

    const toggleTxt = camBusy ? '카메라 준비 중…' : (camOn ? '📷 카메라 끄기' : (camFailedOnce ? '📷 다시 켜 보기' : '📷 카메라 켜기'));
    if (camToggle.textContent !== toggleTxt) camToggle.textContent = toggleTxt;
    const stageCls = 'cam-stage' + (camOn ? '' : ' cam-off');
    if (camStage.className !== stageCls) camStage.className = stageCls;
    camPlaceholder.hidden = camOn;

    const val = data.mask || '';
    if (!camOn || !val) camMask.hidden = true;
    else if (camMask.hidden) camMask.hidden = false;

    for (const b of document.querySelectorAll('.mask-btn')) {
      b.classList.toggle('active', (b.dataset.mask || '') === val);
    }
  }

  /* ============================== 백색소음 (Web Audio 합성) ============================== */
  let ac = null;
  let noiseNodes = [];
  let noiseTickTimer = null;
  let noisePlaying = 'off';

  function ensureAC() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ac) { try { ac = new AC(); } catch (e) { return null; } }
    if (ac.state === 'suspended') { try { ac.resume(); } catch (e) { /* */ } }
    return ac;
  }
  function makeNoiseBuffer(ctx, sec) {
    const len = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    return buf;
  }
  function stopNoiseEngine() {
    for (const n of noiseNodes) {
      try { if (n.stop) n.stop(); } catch (e) { /* */ }
      try { n.disconnect(); } catch (e) { /* */ }
    }
    noiseNodes = [];
    if (noiseTickTimer) { clearInterval(noiseTickTimer); noiseTickTimer = null; }
  }
  function setNoise(kind) {
    stopNoiseEngine();
    noisePlaying = 'off';
    if (kind !== 'off') {
      const ctx = ensureAC();
      if (!ctx) {
        toast('이 브라우저에서는 소리를 낼 수 없어요');
        renderNoise();
        return;
      }
      try {
        if (kind === 'rain') {
          const src = ctx.createBufferSource(); src.buffer = makeNoiseBuffer(ctx, 2); src.loop = true;
          const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200;
          const g = ctx.createGain(); g.gain.value = 0.16;
          src.connect(hp); hp.connect(lp); lp.connect(g); g.connect(ctx.destination);
          src.start();
          noiseNodes.push(src, hp, lp, g);
        } else if (kind === 'wind') {
          const src = ctx.createBufferSource(); src.buffer = makeNoiseBuffer(ctx, 2); src.loop = true;
          const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 420; bp.Q.value = 0.9;
          const g = ctx.createGain(); g.gain.value = 0.22;
          const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
          const lfoGain = ctx.createGain(); lfoGain.gain.value = 160;
          lfo.connect(lfoGain); lfoGain.connect(bp.frequency);
          src.connect(bp); bp.connect(g); g.connect(ctx.destination);
          src.start(); lfo.start();
          noiseNodes.push(src, bp, g, lfo, lfoGain);
        } else if (kind === 'tick') {
          const src = ctx.createBufferSource(); src.buffer = makeNoiseBuffer(ctx, 1.5); src.loop = true;
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180;
          const g = ctx.createGain(); g.gain.value = 0.025;
          src.connect(lp); lp.connect(g); g.connect(ctx.destination);
          src.start();
          noiseNodes.push(src, lp, g);
          noisePlaying = 'tick';
          const tick = () => {
            if (noisePlaying !== 'tick') return;
            try {
              const o = ctx.createOscillator(), og = ctx.createGain();
              o.type = 'triangle'; o.frequency.value = 1320;
              og.gain.setValueAtTime(0.0001, ctx.currentTime);
              og.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.005);
              og.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.06);
              o.connect(og); og.connect(ctx.destination);
              o.start(); o.stop(ctx.currentTime + 0.07);
            } catch (e) { /* */ }
          };
          tick();
          noiseTickTimer = setInterval(tick, 1000);
        }
        noisePlaying = kind;
        data.noise = kind;
        saveData();
      } catch (e) {
        stopNoiseEngine();
        noisePlaying = 'off';
        toast('소리를 켜지 못했어요');
      }
    } else {
      data.noise = 'off';
      saveData();
    }
    renderNoise();
  }
  function renderNoise() {
    for (const b of noiseChips.querySelectorAll('button')) {
      const on = b.dataset.noise === noisePlaying;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function chime() {
    const ctx = ensureAC();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        const t = now + i * 0.12;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.09, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        o.connect(g); g.connect(ctx.destination);
        o.start(t); o.stop(t + 0.4);
      });
    } catch (e) { /* */ }
  }

  /* ============================== 친구(동물) ============================== */
  const expNeed = (level) => 2 + level; // Lv1 → 3, Lv2 → 4 …

  function renderPets() {
    const activeId = data.activePet && data.pets[data.activePet] ? data.activePet : 'rabbit';
    const pet = PETS.find((p) => p.id === activeId) || PETS[0];
    const st = data.pets[pet.id] || { owned: true, level: 1, exp: 0 };
    petAvatar.textContent = pet.emoji;
    petName.textContent = pet.name;
    petLevel.textContent = 'Lv.' + st.level;
    const need = expNeed(st.level);
    petGauge.style.width = Math.min(100, Math.round((st.exp / need) * 100)) + '%';
    petExp.textContent = `성장 ${st.exp} / ${need} · 다음 레벨까지 ${Math.max(0, need - st.exp)}칸`;
    const canFeed = data.tomatoes >= FEED_COST;
    feedBtn.disabled = !canFeed;
    feedBtn.textContent = canFeed
      ? `🍅 ${FEED_COST}개 먹이 주기 (보유 ${data.tomatoes}개)`
      : `🍅 ${FEED_COST}개 필요해요 (보유 ${data.tomatoes}개)`;

    petGrid.innerHTML = '';
    for (const p of PETS) {
      const ownedSt = data.pets[p.id];
      const owned = !!ownedSt;
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.pet = p.id;
      b.className = 'pet-card ' + (owned ? 'owned' : 'locked') + (owned && p.id === activeId ? ' active' : '');
      b.setAttribute('aria-label', owned ? `${p.name} Lv.${ownedSt.level}` : `${p.name}, 토마토 ${p.cost}개 필요`);
      b.innerHTML =
        (owned && p.id === activeId ? '<span class="pbadge">함께</span>' : '') +
        `<span class="pemoji" aria-hidden="true">${p.emoji}</span>` +
        `<span class="pname">${esc(p.name)}</span>` +
        (owned
          ? `<span class="pmeta">Lv.${ownedSt.level}</span>`
          : `<span class="pmeta">🍅 ${p.cost}개</span>`);
      petGrid.appendChild(b);
    }
  }

  function onPetCardClick(id) {
    const p = PETS.find((x) => x.id === id);
    if (!p) return;
    const ownedSt = data.pets[id];
    if (ownedSt) {
      if (data.activePet !== id) {
        data.activePet = id;
        saveData();
        renderPets();
        toast(`이제 ${p.name}와(과) 함께 공부해요!`);
        petAvatar.classList.remove('pop'); void petAvatar.offsetWidth; petAvatar.classList.add('pop');
      }
      return;
    }
    if (data.tomatoes < p.cost) {
      toast(`토마토가 ${p.cost - data.tomatoes}개 더 필요해요 🍅`);
      return;
    }
    data.tomatoes -= p.cost;
    data.pets[id] = { owned: true, level: 1, exp: 0 };
    data.activePet = id;
    saveData();
    tomatoCount.textContent = String(data.tomatoes);
    statTomato.textContent = `${data.tomatoes}개`;
    renderPets();
    updateTimerUI();
    petAvatar.classList.remove('pop'); void petAvatar.offsetWidth; petAvatar.classList.add('pop');
    toast(`🎉 새 친구 ${p.name} 등장!`, 'ok');
  }

  function feedPet() {
    if (data.tomatoes < FEED_COST) { toast('토마토가 조금 더 필요해요 🍅'); return; }
    const id = data.activePet && data.pets[data.activePet] ? data.activePet : 'rabbit';
    const pet = PETS.find((x) => x.id === id) || PETS[0];
    const st = data.pets[id];
    if (!st) return;
    data.tomatoes -= FEED_COST;
    st.exp++;
    let leveled = false;
    if (st.exp >= expNeed(st.level)) { st.level++; st.exp = 0; leveled = true; }
    saveData();
    tomatoCount.textContent = String(data.tomatoes);
    statTomato.textContent = `${data.tomatoes}개`;
    renderPets();
    updateTimerUI();
    if (leveled) {
      toast(`🎉 ${pet.name} Lv.${st.level} 달성!`, 'ok');
      petAvatar.classList.remove('pop'); void petAvatar.offsetWidth; petAvatar.classList.add('pop');
    } else {
      toast(`${pet.name}가 냠냠! 🍅 -${FEED_COST}개`);
    }
  }

  /* ============================== 기록 ============================== */
  function calcStreak() {
    let streak = 0;
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const has = (dt) => (data.secondsByDate[dateKey(dt)] || 0) >= 5; // 5초라도 집중한 날은 연속일로 인정
    if (!has(d)) d.setDate(d.getDate() - 1);
    let guard = 0;
    while (has(d) && guard++ < 400) { streak++; d.setDate(d.getDate() - 1); }
    return streak;
  }

  function renderLog() {
    const todaySec = data.secondsByDate[dateKey()] || 0;
    statToday.textContent = fmtMinutes(todaySec);
    statStreak.textContent = calcStreak() + '일';
    statTomato.textContent = data.tomatoes + '개';

    const wl = ['일', '월', '화', '수', '목', '금', '토'];
    const today = new Date();
    const days = [];
    for (let i = 34; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      d.setDate(d.getDate() - i);
      days.push(d);
    }
    heatHead.innerHTML = wl.map((w) => `<span>${w}</span>`).join('');
    heatmap.innerHTML = '';
    const firstDow = days[0].getDay();
    for (let i = 0; i < firstDow; i++) {
      const b = document.createElement('div');
      b.className = 'heat-cell blank';
      heatmap.appendChild(b);
    }
    const todayK = dateKey(today);
    const totals = [0, 0, 0, 0, 0, 0, 0];
    for (const d of days) {
      const k = dateKey(d);
      const sec = data.secondsByDate[k] || 0;
      totals[d.getDay()] += sec;
      const min = sec / 60;
      const lv = min >= 60 ? 4 : min >= 30 ? 3 : min >= 10 ? 2 : min > 0 ? 1 : 0;
      const c = document.createElement('div');
      c.className = 'heat-cell lv' + lv + (k === todayK ? ' today' : '');
      c.textContent = String(d.getDate());
      c.title = `${d.getMonth() + 1}월 ${d.getDate()}일 · ${Math.round(min)}분`;
      heatmap.appendChild(c);
    }

    const max = Math.max(1, ...totals);
    weekBars.innerHTML = '';
    for (let i = 0; i < 7; i++) {
      const col = document.createElement('div');
      col.className = 'wk' + (i === today.getDay() ? ' today' : '');
      const h = totals[i] > 0 ? Math.max(4, Math.round((totals[i] / max) * 84)) : 4;
      const mins = Math.round(totals[i] / 60);
      col.innerHTML =
        `<span class="wk-val">${mins > 0 ? mins + '분' : '·'}</span>` +
        `<div class="wk-bar" style="height:${h}px"></div>` +
        `<span class="wk-lab">${wl[i]}</span>`;
      weekBars.appendChild(col);
    }

    sessionCount.textContent = data.sessions.length ? `총 ${data.sessions.length}번` : '';
    sessionList.innerHTML = '';
    if (!data.sessions.length) {
      sessionList.innerHTML = '<p class="empty">아직 기록이 없어요.<br>첫 순공을 시작해 볼까요? 🍅</p>';
    } else {
      for (const s of data.sessions.slice(0, 12)) {
        const d = new Date(s.ts);
        const when = `${d.getMonth() + 1}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
        const m = Math.floor(s.dur / 60), sec = s.dur % 60;
        const durTxt = m > 0 ? (sec > 0 ? `${m}분 ${sec}초` : `${m}분`) : `${sec}초`;
        const awayCnt = (s.awayEvents || 0) + (s.hiddenEvents || 0);
        const row = document.createElement('div');
        row.className = 'sess';
        row.innerHTML =
          `<span class="s-subj">${esc(s.subject || '자율')}</span>` +
          `<div class="s-main"><div>${durTxt} 집중${s.goalReached ? ' · 🎉 목표 달성' : ''}</div>` +
          `<div class="s-when">${when}${awayCnt ? ` · 이탈 ${awayCnt}회` : ''}</div></div>` +
          `<div class="s-right"><div class="s-dur">${m > 0 ? m + '분' : sec + '초'}</div><div class="s-tom">🍅 +${s.tomatoes || 0}</div></div>`;
        sessionList.appendChild(row);
      }
    }
  }

  /* ============================== 틱 ============================== */
  function tick() {
    if (state === 'running') {
      const now = performance.now();
      let dt = (now - lastTickMs) / 1000;
      lastTickMs = now;
      if (dt < 0) dt = 0;
      if (dt > 3) dt = 3;
      elapsedSec += dt;

      const k = dateKey();
      data.secondsByDate[k] = (data.secondsByDate[k] || 0) + dt;
      data.totalFocusSec = (data.totalFocusSec || 0) + dt;
      if (awaySince != null) awayTotalSec += dt;

      const want = Math.floor(elapsedSec / 60);
      if (want > credited) {
        const add = want - credited;
        credited = want;
        awardTomatoes(add); // 10분 집중 = 토마토 10개 (1분에 1개)
      }
      if (!goalReached && elapsedSec >= goalSec) onGoalReached();

      if (engine !== 'manual' && engine !== 'loading' && awaySince != null) {
        const away = (now - awaySince) / 1000;
        if (away >= AWAY_LIMIT_SEC) enterAutoAway();
      }

      saveCounter++;
      if (saveCounter >= SAVE_TICK_EVERY) {
        saveCounter = 0;
        saveData();
        saveActive();
      }
      updateTimerUI();
      updateCamStatus();
    }
  }

  /* ============================== 프로필/탭/렌더 ============================== */
  function renderProfile() {
    for (const b of document.querySelectorAll('.prof-chip')) {
      b.classList.toggle('active', b.dataset.profile === profileId);
    }
    tomatoCount.textContent = String(data.tomatoes);
    statTomato.textContent = data.tomatoes + '개';
  }

  function switchProfile(id) {
    if (!PROFILES.some((p) => p.id === id) || id === profileId) return;
    if (state === 'running' || state === 'autoAway' || state === 'hidden') {
      toast('집중 중에는 프로필을 바꿀 수 없어요');
      return;
    }
    saveData();
    saveActive(); // 일시정지 상태면 그 프로필에 남겨 둠 (돌아오면 이어서)
    profileId = id;
    try { localStorage.setItem(STORE + 'profile', id); } catch (e) { /* */ }
    data = loadData(id);
    saveData(); // 프로필별 저장소를 각각 만들어 둔다
    goalSec = data.goalSec || 600;
    subject = data.subject || '자율';
    resetRuntime();
    restoreActive();
    renderAll();
    const pf = PROFILES.find((p) => p.id === id);
    toast(`${pf.emoji} ${pf.name} 프로필로 바꿨어요`);
  }

  function switchTab(tab) {
    if (!['focus', 'pets', 'log'].includes(tab)) return;
    activeTab = tab;
    for (const v of document.querySelectorAll('.view')) v.classList.toggle('active', v.id === 'view-' + tab);
    for (const b of document.querySelectorAll('.nav-btn')) b.classList.toggle('active', b.dataset.tab === tab);
    if (tab === 'log') renderLog();
    if (tab === 'pets') renderPets();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function renderAll() {
    renderProfile();
    for (const b of goalChips.querySelectorAll('button')) {
      b.classList.toggle('active', Number(b.dataset.goal) === goalSec);
    }
    for (const b of subjectChips.querySelectorAll('button')) {
      b.classList.toggle('active', b.dataset.subject === subject);
    }
    for (const b of document.querySelectorAll('.mask-btn')) {
      b.classList.toggle('active', (b.dataset.mask || '') === (data.mask || ''));
    }
    renderNoise();
    updateTimerUI();
    updateCamStatus();
    renderPets();
    renderLog();
  }

  /* ============================== 이벤트 ============================== */
  function bindEvents() {
    for (const b of document.querySelectorAll('.prof-chip')) {
      b.addEventListener('click', () => switchProfile(b.dataset.profile));
    }
    for (const b of document.querySelectorAll('.nav-btn')) {
      b.addEventListener('click', () => switchTab(b.dataset.tab));
    }

    camToggle.addEventListener('click', () => {
      if (camBusy) return;
      if (camOn) stopCamera(); else startCamera();
    });

    for (const b of document.querySelectorAll('.mask-btn')) {
      b.addEventListener('click', () => {
        const m = b.dataset.mask || '';
        data.mask = m;
        saveData();
        for (const x of document.querySelectorAll('.mask-btn')) x.classList.toggle('active', (x.dataset.mask || '') === m);
        renderMaskDefault();
        updateCamStatus();
        toast(m ? `얼굴은 ${m}로 가릴게요` : '얼굴 가리기를 껐어요');
      });
    }

    goalChips.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-goal]');
      if (!b || b.disabled) return;
      goalSec = Number(b.dataset.goal);
      data.goalSec = goalSec;
      saveData();
      for (const x of goalChips.querySelectorAll('button')) x.classList.toggle('active', x === b);
      updateTimerUI();
    });

    subjectChips.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-subject]');
      if (!b || b.disabled) return;
      subject = b.dataset.subject;
      data.subject = subject;
      saveData();
      for (const x of subjectChips.querySelectorAll('button')) x.classList.toggle('active', x === b);
      toast(`${subject} 과목으로 할게요`);
    });

    btnMain.addEventListener('click', () => {
      if (state === 'autoAway') manualResume();
      else startOrResume();
    });
    btnPause.addEventListener('click', pauseManual);
    btnEnd.addEventListener('click', endSession);

    noiseChips.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-noise]');
      if (!b) return;
      setNoise(b.dataset.noise);
    });

    feedBtn.addEventListener('click', feedPet);
    petGrid.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-pet]');
      if (b) onPetCardClick(b.dataset.pet);
    });

    // 다른 앱/화면 이탈 감지
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (state === 'running') {
          state = 'hidden';
          hiddenAt = performance.now();
          hiddenEvents++;
          awaySince = null;
          awayCountdown.hidden = true;
          lastMpTs = 0;
          saveData();
          saveActive();
          updateTimerUI();
        }
      } else if (state === 'hidden') {
        const d = Math.max(0, (performance.now() - hiddenAt) / 1000);
        hiddenSec += d;
        lastTickMs = performance.now();
        lastMpTs = 0;
        state = 'running';
        if (engine !== 'manual' && engine !== 'loading' && attention === false) awaySince = performance.now();
        updateTimerUI();
        updateCamStatus();
        toast('다시 돌아왔어요! 이어서 할게요 🍅', 'ok');
      }
    });

    window.addEventListener('pagehide', () => { saveData(); saveActive(); });

    // 화면 회전/크기 변경 시 마스크 기본 위치 재계산
    window.addEventListener('resize', () => { if (!camMask.dataset.tracked) renderMaskDefault(); });
  }

  /* ============================== 시작 ============================== */
  function init() {
    bindEvents();
    goalSec = data.goalSec || 600;
    subject = data.subject || '자율';
    const restored = restoreActive();
    renderAll();
    if (restored) {
      setTimeout(() => toast('이어서 할 집중이 남아 있어요 ▶', 'ok'), 350);
    }
    setInterval(tick, 250);

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => { /* 오프라인 캐시 실패는 앱 동작에 영향 없음 */ });
      });
    }
  }

  // 테스트·디버그용 읽기 전용 상태 (앱 동작에는 쓰지 않음)
  window.__focusCamDebug = () => ({
    state, engine, attention, camOn,
    elapsedSec: +elapsedSec.toFixed(2), goalSec, goalReached,
    credited, awayEvents, hiddenEvents, hiddenSec: +hiddenSec.toFixed(1),
    tomatoes: data.tomatoes, profileId, subject,
    metrics: lastMetrics ? {
      engine: lastMetrics.engine, r: lastMetrics.r, yawOff: lastMetrics.yawOff,
      vert: lastMetrics.vert, gaze: lastMetrics.gaze, gazeDev: lastMetrics.gazeDev,
      skinRatio: lastMetrics.skinRatio, attentive: lastMetrics.attentive,
    } : null,
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
