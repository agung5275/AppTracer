import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import '@phosphor-icons/web/regular';
import '@phosphor-icons/web/bold';
import '@phosphor-icons/web/fill';
import './styles.css';

import {
  API_BASE,
  isNative,
  initNativeShell,
  updateNativeWidget,
  hapticTap,
  openExternalUrl,
  requestNativeNotificationPermission,
  sendNativeNotification,
  syncScheduledAlarms,
  exportTextFileNative,
  shareImageDataUrlNative,
  setNativeSystemTheme,
  warmUpNativeGps,
  requestBatteryOptExemption,
  registerHardwareBackHandler,
  registerAppResumeHandler
} from './native.js';
import {
  checkStravaServerEnv,
  decodePolyline,
  startStravaConnect,
  processStravaDeepLink,
  buildGpxXml,
  uploadGpsSessionToStrava,
  fetchStravaActivities,
  fetchStravaHistoryArchive,
  fetchStravaActivityDetail,
  fetchStravaActivityStreams,
  fetchStravaAthleteProfile,
  updateStravaAthleteWeight,
  pullCloudSyncState,
  pushCloudSyncState,
  mergeVeloxSnapshots
} from './strava.js';
import {
  LiveGpsTracker,
  RUN_WORKOUT_TYPES,
  evaluateRunPaceGuidance,
  formatDurationHMS,
  formatPaceFromSec,
  formatPaceMinKm,
  calcIntensityZone,
  decimatePoints,
  renderRouteSvgThumbnail,
  renderSplitsTableHtml,
  renderSplitsPaceChartSvg,
  renderDetailRouteMap
} from './gps.js';
import { renderMarkdown } from './markdown.js';
import { generateActivityShareCard } from './shareCard.js';
import {
  estimateBestVdotAndPredictions,
  computeTrainingLoadAcwr,
  computeShoeStats,
  BleHeartRateClient
} from './analytics.js';

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function fmt(n) {
  if (n == null || isNaN(n)) return '0';
  return Number.isInteger(n) ? n.toLocaleString('id-ID') : (Math.round(n * 10) / 10).toLocaleString('id-ID');
}
function pad2(n) { return String(n).padStart(2, '0'); }
function dateKeyYMD(y, m, d) { return y + '-' + pad2(m + 1) + '-' + pad2(d); }
function keyFromDate(dt) { return dateKeyYMD(dt.getFullYear(), dt.getMonth(), dt.getDate()); }
function isSameDate(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
const DOW_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const DOW_EN_SHORT = ['MIN', 'SEN', 'SEL', 'RAB', 'KAM', 'JUM', 'SAB'];
const DOW_MON_FIRST = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const DOW_SHORT = ['M', 'S', 'S', 'R', 'K', 'J', 'S'];
const MONTH_ID_FULL = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const MONTH_ID_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];

const STORAGE_KEY = 'velox_app_state_v3';
const LEGACY_KEY = 'ferro_app_state_v2';
function loadSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
const saved = loadSaved();

let saveRaf = null;
function saveState() {
  lastUpdatedAt = Date.now();
  // Anti-bloat hygiene: keep GPS points compact and bound chat photo bloat
  if (chatHistory.length > 120) chatHistory = chatHistory.slice(-120);
  let photoCount = 0;
  for (let i = chatHistory.length - 1; i >= 0; i--) {
    if (chatHistory[i].photo) {
      photoCount++;
      if (photoCount > 12) chatHistory[i].photo = null;
    }
  }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(fullStateObject())); } catch (e) {}
  if (saveRaf) cancelAnimationFrame(saveRaf);
  saveRaf = requestAnimationFrame(() => { syncVeloxNativeWidget(); });
}

if (!isNative() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./service-worker.js').catch(() => {}); });
}

let dailyLogs = (saved && saved.dailyLogs) ? saved.dailyLogs : {};
function ensureDay(dateKey) {
  if (!dailyLogs[dateKey]) dailyLogs[dateKey] = { cardio: { skipping: [], lari: [], treadmill: [] }, sleep: null, height: null, weight: null };
  if (!dailyLogs[dateKey].cardio) dailyLogs[dateKey].cardio = { skipping: [], lari: [], treadmill: [] };
  ['skipping', 'lari', 'treadmill'].forEach((t) => {
    const v = dailyLogs[dateKey].cardio[t];
    if (!Array.isArray(v)) dailyLogs[dateKey].cardio[t] = (v == null ? [] : [v]);
  });
  return dailyLogs[dateKey];
}
function cardioDayArray(dateKey, type) {
  const rec = dailyLogs[dateKey];
  if (!rec || !rec.cardio) return [];
  const v = rec.cardio[type];
  return Array.isArray(v) ? v : (v == null ? [] : [v]);
}
function cardioDayTotal(dateKey, type) {
  const arr = cardioDayArray(dateKey, type);
  return arr.length ? arr.reduce((a, b) => a + b, 0) : null;
}

let exerciseHistory = (saved && saved.exerciseHistory) ? saved.exerciseHistory : {};
let exerciseTargets = (saved && saved.exerciseTargets) ? saved.exerciseTargets : {};
Object.keys(exerciseTargets).forEach((k) => { if (typeof exerciseTargets[k] === 'number') exerciseTargets[k] = { weight: exerciseTargets[k], reps: 0 }; });
let cardioTargets = (saved && saved.cardioTargets) ? saved.cardioTargets : { skipping: 2000, lari: 8, treadmill: 45 };
let cardioSettings = (saved && saved.cardioSettings) ? saved.cardioSettings : { defaultDetail: false, reminder: false, lockScreenCard: false };
let appSettings = Object.assign({ weeklyStreakTarget: 2, weeklyKmTarget: 15, mileagePeriod: 'week', theme: 'dark', runModeTargets: {} }, (saved && saved.appSettings) || {});
let lastUpdatedAt = (saved && saved.updatedAt) ? saved.updatedAt : Date.now();
let aiSettings = (saved && saved.aiSettings)
  ? saved.aiSettings
  : { online: true, endpoint: 'https://api.groq.com/openai/v1/chat/completions', model: 'llama-3.3-70b-versatile', apiKey: '' };
if (!aiSettings.model || aiSettings.model === 'openai/gpt-oss-20b' || aiSettings.model === 'llama-3.1-8b-instant' || aiSettings.model === 'llama3-8b-8192') {
  aiSettings.model = 'llama-3.3-70b-versatile';
}
if (saved && saved.aiSettings && saved.aiSettings.online === undefined) aiSettings.online = true;

let gpsSessions = (saved && Array.isArray(saved.gpsSessions)) ? saved.gpsSessions : [];
let stravaSettings = Object.assign({
  clientId: '', clientSecret: '', accessToken: '', refreshToken: '', expiresAt: 0, athlete: null, autoUpload: false, autoCloudSync: true
}, (saved && saved.stravaSettings) || {});
let chatHistory = (saved && saved.chatHistory) ? saved.chatHistory : [
  { role: 'ai', text: 'Halo! Aku Coach Velox. Catat latihan, lari, split pace, jadwal, atau tanya insight performamu di sini.' }
];
let uiState = (saved && saved.uiState) ? saved.uiState : { cardioType: 'lari_gps', range: 'harian', chartType: 'lari', selectedExercise: null, bodyMetric: 'sleep', progresSub: 'stats' };
if (uiState.cardioType === 'gps' || uiState.cardioType === 'lari' || !uiState.cardioType) uiState.cardioType = 'lari_gps';

let weekPlan = (saved && saved.weekPlan) ? saved.weekPlan.map((w) => ({ day: w.day, plan: w.plan, editing: false })) : [
  { day: 'Senin', plan: 'Push Day', editing: false },
  { day: 'Selasa', plan: 'Lari Tempo 5K', editing: false },
  { day: 'Rabu', plan: 'Rest & Mobility', editing: false },
  { day: 'Kamis', plan: 'Pull Day', editing: false },
  { day: 'Jumat', plan: 'Cardio — Skipping', editing: false },
  { day: 'Sabtu', plan: 'Long Run / Leg Day', editing: false },
  { day: 'Minggu', plan: 'Rest', editing: false }
];

let schedule = (saved && saved.schedule) ? saved.schedule : [
  { start: '06:00', end: '06:30', title: 'Sarapan & Hidrasi', cat: 'Rutin', done: true },
  { start: '08:00', end: '17:00', title: 'Aktivitas Utama', cat: 'Kerja', done: false },
  { start: '18:00', end: '19:00', title: 'Latihan / Lari Sore', cat: 'Latihan', done: false }
];

let today = new Date(); today.setHours(0, 0, 0, 0);
let viewYear = today.getFullYear();
let viewMonth = today.getMonth();
let selectedDate = new Date(today);
if (saved && saved.selectedDateKey) {
  const parts = saved.selectedDateKey.split('-').map(Number);
  if (parts.length === 3) {
    selectedDate = new Date(parts[0], parts[1] - 1, parts[2]);
    viewYear = parts[0]; viewMonth = parts[1] - 1;
  }
}

let workoutSessions = (saved && saved.workoutSessions) ? saved.workoutSessions
  : (saved && saved.exercises) ? { [keyFromDate(new Date())]: { title: 'Sesi Latihan', exercises: saved.exercises } }
  : {};
let exSeq = (saved && saved.exSeq) ? saved.exSeq : 3;
let exercises = [];
let currentSessionKey = null;

function setProgresSubView(sub) {
  uiState.progresSub = sub;
  document.getElementById('progresSubNav').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  document.getElementById('progresSubStats').style.display = sub === 'stats' ? 'flex' : 'none';
  document.getElementById('progresSubCalendar').style.display = sub === 'calendar' ? 'flex' : 'none';
  document.getElementById('progresSubJadwal').style.display = sub === 'jadwal' ? 'flex' : 'none';
  if (sub === 'stats') { renderMonthlyDonutCard(); scheduleChartsRender(); }
  if (sub === 'calendar') { renderCalendarGrid(); renderHeatmapAndBento(); }
  if (sub === 'jadwal') { renderWeekPlan(); renderSchedule(); }
}
document.getElementById('progresSubNav').querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => { hapticTap('light'); setProgresSubView(b.dataset.sub); saveState(); });
});

function goToScreen(name) {
  hapticTap('light');
  let target = name;
  if (name === 'jadwal') {
    target = 'kalender';
    setProgresSubView('jadwal');
  }
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.screen === target));
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === target));
  if (target === 'home') renderHomeDashboard();
  if (target === 'cardio' && currentCardioType === 'lari_gps' && gpsTracker) { gpsTracker.initMap(); warmUpNativeGps(); }
  if (target === 'kalender') setProgresSubView(uiState.progresSub || 'stats');
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  window.scrollTo(0, 0);
}
window.goToScreen = goToScreen;
document.querySelectorAll('.tab-btn').forEach((btn) => btn.addEventListener('click', () => goToScreen(btn.dataset.screen)));

function makeExclusive(containerEl, onChange) {
  if (!containerEl) return;
  containerEl.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      hapticTap('light');
      containerEl.querySelectorAll('.chip').forEach((c) => c.classList.remove('on'));
      chip.classList.add('on');
      if (onChange) onChange(chip.dataset.type || chip.dataset.cat || chip.dataset.sport || chip.dataset.metric);
    });
  });
}

function showToast(msg) {
  let toast = document.getElementById('appToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'appToast';
    toast.className = 'app-toast';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toast.classList.remove('show'); }, 2300);
}

/* =========================================================
   STREAK MINGGUAN, 3-WIDGET ENGINE, MILEAGE CHART & HOME
   ========================================================= */
function buildGpsRunStatsByDay() {
  const byDayKm = {};
  const allGpsDays = new Set();
  gpsSessions.forEach((g) => {
    if (!g || !g.startedAt) return;
    const dk = keyFromDate(new Date(g.startedAt));
    allGpsDays.add(dk);
    const isRun = !g.sport || g.sport === 'Run' || /run|lari|jog/i.test(String(g.rawSport || g.sport));
    if (isRun && g.distanceKm > 0) {
      byDayKm[dk] = (byDayKm[dk] || 0) + Number(g.distanceKm || 0);
    }
  });
  return { byDayKm, allGpsDays };
}

function getRunKmForDateKey(dk, byDayKm) {
  const manualOrLogged = cardioDayTotal(dk, 'lari') || 0;
  const gpsKm = (byDayKm && byDayKm[dk]) || 0;
  return Math.max(manualOrLogged, gpsKm);
}

function computeStreakStats() {
  const { byDayKm, allGpsDays } = buildGpsRunStatsByDay();
  const hasActivity = (dk) => dailyLogHasData(dk) || allGpsDays.has(dk);
  const weeklyTarget = Math.max(1, parseInt(appSettings.weeklyStreakTarget || 2, 10));

  const dow = today.getDay(); // 0=Sun..6=Sat
  const monOffset = dow === 0 ? -6 : 1 - dow;
  const thisMonday = new Date(today);
  thisMonday.setDate(today.getDate() + monOffset);
  thisMonday.setHours(0, 0, 0, 0);

  let curStreak = 0, bestStreak = 0, run = 0;
  for (let w = 51; w >= 0; w--) {
    const wkStart = new Date(thisMonday);
    wkStart.setDate(thisMonday.getDate() - w * 7);
    let activeDays = 0;
    for (let d = 0; d < 7; d++) {
      const dt = new Date(wkStart);
      dt.setDate(wkStart.getDate() + d);
      if (dt <= today && hasActivity(keyFromDate(dt))) activeDays++;
    }
    if (activeDays >= weeklyTarget) {
      run++;
      if (run > bestStreak) bestStreak = run;
    } else if (w > 0) {
      run = 0;
    }
  }
  curStreak = run;

  const todayIdx = dow === 0 ? 6 : dow - 1;
  let mask = '';
  let weekActiveDays = 0;
  let weekKm = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(thisMonday);
    d.setDate(thisMonday.getDate() + i);
    const dk = keyFromDate(d);
    const active = hasActivity(dk);
    if (active) weekActiveDays++;
    mask += active ? '1' : '0';
    weekKm += getRunKmForDateKey(dk, byDayKm);
  }

  const todayKey = keyFromDate(today);
  const todaySets = workoutSessions[todayKey]
    ? workoutSessions[todayKey].exercises.reduce((a, e) => a + (e.sets ? e.sets.length : 0), 0) : 0;
  const todayKm = getRunKmForDateKey(todayKey, byDayKm);
  const kmGoal = Math.max(5, Number(appSettings.weeklyKmTarget || 15));
  const goalPct = Math.min(100, Math.round(
    Math.min(1, weekActiveDays / weeklyTarget) * 65 +
    Math.min(1, weekKm / kmGoal) * 35
  ));

  return { curStreak, bestStreak, mask, todayIdx, todaySets, todayKm, weekKm, weekActiveDays, weeklyTarget, goalPct };
}

function syncVeloxNativeWidget() {
  const st = computeStreakStats();
  const todayText = `${st.weekActiveDays}/${st.weeklyTarget} sesi mgg ini · ${st.todayKm.toFixed(1)} km hari ini`;
  const latestRun = gpsSessions.find((g) => g.distanceKm > 0 && (!g.sport || g.sport === 'Run'));
  const lastRunTxt = latestRun
    ? `Terakhir: ${latestRun.distanceKm.toFixed(2)} km · ${formatPaceMinKm(latestRun.distanceKm, latestRun.durationSec)}/km`
    : 'Belum ada sesi lari terbaru';
  updateNativeWidget({
    streak: st.curStreak,
    todayText,
    goalPct: st.goalPct,
    daysMask: st.mask,
    todayIdx: st.todayIdx,
    weekKm: `${st.weekKm.toFixed(1)} KM`,
    lastRun: lastRunTxt,
    lockScreenCard: !!cardioSettings.lockScreenCard
  });
}

function renderMileageCard() {
  const barsEl = document.getElementById('mileageBars');
  const totalEl = document.getElementById('mileageTotalKm');
  const metaEl = document.getElementById('mileageMetaText');
  const titleEl = document.getElementById('mileageTitle');
  if (!barsEl || !totalEl) return;

  const period = appSettings.mileagePeriod || 'week';
  document.querySelectorAll('#mileagePeriodSwitch .mileage-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.period === period);
  });

  const { byDayKm } = buildGpsRunStatsByDay();
  let buckets = [];
  let periodStartMs = 0;

  if (period === 'week') {
    titleEl.textContent = 'Minggu Ini';
    const dow = today.getDay();
    const monOffset = dow === 0 ? -6 : 1 - dow;
    const mon = new Date(today);
    mon.setDate(today.getDate() + monOffset);
    mon.setHours(0, 0, 0, 0);
    periodStartMs = mon.getTime();
    for (let i = 0; i < 7; i++) {
      const d = new Date(mon);
      d.setDate(mon.getDate() + i);
      const dk = keyFromDate(d);
      buckets.push({ label: DOW_MON_FIRST[i], km: getRunKmForDateKey(dk, byDayKm), current: isSameDate(d, today) });
    }
  } else if (period === 'month') {
    titleEl.textContent = `${MONTH_ID_SHORT[today.getMonth()]} ${today.getFullYear()}`;
    const y = today.getFullYear(), m = today.getMonth();
    const daysInM = new Date(y, m + 1, 0).getDate();
    periodStartMs = new Date(y, m, 1).getTime();
    const weekBuckets = [
      { label: 'Mgg 1', start: 1, end: 7, km: 0 },
      { label: 'Mgg 2', start: 8, end: 14, km: 0 },
      { label: 'Mgg 3', start: 15, end: 21, km: 0 },
      { label: 'Mgg 4', start: 22, end: 28, km: 0 }
    ];
    if (daysInM > 28) weekBuckets.push({ label: 'Mgg 5', start: 29, end: daysInM, km: 0 });
    for (let d = 1; d <= daysInM; d++) {
      const dk = dateKeyYMD(y, m, d);
      const bi = Math.min(weekBuckets.length - 1, Math.floor((d - 1) / 7));
      weekBuckets[bi].km += getRunKmForDateKey(dk, byDayKm);
    }
    const curBi = Math.min(weekBuckets.length - 1, Math.floor((today.getDate() - 1) / 7));
    buckets = weekBuckets.map((b, i) => ({ label: b.label, km: b.km, current: i === curBi }));
  } else {
    titleEl.textContent = `Tahun ${today.getFullYear()}`;
    const y = today.getFullYear();
    periodStartMs = new Date(y, 0, 1).getTime();
    for (let m = 0; m < 12; m++) {
      const daysInM = new Date(y, m + 1, 0).getDate();
      let sum = 0;
      for (let d = 1; d <= daysInM; d++) sum += getRunKmForDateKey(dateKeyYMD(y, m, d), byDayKm);
      buckets.push({ label: MONTH_ID_SHORT[m], km: sum, current: m === today.getMonth() });
    }
  }

  const totalKm = buckets.reduce((a, b) => a + b.km, 0);
  const maxKm = Math.max(1, ...buckets.map((b) => b.km));
  let runSessions = 0, durSec = 0, distForPace = 0;
  gpsSessions.forEach((g) => {
    const isRun = !g.sport || g.sport === 'Run' || /run|lari|jog/i.test(String(g.rawSport || g.sport));
    if (isRun && g.startedAt >= periodStartMs && g.distanceKm > 0) {
      runSessions++;
      if (g.durationSec > 0) { durSec += g.durationSec; distForPace += g.distanceKm; }
    }
  });

  totalEl.textContent = totalKm.toFixed(2);
  const avgPace = distForPace > 0 ? formatPaceMinKm(distForPace, durSec) : '--\'--"';
  metaEl.textContent = `${runSessions} sesi · avg ${avgPace}/km`;

  barsEl.innerHTML = buckets.map((b) => {
    const hPct = b.km > 0 ? Math.max(10, Math.round((b.km / maxKm) * 100)) : 4;
    const valTxt = b.km > 0 ? (b.km >= 10 ? b.km.toFixed(0) : b.km.toFixed(1)) : '';
    return `<div class="mileage-bar-col${b.current ? ' current' : ''}">
      <div class="mileage-bar-val">${valTxt}</div>
      <div class="mileage-bar-track">
        <div class="mileage-bar-fill${b.km <= 0 ? ' muted' : ''}" style="height:${hPct}%"></div>
      </div>
      <div class="mileage-bar-lbl">${b.label}</div>
    </div>`;
  }).join('');
}

const mileageSwitchEl = document.getElementById('mileagePeriodSwitch');
if (mileageSwitchEl) {
  mileageSwitchEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-period]');
    if (!btn) return;
    hapticTap('light');
    appSettings.mileagePeriod = btn.dataset.period;
    renderMileageCard();
    saveState();
  });
}

function renderHomeDashboard() {
  const hr = new Date().getHours();
  const greet = hr < 11 ? 'Selamat Pagi' : hr < 15 ? 'Selamat Siang' : hr < 19 ? 'Selamat Sore' : 'Selamat Malam';
  document.getElementById('homeGreeting').textContent = greet;

  renderWeekRingStrip();
  renderMileageCard();

  const st = computeStreakStats();
  const sevenAgo = Date.now() - 7 * 86400000;
  let totalRunSec = 0, totalGpsKm = 0, gpsCount = 0;
  gpsSessions.forEach((g) => {
    if (g.startedAt >= sevenAgo && g.distanceKm > 0 && g.durationSec > 0 && (!g.sport || g.sport === 'Run')) {
      totalRunSec += g.durationSec;
      totalGpsKm += g.distanceKm;
      gpsCount++;
    }
  });
  const wkEl = document.getElementById('homeRunWeekKm');
  if (wkEl) wkEl.textContent = st.weekKm.toFixed(2);
  document.getElementById('homeRunAvgPace').textContent = totalGpsKm > 0 ? formatPaceMinKm(totalGpsKm, totalRunSec) : '--\'--"';
  document.getElementById('homeRunCount').textContent = gpsCount;
  document.getElementById('homeRunWatchTag').textContent = stravaSettings.accessToken ? 'Strava & Watch Aktif' : 'GPS & Strava Siap';

  // Unified Weekly Streak + Day Selector Header
  const wsStreak = document.getElementById('homeWidgetStreak');
  const wsToday = document.getElementById('homeWidgetToday');
  const wsPct = document.getElementById('homeWidgetPct');
  const wsBar = document.getElementById('homeWidgetBar');
  const wsLock = document.getElementById('homeLockWidgetLbl');
  if (wsStreak) wsStreak.textContent = `${st.curStreak} MINGGU`;
  if (wsToday) wsToday.textContent = `${st.weekActiveDays}/${st.weeklyTarget} sesi mgg ini · ${st.todayKm.toFixed(2)} km`;
  if (wsPct) wsPct.textContent = `${st.goalPct}%`;
  if (wsBar) wsBar.style.width = `${st.goalPct}%`;
  if (wsLock) wsLock.textContent = cardioSettings.lockScreenCard ? 'Lock: ON' : 'Lock: OFF';

  // Priority Tiles
  const selKey = keyFromDate(selectedDate);
  const planTxt = planTextForDate(selectedDate) || 'Sesi Latihan Bebas';
  const doneSets = workoutSessions[selKey] ? workoutSessions[selKey].exercises.reduce((a, e) => a + e.sets.length, 0) : 0;
  document.getElementById('homePlanTitle').textContent = planTxt;
  document.getElementById('homePlanSub').textContent = `${doneSets} set tercatat`;

  const nextAgenda = [...schedule].sort((a, b) => toMin(a.start) - toMin(b.start)).find((s) => !s.done);
  document.getElementById('homeNextSchedTitle').textContent = nextAgenda ? nextAgenda.title : 'Semua agenda selesai';
  document.getElementById('homeNextSchedTime').textContent = nextAgenda ? `${nextAgenda.start} – ${nextAgenda.end}` : 'Ketuk tambah jadwal';
}

document.getElementById('homeStartRunBtn').addEventListener('click', () => { switchCardioSubView('lari_gps'); goToScreen('cardio'); });
document.getElementById('homePriorityWorkout').addEventListener('click', () => goToScreen('latihan'));
document.getElementById('homePrioritySched').addEventListener('click', () => goToScreen('jadwal'));
document.getElementById('homeToCalBtn').addEventListener('click', () => { setProgresSubView('calendar'); goToScreen('kalender'); });
document.getElementById('homeLockWidgetToggle').addEventListener('click', toggleLockScreenWidget);
document.getElementById('rowLockWidget').addEventListener('click', toggleLockScreenWidget);

async function toggleLockScreenWidget() {
  const next = !cardioSettings.lockScreenCard;
  if (next) {
    const ok = await requestNativeNotificationPermission();
    cardioSettings.lockScreenCard = ok;
    if (!ok) showToast('Izinkan notifikasi agar Lock Screen Card tampil');
    else showToast('✓ Lock Screen Telemetry Card aktif');
  } else {
    cardioSettings.lockScreenCard = false;
    showToast('Lock Screen Card dimatikan');
  }
  refreshSettingsUI();
  saveState();
  renderHomeDashboard();
}

function renderWeekRingStrip() {
  const daysWrap = document.getElementById('mibroWeekDays');
  if (!daysWrap) return;
  const anchor = new Date(selectedDate);
  const dow = anchor.getDay();
  const monOffset = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(anchor);
  monday.setDate(anchor.getDate() + monOffset);
  const circum = 2 * Math.PI * 13;
  let html = '';
  const isLightTheme = appSettings.theme === 'light';
  for (let i = 0; i < 7; i++) {
    const dt = new Date(monday); dt.setDate(monday.getDate() + i);
    const dk = keyFromDate(dt);
    const isActive = isSameDate(dt, selectedDate);
    const hasLog = dailyLogHasData(dk);
    const sess = workoutSessions[dk];
    const doneSets = sess ? sess.exercises.reduce((a, e) => a + e.sets.length, 0) : 0;
    const cardioDone = (cardioDayTotal(dk, 'skipping') || 0) > 0 || (cardioDayTotal(dk, 'lari') || 0) > 0 || (cardioDayTotal(dk, 'treadmill') || 0) > 0;
    let pct = Math.min(1, (doneSets > 0 ? Math.min(0.7, doneSets * 0.08) : 0) + (cardioDone ? 0.35 : 0));
    const offset = circum * (1 - pct);
    const strokeCol = isActive
      ? (isLightTheme ? '#FFFFFF' : '#09090B')
      : (pct > 0 ? '#FF5516' : (isLightTheme ? 'rgba(13,13,16,0.18)' : 'rgba(255,255,255,0.14)'));
    const trackCol = isActive
      ? (isLightTheme ? 'rgba(255,255,255,0.28)' : 'rgba(9,9,11,0.22)')
      : (isLightTheme ? 'rgba(13,13,16,0.09)' : 'rgba(255,255,255,0.08)');
    html += `<button class="mw-day${isActive ? ' active' : ''}" data-key="${dk}">
      ${hasLog ? '<span class="mw-streak-dot" title="Sesi aktif"></span>' : ''}
      <div class="mw-ring-box">
        <svg viewBox="0 0 32 32">
          <circle cx="16" cy="16" r="13" fill="none" stroke="${trackCol}" stroke-width="2.4"/>
          <circle cx="16" cy="16" r="13" fill="none" stroke="${strokeCol}" stroke-width="2.4" stroke-dasharray="${circum.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round"/>
        </svg>
        <span class="mw-ring-num">${dt.getDate()}</span>
      </div>
      <span class="mw-dow">${DOW_MON_FIRST[i].toUpperCase()}</span>
    </button>`;
  }
  daysWrap.innerHTML = html;
  daysWrap.querySelectorAll('.mw-day').forEach((btn) => btn.addEventListener('click', () => selectDateByKey(btn.dataset.key, false)));

  const selKey = keyFromDate(selectedDate);
  const totalSets = workoutSessions[selKey] ? workoutSessions[selKey].exercises.reduce((a, e) => a + e.sets.length, 0) : 0;
  const runKm = cardioDayTotal(selKey, 'lari') || 0;
  const skipReps = cardioDayTotal(selKey, 'skipping') || 0;
  const treadMin = cardioDayTotal(selKey, 'treadmill') || 0;
  const estKcal = Math.round(totalSets * 18 + runKm * 62 + skipReps * 0.12 + treadMin * 9);
  document.getElementById('kpiSetsVal').textContent = totalSets;
  document.getElementById('kpiKcalVal').textContent = estKcal;
  document.getElementById('kpiKmVal').textContent = runKm.toFixed(2);
}

/* =========================================================
   LATIHAN + REST TIMER + DROPSET
   ========================================================= */
let restRemain = 90, restDuration = 90, restInt = null;
function renderRestTimer() {
  document.getElementById('restTimerReadout').textContent = `${pad2(Math.floor(restRemain / 60))}:${pad2(restRemain % 60)}`;
  document.getElementById('restTimerBar').classList.toggle('running', !!restInt);
  document.getElementById('restToggleBtn').textContent = restInt ? 'Stop' : 'Start';
}
document.querySelectorAll('.rest-preset-btn').forEach((b) => {
  b.addEventListener('click', () => {
    hapticTap('light');
    clearInterval(restInt); restInt = null;
    restDuration = parseInt(b.dataset.rest, 10); restRemain = restDuration;
    renderRestTimer();
  });
});
document.getElementById('restToggleBtn').addEventListener('click', () => {
  hapticTap('medium');
  if (restInt) {
    clearInterval(restInt); restInt = null; restRemain = restDuration; renderRestTimer(); return;
  }
  if (restRemain <= 0) restRemain = restDuration;
  restInt = setInterval(() => {
    restRemain--;
    if (restRemain <= 0) {
      clearInterval(restInt); restInt = null; restRemain = 0;
      hapticTap('success');
      showToast('✓ Waktu istirahat selesai — lanjut set berikutnya!');
    }
    renderRestTimer();
  }, 1000);
  renderRestTimer();
});

function defaultSeedExercises() {
  exSeq = Math.max(exSeq, 3);
  return [
    { id: 'ex1', name: 'Bench Press', sub: 'Barbell, flat', sets: [{ type: 'regular', reps: 10, beban: 50, rpe: 7 }, { type: 'regular', reps: 8, beban: 57.5, rpe: 8 }, { type: 'regular', reps: 8, beban: 60, rpe: 9 }] },
    { id: 'ex2', name: 'Barbell Row', sub: 'Bent-over', sets: [{ type: 'regular', reps: 10, beban: 45, rpe: 7 }, { type: 'regular', reps: 10, beban: 50, rpe: 8 }] },
    { id: 'ex3', name: 'Overhead Press', sub: 'Dumbbell, seated', sets: [] }
  ];
}
function planTextForDate(dateObj) {
  const entry = weekPlan.find((w) => w.day === DOW_ID[dateObj.getDay()]);
  return entry ? entry.plan : '';
}
function loadWorkoutSessionForCurrentDate() {
  currentSessionKey = keyFromDate(selectedDate);
  if (!workoutSessions[currentSessionKey]) {
    const isFirst = !saved && Object.keys(workoutSessions).length === 0 && isSameDate(selectedDate, today);
    workoutSessions[currentSessionKey] = {
      title: planTextForDate(selectedDate) || 'Sesi Latihan',
      exercises: isFirst ? defaultSeedExercises() : []
    };
  }
  exercises = workoutSessions[currentSessionKey].exercises;
  const titleEl = document.getElementById('latihanSessionTitle');
  if (titleEl) titleEl.textContent = workoutSessions[currentSessionKey].title || 'Sesi Latihan';
  renderExercises(); renderSummary(); renderHomeDashboard();
}
function computeExerciseVolume(ex) {
  let vol = 0, setsCount = 0;
  (ex.sets || []).forEach((s) => {
    if (s.type === 'dropset' || s.type === 'pyramid') {
      setsCount++;
      (s.subs || []).forEach((sub) => { vol += (Number(sub.beban) || 0) * (Number(sub.reps) || 0); });
    } else {
      setsCount++;
      vol += (Number(s.beban) || 0) * (Number(s.reps) || 0);
    }
  });
  return { vol, setsCount };
}

function renderSummary() {
  let totalVol = 0, totalSets = 0;
  exercises.forEach((ex) => {
    const { vol, setsCount } = computeExerciseVolume(ex);
    totalVol += vol;
    totalSets += setsCount;
  });
  const volEl = document.getElementById('woTotalVolume');
  const setsEl = document.getElementById('woTotalSets');
  if (volEl) volEl.textContent = fmt(Math.round(totalVol));
  if (setsEl) setsEl.textContent = totalSets;

  document.getElementById('summaryStrip').innerHTML = exercises.length
    ? exercises.map((ex) => {
        const { vol } = computeExerciseVolume(ex);
        return `<button class="summary-pill${ex.sets.length ? ' done' : ''}" data-target="${ex.id}">
          <div class="spname">${esc(ex.name || 'Tanpa nama')}</div>
          <div class="spstate">${ex.sets.length ? `${ex.sets.length} set · ${fmt(Math.round(vol))} kg` : 'Belum dicatat'}</div>
        </button>`;
      }).join('')
    : '<div style="font-size:12px; color:var(--text-3); padding:6px 2px;">Belum ada exercise tanggal ini.</div>';
}
function updateExerciseHistoryFor(ex) {
  const dateKey = keyFromDate(selectedDate);
  if (!ex.name) return;
  const vals = [];
  ex.sets.forEach((s) => {
    if (s.type === 'dropset' || s.type === 'pyramid') (s.subs || []).forEach((sub) => { if ((sub.beban || 0) > 0 || (sub.reps || 0) > 0) vals.push({ beban: sub.beban || 0, reps: sub.reps || 0 }); });
    else if ((s.beban || 0) > 0 || (s.reps || 0) > 0) vals.push({ beban: s.beban || 0, reps: s.reps || 0 });
  });
  if (!vals.length) { if (exerciseHistory[ex.name]) delete exerciseHistory[ex.name][dateKey]; return; }
  if (!exerciseHistory[ex.name]) exerciseHistory[ex.name] = {};
  exerciseHistory[ex.name][dateKey] = vals;
}
function normalizeSetEntry(x) { return (x != null && typeof x === 'object') ? { beban: x.beban || 0, reps: x.reps || 0 } : { beban: x || 0, reps: 0 }; }
function topSetOf(entry) {
  if (entry == null) return { beban: 0, reps: 0 };
  const arr = Array.isArray(entry) ? entry.map(normalizeSetEntry) : [normalizeSetEntry(entry)];
  return arr.length ? arr.reduce((a, b) => (b.beban > a.beban ? b : a), arr[0]) : { beban: 0, reps: 0 };
}
function dayMaxValue(entry) {
  if (entry == null) return null;
  const arr = Array.isArray(entry) ? entry : [entry];
  return arr.length ? Math.max(...arr.map((x) => normalizeSetEntry(x).beban)) : null;
}

function renderExercises() {
  const grid = document.getElementById('exerciseGrid');
  grid.innerHTML = exercises.map((ex) => {
    const head = ex.sets.length ? '<div class="set-row head"><span></span><span>Reps</span><span>Beban</span><span>RPE</span><span></span></div>' : '';
    const rows = ex.sets.map((s, i) => {
      if (s.type === 'dropset' || s.type === 'pyramid') {
        const subRows = (s.subs || []).map((sub, si) =>
          `<div class="set-row dropset-sub"><span class="set-num-arrow">›</span>
            <input class="set-input mono" type="number" data-idx="${i}" data-sub="${si}" data-field="reps" value="${sub.reps}">
            <input class="set-input mono" type="number" step="0.5" data-idx="${i}" data-sub="${si}" data-field="beban" value="${sub.beban}">
            <input class="set-input mono" type="number" data-idx="${i}" data-sub="${si}" data-field="rpe" value="${sub.rpe}">
            <button class="set-rm-btn" data-action="rmsub" data-idx="${i}" data-sub="${si}">×</button>
          </div>`
        ).join('');
        return `<div class="set-row" style="border-top:1px solid var(--border);"><span class="set-num dropset">${i + 1}</span>
          <span class="dot-font" style="grid-column:span 3; font-size:9.5px; color:var(--orange);">DROPSET</span>
          <button class="set-rm-btn" data-action="rmset" data-idx="${i}">×</button></div>${subRows}
          <button class="add-sub-btn" data-action="addsub" data-idx="${i}">+ level dropset</button>`;
      }
      return `<div class="set-row"><span class="set-num">${i + 1}</span>
        <input class="set-input mono" type="number" data-idx="${i}" data-field="reps" value="${s.reps}">
        <input class="set-input mono" type="number" step="0.5" data-idx="${i}" data-field="beban" value="${s.beban}">
        <input class="set-input mono" type="number" data-idx="${i}" data-field="rpe" value="${s.rpe}">
        <button class="set-rm-btn" data-action="rmset" data-idx="${i}">×</button></div>`;
    }).join('');
    const { vol } = computeExerciseVolume(ex);
    return `<div class="exercise-block exercise-card" data-id="${ex.id}">
      <div class="ex-head">
        <div style="flex:1; min-width:0;">
          <input class="ex-name-input" data-field="name" value="${esc(ex.name)}" placeholder="Nama exercise">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-top:2px;">
            <input class="ex-sub-input" style="flex:1; min-width:90px;" data-field="sub" value="${esc(ex.sub)}" placeholder="cth: barbell, flat">
            ${vol > 0 ? `<span class="mono" style="font-size:10px; color:var(--orange-hi);">Vol: ${fmt(Math.round(vol))} kg</span>` : ''}
          </div>
        </div>
        <div class="ex-quick-steppers" title="Ubah cepat beban set">
          <button class="ex-step-btn" data-action="stepkg" data-delta="-2.5">-2.5</button>
          <button class="ex-step-btn" data-action="stepkg" data-delta="2.5">+2.5</button>
        </div>
        <span class="set-count-pill">${ex.sets.length} set</span>
        <button class="ex-del-btn" data-action="rmex">×</button>
      </div>${head}${rows}
      <div style="display:flex; gap:8px; margin:10px 15px 14px;">
        <button class="add-set-btn" style="flex:1;" data-action="addset">+ Tambah Set</button>
        <button class="add-set-btn" style="flex:1; border-color:var(--border-orange); color:var(--orange-hi);" data-action="adddropset">+ Dropset</button>
      </div>
    </div>`;
  }).join('');
}

document.getElementById('exerciseGrid').addEventListener('click', (e) => {
  const block = e.target.closest('.exercise-block'); if (!block) return;
  const ex = exercises.find((x) => x.id === block.dataset.id); if (!ex) return;
  const stepBtn = e.target.closest('[data-action="stepkg"]');
  if (stepBtn) {
    hapticTap('light');
    const delta = parseFloat(stepBtn.dataset.delta || '2.5');
    if (!ex.sets.length) ex.sets.push({ type: 'regular', reps: 10, beban: Math.max(0, delta), rpe: 7 });
    else {
      ex.sets.forEach((s) => {
        if (s.type === 'dropset' || s.type === 'pyramid') (s.subs || []).forEach((sub) => { sub.beban = Math.max(0, Math.round(((Number(sub.beban) || 0) + delta) * 2) / 2); });
        else s.beban = Math.max(0, Math.round(((Number(s.beban) || 0) + delta) * 2) / 2);
      });
    }
    updateExerciseHistoryFor(ex); renderExercises(); renderSummary(); renderHomeDashboard(); scheduleChartsRender(); saveState();
    return;
  }
  if (e.target.closest('[data-action="addset"]')) { hapticTap('light'); ex.sets.push({ type: 'regular', reps: 0, beban: 0, rpe: 0 }); renderExercises(); renderSummary(); renderHomeDashboard(); saveState(); return; }
  if (e.target.closest('[data-action="adddropset"]')) { hapticTap('light'); ex.sets.push({ type: 'dropset', subs: [{ reps: 0, beban: 0, rpe: 0 }, { reps: 0, beban: 0, rpe: 0 }, { reps: 0, beban: 0, rpe: 0 }] }); renderExercises(); renderSummary(); renderHomeDashboard(); saveState(); return; }
  if (e.target.closest('[data-action="addsub"]')) { ex.sets[parseInt(e.target.closest('[data-action="addsub"]').dataset.idx, 10)].subs.push({ reps: 0, beban: 0, rpe: 0 }); renderExercises(); saveState(); return; }
  if (e.target.closest('[data-action="rmsub"]')) {
    const b = e.target.closest('[data-action="rmsub"]'); const i = parseInt(b.dataset.idx, 10);
    ex.sets[i].subs.splice(parseInt(b.dataset.sub, 10), 1); if (!ex.sets[i].subs.length) ex.sets.splice(i, 1);
    updateExerciseHistoryFor(ex); renderExercises(); renderSummary(); renderHomeDashboard(); scheduleChartsRender(); saveState(); return;
  }
  if (e.target.closest('[data-action="rmset"]')) {
    ex.sets.splice(parseInt(e.target.closest('[data-action="rmset"]').dataset.idx, 10), 1);
    updateExerciseHistoryFor(ex); renderExercises(); renderSummary(); renderHomeDashboard(); scheduleChartsRender(); saveState(); return;
  }
  if (e.target.closest('[data-action="rmex"]')) {
    const rmIdx = exercises.findIndex((x) => x.id === ex.id); if (rmIdx > -1) exercises.splice(rmIdx, 1);
    renderExercises(); renderSummary(); renderHomeDashboard(); scheduleChartsRender(); saveState();
  }
});
document.getElementById('exerciseGrid').addEventListener('input', (e) => {
  const block = e.target.closest('.exercise-block'); if (!block) return;
  const ex = exercises.find((x) => x.id === block.dataset.id); if (!ex) return;
  if (e.target.matches('[data-field="name"]')) {
    const oldName = ex.name, newName = e.target.value;
    if (oldName !== newName) {
      if (exerciseHistory[oldName]) { exerciseHistory[newName] = exerciseHistory[oldName]; delete exerciseHistory[oldName]; }
      if (exerciseTargets[oldName] != null) { exerciseTargets[newName] = exerciseTargets[oldName]; delete exerciseTargets[oldName]; }
      if (uiState.selectedExercise === oldName) uiState.selectedExercise = newName;
    }
    ex.name = newName; renderSummary(); scheduleChartsRender(); saveState(); return;
  }
  if (e.target.matches('[data-field="sub"]')) { ex.sub = e.target.value; saveState(); return; }
  if (e.target.dataset.idx != null && e.target.dataset.field) {
    const set = ex.sets[parseInt(e.target.dataset.idx, 10)]; if (!set) return;
    const val = parseFloat(e.target.value) || 0;
    if ((set.type === 'dropset' || set.type === 'pyramid') && e.target.dataset.sub != null) set.subs[parseInt(e.target.dataset.sub, 10)][e.target.dataset.field] = val;
    else set[e.target.dataset.field] = val;
    if (e.target.dataset.field === 'beban' || e.target.dataset.field === 'reps') { updateExerciseHistoryFor(ex); scheduleChartsRender(); }
    saveState();
  }
});
document.getElementById('addExerciseBtn').addEventListener('click', () => {
  hapticTap('light'); exSeq++; const id = 'ex' + exSeq;
  exercises.push({ id, name: 'Exercise Baru', sub: '', sets: [] });
  renderExercises(); renderSummary(); saveState();
  const el = document.querySelector('[data-id="' + id + '"]'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
document.getElementById('summaryStrip').addEventListener('click', (e) => {
  const pill = e.target.closest('.summary-pill'); if (!pill) return;
  const target = document.querySelector('[data-id="' + pill.dataset.target + '"]'); if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

/* =========================================================
   UNIFIED LARI & GPS TRACKER + STRAVA / SMARTWATCH SYNC
   ========================================================= */
let gpsTracker = null;
let expandedRunId = null;

function updateStravaUIStatus() {
  const connected = !!stravaSettings.accessToken;
  [document.getElementById('stravaHeaderBtn'), document.getElementById('stravaTrackBtn')].forEach((b) => b && b.classList.toggle('connected', connected));
  const label = connected && stravaSettings.athlete ? `${stravaSettings.athlete.firstname || 'Strava'}` : (connected ? 'Strava ✓' : 'Strava');
  document.getElementById('stravaHeaderLbl').textContent = label;
  document.getElementById('stravaTrackLbl').textContent = label;
  document.getElementById('stravaRowStatus').textContent = connected ? 'Terhubung ✓' : 'Atur →';

  const ath = stravaSettings.athlete;
  document.getElementById('stravaAthleteTitle').textContent = connected
    ? (ath ? `Terhubung: ${ath.firstname || ''} ${ath.lastname || ''}` : 'Akun Strava Terhubung')
    : 'Belum terhubung ke Strava';
  document.getElementById('stravaAthleteSub').textContent = connected
    ? 'Aktivitas dari jam smartwatch (Garmin/Coros/Smartwatch) yang masuk Strava bisa ditarik otomatis ke Velox lengkap dengan HR & split pace.'
    : 'Smartwatch tetap konek ke Strava seperti biasa—Velox menarik HR, split pace & rute dari Strava sekaligus bisa upload rute GPS HP.';

  document.getElementById('stravaSyncNowBtn').style.display = connected ? 'flex' : 'none';
  document.getElementById('stravaImportAllBtn').style.display = connected ? 'flex' : 'none';
  const cloudBtn = document.getElementById('stravaCloudSyncBtn');
  if (cloudBtn) cloudBtn.style.display = 'flex';
  document.getElementById('stravaDisconnectBtn').style.display = connected ? 'block' : 'none';
  document.querySelector('[data-switch="stravaAutoUpload"]').classList.toggle('on', !!stravaSettings.autoUpload);
  const cloudSw = document.querySelector('[data-switch="stravaCloudAuto"]');
  if (cloudSw) cloudSw.classList.toggle('on', stravaSettings.autoCloudSync !== false);
}

async function openStravaModal() {
  document.getElementById('stravaClientIdInput').value = stravaSettings.clientId || '';
  document.getElementById('stravaClientSecretInput').value = stravaSettings.clientSecret || '';
  updateStravaUIStatus();
  document.getElementById('stravaModal').classList.add('show');
  const hasServer = await checkStravaServerEnv();
  if (hasServer) {
    document.getElementById('stravaSetupSteps').style.display = 'none';
    document.getElementById('stravaCredsRow').style.display = 'none';
  }
}
function closeStravaModal() { document.getElementById('stravaModal').classList.remove('show'); }
document.getElementById('stravaHeaderBtn').addEventListener('click', openStravaModal);
document.getElementById('stravaTrackBtn').addEventListener('click', openStravaModal);
document.getElementById('rowStravaSettings').addEventListener('click', openStravaModal);
document.getElementById('stravaModalClose').addEventListener('click', closeStravaModal);
document.getElementById('stravaModal').addEventListener('click', (e) => { if (e.target.id === 'stravaModal') closeStravaModal(); });
document.getElementById('openStravaApiPageBtn').addEventListener('click', () => openExternalUrl('https://www.strava.com/settings/api'));
document.getElementById('copyCallbackDomainBtn').addEventListener('click', () => {
  if (navigator.clipboard) navigator.clipboard.writeText('ferro-pwa.netlify.app').catch(() => {});
  showToast('✓ Domain ferro-pwa.netlify.app disalin');
});
document.getElementById('rowStravaAutoUpload').addEventListener('click', () => { stravaSettings.autoUpload = !stravaSettings.autoUpload; saveState(); updateStravaUIStatus(); });
document.getElementById('rowStravaCloudAuto').addEventListener('click', () => {
  stravaSettings.autoCloudSync = !(stravaSettings.autoCloudSync !== false);
  saveState();
  updateStravaUIStatus();
  if (stravaSettings.autoCloudSync) {
    showToast(stravaSettings.accessToken ? 'Auto-sync aktif — menyinkronkan…' : 'Auto-sync aktif (hubungkan Strava agar berjalan otomatis)');
    if (stravaSettings.accessToken) handleCloudSyncBridge(false);
  } else {
    showToast('Auto-sync antar HP dimatikan');
  }
});
document.getElementById('stravaConnectBtn').addEventListener('click', async () => {
  stravaSettings.clientId = document.getElementById('stravaClientIdInput').value.trim();
  stravaSettings.clientSecret = document.getElementById('stravaClientSecretInput').value.trim();
  saveState();
  const hasServer = await checkStravaServerEnv();
  if (!stravaSettings.clientId && !hasServer) { showToast('Masukkan Strava Client ID terlebih dahulu'); return; }
  try { await startStravaConnect(stravaSettings); } catch (err) { showToast(err.message || 'Gagal membuka Strava'); }
});
document.getElementById('stravaDisconnectBtn').addEventListener('click', () => {
  stravaSettings.accessToken = ''; stravaSettings.refreshToken = ''; stravaSettings.expiresAt = 0; stravaSettings.athlete = null;
  saveState(); updateStravaUIStatus(); showToast('Koneksi Strava diputus');
});

function normalizeStravaSport(rawType) {
  const s = String(rawType || '');
  if (/run|trail/i.test(s)) return 'Run';
  if (/ride|cycl|bike/i.test(s)) return 'Ride';
  if (/walk|hike/i.test(s)) return 'Walk';
  return s || 'Workout';
}

/* ===== Personal Records / Achievements ===== */
const PR_DEFS = [
  { key: 'longest', label: 'Jarak Terjauh', icon: 'ph-path' },
  { key: 'fastestPace', label: 'Pace Tercepat', icon: 'ph-lightning' },
  { key: 'best1k', label: '1K Tercepat', icon: 'ph-timer' },
  { key: 'best5k', label: '5K Tercepat', icon: 'ph-medal' },
  { key: 'best10k', label: '10K Tercepat', icon: 'ph-trophy' },
  { key: 'longestTime', label: 'Durasi Terlama', icon: 'ph-hourglass-medium' }
];

function bestEffortSec(s, km) {
  const sp = (s.splits || []).filter((x) => Number.isInteger(Number(x.km)) && x.timeSec >= 150 && x.timeSec <= 1200);
  let best = 0;
  for (let i = 0; i + km <= sp.length; i++) {
    let t = 0;
    for (let j = i; j < i + km; j++) t += sp[j].timeSec;
    if (!best || t < best) best = t;
  }
  if (!best && s.distanceKm >= km && s.durationSec > 0) {
    const est = Math.round((s.durationSec / s.distanceKm) * km);
    if (est >= km * 150) best = est;
  }
  return best;
}

function computePersonalRecords(list) {
  const rec = {};
  const set = (key, val, s, better) => {
    if (val > 0 && (!rec[key] || better(val, rec[key].value))) rec[key] = { value: val, id: s.id, at: s.startedAt, title: s.title || 'Lari' };
  };
  const gt = (a, b) => a > b;
  const lt = (a, b) => a < b;
  (list || []).forEach((s) => {
    if (!s || s.sport !== 'Run' || !(s.distanceKm > 0) || !(s.durationSec > 0)) return;
    set('longest', s.distanceKm, s, gt);
    set('longestTime', s.durationSec, s, gt);
    const pace = s.durationSec / s.distanceKm;
    if (s.distanceKm >= 1 && pace > 150) set('fastestPace', pace, s, lt);
    [1, 5, 10].forEach((k) => set(`best${k}k`, bestEffortSec(s, k), s, lt));
  });
  return rec;
}

function formatPrValue(key, v) {
  if (key === 'longest') return `${v.toFixed(2)} km`;
  if (key === 'fastestPace') return `${formatPaceFromSec(v)}/km`;
  return formatDurationHMS(v);
}

function sessionPrKeys(s, rec) {
  return PR_DEFS.filter((d) => rec[d.key] && rec[d.key].id === s.id);
}

function renderSessionBadges(s, rec) {
  const keys = sessionPrKeys(s, rec);
  if (!keys.length) return '';
  return `<div class="pr-chip-row">${keys.map((d) => `<span class="pr-chip"><i class="ph-fill ${d.icon}"></i>${d.label}</span>`).join('')}</div>`;
}

function renderPersonalRecords(rec) {
  const box = document.getElementById('prPanel');
  if (!box) return;
  const runs = (gpsSessions || []).filter((s) => s && s.sport === 'Run' && s.distanceKm > 0);
  const totalKm = runs.reduce((a, b) => a + (b.distanceKm || 0), 0);
  const totalElev = runs.reduce((a, b) => a + (b.elevGain || 0), 0);
  const summaryHtml = `<div class="pr-summary-bar">
    <div class="pr-sum-item"><div class="pr-sum-val">${totalKm.toFixed(1)} km</div><div class="pr-sum-lbl">Total Lari</div></div>
    <div class="pr-sum-item"><div class="pr-sum-val">${runs.length}</div><div class="pr-sum-lbl">Total Sesi</div></div>
    <div class="pr-sum-item"><div class="pr-sum-val">+${Math.round(totalElev)} m</div><div class="pr-sum-lbl">Total Elevasi</div></div>
  </div>`;
  const filled = PR_DEFS.filter((d) => rec[d.key]);
  if (filled.length) {
    box.innerHTML = summaryHtml + PR_DEFS.map((d) => {
      const r = rec[d.key];
      if (!r) return `<div class="pr-card locked"><i class="ph-bold ${d.icon} pr-ico"></i><div class="pr-lbl">${d.label}</div><div class="pr-val">—</div><div class="pr-date">Belum tercapai</div></div>`;
      const dt = new Date(r.at);
      return `<button type="button" class="pr-card" data-prid="${esc(r.id)}"><i class="ph-fill ${d.icon} pr-ico"></i><div class="pr-lbl">${d.label}</div><div class="pr-val">${formatPrValue(d.key, r.value)}</div><div class="pr-date">${esc(r.title || 'Lari')} · ${dt.getDate()} ${MONTH_ID_SHORT[dt.getMonth()]}</div></button>`;
    }).join('');
  } else {
    box.innerHTML = summaryHtml + '<div class="pr-empty"><i class="ph-bold ph-trophy"></i> Selesaikan lari pertamamu untuk membuka rekor pribadi.</div>';
  }

  // Render Runalyze VDOT + Riegel Race Predictor + Banister TRIMP/ACWR
  const sciEl = document.getElementById('runSciencePanel');
  if (sciEl) {
    const { vdot, sourceTitle, predictions } = estimateBestVdotAndPredictions(gpsSessions);
    const load = computeTrainingLoadAcwr(gpsSessions, appSettings.age || 28);
    sciEl.innerHTML = `
      <div class="sci-grid-2">
        <div class="sci-card">
          <div class="sci-lbl">ESTIMASI VDOT</div>
          <div class="sci-big">${vdot > 0 ? vdot.toFixed(1) : '—'}</div>
          <div class="sci-sub">${vdot > 0 ? `Dari: ${esc(sourceTitle)}` : 'Lari minimal 1.5 km'}</div>
        </div>
        <div class="sci-card">
          <div class="sci-lbl">BEBAN LATIHAN (ACWR)</div>
          <div class="sci-big">${load.acwr > 0 ? load.acwr.toFixed(2) : '—'}</div>
          <div class="sci-sub">${esc(load.status)} · 7h TRIMP ${load.acuteTrimp}</div>
        </div>
      </div>
      ${predictions.length ? `<div class="race-pred-grid">${predictions.map((p) => `<div class="race-pred-pill"><div class="rp-d">PREDIKSI ${p.label}</div><div class="rp-t">${formatDurationHMS(p.sec)}</div></div>`).join('')}</div>` : ''}`;
  }

  // Render Endurain-style Running Shoe Mileage Tracker
  const shoeEl = document.getElementById('shoeListPanel');
  if (shoeEl) {
    if (!Array.isArray(appSettings.shoes) || !appSettings.shoes.length) {
      appSettings.shoes = [{ id: 'shoe_default', name: 'Sepatu Utama (Daily)', maxKm: 700, initialKm: 0, isDefault: true }];
    }
    const stats = computeShoeStats(appSettings.shoes, gpsSessions);
    shoeEl.innerHTML = stats.map((sh) => `
      <div class="shoe-card">
        <div class="shoe-head">
          <div class="shoe-name"><i class="ph-fill ph-sneaker" style="color:var(--orange);"></i> ${esc(sh.name)} ${sh.isDefault ? '<span class="shoe-def-tag">DEFAULT</span>' : `<button type="button" class="link-btn" data-shoedef="${esc(sh.id)}" style="font-size:10px;">Jadikan Default</button>`}</div>
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="mono" style="font-size:12px; font-weight:700;">${sh.usedKm} / ${sh.maxKm} km</span>
            ${stats.length > 1 ? `<button type="button" class="link-btn" data-shoedel="${esc(sh.id)}" style="color:#ff6b6b;"><i class="ph-bold ph-trash"></i></button>` : ''}
          </div>
        </div>
        <div class="shoe-bar-track"><div class="shoe-bar-fill${sh.retiredSoon ? ' warn' : ''}" style="width:${sh.pct}%"></div></div>
        <div style="display:flex; justify-content:space-between; font-size:10.5px; color:var(--text-3);">
          <span>${sh.runCount} sesi tercatat · ${sh.pct}% terpakai</span>
          <span>${sh.retiredSoon ? '⚠ Waktunya ganti bantalan!' : `Sisa ~${Math.max(0, Math.round(sh.maxKm - sh.usedKm))} km`}</span>
        </div>
      </div>`).join('');
  }
}

function celebrateNewRecords(prevRec, session) {
  const nowRec = computePersonalRecords(gpsSessions);
  const wins = PR_DEFS.filter((d) => nowRec[d.key] && nowRec[d.key].id === session.id && (!prevRec[d.key] || prevRec[d.key].id !== session.id));
  if (!wins.length) return;
  const listEl = document.getElementById('prCelebrateList');
  if (!listEl) return;
  listEl.innerHTML = wins.map((d) => {
    const old = prevRec[d.key];
    const oldTxt = old ? `Sebelumnya ${formatPrValue(d.key, old.value)}` : 'Rekor pertama!';
    return `<div class="prc-item"><i class="ph-fill ${d.icon}"></i><div><div class="prc-lbl">${d.label}</div><div class="prc-val">${formatPrValue(d.key, nowRec[d.key].value)}</div><div class="prc-old">${oldTxt}</div></div></div>`;
  }).join('');
  document.getElementById('prCelebrate').classList.add('show');
  hapticTap('success');
}

function removeRunKmFromDailyLog(startedAtMs, distKm) {
  if (!distKm || distKm <= 0) return;
  const dk = keyFromDate(new Date(startedAtMs));
  const day = dailyLogs[dk];
  if (!day || !day.cardio || !Array.isArray(day.cardio.lari)) return;
  const idx = day.cardio.lari.findIndex((v) => Math.abs(Number(v) - Number(distKm)) < 0.06);
  if (idx !== -1) day.cardio.lari.splice(idx, 1);
}

function deleteGpsSessionById(gid) {
  const idx = gpsSessions.findIndex((x) => x.id === gid);
  if (idx === -1) return false;
  const removed = gpsSessions[idx];
  gpsSessions.splice(idx, 1);
  if (removed.distanceKm > 0 && (removed.sport === 'Run' || removed.sport === 'Walk')) {
    removeRunKmFromDailyLog(removed.startedAt, removed.distanceKm);
  }
  if (currentDetailSession && currentDetailSession.id === gid) {
    closeRunDetailModal();
    currentDetailSession = null;
  }
  saveState();
  renderGpsSessions();
  renderHomeDashboard();
  refreshCalendarDots();
  scheduleChartsRender();
  showToast('✓ Aktivitas dihapus');
  return true;
}

async function importStravaActivityBatch(acts, fetchTopDetailsCount = 5, reconcileDeleted = true) {
  let added = 0;
  let removed = 0;

  // 2-Way Deletion Sync: remove local Strava-synced activities that were deleted on Strava
  if (reconcileDeleted && Array.isArray(acts)) {
    const remoteIds = new Set(acts.map((a) => String(a.id)));
    const minRemoteMs = acts.length === 0 || acts.length < 45
      ? 0
      : Math.min(...acts.map((a) => new Date(a.start_date_local || a.start_date || Date.now()).getTime()));

    for (let i = gpsSessions.length - 1; i >= 0; i--) {
      const s = gpsSessions[i];
      const sid = s && s.stravaId != null ? String(s.stravaId) : '';
      if (!sid || sid === 'uploaded' || !/^\d+$/.test(sid)) continue;
      if (s.startedAt >= minRemoteMs && !remoteIds.has(sid)) {
        if (s.distanceKm > 0 && (s.sport === 'Run' || s.sport === 'Walk')) {
          removeRunKmFromDailyLog(s.startedAt, s.distanceKm);
        }
        gpsSessions.splice(i, 1);
        removed++;
      }
    }
  }

  for (let i = 0; i < acts.length; i++) {
    const a = acts[i];
    const existing = gpsSessions.find((g) => String(g.stravaId) === String(a.id));
    if (existing) {
      // Backfill missing GPS map on already-imported outdoor Strava sessions (e.g. Privacy Zone loops)
      if ((!existing.points || existing.points.length < 2) && existing.distanceKm > 0.05 && i < fetchTopDetailsCount) {
        const poly = a.map && (a.map.polyline || a.map.summary_polyline);
        let recovered = decodePolyline(poly);
        if (recovered.length < 2) {
          const st = await fetchStravaActivityStreams(a.id, stravaSettings, saveState).catch(() => null);
          if (st && st.points && st.points.length >= 2) {
            recovered = st.points;
            if (!existing.elevGain && st.elevGain > 0) existing.elevGain = st.elevGain;
          }
        }
        if (recovered.length >= 2) existing.points = decimatePoints(recovered, 220);
      }
      continue;
    }
    const distKm = Math.round(((a.distance || 0) / 1000) * 100) / 100;
    const durSec = a.moving_time || a.elapsed_time || 0;
    const startedAt = new Date(a.start_date_local || a.start_date || Date.now()).getTime();
    const sport = normalizeStravaSport(a.sport_type || a.type);

    let splits = [];
    let deviceName = a.device_name || 'Strava / Watch';
    let avgHr = a.average_heartrate ? Math.round(a.average_heartrate) : null;
    let maxHr = a.max_heartrate ? Math.round(a.max_heartrate) : null;
    let kcal = Math.round(a.kilojoules || (distKm > 0 ? distKm * 62 : (durSec / 60) * 7));
    let elevGain = Math.round(a.total_elevation_gain || 0);
    let pts = decodePolyline(a.map && (a.map.polyline || a.map.summary_polyline));
    let detailLoaded = false;

    if (i < fetchTopDetailsCount) {
      try {
        const det = await fetchStravaActivityDetail(a.id, stravaSettings, saveState);
        if (det.device_name) deviceName = det.device_name;
        if (det.average_heartrate) avgHr = Math.round(det.average_heartrate);
        if (det.max_heartrate) maxHr = Math.round(det.max_heartrate);
        if (det.calories) kcal = Math.round(det.calories);
        if (det.total_elevation_gain) elevGain = Math.round(det.total_elevation_gain);
        const detPoly = det.map && (det.map.polyline || det.map.summary_polyline);
        if (detPoly) pts = decodePolyline(detPoly);
        if (Array.isArray(det.splits_metric)) {
          splits = det.splits_metric.map((sp) => ({
            km: sp.split,
            timeSec: sp.moving_time || sp.elapsed_time || 0,
            paceSec: sp.distance > 100 ? Math.round(((sp.moving_time || sp.elapsed_time) / (sp.distance / 1000))) : 0,
            elevDelta: sp.elevation_difference || 0
          }));
        }
        detailLoaded = true;
      } catch (_) {}
    }

    // Privacy Zone / Short Loop Fallback: fetch raw GPS latlng stream if polyline was blanked
    if (pts.length < 2 && distKm > 0.05 && !a.trainer && i < fetchTopDetailsCount + 3) {
      const streamRes = await fetchStravaActivityStreams(a.id, stravaSettings, saveState).catch(() => null);
      if (streamRes && streamRes.points && streamRes.points.length >= 2) {
        pts = streamRes.points;
        if (!elevGain && streamRes.elevGain > 0) elevGain = streamRes.elevGain;
      }
    }

    gpsSessions.push({
      id: 'strava_' + a.id,
      stravaId: a.id,
      stravaSynced: true,
      detailLoaded,
      source: deviceName,
      sport,
      rawSport: a.sport_type || a.type || sport,
      title: a.name || 'Strava Activity',
      startedAt,
      durationSec: durSec,
      distanceKm: distKm,
      avgPaceSec: distKm > 0.05 ? Math.round(durSec / distKm) : 0,
      avgSpeedKmh: durSec > 0 ? Math.round((distKm / (durSec / 3600)) * 10) / 10 : 0,
      cadence: a.average_cadence ? Math.round(a.average_cadence * 2) : 0,
      elevGain,
      kcal,
      avgHr,
      maxHr,
      splits,
      points: decimatePoints(pts, 220)
    });

    if (distKm > 0 && (sport === 'Run' || sport === 'Walk')) {
      ensureDay(keyFromDate(new Date(startedAt))).cardio.lari.push(distKm);
    }
    added++;
  }
  gpsSessions.sort((a, b) => b.startedAt - a.startedAt);
  if (gpsSessions.length > 250) gpsSessions = gpsSessions.slice(0, 250);
  saveState(); renderGpsSessions(); renderHomeDashboard(); refreshCalendarDots(); scheduleChartsRender();
  return { added, removed };
}

function applyMergedVeloxState(merged) {
  if (!merged || typeof merged !== 'object') return;
  if (merged.dailyLogs) dailyLogs = merged.dailyLogs;
  if (merged.workoutSessions) workoutSessions = merged.workoutSessions;
  if (merged.exerciseHistory) exerciseHistory = merged.exerciseHistory;
  if (merged.exerciseTargets) exerciseTargets = merged.exerciseTargets;
  if (merged.cardioTargets) cardioTargets = merged.cardioTargets;
  if (merged.cardioSettings) cardioSettings = Object.assign(cardioSettings, merged.cardioSettings);
  if (merged.appSettings) appSettings = Object.assign(appSettings, merged.appSettings);
  if (Array.isArray(merged.weekPlan)) weekPlan = merged.weekPlan.map((w) => ({ day: w.day, plan: w.plan, editing: false }));
  if (Array.isArray(merged.schedule)) schedule = merged.schedule;
  if (Array.isArray(merged.gpsSessions)) gpsSessions = merged.gpsSessions;
  if (merged.updatedAt) lastUpdatedAt = merged.updatedAt;
  saveState();
  applyThemeMode(appSettings.theme || 'dark', true);
  updateDateDisplays();
  renderGpsSessions();
  renderWeekPlan();
  renderSchedule();
  refreshSettingsUI();
  renderHomeDashboard();
  refreshCalendarDots();
  renderAllCharts();
}

async function encodeCompactSyncCode(payload) {
  const jsonStr = JSON.stringify(payload);
  if (typeof CompressionStream === 'function') {
    try {
      const stream = new Blob([jsonStr]).stream().pipeThrough(new CompressionStream('gzip'));
      const buf = new Uint8Array(await new Response(stream).arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) {
        bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      }
      const b64url = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return 'VELOX2:' + b64url;
    } catch (_) {}
  }
  return 'VELOX1:' + btoa(unescape(encodeURIComponent(jsonStr)));
}

async function decodeCompactSyncCode(raw) {
  const clean = String(raw || '').trim();
  if (clean.startsWith('VELOX2:')) {
    if (typeof DecompressionStream !== 'function') throw new Error('Browser tidak mendukung dekompresi VELOX2');
    let b64 = clean.slice(7).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const jsonStr = await new Response(stream).text();
    return JSON.parse(jsonStr);
  }
  if (clean.startsWith('VELOX1:')) {
    const jsonStr = decodeURIComponent(escape(atob(clean.slice(7))));
    return JSON.parse(jsonStr);
  }
  throw new Error('Format kode harus diawali VELOX2: atau VELOX1:');
}

async function handleCloudSyncBridge(silent = false) {
  const cloudBtn = document.getElementById('stravaCloudSyncBtn');
  if (!stravaSettings.accessToken) {
    if (!silent) {
      showToast('Hubungkan akun Strava terlebih dahulu untuk Auto-Sync antar HP');
      openStravaModal();
    }
    return;
  }
  const origBtnHtml = cloudBtn ? cloudBtn.innerHTML : '';
  if (cloudBtn && !silent) {
    cloudBtn.disabled = true;
    cloudBtn.innerHTML = '<i class="ph-bold ph-arrows-clockwise"></i> Menyinkronkan…';
  }
  try {
    if (!silent) showToast('Menyelaraskan data HP 1 ↔ HP 2 via Strava…');
    // 1. Sync athlete weight directly with Strava profile
    const prof = await fetchStravaAthleteProfile(stravaSettings, saveState).catch(() => null);
    const todayKey = keyFromDate(today);
    const localW = getLastKnownField('weight', today);
    if (prof && prof.weight && !localW) {
      ensureDay(todayKey).weight = Math.round(prof.weight * 10) / 10;
    } else if (localW && (!prof || Math.abs((prof.weight || 0) - localW) >= 0.4)) {
      await updateStravaAthleteWeight(localW, stravaSettings, saveState).catch(() => null);
    }

    // 2. Pull remote Velox cloud snapshot keyed by verified Strava athlete ID, merge, and push back
    const pullRes = await pullCloudSyncState(stravaSettings, saveState);
    const localSnap = { ...fullStateObject(), updatedAt: lastUpdatedAt };
    const merged = pullRes.snapshot ? mergeVeloxSnapshots(localSnap, pullRes.snapshot) : localSnap;
    applyMergedVeloxState(merged);
    await pushCloudSyncState(merged, stravaSettings, saveState);
    if (!silent) showToast('✓ Semua data (Latihan, Tinggi, Berat, Jadwal) sinkron antar HP!');
  } catch (err) {
    if (!silent) {
      if (cloudBtn) { cloudBtn.classList.remove('shake-error'); void cloudBtn.offsetWidth; cloudBtn.classList.add('shake-error'); }
      const exportBtn = document.getElementById('syncFileExportBtn');
      if (exportBtn) { exportBtn.classList.remove('pulse-confirm'); void exportBtn.offsetWidth; exportBtn.classList.add('pulse-confirm'); }
      const msg = String(err.message || '');
      showToast(/404/.test(msg)
        ? 'Cloud belum aktif di server — klik "Kirim File Sync" di bawah (via WhatsApp / QuickShare)!'
        : (msg || 'Gagal Cloud Sync — gunakan Kirim File Sync di bawah.'));
    }
  } finally {
    if (cloudBtn && !silent) {
      cloudBtn.disabled = false;
      cloudBtn.innerHTML = origBtnHtml;
    }
  }
}

async function handleSyncFromStrava() {
  if (!stravaSettings.accessToken) { openStravaModal(); return; }
  try {
    showToast('Menyinkronkan aktivitas & cek hapus Strava…');
    const acts = await fetchStravaActivities(stravaSettings, saveState, 50, 1);
    const { added, removed } = await importStravaActivityBatch(acts, 6, true);
    if (stravaSettings.autoCloudSync !== false) await handleCloudSyncBridge(true);
    if (added > 0 && removed > 0) showToast(`✓ +${added} aktivitas baru & ${removed} aktivitas terhapus disinkronkan`);
    else if (added > 0) showToast(`✓ ${added} aktivitas terbaru disinkronkan`);
    else if (removed > 0) showToast(`✓ ${removed} aktivitas yang dihapus di Strava ikut dibersihkan`);
    else showToast('✓ Semua aktivitas & peta Strava sudah sinkron');
  } catch (err) {
    showToast(err.message || 'Gagal sync Strava');
  }
}

async function handleImportFullStravaArchive() {
  if (!stravaSettings.accessToken) { openStravaModal(); return; }
  try {
    showToast('Mengambil semua riwayat olahraga lama dari Strava…');
    const acts = await fetchStravaHistoryArchive(stravaSettings, saveState, 4, (page, count) => {
      showToast(`Mengunduh arsip Strava hal. ${page} (${count} aktivitas)…`);
    });
    const { added, removed } = await importStravaActivityBatch(acts, 5, true);
    closeStravaModal();
    showToast(added > 0 || removed > 0
      ? `✓ Arsip sinkron (+${added} masuk${removed > 0 ? `, -${removed} dihapus` : ''})`
      : `Arsip lengkap (${acts.length} aktivitas sudah sinkron)`);
  } catch (err) {
    showToast(err.message || 'Gagal mengimpor riwayat lama Strava');
  }
}

document.getElementById('stravaSyncNowBtn').addEventListener('click', handleSyncFromStrava);
document.getElementById('stravaPullBtn').addEventListener('click', handleSyncFromStrava);
document.getElementById('stravaImportAllBtn').addEventListener('click', handleImportFullStravaArchive);
document.getElementById('stravaArchiveBtn').addEventListener('click', handleImportFullStravaArchive);
document.getElementById('stravaCloudSyncBtn').addEventListener('click', () => handleCloudSyncBridge(false));
async function buildCurrentSyncCode() {
  const compactSessions = gpsSessions.slice(0, 80).map((s) => ({
    ...s,
    points: Array.isArray(s.points) ? s.points.filter((_, idx) => idx % Math.max(1, Math.ceil(s.points.length / 60)) === 0) : []
  }));
  const payload = {
    dailyLogs, workoutSessions, exerciseHistory, exerciseTargets, cardioTargets,
    cardioSettings, appSettings, weekPlan: weekPlan.map((w) => ({ day: w.day, plan: w.plan })),
    schedule, gpsSessions: compactSessions, updatedAt: lastUpdatedAt
  };
  return await encodeCompactSyncCode(payload);
}

const syncFileExportBtnEl = document.getElementById('syncFileExportBtn');
if (syncFileExportBtnEl) {
  syncFileExportBtnEl.addEventListener('click', async () => {
    const orig = syncFileExportBtnEl.innerHTML;
    syncFileExportBtnEl.disabled = true;
    syncFileExportBtnEl.innerHTML = '<i class="ph-bold ph-arrows-clockwise"></i> Menyiapkan…';
    try {
      const code = await buildCurrentSyncCode();
      const dateStamp = keyFromDate(new Date());
      await exportTextFileNative(`velox-sync-${dateStamp}.velox`, code, 'text/plain');
      showToast('✓ Bagikan file .velox ke HP kedua lalu klik Impor File Sync!');
    } catch (err) {
      showToast('Gagal membuat file sync: ' + (err.message || 'error'));
    } finally {
      syncFileExportBtnEl.disabled = false;
      syncFileExportBtnEl.innerHTML = orig;
    }
  });
}

const syncFileImportBtnEl = document.getElementById('syncFileImportBtn');
const syncFileInputEl = document.getElementById('syncFileInput');
if (syncFileImportBtnEl && syncFileInputEl) {
  syncFileImportBtnEl.addEventListener('click', () => syncFileInputEl.click());
  syncFileInputEl.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const raw = String(reader.result || '').trim();
        const remote = raw.startsWith('{') ? JSON.parse(raw) : await decodeCompactSyncCode(raw);
        const merged = mergeVeloxSnapshots({ ...fullStateObject(), updatedAt: lastUpdatedAt }, remote);
        applyMergedVeloxState(merged);
        syncFileImportBtnEl.classList.add('pulse-confirm');
        showToast('✓ File Sync berhasil digabungkan ke HP ini!');
      } catch (err) {
        syncFileImportBtnEl.classList.add('shake-error');
        showToast('File Sync tidak valid: ' + (err.message || 'error'));
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsText(f);
  });
}

document.getElementById('syncCodeCopyBtn').addEventListener('click', async () => {
  const btn = document.getElementById('syncCodeCopyBtn');
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="ph-bold ph-arrows-clockwise"></i> Mengompres…';
  try {
    const code = await buildCurrentSyncCode();
    let copied = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try { await navigator.clipboard.writeText(code); copied = true; } catch (_) {}
    }
    if (copied) {
      showToast(`✓ Kode Sync terkompresi disalin (${(code.length / 1024).toFixed(1)} KB) — tempel di HP kedua!`);
    } else {
      // Fallback: open modal pre-filled so user can manually select & copy
      openSyncCodeModal('copy', code);
    }
  } catch (err) {
    showToast('Gagal membuat Kode Sync: ' + (err.message || 'error'));
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
});

let syncModalMode = 'paste';
function openSyncCodeModal(mode = 'paste', initialVal = '') {
  syncModalMode = mode;
  const modal = document.getElementById('syncCodeModal');
  const title = document.getElementById('syncCodeModalTitle');
  const desc = document.getElementById('syncCodeModalDesc');
  const ta = document.getElementById('syncCodeTextarea');
  const clipBtn = document.getElementById('syncCodePasteClipBtn');
  const confirmBtn = document.getElementById('syncCodeConfirmBtn');
  if (!modal || !ta) return;
  if (mode === 'copy') {
    title.textContent = 'Salin Kode Sync';
    desc.textContent = 'Salin seluruh kode terkompresi di bawah ini lalu tempel di HP kedua.';
    ta.value = initialVal;
    ta.readOnly = true;
    clipBtn.style.display = 'none';
    confirmBtn.innerHTML = '<i class="ph-bold ph-copy"></i> Salin & Tutup';
  } else {
    title.textContent = 'Tempel Kode Sync';
    desc.innerHTML = 'Tempel kode sinkronisasi (<code>VELOX2:...</code> atau <code>VELOX1:...</code>) dari HP pertama untuk menggabungkan data.';
    ta.value = initialVal;
    ta.readOnly = false;
    clipBtn.style.display = 'flex';
    confirmBtn.innerHTML = '<i class="ph-bold ph-check-circle"></i> OK / Sinkronkan';
  }
  modal.classList.add('show');
  setTimeout(() => { ta.focus(); if (mode === 'copy') ta.select(); }, 80);
}
function closeSyncCodeModal() {
  const modal = document.getElementById('syncCodeModal');
  if (modal) modal.classList.remove('show');
}
document.getElementById('syncCodePasteBtn').addEventListener('click', () => openSyncCodeModal('paste', ''));
document.getElementById('syncCodeModalClose').addEventListener('click', closeSyncCodeModal);
document.getElementById('syncCodeModal').addEventListener('click', (e) => { if (e.target.id === 'syncCodeModal') closeSyncCodeModal(); });
document.getElementById('syncCodePasteClipBtn').addEventListener('click', async () => {
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      const txt = await navigator.clipboard.readText();
      if (txt) {
        document.getElementById('syncCodeTextarea').value = txt.trim();
        showToast('✓ Kode ditempel dari clipboard');
        return;
      }
    }
    showToast('Tekan tahan kotak teks lalu pilih Tempel (Paste)');
  } catch (_) {
    showToast('Tekan tahan kotak teks lalu pilih Tempel (Paste)');
  }
});
document.getElementById('syncCodeConfirmBtn').addEventListener('click', async () => {
  const ta = document.getElementById('syncCodeTextarea');
  const val = (ta.value || '').trim();
  if (syncModalMode === 'copy') {
    if (navigator.clipboard) navigator.clipboard.writeText(val).catch(() => {});
    closeSyncCodeModal();
    showToast('✓ Kode Sync disalin!');
    return;
  }
  if (!val) { showToast('Tempel kode sync terlebih dahulu'); return; }
  const btn = document.getElementById('syncCodeConfirmBtn');
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="ph-bold ph-arrows-clockwise"></i> Memproses…';
  try {
    const remote = await decodeCompactSyncCode(val);
    const merged = mergeVeloxSnapshots({ ...fullStateObject(), updatedAt: lastUpdatedAt }, remote);
    applyMergedVeloxState(merged);
    closeSyncCodeModal();
    showToast('✓ Data HP 1 berhasil digabungkan ke HP ini!');
  } catch (err) {
    showToast(err.message || 'Gagal membaca Kode Sync — pastikan kode utuh');
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
});

document.getElementById('toggleManualRunBtn').addEventListener('click', () => {
  const b = document.getElementById('manualRunQuickBox');
  b.style.display = b.style.display === 'none' ? 'block' : 'none';
});
document.getElementById('manRunSaveBtn').addEventListener('click', () => {
  const km = parseFloat(document.getElementById('manRunKm').value) || 0;
  const mins = parseFloat(document.getElementById('manRunMin').value) || 0;
  if (km <= 0) { showToast('Isi jarak lari terlebih dahulu'); return; }
  const durSec = Math.round(mins * 60);
  const avgPaceSec = durSec > 0 ? Math.round(durSec / km) : 0;
  const fullKms = Math.floor(km);
  const splits = [];
  for (let i = 1; i <= fullKms; i++) splits.push({ km: i, timeSec: avgPaceSec, paceSec: avgPaceSec, elevDelta: 0 });
  const sess = {
    id: 'run_' + Date.now(),
    sport: gpsTracker ? gpsTracker.sport : 'Run',
    source: 'Manual Log',
    title: `Lari Manual ${km} km`,
    startedAt: Date.now(),
    durationSec: durSec,
    distanceKm: km,
    avgPaceSec,
    avgSpeedKmh: durSec > 0 ? Math.round((km / (durSec / 3600)) * 10) / 10 : 0,
    cadence: 0, elevGain: 0, kcal: Math.round(km * 62), avgHr: null, maxHr: null, splits, points: [], stravaSynced: false
  };
  gpsSessions.unshift(sess);
  ensureDay(keyFromDate(selectedDate)).cardio.lari.push(km);
  document.getElementById('manualRunQuickBox').style.display = 'none';
  saveState(); renderGpsSessions(); renderHomeDashboard(); refreshCalendarDots(); scheduleChartsRender();
  showToast(`✓ Lari ${km} km dicatat`);
});

const DEFAULT_WORKOUT_CONFIGS = {
  'Easy Run': { targetKm: 5, paceMax: '7:00' },
  'Tempo': { warmupKm: 1, tempoKm: 3, cooldownKm: 1, targetPace: '5:40' },
  'Interval': { reps: 6, workMeters: 400, restSec: 90, warmupKm: 1, targetPace: '5:00' },
  'Long Run': { targetKm: 12, targetPace: '6:45', drinkMin: 20 },
  'Recovery': { targetKm: 3.5, paceMax: '7:45' },
  'Race': { preset: '5K', targetKm: 5, goalMin: 30 }
};

function parsePaceTextToSec(str, fallbackSec = 360) {
  const m = String(str || '').trim().match(/^(\d{1,2})[:'](\d{1,2})/);
  if (!m) return fallbackSec;
  return Math.max(120, Math.min(1200, parseInt(m[1], 10) * 60 + parseInt(m[2], 10)));
}

function getWorkoutConfig(rt) {
  const base = DEFAULT_WORKOUT_CONFIGS[rt] || DEFAULT_WORKOUT_CONFIGS['Easy Run'];
  const savedCfg = (appSettings.workoutConfigs && appSettings.workoutConfigs[rt]) || {};
  return { ...base, ...savedCfg };
}

function saveWorkoutConfigField(rt, field, val) {
  if (!appSettings.workoutConfigs) appSettings.workoutConfigs = {};
  appSettings.workoutConfigs[rt] = { ...getWorkoutConfig(rt), [field]: val };
  saveState();
}

function getRunModeTargetKm(runType) {
  const rt = runType || 'Easy Run';
  const wc = getWorkoutConfig(rt);
  if (rt === 'Tempo') {
    return Math.round(((Number(wc.warmupKm) || 0) + (Number(wc.tempoKm) || 3) + (Number(wc.cooldownKm) || 0)) * 100) / 100;
  }
  if (rt === 'Interval') {
    const workKm = ((Number(wc.reps) || 6) * (Number(wc.workMeters) || 400)) / 1000;
    const restKm = ((Number(wc.reps) || 6) * ((Number(wc.restSec) || 90) / 60) * 0.14);
    return Math.round(((Number(wc.warmupKm) || 1) + workKm + restKm) * 10) / 10;
  }
  return Math.max(0.5, Number(wc.targetKm) || 5);
}

function summarizeWorkoutConfig(rt, wc) {
  if (rt === 'Interval') return `${wc.reps}×${wc.workMeters}m · Rest ${wc.restSec}d`;
  if (rt === 'Tempo') return `${wc.warmupKm}k WU + ${wc.tempoKm}k Tempo + ${wc.cooldownKm}k CD`;
  if (rt === 'Long Run') return `${wc.targetKm} KM · Minum/${wc.drinkMin}m`;
  if (rt === 'Race') {
    const reqSec = Math.round(((Number(wc.goalMin) || 30) * 60) / Math.max(0.5, Number(wc.targetKm) || 5));
    return `${wc.preset || wc.targetKm + 'K'} · ${wc.goalMin}m (${formatPaceFromSec(reqSec)}/km)`;
  }
  return `${wc.targetKm} KM`;
}

function renderWorkoutConfigForm(rt) {
  const box = document.getElementById('rmbConfigControls');
  if (!box) return;
  const wc = getWorkoutConfig(rt);
  if (rt === 'Interval') {
    box.innerHTML = `
      <div class="rmb-field"><label>Repetisi (Set)</label><input type="number" data-wfield="reps" min="1" max="30" step="1" value="${wc.reps}"></div>
      <div class="rmb-field"><label>Jarak Kerja</label>
        <select data-wfield="workMeters">
          ${[200, 400, 600, 800, 1000, 1200, 1600].map((m) => `<option value="${m}"${Number(wc.workMeters) === m ? ' selected' : ''}>${m >= 1000 ? (m / 1000) + ' km (' + m + 'm)' : m + ' meter'}</option>`).join('')}
        </select>
      </div>
      <div class="rmb-field"><label>Istirahat / Jog</label>
        <select data-wfield="restSec">
          ${[30, 45, 60, 90, 120, 180].map((s) => `<option value="${s}"${Number(wc.restSec) === s ? ' selected' : ''}>${s} detik</option>`).join('')}
        </select>
      </div>
      <div class="rmb-field"><label>Target Pace Kerja</label><input type="text" data-wfield="targetPace" placeholder="5:00" value="${esc(wc.targetPace)}"></div>`;
  } else if (rt === 'Tempo') {
    box.innerHTML = `
      <div class="rmb-field"><label>Warmup (KM)</label><input type="number" data-wfield="warmupKm" min="0" max="10" step="0.5" value="${wc.warmupKm}"></div>
      <div class="rmb-field"><label>Inti Tempo (KM)</label><input type="number" data-wfield="tempoKm" min="0.5" max="30" step="0.5" value="${wc.tempoKm}"></div>
      <div class="rmb-field"><label>Cooldown (KM)</label><input type="number" data-wfield="cooldownKm" min="0" max="10" step="0.5" value="${wc.cooldownKm}"></div>
      <div class="rmb-field"><label>Pace Tempo (/km)</label><input type="text" data-wfield="targetPace" placeholder="5:40" value="${esc(wc.targetPace)}"></div>`;
  } else if (rt === 'Long Run') {
    box.innerHTML = `
      <div class="rmb-field"><label>Target Jarak (KM)</label><input type="number" data-wfield="targetKm" min="3" max="100" step="0.5" value="${wc.targetKm}"></div>
      <div class="rmb-field"><label>Target Pace (/km)</label><input type="text" data-wfield="targetPace" placeholder="6:45" value="${esc(wc.targetPace)}"></div>
      <div class="rmb-field span-2"><label>Alarm Hidrasi / Gel</label>
        <select data-wfield="drinkMin">
          ${[15, 20, 25, 30, 45].map((m) => `<option value="${m}"${Number(wc.drinkMin) === m ? ' selected' : ''}>Ingatkan minum setiap ${m} menit</option>`).join('')}
        </select>
      </div>`;
  } else if (rt === 'Race') {
    const presets = [
      { label: '5K', km: 5 },
      { label: '10K', km: 10 },
      { label: 'HM 21.1K', km: 21.1 },
      { label: 'FM 42.2K', km: 42.2 }
    ];
    box.innerHTML = `
      <div class="rmb-field span-2">
        <label>Kategori Lomba / Time Trial</label>
        <div class="rmb-preset-row">
          ${presets.map((p) => `<button type="button" class="rmb-preset-chip${Number(wc.targetKm) === p.km ? ' on' : ''}" data-racekm="${p.km}" data-racelbl="${p.label}">${p.label}</button>`).join('')}
        </div>
      </div>
      <div class="rmb-field"><label>Jarak (KM)</label><input type="number" data-wfield="targetKm" min="1" max="100" step="0.1" value="${wc.targetKm}"></div>
      <div class="rmb-field"><label>Target Finish (Menit)</label><input type="number" data-wfield="goalMin" min="5" max="600" step="1" value="${wc.goalMin}"></div>`;
  } else {
    const lbl = rt === 'Recovery' ? 'Pace Maks (Santai)' : 'Target Pace Santai';
    box.innerHTML = `
      <div class="rmb-field"><label>Target Jarak (KM)</label><input type="number" data-wfield="targetKm" min="0.5" max="50" step="0.5" value="${wc.targetKm}"></div>
      <div class="rmb-field"><label>${lbl} (/km)</label><input type="text" data-wfield="paceMax" placeholder="7:00" value="${esc(wc.paceMax)}"></div>`;
  }
}

let lastWorkoutPhaseKey = '';
let lastDrinkAlertBucket = 0;

function evaluateLiveStructuredWorkout(rt, st, avgPaceSec) {
  const wc = getWorkoutConfig(rt);
  const curP = st.currentSplitPaceSec || st.currentPaceSec || avgPaceSec;
  if (rt === 'Interval') {
    const wuKm = Number(wc.warmupKm) || 1;
    if (st.distanceKm < wuKm) {
      return { status: 'on', label: `WARMUP · ${(wuKm - st.distanceKm).toFixed(2)} km lagi sebelum Set 1` };
    }
    const workKm = Math.max(0.1, (Number(wc.workMeters) || 400) / 1000);
    const restKmEst = Math.max(0.05, ((Number(wc.restSec) || 90) / 60) * 0.14);
    const cycleKm = workKm + restKmEst;
    const activeKm = st.distanceKm - wuKm;
    const repIdx = Math.floor(activeKm / cycleKm) + 1;
    const totalReps = Number(wc.reps) || 6;
    if (repIdx > totalReps) {
      return { status: 'on', label: `COOLDOWN · Semua ${totalReps}×${wc.workMeters}m selesai!` };
    }
    const inCycleKm = activeKm - (repIdx - 1) * cycleKm;
    const isWork = inCycleKm < workKm;
    const phaseKey = `int_${repIdx}_${isWork ? 'W' : 'R'}`;
    if (lastWorkoutPhaseKey && lastWorkoutPhaseKey !== phaseKey) {
      hapticTap('heavy');
      showToast(isWork ? `⚡ SET ${repIdx}/${totalReps}: PUSH ${wc.workMeters}m @ ${wc.targetPace}/km!` : `😮‍💨 RECOVERY ${wc.restSec} detik — jog santai`);
    }
    lastWorkoutPhaseKey = phaseKey;
    if (isWork) {
      const remM = Math.max(0, Math.round((workKm - inCycleKm) * 1000));
      return { status: 'fast', label: `⚡ SET ${repIdx}/${totalReps} KERJA · sisa ${remM}m (Target ${wc.targetPace}/km)` };
    }
    const remRestSec = Math.max(5, Math.round(((cycleKm - inCycleKm) / restKmEst) * (Number(wc.restSec) || 90)));
    return { status: 'on', label: `😮‍💨 SET ${repIdx}/${totalReps} JOG REST · ~${remRestSec}d` };
  }
  if (rt === 'Tempo') {
    const wu = Number(wc.warmupKm) || 1;
    const tp = Number(wc.tempoKm) || 3;
    if (st.distanceKm < wu) return { status: 'on', label: `WARMUP · ${(wu - st.distanceKm).toFixed(2)} km menuju zona Tempo` };
    if (st.distanceKm < wu + tp) {
      const targetSec = parsePaceTextToSec(wc.targetPace, 340);
      const diff = curP ? curP - targetSec : 0;
      const status = Math.abs(diff) <= 15 ? 'on' : (diff < 0 ? 'fast' : 'slow');
      return { status, label: `🔥 INTI TEMPO (${(wu + tp - st.distanceKm).toFixed(2)} km lagi) · Target ${wc.targetPace}/km` };
    }
    return { status: 'on', label: '🧊 COOLDOWN · Turunkan detak jantung perlahan' };
  }
  if (rt === 'Long Run') {
    const drinkMin = Math.max(10, Number(wc.drinkMin) || 20);
    const bucket = Math.floor((st.durationSec / 60) / drinkMin);
    if (bucket > 0 && bucket !== lastDrinkAlertBucket) {
      lastDrinkAlertBucket = bucket;
      hapticTap('medium');
      showToast(`💧 Pengingat Long Run (${bucket * drinkMin} mnt): Minum air / elektrolit!`);
    }
    return { status: 'on', label: `LONG RUN · Target ${wc.targetPace}/km · Minum tiap ${drinkMin}m` };
  }
  if (rt === 'Race') {
    const goalSec = (Number(wc.goalMin) || 30) * 60;
    const reqPace = goalSec / Math.max(0.5, Number(wc.targetKm) || 5);
    if (st.distanceKm > 0.05) {
      const expectedSecAtNow = st.distanceKm * reqPace;
      const deltaSec = Math.round(expectedSecAtNow - st.durationSec);
      return deltaSec >= 0
        ? { status: 'on', label: `🏆 +${deltaSec}d LEBIH CEPAT dari target ${wc.goalMin} mnt` }
        : { status: 'slow', label: `⏱ ${Math.abs(deltaSec)}d DI BELAKANG target (${formatPaceFromSec(reqPace)}/km)` };
    }
    return { status: 'on', label: `🏆 Target Pace Lomba: ${formatPaceFromSec(reqPace)}/km` };
  }
  return evaluateRunPaceGuidance(rt, curP);
}

function updateRunModeBrief(runType, rerenderInputs = true) {
  const rt = runType || (gpsTracker ? gpsTracker.runType : 'Easy Run') || 'Easy Run';
  const cfg = RUN_WORKOUT_TYPES[rt] || RUN_WORKOUT_TYPES['Easy Run'];
  const wc = getWorkoutConfig(rt);
  const targetKm = getRunModeTargetKm(rt);

  const zEl = document.getElementById('rmbZone');
  const gEl = document.getElementById('rmbGoal');
  const sumEl = document.getElementById('rmbSummaryChip');
  const pEl = document.getElementById('rmbPaceRange');
  const lbl = document.getElementById('gpsTargetRunLbl');
  const coachBadge = document.getElementById('runPaceCoachBadge');

  if (zEl) zEl.textContent = cfg.targetZone.toUpperCase();
  if (gEl) gEl.textContent = `Setingan ${rt}`;
  if (sumEl) sumEl.textContent = summarizeWorkoutConfig(rt, wc);
  if (rerenderInputs) renderWorkoutConfigForm(rt);

  let paceInfo = cfg.paceLabel;
  if (rt === 'Interval' || rt === 'Tempo' || rt === 'Long Run') paceInfo = `${wc.targetPace}/km`;
  else if (rt === 'Race') {
    const reqSec = Math.round(((Number(wc.goalMin) || 30) * 60) / Math.max(0.5, Number(wc.targetKm) || 5));
    paceInfo = `${formatPaceFromSec(reqSec)}/km`;
  } else if (wc.paceMax) paceInfo = `≤ ${wc.paceMax}/km`;

  if (pEl) pEl.textContent = paceInfo;
  if (lbl) lbl.textContent = `Target: ${summarizeWorkoutConfig(rt, wc)}`;
  if (coachBadge && (!gpsTracker || gpsTracker.state === 'idle')) {
    coachBadge.className = 'rmb-coach-pill';
    coachBadge.textContent = cfg.coachCue;
  }
}

function initGpsModule() {
  document.getElementById('liveSplitsContainer').innerHTML = renderSplitsTableHtml([]);
  updateRunModeBrief('Easy Run');

  gpsTracker = new LiveGpsTracker({
    mapContainerId: 'gpsMapContainer',
    onTick: (st) => {
      document.getElementById('gpsStatusBadge').classList.toggle('live', st.state === 'running');
      document.getElementById('gpsStatusText').textContent = st.state === 'running' ? 'GPS LIVE' : st.state === 'paused' ? 'JEDA' : 'GPS SIAP';
      const satStr = st.satTotal > 0 ? ` · SAT ${st.satUsed}/${st.satTotal}${st.multiBand ? ' · L1+L5' : ''}` : '';
      document.getElementById('gpsAccBadge').textContent = st.accuracy != null ? `±${st.accuracy}m${satStr}` : (satStr ? satStr.slice(3) : 'AKURASI: —');
      document.getElementById('gpsDistVal').innerHTML = `${st.distanceKm.toFixed(2)}<span>KM</span>`;
      document.getElementById('gpsTimerVal').textContent = formatDurationHMS(st.durationSec);

      const avgPaceSec = st.distanceKm > 0.03 ? st.durationSec / st.distanceKm : 0;
      const splitPaceSec = st.currentSplitPaceSec || st.currentPaceSec || avgPaceSec;
      const splitPaceEl = document.getElementById('gpsSplitPaceVal');
      if (splitPaceEl) splitPaceEl.textContent = formatPaceFromSec(splitPaceSec);
      document.getElementById('gpsAvgPaceVal').textContent = formatPaceFromSec(avgPaceSec);
      document.getElementById('gpsCurPaceVal').textContent = formatPaceFromSec(st.currentPaceSec);
      document.getElementById('gpsSpeedVal').innerHTML = `${(st.speedKmh || 0).toFixed(1)} <span style="font-size:10px; color:var(--text-2);">km/j</span>`;
      document.getElementById('gpsCadenceVal').innerHTML = `${st.cadence || 0} <span style="font-size:10px; color:var(--text-2);">spm</span>`;
      document.getElementById('gpsElevVal').innerHTML = `+${Math.round(st.elevGain)} <span style="font-size:10px; color:var(--text-2);">m</span>`;

      const lastW = getLastKnownField('weight', selectedDate) || 65;
      const kcal = gpsTracker ? gpsTracker.estimatedKcal(lastW, { age: appSettings.age, gender: appSettings.gender }) : 0;
      document.getElementById('gpsKcalVal').innerHTML = `${kcal} <span style="font-size:10px; color:var(--text-2);">kcal</span>`;

      const zone = calcIntensityZone(st.currentPaceSec || avgPaceSec, null);
      const targetKm = getRunModeTargetKm(st.runType);
      const distPct = Math.min(100, Math.round((st.distanceKm / Math.max(0.5, targetKm)) * 100));
      document.getElementById('gpsZoneCode').textContent = `${zone.code} · ${zone.label.toUpperCase()}`;
      document.getElementById('gpsTargetRunLbl').textContent = st.state === 'idle'
        ? `Target: ${targetKm} km`
        : `${st.distanceKm.toFixed(2)} / ${targetKm} km (${distPct}%)`;
      document.getElementById('gpsZoneFill').style.width = `${st.state === 'idle' ? zone.pct : Math.max(6, distPct)}%`;

      const coachBadge = document.getElementById('runPaceCoachBadge');
      if (coachBadge) {
        if (st.state === 'running') {
          const g = evaluateLiveStructuredWorkout(st.runType, st, avgPaceSec);
          coachBadge.className = `rmb-coach-pill${g.status !== 'idle' ? ' ' + g.status : ''}`;
          coachBadge.textContent = g.label;
        } else if (st.state === 'paused') {
          coachBadge.className = 'rmb-coach-pill';
          coachBadge.textContent = 'Sesi dijeda';
        } else {
          const cfg = RUN_WORKOUT_TYPES[st.runType] || RUN_WORKOUT_TYPES['Easy Run'];
          coachBadge.className = 'rmb-coach-pill';
          coachBadge.textContent = cfg.coachCue;
        }
      }
      document.getElementById('liveSplitsContainer').innerHTML = renderSplitsTableHtml(st.splits);
    }
  });
}

makeExclusive(document.getElementById('gpsSportSwitch'), (sport) => {
  if (gpsTracker) gpsTracker.sport = sport;
  const rtWrap = document.getElementById('runTypePills');
  const briefWrap = document.getElementById('runModeBriefCard');
  if (rtWrap) rtWrap.style.display = sport === 'Run' ? 'flex' : 'none';
  if (briefWrap) briefWrap.style.display = 'none';
});

const rmbConfigControlsEl = document.getElementById('rmbConfigControls');
if (rmbConfigControlsEl) {
  rmbConfigControlsEl.addEventListener('input', (e) => {
    const el = e.target.closest('[data-wfield]');
    if (!el) return;
    const rt = (gpsTracker && gpsTracker.runType) || 'Easy Run';
    const field = el.dataset.wfield;
    const val = el.type === 'number' || el.tagName === 'SELECT' ? (parseFloat(el.value) || 0) : el.value;
    saveWorkoutConfigField(rt, field, val);
    updateRunModeBrief(rt, false);
  });
  rmbConfigControlsEl.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-racekm]');
    if (!chip) return;
    hapticTap('light');
    const km = parseFloat(chip.dataset.racekm) || 5;
    const lbl = chip.dataset.racelbl || '5K';
    const defaultMin = km <= 5 ? 30 : km <= 10 ? 60 : km <= 22 ? 130 : 270;
    saveWorkoutConfigField('Race', 'targetKm', km);
    saveWorkoutConfigField('Race', 'preset', lbl);
    saveWorkoutConfigField('Race', 'goalMin', defaultMin);
    updateRunModeBrief('Race', true);
  });
}

const rmbCollapseBtnEl = document.getElementById('rmbCollapseBtn');
if (rmbCollapseBtnEl) {
  rmbCollapseBtnEl.addEventListener('click', () => {
    hapticTap('light');
    const briefWrap = document.getElementById('runModeBriefCard');
    if (briefWrap) briefWrap.style.display = 'none';
  });
}

const runTypePillsEl = document.getElementById('runTypePills');
if (runTypePillsEl) {
  const briefWrap = document.getElementById('runModeBriefCard');
  if (briefWrap) briefWrap.style.display = 'none';
  runTypePillsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-runtype]');
    if (!btn) return;
    hapticTap('light');
    const wasActive = btn.classList.contains('active');
    const rt = btn.dataset.runtype || 'Easy Run';
    if (wasActive) {
      // Tap 2 on the already-active mode toggles the workout settings panel open/closed
      if (briefWrap) {
        const isOpen = briefWrap.style.display === 'flex';
        briefWrap.style.display = isOpen ? 'none' : 'flex';
      }
      return;
    }
    // Tap 1 on a different mode switches mode AND immediately opens its workout settings!
    runTypePillsEl.querySelectorAll('.run-type-pill').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    if (gpsTracker) gpsTracker.runType = rt;
    lastWorkoutPhaseKey = '';
    lastDrinkAlertBucket = 0;
    updateRunModeBrief(rt, true);
    if (briefWrap) briefWrap.style.display = 'flex';
  });
}

const gpsLapBtnEl = document.getElementById('gpsLapBtn');
if (gpsLapBtnEl) {
  gpsLapBtnEl.addEventListener('click', () => {
    if (!gpsTracker || gpsTracker.state !== 'running') return;
    hapticTap('medium');
    const ok = gpsTracker.markLap();
    showToast(ok ? '✓ Lap interval dicatat!' : 'Lari minimal 20 meter untuk catat Lap');
  });
}

let liveBleBpm = 0;
const bleHrClient = new BleHeartRateClient(
  (bpm) => {
    liveBleBpm = bpm;
    const lbl = document.getElementById('bleHrLbl');
    if (lbl) lbl.textContent = `${bpm} BPM`;
  },
  (st) => {
    const btn = document.getElementById('bleHrConnectBtn');
    const lbl = document.getElementById('bleHrLbl');
    if (btn) btn.classList.toggle('hr-live', !!st.connected);
    if (lbl) lbl.textContent = st.connected ? (liveBleBpm ? `${liveBleBpm} BPM` : 'HR ON') : 'HR';
    if (!st.connected) liveBleBpm = 0;
  }
);

function syncVoiceCoachBtnUi() {
  const enabled = appSettings.voiceCoach !== false;
  const btn = document.getElementById('voiceCoachToggleBtn');
  const lbl = document.getElementById('voiceCoachLbl');
  if (btn) btn.classList.toggle('on', enabled);
  if (lbl) lbl.textContent = enabled ? 'Voice ON' : 'Voice OFF';
}
syncVoiceCoachBtnUi();

const voiceCoachBtnEl = document.getElementById('voiceCoachToggleBtn');
if (voiceCoachBtnEl) {
  voiceCoachBtnEl.addEventListener('click', () => {
    hapticTap('light');
    appSettings.voiceCoach = !(appSettings.voiceCoach !== false);
    saveState();
    syncVoiceCoachBtnUi();
    showToast(appSettings.voiceCoach ? '🔊 Voice Coach per 1 KM aktif' : '🔇 Voice Coach dimatikan');
  });
}

const bleHrBtnEl = document.getElementById('bleHrConnectBtn');
if (bleHrBtnEl) {
  bleHrBtnEl.addEventListener('click', async () => {
    hapticTap('light');
    if (bleHrBtnEl.classList.contains('hr-live')) {
      bleHrClient.disconnect();
      showToast('Sensor HR BLE diputus');
      return;
    }
    try {
      const name = await bleHrClient.connect();
      showToast(`♥ Terhubung: ${name}`);
    } catch (err) {
      showToast(err.message || 'Gagal menyambung HR Sensor BLE');
    }
  });
}

document.getElementById('gpsStartBtn').addEventListener('click', async () => {
  try {
    requestBatteryOptExemption();
    bleHrClient.resetStats();
    await gpsTracker.start({ voiceCoach: appSettings.voiceCoach !== false });
    document.getElementById('gpsControlsIdle').style.display = 'none';
    document.getElementById('gpsControlsActive').style.display = 'flex';
    document.getElementById('gpsPauseBtn').innerHTML = '<i class="ph-fill ph-pause"></i> Jeda';
  } catch (err) { showToast(err.message || 'Gagal memulai GPS'); }
});
document.getElementById('gpsPauseBtn').addEventListener('click', async () => {
  if (gpsTracker.state === 'running') { await gpsTracker.pause(); document.getElementById('gpsPauseBtn').innerHTML = '<i class="ph-fill ph-play"></i> Lanjut'; }
  else if (gpsTracker.state === 'paused') { await gpsTracker.resume(); document.getElementById('gpsPauseBtn').innerHTML = '<i class="ph-fill ph-pause"></i> Jeda'; }
});
document.getElementById('gpsStopBtn').addEventListener('click', async () => {
  const hrStats = bleHrClient.getStats();
  const session = await gpsTracker.stopAndCollect(
    getLastKnownField('weight', selectedDate) || 65,
    { age: appSettings.age, gender: appSettings.gender },
    hrStats
  );
  const defShoe = Array.isArray(appSettings.shoes) ? appSettings.shoes.find((x) => x.isDefault) : null;
  if (defShoe && session.sport === 'Run') session.shoeId = defShoe.id;
  document.getElementById('gpsControlsIdle').style.display = 'flex';
  document.getElementById('gpsControlsActive').style.display = 'none';
  const prevPr = computePersonalRecords(gpsSessions);
  gpsSessions.unshift(session);
  if (session.distanceKm > 0) ensureDay(keyFromDate(new Date(session.startedAt))).cardio.lari.push(session.distanceKm);
  expandedRunId = session.id;
  saveState(); renderGpsSessions(); renderHomeDashboard(); refreshCalendarDots(); scheduleChartsRender();
  showToast(`✓ Lari tersimpan (${session.distanceKm.toFixed(2)} km)`);
  openRunDetailModal(session);
  setTimeout(() => celebrateNewRecords(prevPr, session), 500);

  if (stravaSettings.autoUpload && stravaSettings.accessToken) {
    try {
      const res = await uploadGpsSessionToStrava(session, stravaSettings, saveState);
      session.stravaSynced = true; session.stravaId = res.id || res.activity_id || 'uploaded';
      saveState(); renderGpsSessions(); showToast('✓ Otomatis ter-upload ke Strava!');
    } catch (err) { showToast('Tersimpan lokal (Upload Strava: ' + err.message + ')'); }
  }
});

let runHistoryFilter = 'all';
let currentDetailSession = null;

document.getElementById('runHistoryFilter').querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    hapticTap('light');
    document.getElementById('runHistoryFilter').querySelectorAll('.chip').forEach((c) => c.classList.remove('on'));
    chip.classList.add('on');
    runHistoryFilter = chip.dataset.filter || 'all';
    renderGpsSessions();
  });
});

function renderGpsSessions() {
  const wrap = document.getElementById('gpsSessionList');
  if (!wrap) return;
  const filtered = gpsSessions.filter((s) => {
    if (runHistoryFilter === 'all') return true;
    if (runHistoryFilter === 'Other') return !['Run', 'Ride', 'Walk'].includes(s.sport);
    return s.sport === runHistoryFilter;
  });
  const prRec = computePersonalRecords(gpsSessions);
  renderPersonalRecords(prRec);
  const countEl = document.getElementById('runHistoryCount');
  if (countEl) countEl.textContent = filtered.length;

  if (!filtered.length) {
    wrap.innerHTML = `<div class="card card-tight" style="text-align:center; color:var(--text-3); font-size:12px;">
      ${gpsSessions.length ? 'Tidak ada aktivitas pada kategori ini.' : 'Belum ada rekaman lari. Mulai GPS di atas atau klik <b>+ Riwayat Lama</b> untuk impor aktivitas Strava sebelumnya.'}
    </div>`;
    return;
  }
  wrap.innerHTML = filtered.map((s, idx) => {
    const dt = new Date(s.startedAt);
    const dateTxt = `${dt.getDate()} ${MONTH_ID_SHORT[dt.getMonth()]} ${dt.getFullYear()} · ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
    const pace = s.distanceKm > 0.05 ? `${formatPaceMinKm(s.distanceKm, s.durationSec)}/km` : (s.rawSport || s.sport);
    const hrBadge = s.avgHr ? ` · ♥ ${s.avgHr}` : '';
    const distPart = s.distanceKm > 0 ? `${(s.distanceKm || 0).toFixed(2)} km · ` : '';

    return `<div class="gps-session-card perf-card" data-gid="${esc(s.id)}" style="animation-delay:${Math.min(idx, 6) * 40}ms">
      <div class="gps-session-main">
        ${renderRouteSvgThumbnail(s.points)}
        <div class="gps-session-info">
          <div class="gps-session-title">
            <span>${esc(s.title)}</span>
            <span class="gps-source-tag">${esc(s.source || s.sport)}</span>
          </div>
          <div class="gps-session-meta">${distPart}${formatDurationHMS(s.durationSec)} · ${pace}${hrBadge}</div>
          ${renderSessionBadges(s, prRec)}
          <div style="font-size:10.5px; color:var(--text-3); margin-top:2px;">${dateTxt}</div>
        </div>
      </div>
      <div class="gps-session-actions">
        <button class="mini-pill-btn" data-gact="detail" data-gid="${esc(s.id)}"><i class="ph-bold ph-chart-line-up"></i> Detail &amp; Split</button>
        <button class="mini-pill-btn ${s.stravaSynced ? 'synced' : 'strava'}" data-gact="strava" data-gid="${esc(s.id)}">${s.stravaSynced ? '<i class="ph-bold ph-check"></i> Strava' : '<i class="ph-bold ph-upload-simple"></i> Strava'}</button>
        <button class="mini-pill-btn" data-gact="gpx" data-gid="${esc(s.id)}"><i class="ph-bold ph-file-arrow-down"></i> GPX</button>
        <button class="mini-pill-btn" data-gact="delete" data-gid="${esc(s.id)}" title="Hapus Aktivitas" style="color:#ff6b6b;"><i class="ph-bold ph-trash"></i></button>
      </div>
    </div>`;
  }).join('');
}

function populateRunDetailModal(s) {
  const dt = new Date(s.startedAt);
  const dateStr = `${DOW_ID[dt.getDay()]}, ${dt.getDate()} ${MONTH_ID_SHORT[dt.getMonth()]} ${dt.getFullYear()} · ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  const ath = stravaSettings && stravaSettings.athlete;
  const fullName = ath ? `${ath.firstname || ''} ${ath.lastname || ''}`.trim() : '';
  const profNameEl = document.getElementById('rdProfileName');
  const avatarEl = document.getElementById('rdAvatar');
  if (profNameEl) profNameEl.textContent = fullName || 'Atlet Velox';
  if (avatarEl) {
    if (ath && ath.profile && /^https?:\/\//i.test(ath.profile)) {
      avatarEl.innerHTML = `<img src="${esc(ath.profile)}" alt="Profil">`;
    } else {
      avatarEl.textContent = (fullName || 'V').charAt(0).toUpperCase();
    }
  }
  document.getElementById('rdEyebrow').textContent = `VELOX // ${String(s.rawSport || s.sport || 'ACTIVITY').toUpperCase()}`;
  document.getElementById('rdTitle').textContent = s.title || 'Aktivitas';
  document.getElementById('rdDateDevice').textContent = `${dateStr} · ${s.source || 'Velox'}`;

  const capEl = document.getElementById('rdCaptionText');
  if (capEl) {
    capEl.textContent = s.caption || '';
    capEl.style.display = s.caption ? 'block' : 'none';
  }
  const photoWrap = document.getElementById('rdPhotoWrap');
  const photoImg = document.getElementById('rdPhotoImg');
  const clearPhotoBtn = document.getElementById('rdClearPhotoBtn');
  if (photoWrap && photoImg) {
    if (s.photoUrl) {
      photoImg.src = s.photoUrl;
      photoWrap.style.display = 'block';
    } else {
      photoWrap.style.display = 'none';
    }
  }
  if (clearPhotoBtn) clearPhotoBtn.style.display = s.photoUrl ? 'inline-flex' : 'none';
  const titleIn = document.getElementById('rdTitleInput');
  const capIn = document.getElementById('rdCaptionInput');
  const shoeSel = document.getElementById('rdShoeSelect');
  const editor = document.getElementById('rdPostEditor');
  if (titleIn) titleIn.value = s.title || '';
  if (capIn) capIn.value = s.caption || '';
  if (shoeSel) {
    const shoesList = Array.isArray(appSettings.shoes) ? appSettings.shoes : [];
    const activeShoeId = s.shoeId || (shoesList.find((x) => x.isDefault) || {}).id || '';
    shoeSel.innerHTML = `<option value="">👟 Pilih Sepatu</option>` + shoesList.map((sh) => `<option value="${esc(sh.id)}"${activeShoeId === sh.id ? ' selected' : ''}>👟 ${esc(sh.name)}</option>`).join('');
  }
  if (editor) editor.style.display = 'none';
  document.getElementById('rdDist').innerHTML = `${(s.distanceKm || 0).toFixed(2)}<span>KM</span>`;
  document.getElementById('rdTime').textContent = formatDurationHMS(s.durationSec || 0);
  const badgeEl = document.getElementById('rdBadges');
  if (badgeEl) badgeEl.innerHTML = renderSessionBadges(s, computePersonalRecords(gpsSessions));

  const avgPaceSec = s.distanceKm > 0.05 ? Math.round((s.durationSec || 0) / s.distanceKm) : 0;
  const splitPaces = (s.splits || []).map((x) => x.paceSec).filter((p) => p > 0);
  const bestSplitSec = splitPaces.length ? Math.min(...splitPaces) : 0;

  document.getElementById('rdPace').textContent = formatPaceFromSec(avgPaceSec);
  document.getElementById('rdBestSplit').textContent = bestSplitSec ? formatPaceFromSec(bestSplitSec) : '--\'--"';
  document.getElementById('rdSpeed').innerHTML = `${(s.avgSpeedKmh || 0).toFixed(1)} <span style="font-size:10px; color:var(--text-2);">km/j</span>`;
  document.getElementById('rdHr').innerHTML = s.avgHr ? `${s.avgHr} <span style="font-size:10px; color:var(--text-2);">bpm</span>` : '—';
  document.getElementById('rdElev').innerHTML = `+${Math.round(s.elevGain || 0)}<span style="font-size:10px; color:var(--text-2);">m</span>`;
  document.getElementById('rdKcal').innerHTML = `${s.kcal || 0}<span style="font-size:10px; color:var(--text-2);"> kcal</span>`;

  const zone = calcIntensityZone(avgPaceSec, s.avgHr);
  document.getElementById('rdZoneCode').textContent = `${zone.code} · ${zone.label.toUpperCase()}`;
  document.getElementById('rdZoneSub').textContent = s.avgHr ? `Avg ${s.avgHr} / Max ${s.maxHr || s.avgHr} bpm` : (s.cadence ? `${s.cadence} spm` : 'Berdasarkan Pace');
  document.getElementById('rdZoneFill').style.width = `${zone.pct}%`;

  document.getElementById('rdPaceChartWrap').innerHTML = renderSplitsPaceChartSvg(s.splits || []);
  document.getElementById('rdSplitsWrap').innerHTML = renderSplitsTableHtml(s.splits || []);

  const stravaBtn = document.getElementById('rdStravaBtn');
  if (s.stravaId && s.stravaId !== 'uploaded') {
    stravaBtn.innerHTML = '<i class="ph-bold ph-arrow-square-out"></i> Buka di Strava';
  } else if (s.stravaSynced) {
    stravaBtn.innerHTML = '<i class="ph-bold ph-check"></i> Tersinkron Strava';
  } else {
    stravaBtn.innerHTML = '<i class="ph-bold ph-upload-simple"></i> Upload Strava';
  }
}

async function openRunDetailModal(sess) {
  currentDetailSession = sess;
  hapticTap('light');
  populateRunDetailModal(sess);
  document.getElementById('rdSplitStatus').innerHTML = '';
  document.getElementById('runDetailModal').classList.add('show');
  setTimeout(() => renderDetailRouteMap('detailMapContainer', sess.points || []), 280);

  const needsStravaDetail = sess.stravaId && sess.stravaId !== 'uploaded' && !sess.detailLoaded && stravaSettings.accessToken;
  const needsStravaMapRecovery = sess.stravaId && sess.stravaId !== 'uploaded' && (!sess.points || sess.points.length < 2) && sess.distanceKm > 0.05 && stravaSettings.accessToken;

  if (needsStravaDetail || needsStravaMapRecovery) {
    document.getElementById('rdSplitStatus').innerHTML = '<span class="skeleton-shimmer" title="Memuat rute & split Strava…"></span>';
    try {
      if (needsStravaDetail) {
        const det = await fetchStravaActivityDetail(sess.stravaId, stravaSettings, saveState);
        if (det.device_name) sess.source = det.device_name;
        if (det.average_heartrate) sess.avgHr = Math.round(det.average_heartrate);
        if (det.max_heartrate) sess.maxHr = Math.round(det.max_heartrate);
        if (det.calories) sess.kcal = Math.round(det.calories);
        if (det.total_elevation_gain) sess.elevGain = Math.round(det.total_elevation_gain);
        const detPoly = det.map && (det.map.polyline || det.map.summary_polyline);
        if (detPoly && (!sess.points || sess.points.length < 2)) {
          sess.points = decimatePoints(decodePolyline(detPoly), 220);
        }
        if (Array.isArray(det.splits_metric)) {
          sess.splits = det.splits_metric.map((sp) => ({
            km: sp.split,
            timeSec: sp.moving_time || sp.elapsed_time || 0,
            paceSec: sp.distance > 100 ? Math.round(((sp.moving_time || sp.elapsed_time) / (sp.distance / 1000))) : 0,
            elevDelta: sp.elevation_difference || 0
          }));
        }
        sess.detailLoaded = true;
      }
      if ((!sess.points || sess.points.length < 2) && sess.distanceKm > 0.05) {
        const streamRes = await fetchStravaActivityStreams(sess.stravaId, stravaSettings, saveState).catch(() => null);
        if (streamRes && streamRes.points && streamRes.points.length >= 2) {
          sess.points = decimatePoints(streamRes.points, 220);
          if (!sess.elevGain && streamRes.elevGain > 0) sess.elevGain = streamRes.elevGain;
        }
      }
      saveState();
      if (currentDetailSession && currentDetailSession.id === sess.id) {
        populateRunDetailModal(sess);
        renderDetailRouteMap('detailMapContainer', sess.points || []);
        document.getElementById('rdSplitStatus').textContent = '✓ Rute & Split Strava';
      }
      renderGpsSessions();
    } catch (_) {
      document.getElementById('rdSplitStatus').textContent = '';
    }
  }
}

function closeRunDetailModal() { document.getElementById('runDetailModal').classList.remove('show'); }
const prPanelEl = document.getElementById('prPanel');
if (prPanelEl) {
  prPanelEl.addEventListener('click', (e) => {
    const card = e.target.closest('[data-prid]');
    if (!card) return;
    const sess = gpsSessions.find((x) => x.id === card.dataset.prid);
    if (sess) openRunDetailModal(sess);
  });
}
const rdEditPostBtnEl = document.getElementById('rdEditPostBtn');
if (rdEditPostBtnEl) {
  rdEditPostBtnEl.addEventListener('click', () => {
    const ed = document.getElementById('rdPostEditor');
    if (ed) ed.style.display = ed.style.display === 'none' ? 'flex' : 'none';
  });
}
const rdSavePostBtnEl = document.getElementById('rdSavePostBtn');
if (rdSavePostBtnEl) {
  rdSavePostBtnEl.addEventListener('click', () => {
    if (!currentDetailSession) return;
    const t = (document.getElementById('rdTitleInput').value || '').trim();
    const c = (document.getElementById('rdCaptionInput').value || '').trim();
    const shId = (document.getElementById('rdShoeSelect') && document.getElementById('rdShoeSelect').value) || '';
    if (t) currentDetailSession.title = t;
    currentDetailSession.caption = c;
    if (shId) currentDetailSession.shoeId = shId;
    saveState();
    populateRunDetailModal(currentDetailSession);
    renderGpsSessions();
    showToast('✓ Postingan aktivitas disimpan');
  });
}

const toggleAddShoeBtnEl = document.getElementById('toggleAddShoeBtn');
if (toggleAddShoeBtnEl) {
  toggleAddShoeBtnEl.addEventListener('click', () => {
    const b = document.getElementById('addShoeBox');
    if (b) b.style.display = b.style.display === 'none' ? 'block' : 'none';
  });
}
const saveShoeBtnEl = document.getElementById('saveShoeBtn');
if (saveShoeBtnEl) {
  saveShoeBtnEl.addEventListener('click', () => {
    const name = (document.getElementById('newShoeName').value || '').trim();
    const maxKm = Math.max(100, parseFloat(document.getElementById('newShoeMaxKm').value) || 700);
    if (!name) { showToast('Masukkan nama sepatu'); return; }
    if (!Array.isArray(appSettings.shoes)) appSettings.shoes = [];
    appSettings.shoes.push({ id: 'shoe_' + Date.now(), name, maxKm, initialKm: 0, isDefault: appSettings.shoes.length === 0 });
    document.getElementById('newShoeName').value = '';
    document.getElementById('addShoeBox').style.display = 'none';
    saveState();
    renderPersonalRecords(computePersonalRecords(gpsSessions));
    showToast(`✓ Sepatu "${name}" ditambahkan`);
  });
}
const shoeListPanelEl = document.getElementById('shoeListPanel');
if (shoeListPanelEl) {
  shoeListPanelEl.addEventListener('click', (e) => {
    const defBtn = e.target.closest('[data-shoedef]');
    const delBtn = e.target.closest('[data-shoedel]');
    if (defBtn && Array.isArray(appSettings.shoes)) {
      const id = defBtn.dataset.shoedef;
      appSettings.shoes.forEach((sh) => { sh.isDefault = sh.id === id; });
      saveState();
      renderPersonalRecords(computePersonalRecords(gpsSessions));
      showToast('✓ Sepatu default diperbarui');
    } else if (delBtn && Array.isArray(appSettings.shoes)) {
      const id = delBtn.dataset.shoedel;
      appSettings.shoes = appSettings.shoes.filter((sh) => sh.id !== id);
      if (appSettings.shoes.length && !appSettings.shoes.some((s) => s.isDefault)) appSettings.shoes[0].isDefault = true;
      saveState();
      renderPersonalRecords(computePersonalRecords(gpsSessions));
      showToast('Sepatu dihapus');
    }
  });
}
const rdAddPhotoBtnEl = document.getElementById('rdAddPhotoBtn');
const rdPhotoInputEl = document.getElementById('rdPhotoInput');
if (rdAddPhotoBtnEl && rdPhotoInputEl) {
  rdAddPhotoBtnEl.addEventListener('click', () => rdPhotoInputEl.click());
  rdPhotoInputEl.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f || !currentDetailSession) return;
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxD = 1200; let w = img.width, h = img.height;
        if (w > maxD || h > maxD) { if (w > h) { h = Math.round((h * maxD) / w); w = maxD; } else { w = Math.round((w * maxD) / h); h = maxD; } }
        const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
        currentDetailSession.photoUrl = c.toDataURL('image/jpeg', 0.82);
        saveState();
        populateRunDetailModal(currentDetailSession);
        showToast('✓ Foto ditambahkan');
      };
      img.src = r.result;
    };
    r.readAsDataURL(f);
    e.target.value = '';
  });
}
const rdClearPhotoBtnEl = document.getElementById('rdClearPhotoBtn');
if (rdClearPhotoBtnEl) {
  rdClearPhotoBtnEl.addEventListener('click', () => {
    if (!currentDetailSession) return;
    delete currentDetailSession.photoUrl;
    saveState();
    populateRunDetailModal(currentDetailSession);
    showToast('Foto dihapus');
  });
}

registerHardwareBackHandler(() => {
  const modalOrder = ['prCelebrate', 'shareCardModal', 'syncCodeModal', 'stravaModal', 'settingsModal', 'runDetailModal'];
  for (const id of modalOrder) {
    const el = document.getElementById(id);
    if (el && el.classList.contains('show')) {
      el.classList.remove('show');
      return;
    }
  }
  const activeScreen = document.querySelector('.screen.active');
  if (activeScreen && activeScreen.id !== 'home') {
    goToScreen('home');
    return;
  }
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    window.Capacitor.Plugins.App.exitApp();
  }
});

registerAppResumeHandler(() => {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  if (keyFromDate(now) !== keyFromDate(today)) {
    today = now;
    selectedDate = new Date(today);
    viewYear = today.getFullYear();
    viewMonth = today.getMonth();
    updateDateDisplays();
    refreshCalendarDots();
    renderAllCharts();
  }
});

const prCelebrateEl = document.getElementById('prCelebrate');
if (prCelebrateEl) {
  prCelebrateEl.addEventListener('click', (e) => {
    if (e.target.id === 'prCelebrate' || e.target.closest('#prCelebrateClose')) prCelebrateEl.classList.remove('show');
  });
}
document.getElementById('runDetailClose').addEventListener('click', closeRunDetailModal);
document.getElementById('runDetailModal').addEventListener('click', (e) => { if (e.target.id === 'runDetailModal') closeRunDetailModal(); });
const rdDeleteBtnEl = document.getElementById('rdDeleteBtn');
if (rdDeleteBtnEl) {
  rdDeleteBtnEl.addEventListener('click', () => {
    if (!currentDetailSession) return;
    hapticTap('medium');
    if (confirm(`Hapus aktivitas "${currentDetailSession.title || 'Lari'}" dari Velox?`)) {
      deleteGpsSessionById(currentDetailSession.id);
    }
  });
}
document.getElementById('rdGpxBtn').addEventListener('click', async () => {
  if (!currentDetailSession) return;
  await exportTextFileNative(`velox-${currentDetailSession.id}.gpx`, buildGpxXml(currentDetailSession), 'application/gpx+xml');
  showToast('✓ File .GPX siap dibagikan');
});

/* Share Activity Photo Card */
let currentShareTemplate = 'solar';
let currentShareBgPhoto = null;
let currentShareDataUrl = null;

async function refreshShareCardPreview() {
  if (!currentDetailSession) return;
  const imgEl = document.getElementById('sharePreviewImg');
  imgEl.style.opacity = '0.5';
  try {
    currentShareDataUrl = await generateActivityShareCard(currentDetailSession, {
      template: currentShareTemplate,
      bgImageUrl: currentShareBgPhoto
    });
    imgEl.src = currentShareDataUrl;
  } catch (err) {
    showToast('Gagal membuat kartu foto');
  }
  imgEl.style.opacity = '1';
}

const rdShareBtnEl = document.getElementById('rdShareBtn');
if (rdShareBtnEl) {
  rdShareBtnEl.addEventListener('click', async () => {
    if (!currentDetailSession) return;
    hapticTap('light');
    document.getElementById('sharePhotoPickWrap').style.display = currentShareTemplate === 'photo' ? 'block' : 'none';
    syncSharePhotoButtons();
    document.getElementById('shareCardModal').classList.add('show');
    await refreshShareCardPreview();
  });
}
document.getElementById('shareCardClose').addEventListener('click', () => document.getElementById('shareCardModal').classList.remove('show'));
document.getElementById('shareCardModal').addEventListener('click', (e) => { if (e.target.id === 'shareCardModal') document.getElementById('shareCardModal').classList.remove('show'); });
function syncSharePhotoButtons() {
  const clearBtn = document.getElementById('sharePhotoClearBtn');
  if (clearBtn) clearBtn.style.display = currentShareBgPhoto ? 'inline-flex' : 'none';
}

document.getElementById('shareTplPills').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-tpl]');
  if (!btn) return;
  hapticTap('light');
  document.querySelectorAll('#shareTplPills .share-tpl-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  currentShareTemplate = btn.dataset.tpl || 'solar';
  document.getElementById('sharePhotoPickWrap').style.display = currentShareTemplate === 'photo' ? 'block' : 'none';
  syncSharePhotoButtons();
  await refreshShareCardPreview();
});
document.getElementById('sharePhotoPickBtn').addEventListener('click', () => document.getElementById('sharePhotoInput').click());
document.getElementById('sharePhotoInput').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = async () => {
    currentShareBgPhoto = r.result;
    syncSharePhotoButtons();
    await refreshShareCardPreview();
  };
  r.readAsDataURL(f);
});
const sharePhotoClearBtn = document.getElementById('sharePhotoClearBtn');
if (sharePhotoClearBtn) {
  sharePhotoClearBtn.addEventListener('click', async () => {
    hapticTap('light');
    currentShareBgPhoto = null;
    document.getElementById('sharePhotoInput').value = '';
    syncSharePhotoButtons();
    await refreshShareCardPreview();
    showToast('Foto latar dihapus');
  });
}
document.getElementById('shareDownloadBtn').addEventListener('click', async () => {
  if (!currentShareDataUrl) await refreshShareCardPreview();
  if (!currentShareDataUrl) return;
  const a = document.createElement('a');
  a.href = currentShareDataUrl;
  a.download = `velox-run-${Date.now()}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast('✓ Gambar PNG disimpan');
});
document.getElementById('shareNativeBtn').addEventListener('click', async () => {
  if (!currentShareDataUrl) await refreshShareCardPreview();
  if (!currentShareDataUrl) return;
  await shareImageDataUrlNative(`velox-run-${Date.now()}.png`, currentShareDataUrl);
});
document.getElementById('rdStravaBtn').addEventListener('click', async () => {
  if (!currentDetailSession) return;
  if (currentDetailSession.stravaId && currentDetailSession.stravaId !== 'uploaded') {
    await openExternalUrl(`https://www.strava.com/activities/${currentDetailSession.stravaId}`);
    return;
  }
  if (!stravaSettings.accessToken) { closeRunDetailModal(); openStravaModal(); return; }
  if (currentDetailSession.stravaSynced) { showToast('Sudah tersinkron ke Strava'); return; }
  try {
    showToast('Mengunggah ke Strava…');
    const res = await uploadGpsSessionToStrava(currentDetailSession, stravaSettings, saveState);
    currentDetailSession.stravaSynced = true;
    currentDetailSession.stravaId = res.id || res.activity_id || 'uploaded';
    saveState(); populateRunDetailModal(currentDetailSession); renderGpsSessions();
    showToast('✓ Berhasil upload ke Strava');
  } catch (err) { showToast(err.message || 'Gagal upload ke Strava'); }
});

document.getElementById('gpsSessionList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-gact]');
  const card = e.target.closest('.gps-session-card');
  const gid = (btn && btn.dataset.gid) || (card && card.dataset.gid);
  const sess = gpsSessions.find((x) => x.id === gid);
  if (!sess) return;

  if (!btn || btn.dataset.gact === 'detail') {
    openRunDetailModal(sess);
  } else if (btn.dataset.gact === 'delete') {
    e.stopPropagation();
    hapticTap('medium');
    if (confirm(`Hapus aktivitas "${sess.title || 'Lari'}" dari Velox?`)) {
      deleteGpsSessionById(sess.id);
    }
  } else if (btn.dataset.gact === 'gpx') {
    e.stopPropagation();
    await exportTextFileNative(`velox-${sess.id}.gpx`, buildGpxXml(sess), 'application/gpx+xml');
    showToast('✓ File .GPX siap dibagikan');
  } else if (btn.dataset.gact === 'strava') {
    e.stopPropagation();
    if (!stravaSettings.accessToken) { openStravaModal(); return; }
    if (sess.stravaSynced && sess.stravaId && sess.stravaId !== 'uploaded') {
      await openExternalUrl(`https://www.strava.com/activities/${sess.stravaId}`);
      return;
    }
    if (sess.stravaSynced) { showToast('Aktivitas sudah sinkron dengan Strava'); return; }
    try {
      showToast('Mengunggah ke Strava…');
      const res = await uploadGpsSessionToStrava(sess, stravaSettings, saveState);
      sess.stravaSynced = true; sess.stravaId = res.id || res.activity_id || 'uploaded';
      saveState(); renderGpsSessions(); showToast('✓ Berhasil upload ke Strava');
    } catch (err) { showToast(err.message || 'Gagal upload ke Strava'); }
  }
});

/* =========================================================
   CARDIO (SKIPPING & TREADMILL)
   ========================================================= */
const cardioData = {
  skipping: { unit: 'reps', aLabel: 'Jumlah Set', bLabel: 'Reps / Set', aDefault: 5, bDefault: 300, aStep: 1, bStep: 1, mode: 'multiply', rincianLabel: 'Rincian Set', detailLabel: 'Detail per-set', chips: [320, 310, 300, 290, 280] },
  treadmill: { unit: 'menit', bUnit: 'km', aLabel: 'Durasi (menit)', bLabel: 'Jarak (km)', aDefault: 30, bDefault: 4, aStep: 1, bStep: 0.1, mode: 'direct', rincianLabel: 'Rincian Treadmill', detailLabel: 'Detail per-interval', chips: [10, 12, 10] }
};
let currentCardioType = uiState.cardioType || 'lari_gps';
const RING_CIRC = 2 * Math.PI * 52;
document.getElementById('cardioRing').style.strokeDasharray = RING_CIRC + ' ' + RING_CIRC;

let currentLariSubTab = 'track';
function switchLariSubTab(sub) {
  currentLariSubTab = sub || 'track';
  const nav = document.getElementById('lariSubNav');
  if (nav) nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.larisub === currentLariSubTab));
  const tEl = document.getElementById('lariTrackView');
  const hEl = document.getElementById('lariHistoryView');
  const rEl = document.getElementById('lariRecordsView');
  if (tEl) tEl.style.display = currentLariSubTab === 'track' ? 'block' : 'none';
  if (hEl) hEl.style.display = currentLariSubTab === 'history' ? 'flex' : 'none';
  if (rEl) rEl.style.display = currentLariSubTab === 'records' ? 'flex' : 'none';
  if (currentLariSubTab === 'track' && gpsTracker) requestAnimationFrame(() => gpsTracker.initMap());
}
const lariSubNavEl = document.getElementById('lariSubNav');
if (lariSubNavEl) {
  lariSubNavEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-larisub]');
    if (!btn) return;
    hapticTap('light');
    switchLariSubTab(btn.dataset.larisub);
  });
}

function switchCardioSubView(type) {
  const norm = (type === 'lari' || type === 'gps') ? 'lari_gps' : type;
  currentCardioType = norm; uiState.cardioType = norm;
  const isRun = norm === 'lari_gps';
  document.getElementById('gpsPanel').style.display = isRun ? '' : 'none';
  document.getElementById('manualCardioPanel').style.display = isRun ? 'none' : 'block';
  const lariSub = document.getElementById('lariSubNav');
  if (lariSub) lariSub.style.display = isRun ? 'grid' : 'none';
  document.getElementById('cardioTypeSwitch').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.type === norm));
  if (isRun) switchLariSubTab(currentLariSubTab);
  if (isRun && gpsTracker) requestAnimationFrame(() => { gpsTracker.initMap(); warmUpNativeGps(); });
  else if (!isRun) { refreshRingkasFields(); updateDetailLabelButton(); buildDetailRows(3); refreshCardioDisplay(); }
  saveState();
}

function renderRing(total, target) {
  const pct = target > 0 ? Math.max(0, Math.min(total / target, 1)) : 0;
  document.getElementById('cardioRing').style.strokeDashoffset = RING_CIRC * (1 - pct);
  document.getElementById('cardioPct').textContent = Math.round(pct * 100) + '% dari target harian';
  document.getElementById('cardioAchieveBadge').style.display = (target > 0 && total >= target) ? 'block' : 'none';
}

function refreshCardioDisplay() {
  if (!cardioData[currentCardioType]) return;
  const d = cardioData[currentCardioType];
  const dateKey = keyFromDate(selectedDate);
  const arr = cardioDayArray(dateKey, currentCardioType);
  const total = arr.reduce((a, b) => a + b, 0);
  document.getElementById('cardioBigNum').textContent = fmt(total);
  document.getElementById('cardioBigLbl').textContent = d.unit + ' · ' + currentCardioType;
  renderRing(total, cardioTargets[currentCardioType]);
  document.getElementById('cardioTargetInput').value = cardioTargets[currentCardioType];
  document.getElementById('cardioTargetUnit').textContent = d.unit;
  document.getElementById('cardioSetChips').innerHTML = arr.length === 0
    ? '<span style="font-size:12px; color:var(--text-3);">Belum ada data tanggal ini.</span>'
    : arr.map((v, i) => `<div class="set-chip"><span class="sn">S${i + 1}</span>${fmt(v)} ${d.unit}<button class="set-chip-del" data-action="delsess" data-idx="${i}">×</button></div>`).join('') +
      `<div class="set-chip">Total <b style="margin-left:4px; color:var(--orange-hi);">${fmt(total)} ${d.unit}</b></div>`;
  const day = ensureDay(dateKey);
  if (day.cardioSets && Array.isArray(day.cardioSets[currentCardioType]) && day.cardioSets[currentCardioType].length > 0) {
    detailSetRows.innerHTML = ''; day.cardioSets[currentCardioType].forEach((val) => addDetailRow(val)); recalcDetail();
  }
}

const rkA = document.getElementById('rkA'), rkB = document.getElementById('rkB');
function recalcRingkas() {
  const d = cardioData[currentCardioType] || cardioData.skipping;
  const a = parseFloat(rkA.value) || 0, b = parseFloat(rkB.value) || 0;
  const total = d.mode === 'multiply' ? a * b : a;
  document.getElementById('rkTotalLine').innerHTML = d.mode === 'multiply' ? `Total: <b>${fmt(total)}</b> ${d.unit}` : `Total: <b>${fmt(a)}</b> ${d.unit} · ${fmt(b)} ${d.bUnit}`;
  return total;
}
function refreshRingkasFields() {
  const d = cardioData[currentCardioType]; if (!d) return;
  document.getElementById('rkALabel').textContent = d.aLabel; document.getElementById('rkBLabel').textContent = d.bLabel;
  document.getElementById('rincianLabel').textContent = d.rincianLabel;
  rkA.step = d.aStep; rkB.step = d.bStep; rkA.value = d.aDefault; rkB.value = d.bDefault; recalcRingkas();
}
rkA.addEventListener('input', recalcRingkas); rkB.addEventListener('input', recalcRingkas);
function updateDetailLabelButton() {
  const d = cardioData[currentCardioType] || cardioData.skipping;
  document.querySelector('#logModeToggle [data-mode="detail"]').textContent = d.detailLabel;
  document.getElementById('dtUnit').textContent = d.unit;
}
makeExclusive(document.getElementById('cardioTypeSwitch'), (type) => switchCardioSubView(type));

let logMode = 'ringkas';
const logModeToggle = document.getElementById('logModeToggle');
function setLogMode(mode, skipSync) {
  logMode = mode;
  logModeToggle.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  document.getElementById('ringkasForm').style.display = mode === 'ringkas' ? 'flex' : 'none';
  document.getElementById('detailForm').style.display = mode === 'detail' ? 'flex' : 'none';
  if (!skipSync) { cardioSettings.defaultDetail = (mode === 'detail'); saveState(); }
  refreshSettingsUI();
}
logModeToggle.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setLogMode(b.dataset.mode)));

function refreshSettingsUI() {
  document.querySelector('[data-switch="defaultDetail"]').classList.toggle('on', !!cardioSettings.defaultDetail);
  document.querySelector('[data-switch="reminder"]').classList.toggle('on', !!cardioSettings.reminder);
  document.querySelector('[data-switch="lockScreenCard"]').classList.toggle('on', !!cardioSettings.lockScreenCard);
}
document.getElementById('rowDefaultDetail').addEventListener('click', () => {
  cardioSettings.defaultDetail = !cardioSettings.defaultDetail;
  setLogMode(cardioSettings.defaultDetail ? 'detail' : 'ringkas');
  showToast(cardioSettings.defaultDetail ? '✓ Default: Detail per-set' : '✓ Default: Ringkas');
});
document.getElementById('rowReminder').addEventListener('click', async () => {
  const targetState = !cardioSettings.reminder;
  if (targetState) {
    const granted = await requestNativeNotificationPermission();
    cardioSettings.reminder = granted; refreshSettingsUI(); saveState();
    if (granted) { await sendNativeNotification('Velox Reminder Aktif', 'Pengingat jadwal harian kamu sudah aktif.'); await syncScheduledAlarms(schedule, true); showToast('✓ Pengingat aktif'); }
    else showToast('Izin notifikasi belum diaktifkan');
  } else { cardioSettings.reminder = false; refreshSettingsUI(); saveState(); await syncScheduledAlarms(schedule, false); showToast('Pengingat dimatikan'); }
});

const detailSetRows = document.getElementById('detailSetRows');
function recalcDetail() {
  const inputs = detailSetRows.querySelectorAll('input'); let total = 0;
  inputs.forEach((i) => { total += parseFloat(i.value) || 0; });
  document.getElementById('dtTotal').textContent = fmt(total); document.getElementById('dtCount').textContent = inputs.length;
}
function buildDetailRows(count) {
  const d = cardioData[currentCardioType] || cardioData.skipping;
  detailSetRows.innerHTML = ''; for (let i = 0; i < count; i++) addDetailRow(d.chips[i] !== undefined ? d.chips[i] : '');
  recalcDetail();
}
function addDetailRow(value) {
  const idx = detailSetRows.children.length + 1;
  const row = document.createElement('div'); row.className = 'detail-set-row';
  row.innerHTML = `<span class="dsn">Set ${idx}</span><div class="input-box"><input type="number" value="${value !== undefined ? value : ''}" placeholder="0"></div><button class="rm-btn">×</button>`;
  row.querySelector('input').addEventListener('input', recalcDetail);
  row.querySelector('.rm-btn').addEventListener('click', () => { row.remove(); detailSetRows.querySelectorAll('.detail-set-row').forEach((r, i) => { r.querySelector('.dsn').textContent = 'Set ' + (i + 1); }); recalcDetail(); });
  detailSetRows.appendChild(row);
}
document.getElementById('detailAddRowBtn').addEventListener('click', () => { addDetailRow(''); recalcDetail(); });
document.getElementById('cardioTargetInput').addEventListener('input', function () {
  if (!cardioData[currentCardioType]) return;
  cardioTargets[currentCardioType] = parseFloat(this.value) || 1;
  renderRing(cardioDayTotal(keyFromDate(selectedDate), currentCardioType) || 0, cardioTargets[currentCardioType]); saveState();
});
document.getElementById('cardioSaveBtn').addEventListener('click', () => {
  if (!cardioData[currentCardioType]) return;
  hapticTap('success');
  const d = cardioData[currentCardioType], dateKey = keyFromDate(selectedDate), day = ensureDay(dateKey);
  if (!day.cardioSets) day.cardioSets = {};
  let total;
  if (logMode === 'ringkas') {
    total = recalcRingkas(); const a = parseFloat(rkA.value) || 0;
    day.cardioSets[currentCardioType] = d.mode === 'multiply' ? Array(Math.max(1, Math.round(a))).fill(parseFloat(rkB.value) || 0) : [total];
  } else {
    const inputs = Array.from(detailSetRows.querySelectorAll('input')).map((i) => parseFloat(i.value) || 0);
    total = inputs.reduce((a, b) => a + b, 0); day.cardioSets[currentCardioType] = inputs;
  }
  const arr = day.cardio[currentCardioType];
  if (arr.length === 1) arr[0] = total; else if (arr.length > 1) arr[arr.length - 1] = total; else arr.push(total);
  saveState(); refreshCardioDisplay(); renderHomeDashboard(); refreshCalendarDots(); scheduleChartsRender();
  showToast(`✓ Tersimpan: ${fmt(total)} ${d.unit}`);
});
document.getElementById('cardioClearBtn').addEventListener('click', () => {
  if (!cardioData[currentCardioType]) return;
  const day = ensureDay(keyFromDate(selectedDate)); day.cardio[currentCardioType] = []; if (day.cardioSets) day.cardioSets[currentCardioType] = [];
  saveState(); detailSetRows.innerHTML = ''; buildDetailRows(3); refreshCardioDisplay(); renderHomeDashboard(); refreshCalendarDots(); scheduleChartsRender();
});
document.getElementById('cardioSetChips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-action="delsess"]'); if (!b || !cardioData[currentCardioType]) return;
  ensureDay(keyFromDate(selectedDate)).cardio[currentCardioType].splice(parseInt(b.dataset.idx, 10), 1);
  saveState(); refreshCardioDisplay(); renderHomeDashboard(); refreshCalendarDots(); scheduleChartsRender();
});

/* =========================================================
   DATE, KALENDER, HEATMAP & DIAGONAL HATCH CHARTS
   ========================================================= */
function formatDateFull(dt) { return dt.getDate() + ' ' + MONTH_ID_SHORT[dt.getMonth()] + ' ' + dt.getFullYear(); }
function formatDateShort(dt) { return dt.getDate() + ' ' + MONTH_ID_SHORT[dt.getMonth()]; }

function updateDateDisplays() {
  const full = formatDateFull(selectedDate), short = formatDateShort(selectedDate), isT = isSameDate(selectedDate, today);
  document.getElementById('nothingBigDay').textContent = pad2(selectedDate.getDate());
  document.getElementById('selectedDateLabel').textContent = MONTH_ID_FULL[selectedDate.getMonth()].toUpperCase() + ' ' + selectedDate.getFullYear();
  document.getElementById('selectedDateSub').textContent = DOW_ID[selectedDate.getDay()].toUpperCase() + (isT ? ' · HARI INI' : '');
  document.getElementById('bioDateTag').textContent = short;
  document.getElementById('cardioLogDate').textContent = full + (isT ? ' (hari ini)' : '');
  document.getElementById('chipsDateTag').textContent = short;
  document.getElementById('jadwalDateLabel').textContent = full + (isT ? ' (hari ini)' : '');
  document.getElementById('latihanLogDate').textContent = full + (isT ? ' (hari ini)' : '');
  refreshCardioDisplay(); refreshBioInputs(); loadWorkoutSessionForCurrentDate();
}

function dailyLogHasData(key) {
  const rec = dailyLogs[key], sess = workoutSessions[key];
  const workoutHas = sess && sess.exercises && sess.exercises.some((e) => e.sets && e.sets.length > 0);
  const cardioHas = rec && rec.cardio && Object.values(rec.cardio).some((v) => (Array.isArray(v) ? v.length > 0 : v != null));
  const bioHas = rec && (rec.sleep != null || rec.height != null || rec.weight != null);
  const gpsHas = gpsSessions.some((g) => keyFromDate(new Date(g.startedAt)) === key);
  return !!(workoutHas || cardioHas || bioHas || gpsHas);
}

function renderCalendarGrid() {
  const grid = document.getElementById('calGrid');
  const firstOfMonth = new Date(viewYear, viewMonth, 1);
  const startW = firstOfMonth.getDay();
  const daysInM = new Date(viewYear, viewMonth + 1, 0).getDate();
  const daysPrev = new Date(viewYear, viewMonth, 0).getDate();
  let html = DOW_SHORT.map((d) => `<div class="cal-dow">${d}</div>`).join('');
  for (let i = startW - 1; i >= 0; i--) html += `<button class="cal-day muted" disabled>${daysPrev - i}</button>`;
  for (let d = 1; d <= daysInM; d++) {
    const dt = new Date(viewYear, viewMonth, d), key = keyFromDate(dt);
    html += `<button class="cal-day${dailyLogHasData(key) ? ' has-data' : ''}${isSameDate(dt, today) ? ' today' : ''}${isSameDate(dt, selectedDate) ? ' selected' : ''}" data-key="${key}">${d}</button>`;
  }
  const trailing = (7 - ((startW + daysInM) % 7)) % 7;
  for (let d = 1; d <= trailing; d++) html += `<button class="cal-day muted" disabled>${d}</button>`;
  grid.innerHTML = html;
  document.getElementById('calMonthLabel').textContent = MONTH_ID_FULL[viewMonth].toUpperCase() + ' ' + viewYear;
  grid.querySelectorAll('.cal-day:not([disabled])').forEach((btn) => btn.addEventListener('click', () => selectDateByKey(btn.dataset.key, false)));
}
function refreshCalendarDots() { renderCalendarGrid(); renderHeatmapAndBento(); renderMonthlyDonutCard(); renderHomeDashboard(); }
function selectDateByKey(key, isAuto) {
  hapticTap('light');
  const p = key.split('-').map(Number);
  selectedDate = new Date(p[0], p[1] - 1, p[2]); viewYear = p[0]; viewMonth = p[1] - 1;
  renderCalendarGrid(); updateDateDisplays(); saveState();
  if (!isAuto) {
    document.getElementById('dateModeToggle').querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    document.getElementById('dateModeToggle').querySelector('[data-mode="manual"]').classList.add('on');
  }
}
document.getElementById('calPrevBtn').addEventListener('click', () => { viewMonth--; if (viewMonth < 0) { viewMonth = 11; viewYear--; } renderCalendarGrid(); renderMonthlyDonutCard(); scheduleChartsRender(); });
document.getElementById('calNextBtn').addEventListener('click', () => { viewMonth++; if (viewMonth > 11) { viewMonth = 0; viewYear++; } renderCalendarGrid(); renderMonthlyDonutCard(); scheduleChartsRender(); });
document.getElementById('dateModeToggle').querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => {
    document.getElementById('dateModeToggle').querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    if (b.dataset.mode === 'auto') { today = new Date(); today.setHours(0, 0, 0, 0); viewYear = today.getFullYear(); viewMonth = today.getMonth(); selectDateByKey(keyFromDate(today), true); }
  });
});
document.getElementById('changeDateBtn').addEventListener('click', () => { setProgresSubView('calendar'); goToScreen('kalender'); });
document.getElementById('changeDateBtn2').addEventListener('click', () => { setProgresSubView('calendar'); goToScreen('kalender'); });
document.getElementById('changeDateBtn3').addEventListener('click', () => { setProgresSubView('calendar'); goToScreen('kalender'); });

function renderMonthlyDonutCard() {
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  let wsCnt = 0, cCnt = 0, gCnt = 0, totMin = 0, totKcal = 0, activeDays = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const dk = dateKeyYMD(viewYear, viewMonth, d); let has = false;
    const ws = workoutSessions[dk];
    if (ws && ws.exercises && ws.exercises.some((e) => e.sets.length > 0)) {
      const sets = ws.exercises.reduce((a, e) => a + e.sets.length, 0);
      wsCnt++; totMin += sets * 3.5; totKcal += sets * 18; has = true;
    }
    const skip = cardioDayTotal(dk, 'skipping') || 0, run = cardioDayTotal(dk, 'lari') || 0, tread = cardioDayTotal(dk, 'treadmill') || 0;
    if (skip > 0 || run > 0 || tread > 0) { cCnt++; totMin += tread + run * 6 + skip * 0.015; totKcal += Math.round(skip * 0.12 + run * 62 + tread * 9); has = true; }
    if (has) activeDays++;
  }
  gpsSessions.forEach((g) => { const gd = new Date(g.startedAt); if (gd.getFullYear() === viewYear && gd.getMonth() === viewMonth) gCnt++; });
  document.getElementById('msMonthDur').innerHTML = `${Math.floor(totMin / 60)}<span>h</span> ${pad2(Math.round(totMin % 60))}<span>m</span>`;
  document.getElementById('msMonthKcal').innerHTML = `${Math.round(totKcal).toLocaleString('id-ID')}<span>KCAL</span>`;
  document.getElementById('msMonthSessions').innerHTML = `${wsCnt + cCnt}<span>Kali</span>`;
  document.getElementById('donutPctVal').textContent = Math.round((activeDays / daysInMonth) * 100) + '%';

  const C = 2 * Math.PI * 46, sum = Math.max(1, wsCnt + cCnt + gCnt), span = C * Math.min(1, Math.max(0.08, activeDays / daysInMonth));
  const s1 = (wsCnt / sum) * span, s2 = (cCnt / sum) * span, s3 = (gCnt / sum) * span;
  const e1 = document.getElementById('donutSeg1'), e2 = document.getElementById('donutSeg2'), e3 = document.getElementById('donutSeg3');
  if (e1 && e2 && e3) {
    e1.setAttribute('stroke-dasharray', `${s1.toFixed(1)} ${(C - s1).toFixed(1)}`); e1.setAttribute('stroke-dashoffset', '0');
    e2.setAttribute('stroke-dasharray', `${s2.toFixed(1)} ${(C - s2).toFixed(1)}`); e2.setAttribute('stroke-dashoffset', (-s1).toFixed(1));
    e3.setAttribute('stroke-dasharray', `${s3.toFixed(1)} ${(C - s3).toFixed(1)}`); e3.setAttribute('stroke-dashoffset', (-(s1 + s2)).toFixed(1));
  }
}

function renderHeatmapAndBento() {
  const hm = document.getElementById('heatmapGrid'); if (!hm) return;
  const start = new Date(today); start.setDate(start.getDate() - 14 * 7 + 1);
  let colsHtml = ''; const cursor = new Date(start);
  for (let w = 0; w < 14; w++) {
    let cells = '';
    for (let d = 0; d < 7; d++) {
      const dk = keyFromDate(cursor); let score = 0;
      const ws = workoutSessions[dk]; if (ws && ws.exercises && ws.exercises.some((e) => e.sets.length > 0)) score += 2;
      const rec = dailyLogs[dk]; if (rec && rec.cardio && Object.values(rec.cardio).some((v) => Array.isArray(v) && v.length > 0)) score += 1;
      if (rec && rec.sleep != null) score += 1;
      cells += `<div class="hm-cell ${score >= 3 ? 'l3' : score === 2 ? 'l2' : score === 1 ? 'l1' : ''}" title="${dk}"></div>`;
      cursor.setDate(cursor.getDate() + 1);
    }
    colsHtml += `<div class="hm-col">${cells}</div>`;
  }
  hm.innerHTML = colsHtml;

  const st = computeStreakStats();
  document.getElementById('bentoStreak').textContent = `${st.curStreak} mgg`;
  document.getElementById('bentoBestStreak').textContent = `Terbaik: ${st.bestStreak} minggu`;
  const allKeys = new Set([...Object.keys(dailyLogs), ...Object.keys(workoutSessions)]);
  let checkIns = 0; allKeys.forEach((k) => { if (dailyLogHasData(k)) checkIns++; });
  document.getElementById('bentoTotalCheckins').textContent = checkIns;
  const sm = {}; Object.keys(dailyLogs).forEach((k) => { sm[k] = dailyLogs[k].sleep; });
  const avgS = avgOf(sm);
  document.getElementById('bentoAvgSleep').textContent = avgS != null ? fmt(avgS) : '—';
  const daysInM = new Date(viewYear, viewMonth + 1, 0).getDate(); let md = 0;
  for (let d = 1; d <= daysInM; d++) if (dailyLogHasData(dateKeyYMD(viewYear, viewMonth, d))) md++;
  const gp = Math.min(100, Math.round((md / 20) * 100));
  document.getElementById('bentoGoalPct').textContent = gp + '%';
  document.getElementById('bentoGoalBar').style.width = gp + '%';
}

/* ---- Smooth Diagonal-Hatch Spline & Hatch Bar Charts (Ref #1) ---- */
let chartRaf = null;
function scheduleChartsRender() {
  if (chartRaf) cancelAnimationFrame(chartRaf);
  chartRaf = requestAnimationFrame(() => { renderAllCharts(); });
}

function yearsListDynamic() { const b = today.getFullYear(); return [String(b - 3), String(b - 2), String(b - 1), String(b)]; }
function collectSeries(dataMap, mode) {
  const range = uiState.range;
  if (range === 'harian') {
    const dim = new Date(viewYear, viewMonth + 1, 0).getDate(), values = [], labels = [];
    for (let d = 1; d <= dim; d++) { const v = dataMap[dateKeyYMD(viewYear, viewMonth, d)]; values.push(v == null ? null : v); labels.push(String(d)); }
    return { values, labels };
  }
  if (range === 'bulanan') {
    const sums = new Array(12).fill(0), counts = new Array(12).fill(0);
    Object.keys(dataMap).forEach((k) => { const v = dataMap[k]; if (v == null) return; const p = k.split('-'); if (parseInt(p[0], 10) !== viewYear) return; const m = parseInt(p[1], 10) - 1; sums[m] += v; counts[m]++; });
    return { values: sums.map((s, i) => (counts[i] ? (mode === 'sum' ? s : s / counts[i]) : null)), labels: MONTH_ID_SHORT };
  }
  const years = yearsListDynamic(), sums = {}, counts = {}; years.forEach((y) => { sums[y] = 0; counts[y] = 0; });
  Object.keys(dataMap).forEach((k) => { const v = dataMap[k]; if (v == null) return; const y = k.split('-')[0]; if (sums[y] === undefined) return; sums[y] += v; counts[y]++; });
  return { values: years.map((y) => (counts[y] ? (mode === 'sum' ? sums[y] : sums[y] / counts[y]) : null)), labels: years };
}
function pointLabelFor(idx) { return uiState.range === 'harian' ? (idx + 1) + ' ' + MONTH_ID_SHORT[viewMonth] + ' ' + viewYear : uiState.range === 'bulanan' ? MONTH_ID_SHORT[idx] + ' ' + viewYear : yearsListDynamic()[idx]; }
function rangeSubtitle() { return uiState.range === 'harian' ? 'Harian · ' + MONTH_ID_FULL[viewMonth] + ' ' + viewYear : uiState.range === 'bulanan' ? 'Bulanan · ' + viewYear : 'Tren tahunan'; }
function formatXAxisLabelsHtml(labels, range) {
  if (!labels || !labels.length) return '';
  if (range === 'harian') {
    const len = labels.length;
    return [1, 5, 10, 15, 20, 25, len].filter((v, i, a) => v <= len && a.indexOf(v) === i).map((m) => `<span>${m}</span>`).join('');
  }
  return labels.map((l) => `<span>${l}</span>`).join('');
}
function renderAxisGrid(wrapId, dmin, dmax, unit) {
  const wrap = document.getElementById(wrapId); if (!wrap) return;
  let th = '', lh = '';
  for (let i = 0; i < 4; i++) {
    const frac = i / 3, val = dmin + frac * (dmax - dmin), topPct = (1 - frac) * 100;
    th += `<span class="axis-tick" style="top:${topPct}%;">${fmt(val)}${unit || ''}</span>`;
    lh += `<div class="grid-line" style="top:${topPct}%;"></div>`;
  }
  let te = wrap.querySelector('.axis-ticks'); if (!te) { te = document.createElement('div'); te.className = 'axis-ticks'; wrap.insertBefore(te, wrap.firstChild); } te.innerHTML = th;
  let le = wrap.querySelector('.grid-lines'); if (!le) { le = document.createElement('div'); le.className = 'grid-lines'; wrap.insertBefore(le, wrap.firstChild); } le.innerHTML = lh;
}
function clearAxisGrid(wrapId) { const w = document.getElementById(wrapId); if (!w) return; const t = w.querySelector('.axis-ticks'); if (t) t.innerHTML = ''; const l = w.querySelector('.grid-lines'); if (l) l.innerHTML = ''; }
function buildSmoothSplinePath(seg) {
  if (seg.length === 1) return '';
  let d = `M ${seg[0].x.toFixed(1)},${seg[0].y.toFixed(1)}`;
  for (let i = 0; i < seg.length - 1; i++) {
    const p0 = seg[i], p1 = seg[i + 1], cx = (p0.x + p1.x) / 2;
    d += ` C ${cx.toFixed(1)},${p0.y.toFixed(1)} ${cx.toFixed(1)},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
}

function renderLineChart(opts) {
  const svg = document.getElementById(opts.svgId), wrap = document.getElementById(opts.wrapId);
  const oldEmpty = wrap.querySelector('.chart-empty'); if (oldEmpty) oldEmpty.remove();
  svg.style.display = 'block';
  const real = opts.values.map((v, i) => ({ v, i })).filter((p) => p.v != null);
  const xLabels = document.getElementById(opts.xLabelsId), tapEl = opts.tapValueId ? document.getElementById(opts.tapValueId) : null;
  if (!real.length) {
    svg.innerHTML = ''; svg.style.display = 'none';
    const empty = document.createElement('div'); empty.className = 'chart-empty'; empty.textContent = opts.emptyText || 'Belum ada data';
    wrap.appendChild(empty); clearAxisGrid(opts.wrapId); xLabels.innerHTML = formatXAxisLabelsHtml(opts.labels, uiState.range);
    if (tapEl) tapEl.textContent = ''; return;
  }
  let min = opts.fixedDomain ? opts.fixedDomain.min : Math.min(...real.map((p) => p.v));
  let max = opts.fixedDomain ? opts.fixedDomain.max : Math.max(...real.map((p) => p.v));
  if (min === max) { min -= 1; max += 1; }
  const padV = (max - min) * 0.14, dmin = opts.fixedDomain ? min : min - padV, dmax = opts.fixedDomain ? max : max + padV;
  const w = 300, h = 100, pad = 8, n = opts.values.length, stepX = n > 1 ? (w - 2 * pad) / (n - 1) : 0;
  const pts = opts.values.map((v, i) => (v == null ? null : { x: pad + i * stepX, y: h - pad - ((v - dmin) / (dmax - dmin)) * (h - 2 * pad), v, i }));
  const segments = []; let cur = [];
  pts.forEach((p) => { if (p) cur.push(p); else { if (cur.length) segments.push(cur); cur = []; } }); if (cur.length) segments.push(cur);

  const col = opts.color || '#FF5516';
  const patId = opts.svgId + '_hatch';
  // Editorial Diagonal Hatch Area Fill (Ref #1)
  let svgHtml = `<defs>
    <pattern id="${patId}" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
      <line x1="0" y1="0" x2="0" y2="6" stroke="${col}" stroke-opacity="0.34" stroke-width="2"/>
    </pattern>
  </defs>`;
  segments.forEach((seg) => {
    const pathD = buildSmoothSplinePath(seg);
    if (pathD) {
      const areaD = `${pathD} L ${seg[seg.length - 1].x.toFixed(1)},${(h - pad).toFixed(1)} L ${seg[0].x.toFixed(1)},${(h - pad).toFixed(1)} Z`;
      svgHtml += `<path d="${areaD}" fill="url(#${patId})"/>`;
      svgHtml += `<path d="${pathD}" fill="none" stroke="${col}" stroke-width="2.6" stroke-linecap="round"/>`;
    }
  });
  svgHtml += pts.filter(Boolean).map((p) =>
    `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="#09090B" stroke="${col}" stroke-width="2"/>` +
    `<circle class="tap-hit" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="10" fill="transparent" data-v="${p.v}" data-i="${p.i}"/>`
  ).join('');
  svgHtml += `<circle id="${opts.svgId}_hl" r="6" fill="none" stroke="#ECEAE4" stroke-width="2" style="display:none; pointer-events:none;"/>`;
  if (opts.targetY != null) {
    const ty = h - pad - ((opts.targetY - dmin) / (dmax - dmin)) * (h - 2 * pad);
    svgHtml += `<line x1="${pad}" y1="${ty.toFixed(1)}" x2="${w - pad}" y2="${ty.toFixed(1)}" stroke="#9898A3" stroke-width="1.2" stroke-dasharray="4 3"/>`;
  }
  svg.innerHTML = svgHtml; renderAxisGrid(opts.wrapId, dmin, dmax, opts.unit); xLabels.innerHTML = formatXAxisLabelsHtml(opts.labels, uiState.range);

  if (tapEl) {
    tapEl.textContent = 'Ketuk titik untuk detail';
    const hl = document.getElementById(opts.svgId + '_hl');
    svg.querySelectorAll('.tap-hit').forEach((hit) => {
      hit.addEventListener('click', () => {
        const idx = parseInt(hit.dataset.i, 10), label = opts.pointLabel ? opts.pointLabel(idx) : opts.labels[idx], extra = opts.extraForPoint ? opts.extraForPoint(idx) : '';
        tapEl.innerHTML = `${label ? label + ': ' : ''}<b>${fmt(parseFloat(hit.dataset.v))} ${opts.unit || ''}</b>${extra ? ` <span style="color:var(--text-2);">(${extra})</span>` : ''}`;
        if (hl) { hl.setAttribute('cx', hit.getAttribute('cx')); hl.setAttribute('cy', hit.getAttribute('cy')); hl.style.display = 'block'; }
      });
    });
  }
}

let chartType = uiState.chartType || 'lari';
document.getElementById('chartTypeSwitch').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.type === chartType));
function renderCardioChart() {
  const type = chartType, unit = type === 'lari' ? 'km' : type === 'treadmill' ? 'menit' : 'reps';
  const dataMap = {}; Object.keys(dailyLogs).forEach((k) => { dataMap[k] = cardioDayTotal(k, type); });
  const series = collectSeries(dataMap, 'sum'), bars = document.getElementById('cardioBarChart'), real = series.values.filter((v) => v != null), tapEl = document.getElementById('cardioTapValue');
  if (!real.length) {
    bars.style.display = 'none';
    let empty = document.getElementById('cardioBarWrap').querySelector('.chart-empty');
    if (!empty) { empty = document.createElement('div'); empty.className = 'chart-empty'; document.getElementById('cardioBarWrap').appendChild(empty); }
    empty.textContent = 'Belum ada data ' + type; clearAxisGrid('cardioBarWrap'); tapEl.textContent = '';
  } else {
    bars.style.display = 'flex';
    const empty = document.getElementById('cardioBarWrap').querySelector('.chart-empty'); if (empty) empty.remove();
    const max = Math.max(...real); renderAxisGrid('cardioBarWrap', 0, max, ' ' + unit);
    // Diagonal-Hatch Ghost Backdrop + Rounded Orange Capsule Bars (Ref #1)
    bars.innerHTML = series.values.map((v, i) => {
      const h = v == null ? 0 : Math.max((v / max) * 100, 6);
      return `<div class="bar-col" data-v="${v == null ? 0 : v}" data-i="${i}"><div class="bar${v === max && v != null ? ' peak' : ''}" style="height:${h}%"></div></div>`;
    }).join('');
    tapEl.textContent = 'Ketuk bar untuk detail';
    bars.querySelectorAll('.bar-col').forEach((col) => {
      col.addEventListener('click', () => {
        bars.querySelectorAll('.bar-col.tapped').forEach((b) => b.classList.remove('tapped'));
        col.classList.add('tapped');
        tapEl.innerHTML = `${pointLabelFor(parseInt(col.dataset.i, 10))}: <b>${fmt(parseFloat(col.dataset.v))} ${unit}</b>`;
      });
    });
  }
  document.getElementById('cardioXLabels').innerHTML = formatXAxisLabelsHtml(series.labels, uiState.range);
  document.getElementById('cardioChartSub').textContent = `${unit} · ${type} · ${rangeSubtitle()}`;
}
makeExclusive(document.getElementById('chartTypeSwitch'), (type) => { chartType = type; uiState.chartType = type; saveState(); renderCardioChart(); });

function exerciseNamesList() { const n = new Set(Object.keys(exerciseHistory)); exercises.forEach((e) => { if (e.name) n.add(e.name); }); return Array.from(n); }
function deleteExerciseCompletely(name) {
  if (!name || !confirm(`Hapus exercise "${name}" dan seluruh riwayatnya secara permanen?`)) return;
  delete exerciseHistory[name]; delete exerciseTargets[name];
  exercises = exercises.filter((e) => e.name !== name);
  if (workoutSessions[currentSessionKey]) workoutSessions[currentSessionKey].exercises = exercises;
  Object.keys(workoutSessions).forEach((k) => { if (workoutSessions[k] && Array.isArray(workoutSessions[k].exercises)) workoutSessions[k].exercises = workoutSessions[k].exercises.filter((e) => e.name !== name); });
  if (uiState.selectedExercise === name) uiState.selectedExercise = null;
  saveState(); renderExercises(); renderSummary(); renderHomeDashboard(); renderExerciseChart(); showToast(`Exercise "${name}" dihapus`);
}
function renderExerciseSelectChips() {
  const names = exerciseNamesList();
  if (!uiState.selectedExercise || !names.includes(uiState.selectedExercise)) uiState.selectedExercise = names[0] || null;
  document.getElementById('exerciseSelectChips').innerHTML = !names.length
    ? '<span style="font-size:12px; color:var(--text-3);">Belum ada exercise.</span>'
    : names.map((n) => `<div class="chip-with-del${n === uiState.selectedExercise ? ' active' : ''}"><span class="chip-title" data-ex="${esc(n)}">${esc(n)}</span><button class="chip-del-btn" data-del-ex="${esc(n)}">×</button></div>`).join('');
}
function renderExerciseChart() {
  renderExerciseSelectChips();
  const wInput = document.getElementById('exerciseTargetWeight'), rInput = document.getElementById('exerciseTargetReps'), badge = document.getElementById('exerciseAchieveBadge'), name = uiState.selectedExercise;
  if (!name) {
    document.getElementById('latihanChartSub').textContent = 'belum ada exercise'; wInput.value = ''; rInput.value = ''; wInput.disabled = true; rInput.disabled = true; badge.style.display = 'none'; renderExerciseRincian(null);
    renderLineChart({ svgId: 'latihanChartSvg', wrapId: 'latihanChartWrap', xLabelsId: 'latihanXLabels', tapValueId: 'latihanTapValue', values: [], labels: collectSeries({}, 'avg').labels, color: '#FF5516', unit: 'kg' });
    return;
  }
  wInput.disabled = false; rInput.disabled = false; const t = exerciseTargets[name] || { weight: 0, reps: 0 }; wInput.value = t.weight || ''; rInput.value = t.reps || '';
  const rawMap = exerciseHistory[name] || {}, dataMap = {}; Object.keys(rawMap).forEach((k) => { dataMap[k] = dayMaxValue(rawMap[k]); });
  const series = collectSeries(dataMap, 'avg');
  document.getElementById('latihanChartSub').textContent = `${name} · max (kg) · ${rangeSubtitle()}`;
  renderLineChart({
    svgId: 'latihanChartSvg', wrapId: 'latihanChartWrap', xLabelsId: 'latihanXLabels', tapValueId: 'latihanTapValue',
    values: series.values, labels: series.labels, color: '#FF5516', unit: 'kg', pointLabel: pointLabelFor, targetY: t.weight || null,
    extraForPoint: (idx) => { if (uiState.range !== 'harian') return ''; const top = topSetOf(rawMap[dateKeyYMD(viewYear, viewMonth, idx + 1)]); return top.reps ? top.reps + ' reps' : ''; },
    emptyText: 'Belum ada data beban untuk ' + name
  });
  renderExerciseRincian(name);
  badge.style.display = checkExerciseTargetAchieved(name) ? 'block' : 'none';
}
function renderExerciseRincian(name) {
  const wrap = document.getElementById('exerciseRincianChips');
  document.getElementById('exerciseRincianDateTag').textContent = formatDateShort(selectedDate);
  if (!name) { wrap.innerHTML = ''; return; }
  const entry = exerciseHistory[name] && exerciseHistory[name][keyFromDate(selectedDate)];
  const arr = Array.isArray(entry) ? entry.map(normalizeSetEntry) : (entry != null ? [normalizeSetEntry(entry)] : []);
  wrap.innerHTML = arr.length ? arr.map((v, i) => `<div class="set-chip"><span class="sn">S${i + 1}</span>${fmt(v.beban)}kg${v.reps ? ' × ' + v.reps : ''}</div>`).join('') : '<span style="font-size:12px; color:var(--text-3);">Belum ada set tanggal ini.</span>';
}
function checkExerciseTargetAchieved(name) {
  const t = exerciseTargets[name]; if (!t || !t.weight) return false;
  const ex = exercises.find((e) => e.name === name); if (!ex) return false;
  return ex.sets.some((s) => (s.type === 'dropset' || s.type === 'pyramid') ? (s.subs || []).some((sub) => (sub.beban || 0) >= t.weight && (sub.reps || 0) >= (t.reps || 0)) : ((s.beban || 0) >= t.weight && (s.reps || 0) >= (t.reps || 0)));
}
document.getElementById('exerciseSelectChips').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del-ex]'); if (del) { e.stopPropagation(); deleteExerciseCompletely(del.dataset.delEx); return; }
  const chip = e.target.closest('[data-ex]'); if (!chip) return;
  uiState.selectedExercise = chip.dataset.ex; renderExerciseChart(); saveState();
});
document.getElementById('exerciseTargetWeight').addEventListener('input', function () { if (!uiState.selectedExercise) return; if (!exerciseTargets[uiState.selectedExercise]) exerciseTargets[uiState.selectedExercise] = { weight: 0, reps: 0 }; exerciseTargets[uiState.selectedExercise].weight = parseFloat(this.value) || 0; renderExerciseChart(); saveState(); });
document.getElementById('exerciseTargetReps').addEventListener('input', function () { if (!uiState.selectedExercise) return; if (!exerciseTargets[uiState.selectedExercise]) exerciseTargets[uiState.selectedExercise] = { weight: 0, reps: 0 }; exerciseTargets[uiState.selectedExercise].reps = parseFloat(this.value) || 0; renderExerciseChart(); saveState(); });
document.getElementById('exerciseHistoryDeleteBtn').addEventListener('click', () => { if (uiState.selectedExercise) deleteExerciseCompletely(uiState.selectedExercise); });

const bodyMetricConfig = {
  sleep: { title: 'Tidur', color: '#FF5516', unit: 'j', fixedDomain: { min: 0, max: 10 }, forwardFill: false, subSuffix: 'jam / malam' },
  weight: { title: 'Berat Badan', color: '#ECEAE4', unit: 'kg', fixedDomain: null, forwardFill: true, subSuffix: 'kg' },
  height: { title: 'Tinggi Badan', color: '#FF7944', unit: 'cm', fixedDomain: null, forwardFill: true, subSuffix: 'cm' }
};
let bodyMetric = uiState.bodyMetric || 'sleep';
function getLastKnownField(field, dt) {
  const key = keyFromDate(dt), keys = Object.keys(dailyLogs).filter((k) => dailyLogs[k][field] != null && k <= key).sort();
  return keys.length ? dailyLogs[keys[keys.length - 1]][field] : null;
}
function buildForwardFilledFieldMap(field) {
  const rawKeys = Object.keys(dailyLogs).filter((k) => dailyLogs[k][field] != null).sort(); if (!rawKeys.length) return {};
  const p = rawKeys[0].split('-').map(Number), cursor = new Date(p[0], p[1] - 1, p[2]), end = new Date(Math.max(today.getTime(), cursor.getTime()));
  const filled = {}; let lastVal = null, guard = 0;
  while (cursor <= end && guard < 3660) { const k = keyFromDate(cursor); if (dailyLogs[k] && dailyLogs[k][field] != null) lastVal = dailyLogs[k][field]; filled[k] = lastVal; cursor.setDate(cursor.getDate() + 1); guard++; }
  return filled;
}
function renderBodyChart() {
  const cfg = bodyMetricConfig[bodyMetric];
  const dataMap = cfg.forwardFill ? buildForwardFilledFieldMap(bodyMetric) : (() => { const m = {}; Object.keys(dailyLogs).forEach((k) => { m[k] = dailyLogs[k][bodyMetric]; }); return m; })();
  const series = collectSeries(dataMap, 'avg');
  document.getElementById('bodyChartTitle').textContent = cfg.title;
  document.getElementById('bodyChartSub').textContent = `${cfg.subSuffix} · ${rangeSubtitle()}`;
  renderLineChart({ svgId: 'bodyChartSvg', wrapId: 'bodyChartWrap', xLabelsId: 'bodyXLabels', tapValueId: 'bodyTapValue', values: series.values, labels: series.labels, color: cfg.color, unit: cfg.unit, pointLabel: pointLabelFor, fixedDomain: cfg.fixedDomain });
}
makeExclusive(document.getElementById('bodyMetricSwitch'), (m) => { bodyMetric = m; uiState.bodyMetric = m; renderBodyChart(); saveState(); });

function updateTrackerDateLabel() {
  const lbl = document.getElementById('trackerDateLabel'); if (!lbl) return;
  lbl.textContent = uiState.range === 'harian' ? MONTH_ID_FULL[viewMonth] + ' ' + viewYear : uiState.range === 'bulanan' ? 'Tahun ' + viewYear : 'Semua Tahun';
}
function renderAllCharts() { renderCardioChart(); renderExerciseChart(); renderBodyChart(); updateTrackerDateLabel(); }
document.getElementById('trackerPrevBtn').addEventListener('click', () => { if (uiState.range === 'harian') { viewMonth--; if (viewMonth < 0) { viewMonth = 11; viewYear--; } } else viewYear--; renderCalendarGrid(); renderMonthlyDonutCard(); renderAllCharts(); });
document.getElementById('trackerNextBtn').addEventListener('click', () => { if (uiState.range === 'harian') { viewMonth++; if (viewMonth > 11) { viewMonth = 0; viewYear++; } } else viewYear++; renderCalendarGrid(); renderMonthlyDonutCard(); renderAllCharts(); });
document.getElementById('trackerResetBtn').addEventListener('click', () => { viewMonth = today.getMonth(); viewYear = today.getFullYear(); renderCalendarGrid(); renderMonthlyDonutCard(); renderAllCharts(); });
document.getElementById('rangeToggle').querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => { document.getElementById('rangeToggle').querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); uiState.range = b.dataset.range; saveState(); renderAllCharts(); });
});

const qaSleep = document.getElementById('qaSleep'), qaHeight = document.getElementById('qaHeight'), qaWeight = document.getElementById('qaWeight');
function refreshBioInputs() {
  const rec = dailyLogs[keyFromDate(selectedDate)];
  qaSleep.value = (rec && rec.sleep != null) ? rec.sleep : '';
  const lh = getLastKnownField('height', selectedDate); qaHeight.value = lh != null ? lh : '';
  const lw = getLastKnownField('weight', selectedDate); qaWeight.value = lw != null ? lw : '';
}
let bioTimer;
function flashBioSaved() { const h = document.getElementById('bioSaveHint'); h.classList.add('show'); clearTimeout(bioTimer); bioTimer = setTimeout(() => h.classList.remove('show'), 1200); }
qaSleep.addEventListener('input', () => { const v = parseFloat(qaSleep.value); ensureDay(keyFromDate(selectedDate)).sleep = isNaN(v) ? null : v; saveState(); flashBioSaved(); scheduleChartsRender(); refreshCalendarDots(); });
qaHeight.addEventListener('input', () => { const v = parseFloat(qaHeight.value); ensureDay(keyFromDate(selectedDate)).height = isNaN(v) ? null : v; saveState(); flashBioSaved(); scheduleChartsRender(); refreshCalendarDots(); });
qaWeight.addEventListener('input', () => { const v = parseFloat(qaWeight.value); ensureDay(keyFromDate(selectedDate)).weight = isNaN(v) ? null : v; saveState(); flashBioSaved(); scheduleChartsRender(); refreshCalendarDots(); });
document.getElementById('sleepClearBtn').addEventListener('click', () => { ensureDay(keyFromDate(selectedDate)).sleep = null; qaSleep.value = ''; saveState(); scheduleChartsRender(); refreshCalendarDots(); });
document.getElementById('heightClearBtn').addEventListener('click', () => { ensureDay(keyFromDate(selectedDate)).height = null; qaHeight.value = ''; saveState(); scheduleChartsRender(); refreshCalendarDots(); });
document.getElementById('weightClearBtn').addEventListener('click', () => { ensureDay(keyFromDate(selectedDate)).weight = null; qaWeight.value = ''; saveState(); scheduleChartsRender(); refreshCalendarDots(); });

/* =========================================================
   JADWAL
   ========================================================= */
function currentDowName() { return DOW_ID[today.getDay()]; }
function categorizePlan(text) {
  const t = (text || '').toLowerCase().trim();
  if (!t || /rest|libur|off/.test(t)) return { key: 'muted', icon: '<i class="ph-fill ph-moon"></i>' };
  if (/cardio|lari|skip|treadmill|jog|run/.test(t)) return { key: 'bone', icon: '<i class="ph-fill ph-sneaker-move"></i>' };
  return { key: 'orange', icon: '<i class="ph-fill ph-barbell"></i>' };
}
function renderWeekPlan() {
  const list = document.getElementById('weekPlanList');
  list.innerHTML = weekPlan.map((w, i) => {
    const cat = categorizePlan(w.plan), isT = w.day === currentDowName();
    return `<div class="week-plan-row${isT ? ' today' : ''}">
      <div class="wp-icon ${cat.key}">${cat.icon}</div>
      <div class="wp-info"><div class="wp-day-line"><span class="wp-day">${w.day}</span>${isT ? '<span class="wp-today-badge">HARI INI</span>' : ''}</div>
      ${w.editing ? `<input class="wp-plan-input" data-idx="${i}" value="${esc(w.plan)}">` : `<div class="wp-plan-display">${esc(w.plan) || 'Belum diisi'}</div>`}</div>
      <button class="wp-edit-btn" data-action="edit" data-idx="${i}">${w.editing ? '<i class="ph-bold ph-check"></i>' : '<i class="ph-bold ph-pencil-simple"></i>'}</button>
    </div>`;
  }).join('');
  const active = list.querySelector('.wp-plan-input'); if (active) { active.focus(); }
}
document.getElementById('weekPlanList').addEventListener('click', (e) => { const b = e.target.closest('[data-action="edit"]'); if (!b) return; const i = parseInt(b.dataset.idx, 10); weekPlan[i].editing = !weekPlan[i].editing; renderWeekPlan(); });
document.getElementById('weekPlanList').addEventListener('keydown', (e) => { if (e.target.matches('.wp-plan-input') && e.key === 'Enter') e.target.blur(); });
document.getElementById('weekPlanList').addEventListener('focusout', (e) => { if (e.target.matches('.wp-plan-input')) { weekPlan[parseInt(e.target.dataset.idx, 10)].plan = e.target.value; weekPlan[parseInt(e.target.dataset.idx, 10)].editing = false; renderWeekPlan(); renderHomeDashboard(); saveState(); } });

function toMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
function toTime(mins) { mins = ((mins % 1440) + 1440) % 1440; return pad2(Math.floor(mins / 60)) + ':' + pad2(mins % 60); }
function renderSchedule() {
  schedule.sort((a, b) => toMin(a.start) - toMin(b.start));
  if (!schedule.length) {
    document.getElementById('schedList').innerHTML = '<div class="card card-tight" style="color:var(--text-3); font-size:12px; text-align:center;">Belum ada agenda hari ini. Tambahkan jadwal di samping/bawah.</div>';
    return;
  }
  document.getElementById('schedList').innerHTML = schedule.map((s, i) =>
    `<div class="sched-tl-item ${esc(s.cat)}${s.done ? ' done' : ''}" data-idx="${i}">
      <div class="sched-tl-time">${esc(s.start)}<div style="font-size:9.5px; color:var(--text-3); font-weight:500;">${esc(s.end)}</div></div>
      <div class="sched-tl-rail"><div class="sched-tl-dot"></div><div class="sched-tl-line"></div></div>
      <div class="sched-tl-card">
        <button class="sched-check${s.done ? ' done' : ''}" data-action="toggle">${s.done ? '✓' : ''}</button>
        <div class="sched-body" style="flex:1; min-width:0;">
          <div class="sched-title${s.done ? ' done' : ''}" style="font-weight:600;">${esc(s.title)}</div>
          <div style="font-size:10.5px; color:var(--text-3); font-family:var(--font-mono);">${esc(s.start)} – ${esc(s.end)}</div>
        </div>
        <span class="sched-cat ${esc(s.cat)}">${esc(s.cat)}</span>
        <button class="sched-rm" data-action="remove">×</button>
      </div>
    </div>`
  ).join('');
  syncScheduledAlarms(schedule, cardioSettings.reminder);
}
document.getElementById('schedList').addEventListener('click', (e) => {
  const it = e.target.closest('.sched-tl-item, .sched-item'); if (!it) return; const i = parseInt(it.dataset.idx, 10);
  if (e.target.closest('[data-action="toggle"]')) { hapticTap('light'); schedule[i].done = !schedule[i].done; renderSchedule(); renderHomeDashboard(); saveState(); }
  if (e.target.closest('[data-action="remove"]')) { schedule.splice(i, 1); renderSchedule(); renderHomeDashboard(); saveState(); }
});
let schCat = 'Latihan';
makeExclusive(document.getElementById('schCatRow'), (c) => { schCat = c; });
document.getElementById('schAddBtn').addEventListener('click', () => {
  hapticTap('medium');
  schedule.push({ start: document.getElementById('schStart').value || '08:00', end: document.getElementById('schEnd').value || '09:00', title: document.getElementById('schTitle').value.trim() || 'Kegiatan baru', cat: schCat, done: false });
  document.getElementById('schTitle').value = ''; renderSchedule(); renderHomeDashboard(); saveState();
});
function computeFreeSlots() {
  const sorted = [...schedule].sort((a, b) => toMin(a.start) - toMin(b.start)); let cursor = toMin('05:00'); const free = [];
  sorted.forEach((s) => { const st = toMin(s.start), en = toMin(s.end); if (st - cursor >= 60) free.push({ start: toTime(cursor), end: toTime(st) }); cursor = Math.max(cursor, en); });
  if (toMin('23:30') - cursor >= 60) free.push({ start: toTime(cursor), end: '23:30' });
  return free;
}
function generateWorkoutRecommendation() {
  const free = computeFreeSlots();
  if (!free.length) return { text: 'Jadwal padat hari ini, selipkan sesi 20–30 menit di celah longgar.', slot: null };
  const best = free.map((f) => { const s = toMin(f.start); return { slot: f, score: (s >= 16 * 60 && s <= 19 * 60 ? 50 : s >= 6 * 60 && s < 9 * 60 ? 35 : 15) + Math.min(120, toMin(f.end) - s) }; }).sort((a, b) => b.score - a.score)[0];
  return { text: `Waktu paling pas buat latihan hari ini jam **${best.slot.start}–${best.slot.end}**.`, slot: best.slot };
}
document.getElementById('askAiScheduleBtn').addEventListener('click', () => {
  const rec = generateWorkoutRecommendation(), free = computeFreeSlots();
  document.getElementById('freeSlotResult').innerHTML = free.length ? free.map((f) => `<span class="freeslot-chip">${f.start}–${f.end}</span>`).join(' ') : '<span class="freeslot-chip">Penuh</span>';
  goToScreen('chat'); pushChatBubble('user', 'Jam berapa waktu terbaik buat latihan hari ini?');
  setTimeout(() => {
    let rep = rec.text;
    if (rec.slot) { schedule.push({ start: rec.slot.start, end: rec.slot.end, title: 'Latihan (Coach)', cat: 'Latihan', done: false }); renderSchedule(); saveState(); rep += ' Sudah ditambahkan ke Jadwal.'; }
    pushChatBubble('ai', rep);
  }, 400);
});

let notifiedMap = {};
setInterval(() => {
  if (!cardioSettings.reminder) return;
  const now = new Date(), dk = keyFromDate(now), curHM = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
  schedule.forEach((s, idx) => {
    const k = dk + '_' + idx + '_' + s.start;
    if (!s.done && !notifiedMap[k] && s.start === curHM) {
      notifiedMap[k] = true;
      sendNativeNotification('Velox: ' + s.title, `Jadwal ${s.title} (${s.start}–${s.end}) dimulai.`);
      showToast('Pengingat: ' + s.title);
    }
  });
}, 20000);

function fullStateObject() {
  return {
    workoutSessions, exSeq, weekPlan: weekPlan.map((w) => ({ day: w.day, plan: w.plan })),
    schedule, selectedDateKey: keyFromDate(selectedDate), dailyLogs, exerciseHistory, exerciseTargets,
    cardioTargets, cardioSettings, appSettings, chatHistory, uiState, aiSettings, gpsSessions, stravaSettings,
    updatedAt: lastUpdatedAt
  };
}
document.getElementById('exportDataBtn').addEventListener('click', async () => {
  const obj = { ...fullStateObject(), aiSettings: { ...aiSettings, apiKey: '' }, stravaSettings: { ...stravaSettings, clientSecret: '', accessToken: '', refreshToken: '' } };
  await exportTextFileNative('velox-backup-' + keyFromDate(today) + '.json', JSON.stringify(obj, null, 2));
  showToast('✓ File backup siap');
});
document.getElementById('importDataBtn').addEventListener('click', () => document.getElementById('importFileInput').click());
document.getElementById('importFileInput').addEventListener('change', (e) => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try { const d = JSON.parse(r.result); if (!d || typeof d !== 'object') throw 1; if (!confirm('Timpa data sekarang dengan file backup?')) return; localStorage.setItem(STORAGE_KEY, JSON.stringify(d)); location.reload(); }
    catch (_) { alert('File JSON tidak valid.'); e.target.value = ''; }
  };
  r.readAsText(f);
});
document.getElementById('resetTrackerBtn').addEventListener('click', () => {
  if (confirm('Hapus SEMUA data tracker?')) { dailyLogs = {}; exerciseHistory = {}; gpsSessions = []; saveState(); renderGpsSessions(); refreshCardioDisplay(); refreshBioInputs(); refreshCalendarDots(); scheduleChartsRender(); }
});

/* =========================================================
   COACH AI CHAT + VISION + PARSER
   ========================================================= */
const chatArea = document.getElementById('chatArea'), chatInput = document.getElementById('chatInput');
function chatDateLabel(d) { const dd = new Date(d); if (isSameDate(dd, today)) return 'Hari ini'; const y = new Date(today); y.setDate(y.getDate() - 1); return isSameDate(dd, y) ? 'Kemarin' : DOW_ID[dd.getDay()] + ', ' + formatDateFull(dd); }
function chatTimeLabel(ts) { const d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
function showTypingIndicator() { hideTypingIndicator(); const ind = document.createElement('div'); ind.id = 'typingIndicator'; ind.className = 'bubble-row ai'; ind.innerHTML = '<div class="typing-bubble"><div class="typing-dot"></div><div class="typing-dot"></div><div class="typing-dot"></div></div>'; chatArea.appendChild(ind); chatArea.scrollTop = chatArea.scrollHeight; }
function hideTypingIndicator() { const i = document.getElementById('typingIndicator'); if (i) i.remove(); }

function renderChatHistory() {
  if (!chatHistory.length) { chatArea.innerHTML = '<div style="text-align:center; padding:48px 20px; color:var(--text-3);"><div class="dot-font" style="font-size:14px; color:var(--orange); margin-bottom:8px;">VELOX COACH READY</div><div style="font-size:14px; line-height:1.5;">Pilih saran di bawah atau ketik langsung.</div></div>'; return; }
  let html = '', lastDateKey = null;
  chatHistory.forEach((m, idx) => {
    const ts = m.time || Date.now(), dKey = keyFromDate(new Date(ts));
    if (dKey !== lastDateKey) { html += `<div class="chat-date-sep">${chatDateLabel(ts)}</div>`; lastDateKey = dKey; }
    if (m.role === 'ai') {
      html += `<div class="bubble-row ai" data-idx="${idx}"><div class="bubble ai"><div class="bubble-ai-head"><div class="bubble-ai-badge"><i class="ph-fill ph-sparkle"></i> VELOX COACH</div>
        <div class="bubble-actions"><button class="msg-action-btn" data-action="copy" data-idx="${idx}"><i class="ph-bold ph-copy"></i></button><button class="msg-action-btn" data-action="delete" data-idx="${idx}"><i class="ph-bold ph-trash"></i></button></div></div>
        <div class="bubble-text">${renderMarkdown(m.text)}</div></div><div class="bubble-time">${chatTimeLabel(ts)}</div></div>`;
    } else {
      html += `<div class="bubble-row user" data-idx="${idx}"><div class="bubble user">${m.photo ? `<div class="bubble-photo-wrap"><img src="${m.photo}" class="bubble-photo" alt="Foto"></div>` : ''}${m.text ? `<div class="bubble-text">${esc(m.text)}</div>` : ''}
        <div style="display:flex; justify-content:flex-end; margin-top:4px;"><div class="bubble-actions">${m.text ? `<button class="msg-action-btn" data-action="edit" data-idx="${idx}"><i class="ph-bold ph-pencil-simple"></i></button>` : ''}<button class="msg-action-btn" data-action="delete" data-idx="${idx}"><i class="ph-bold ph-trash"></i></button></div></div></div>
        <div class="bubble-time">${chatTimeLabel(ts)}</div></div>`;
    }
  });
  chatArea.innerHTML = html; chatArea.scrollTop = chatArea.scrollHeight;
}
function pushChatBubble(role, text, photo) { chatHistory.push({ role, text, photo: photo || null, time: Date.now() }); saveState(); renderChatHistory(); }

chatArea.addEventListener('click', (e) => {
  const btn = e.target.closest('.msg-action-btn'); if (!btn) return;
  const idx = parseInt(btn.dataset.idx, 10); if (isNaN(idx) || !chatHistory[idx]) return;
  if (btn.dataset.action === 'delete') { chatHistory.splice(idx, 1); saveState(); renderChatHistory(); }
  else if (btn.dataset.action === 'copy') { const t = document.createElement('div'); t.innerHTML = chatHistory[idx].text; navigator.clipboard && navigator.clipboard.writeText(t.textContent || ''); showToast('✓ Disalin'); }
  else if (btn.dataset.action === 'edit') {
    const m = chatHistory[idx], box = chatArea.querySelector(`.bubble-row[data-idx="${idx}"] .bubble.user`); if (!box) return;
    box.innerHTML = `<div class="bubble-edit-box"><textarea class="bubble-edit-input" rows="2">${esc(m.text)}</textarea><div class="bubble-edit-btns"><button class="btn-edit-cancel">Batal</button><button class="btn-edit-save">Kirim Ulang</button></div></div>`;
    const ta = box.querySelector('textarea'); ta.focus();
    box.querySelector('.btn-edit-cancel').addEventListener('click', renderChatHistory);
    box.querySelector('.btn-edit-save').addEventListener('click', async () => {
      const nt = ta.value.trim(); if (!nt) return;
      chatHistory[idx].text = nt; chatHistory[idx].time = Date.now();
      if (chatHistory[idx + 1] && chatHistory[idx + 1].role === 'ai') chatHistory.splice(idx + 1, 1);
      saveState(); renderChatHistory(); await processAiTurn(nt, null);
    });
  }
});
document.getElementById('clearChatBtn').addEventListener('click', () => { if (confirm('Hapus riwayat chat?')) { chatHistory = [{ role: 'ai', text: 'Riwayat chat dibersihkan.', time: Date.now() }]; saveState(); renderChatHistory(); } });
document.querySelectorAll('.chat-sug-chip').forEach((b) => b.addEventListener('click', () => { chatInput.value = b.dataset.prompt; autoResizeChatInput(); chatInput.focus(); }));
function avgOf(m) { const v = Object.values(m).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }
function parseNum(s) { return parseFloat(String(s).replace(',', '.')); }

function executeAppAction(act) {
  if (!act || typeof act !== 'object') return null;
  const dateKey = keyFromDate(selectedDate), type = (act.type || act.action || '').toLowerCase();
  if (type === 'exercise' || type === 'set' || type === 'add_exercise_set') {
    const name = (act.name || act.exercise || 'Latihan').trim();
    if (/(?:skip|tali|lari|jog|treadmill|treadmil)/i.test(name)) return executeAppAction({ type: 'cardio', cardioType: name, sets: act.sets, reps: act.reps, amount: act.reps && act.sets ? act.reps * act.sets : (act.reps || act.amount), detail: act.detail });
    const w = parseNum(act.weight != null ? act.weight : act.beban) || 0, r = parseInt(act.reps || 0, 10), isD = !!(act.isDropset || act.dropset);
    if (!workoutSessions[dateKey]) workoutSessions[dateKey] = { title: planTextForDate(selectedDate) || 'Sesi Latihan', exercises: [] };
    currentSessionKey = dateKey; exercises = workoutSessions[dateKey].exercises;
    let ex = exercises.find((e) => e.name.toLowerCase() === name.toLowerCase());
    if (!ex) { exSeq++; ex = { id: 'ex' + exSeq, name, sub: '', sets: [] }; exercises.push(ex); }
    if (isD) ex.sets.push({ type: 'dropset', subs: [{ reps: r || 10, beban: w, rpe: 0 }, { reps: r || 10, beban: Math.round(w * 0.8 * 2) / 2, rpe: 0 }, { reps: r || 10, beban: Math.round(w * 0.6 * 2) / 2, rpe: 0 }] });
    else for (let k = 0; k < Math.min(Math.max(parseInt(act.sets || 1, 10), 1), 10); k++) ex.sets.push({ type: 'regular', reps: r || 10, beban: w, rpe: 0 });
    renderExercises(); renderSummary(); updateExerciseHistoryFor(ex); uiState.selectedExercise = ex.name; refreshCalendarDots(); scheduleChartsRender(); saveState();
    return { text: `${name}${isD ? ' (Dropset)' : ''} ${w ? w + 'kg' : ''} ${r ? '× ' + r : ''}`, tab: 'latihan', tabName: 'Tab Latihan' };
  }
  if (type === 'dropset') return executeAppAction({ ...act, type: 'exercise', isDropset: true });
  if (type === 'schedule' || type === 'jadwal') {
    let start = String(act.start || '08:00').replace('.', ':'), end = String(act.end || '').replace('.', ':');
    if (!start.includes(':')) start = start.padStart(2, '0') + ':00'; if (start.length === 4) start = '0' + start;
    if (!end) end = toTime(toMin(start) + 60); else { if (!end.includes(':')) end = end.padStart(2, '0') + ':00'; if (end.length === 4) end = '0' + end; }
    const title = (act.title || 'Latihan').trim();
    schedule.push({ start, end, title, cat: /(?:latihan|gym|lari|cardio)/i.test(title) ? 'Latihan' : 'Kerja', done: false });
    renderSchedule(); renderHomeDashboard(); saveState();
    return { text: `Jadwal ${title} (${start}–${end})`, tab: 'jadwal', tabName: 'Jadwal' };
  }
  if (type === 'cardio') {
    const cRaw = (act.cardioType || 'lari').toLowerCase();
    const target = /(?:skip|tali)/.test(cRaw) ? 'skipping' : /tread/.test(cRaw) ? 'treadmill' : 'lari';
    const day = ensureDay(dateKey); if (!day.cardioSets) day.cardioSets = {};
    let total = 0, desc = '';
    if (target === 'skipping') {
      const sets = parseInt(act.sets || 0, 10), reps = parseNum(act.reps || 0), amt = parseNum(act.amount || 0);
      const det = Array.isArray(act.detail) ? act.detail : (sets > 0 && reps > 0 ? Array(sets).fill(reps) : [reps || amt || 0]);
      total = det.reduce((a, b) => a + b, 0); day.cardioSets.skipping = det; desc = `${fmt(total)} reps skipping`;
    } else if (target === 'lari') {
      total = parseNum(act.distance || act.amount || 0); desc = `${fmt(total)} km lari`;
    } else {
      total = parseNum(act.duration || act.amount || 0); desc = `${fmt(total)} menit treadmill`;
    }
    const arr = day.cardio[target]; if (arr.length) arr[arr.length - 1] = total; else arr.push(total);
    refreshCardioDisplay(); refreshCalendarDots(); scheduleChartsRender(); saveState();
    return { text: desc, tab: 'cardio', tabName: 'Tab Lari' };
  }
  if (type === 'body' || type === 'sleep' || type === 'weight' || type === 'height') {
    const m = (act.metric || type).toLowerCase(), v = parseNum(act.value || act.amount) || 0;
    if (m.includes('sleep') || m.includes('tidur')) ensureDay(dateKey).sleep = v;
    else if (m.includes('weight') || m.includes('berat')) ensureDay(dateKey).weight = v;
    else if (m.includes('height') || m.includes('tinggi')) ensureDay(dateKey).height = v;
    saveState(); refreshBioInputs(); refreshCalendarDots(); scheduleChartsRender();
    return { text: `${m} ${fmt(v)}`, tab: 'kalender', tabName: 'Tab Progres' };
  }
  if (type === 'program' || type === 'weekplan' || type === 'training_plan') {
    if (Array.isArray(act.weekPlan) && act.weekPlan.length) {
      act.weekPlan.forEach((wp) => {
        if (!wp || !wp.day || !wp.plan) return;
        const found = weekPlan.find((x) => x.day.toLowerCase() === String(wp.day).toLowerCase());
        if (found) found.plan = String(wp.plan);
      });
      renderWeekPlan();
    }
    if (act.weeklyKmTarget && Number(act.weeklyKmTarget) > 0) {
      appSettings.weeklyKmTarget = Number(act.weeklyKmTarget);
    }
    if (Array.isArray(act.scheduleItems)) {
      act.scheduleItems.forEach((si) => {
        if (si && si.start && si.title) {
          schedule.push({ start: si.start, end: si.end || toTime(toMin(si.start) + 60), title: si.title, cat: 'Latihan', done: false });
        }
      });
      renderSchedule();
    }
    renderHomeDashboard(); saveState();
    return { text: `Program "${act.title || 'Latihan Mingguan'}" diterapkan ke Rencana Mingguan`, tab: 'kalender', tabName: 'Jadwal & Program' };
  }
  return null;
}

function buildActionResultCard(logs) {
  if (!logs.length) return '';
  const tabs = []; logs.forEach((l) => { if (!tabs.find((t) => t.tab === l.tab)) tabs.push(l); });
  return `<div class="acr-box"><div class="acr-title">✓ Tercatat ke Velox:</div>${logs.map((l) => `<div class="acr-item">• ${esc(l.text)}</div>`).join('')}
    <div class="acr-btns">${tabs.map((t) => `<button class="acr-tab-btn" onclick="goToScreen('${t.tab}')">Buka ${t.tabName} →</button>`).join('')}</div></div>`;
}

function tryParseCommand(raw) {
  const t = raw.toLowerCase().trim();
  // Never hijack questions, YouTube URLs, analyses, table requests, or training program prompts!
  if (/https?:\/\/|youtube\.com|youtu\.be|\b(program|bikinin|buatin|buatkan|rencana|target|sub\s*\d|10k|21k|5k|marathon|analisis|evaluasi|konsul|tips|cara|kenapa|apa|bagaimana|gimana|berapa|apakah|kapan|tabel|bandingkan|jelaskan)\b|\?/.test(t)) {
    if (!/^(catat|masukin|log)\s+/i.test(t)) return null;
  }
  if (/\b(skipping|skiping|lari|jog|run|treadmill|treadmil)\b/i.test(t)) {
    const cType = /\b(skipping|skiping)\b/i.test(t) ? 'skipping' : /\b(treadmill|treadmil)\b/i.test(t) ? 'treadmill' : 'lari';
    const comma = t.match(/(\d+(?:[.,]\d+)?(?:\s*,\s*\d+(?:[.,]\d+)?)+)/);
    if (comma) { const nums = comma[1].split(',').map((s) => parseNum(s.trim()) || 0).filter((n) => n > 0); const log = executeAppAction({ type: 'cardio', cardioType: cType, detail: nums }); if (log) return 'Sip! ' + log.text + ' dicatat.' + buildActionResultCard([log]); }
    const sM = t.match(/(\d+)\s*set/i), rM = t.match(/(\d+)\s*reps?/i), xM = t.match(/(\d+)\s*[x×]\s*(\d+)/i), num = t.match(/(\d+(?:[.,]\d+)?)/);
    let sets = sM ? parseInt(sM[1], 10) : 0, reps = rM ? parseNum(rM[1]) : 0;
    if (!sets && !reps && xM) { sets = parseInt(xM[1], 10); reps = parseInt(xM[2], 10); }
    const log = executeAppAction({ type: 'cardio', cardioType: cType, sets, reps, amount: num ? parseNum(num[1]) : 0, distance: num ? parseNum(num[1]) : 0, duration: num ? parseNum(num[1]) : 0 });
    if (log) return 'Sip! ' + log.text + ' dicatat.' + buildActionResultCard([log]);
  }
  if (/\btidur\b/.test(t)) { const m = t.match(/(\d+(?:[.,]\d+)?)/); if (m) { const log = executeAppAction({ type: 'body', metric: 'sleep', value: parseNum(m[1]) }); if (log) return 'Oke! ' + log.text + buildActionResultCard([log]); } }
  if (/\bberat\b|\bbb\b/.test(t)) { const m = t.match(/(\d+(?:[.,]\d+)?)/); if (m) { const log = executeAppAction({ type: 'body', metric: 'weight', value: parseNum(m[1]) }); if (log) return 'Oke! ' + log.text + buildActionResultCard([log]); } }
  if (/\b(jadwal|jadwalkan|agenda|ingetin|reminder)\b/.test(t) && /\d{1,2}/.test(t)) {
    const tm = t.match(/(\d{1,2}(?:[:.]\d{2})?)\s*(?:sampai|-|hingga)?\s*(\d{1,2}(?:[:.]\d{2})?)?/);
    if (tm) { const title = t.replace(/.*?(?:jadwal|jadwalkan|agenda|ingetin|reminder)/i, '').replace(/(?:jam|\d{1,2}[:.]\d{2}|sampai|-|hingga)/gi, '').trim() || 'Latihan'; const log = executeAppAction({ type: 'schedule', start: tm[1], end: tm[2] || '', title: title.charAt(0).toUpperCase() + title.slice(1) }); if (log) return 'Siap! ' + log.text + buildActionResultCard([log]); }
  }
  if (/\bdropset\b/.test(t)) {
    const kg = t.match(/(\d+(?:[.,]\d+)?)\s*kg/), reps = t.match(/(\d+)\s*reps?/);
    const name = t.replace(/.*?\bdropset\b/i, '').replace(/\d+(?:[.,]\d+)?\s*(?:kg|reps?)/gi, '').trim() || 'Dropset';
    const log = executeAppAction({ type: 'dropset', name: name.charAt(0).toUpperCase() + name.slice(1), weight: kg ? parseNum(kg[1]) : 0, reps: reps ? parseInt(reps[1], 10) : 10 });
    if (log) return 'Mantap! ' + log.text + buildActionResultCard([log]);
  }
  const kg = t.match(/(\d+(?:[.,]\d+)?)\s*kg/), reps = t.match(/(\d+)\s*reps?/), sets = t.match(/(\d+)\s*set/);
  if (kg || reps || sets) {
    let name = t.replace(/(?:catat|tambah|latihan)/gi, '').replace(/\d+(?:[.,]\d+)?\s*(?:kg|reps?|set)/gi, '').trim();
    if (name.length >= 2) { const log = executeAppAction({ type: 'exercise', name: name.charAt(0).toUpperCase() + name.slice(1), weight: kg ? parseNum(kg[1]) : 0, reps: reps ? parseInt(reps[1], 10) : 10, sets: sets ? parseInt(sets[1], 10) : 1 }); if (log) return 'Tercatat! ' + log.text + buildActionResultCard([log]); }
  }
  return null;
}

function generateCoachReply(raw) {
  const t = raw.toLowerCase();
  const st = computeStreakStats();
  if (/waktu terbaik|kapan.*latihan|jadwal/.test(t)) return generateWorkoutRecommendation().text;
  if (/tidur/.test(t)) {
    const sm = {}; Object.keys(dailyLogs).forEach((k) => { if (dailyLogs[k].sleep != null) sm[k] = dailyLogs[k].sleep; });
    const a = avgOf(sm);
    return a ? `Rata-rata tidur kamu **${fmt(a)} jam/malam**. Target pemulihan optimal pelari/atlet: 7–8.5 jam.` : 'Belum ada data tidur. Ketik `"Tidur aku semalam 7.5 jam"` untuk mulai mencatat.';
  }
  if (/lari|mileage|pace|streak|progres|evaluasi|minggu|km/.test(t)) {
    const latestRun = gpsSessions.find((g) => g.distanceKm > 0 && (!g.sport || g.sport === 'Run'));
    const paceStr = latestRun ? `${formatPaceMinKm(latestRun.distanceKm, latestRun.durationSec)}/km` : '--';
    return `**Ringkasan Performa Saat Ini (Mode Offline)**\n- **Streak:** ${st.curStreak} minggu (${st.weekActiveDays}/${st.weeklyTarget} sesi minggu ini)\n- **Mileage Minggu Ini:** ${st.weekKm.toFixed(2)} km dari target ${appSettings.weeklyKmTarget || 15} km\n- **Lari Terakhir:** ${latestRun ? `${latestRun.distanceKm.toFixed(2)} km @ ${paceStr}` : 'Belum ada sesi GPS/Strava'}\n\nAktifkan toggle **Online** di kanan atas jika ingin evaluasi program & tabel latihan dari AI Coach.`;
  }
  return 'Kamu sedang di **Mode Offline**. Ketik perintah cepat seperti `"Catat lari 5km"`, `"Bench Press 60kg 10 reps 3 set"`, `"Tidur 7.5 jam"`, atau aktifkan mode **Online** di kanan atas untuk konsultasi AI lengkap & analisis foto.';
}

function buildAthleteContextForAI() {
  const st = computeStreakStats();
  const { byDayKm } = buildGpsRunStatsByDay();
  const y = today.getFullYear(), m = today.getMonth();
  let monthKm = 0, yearKm = 0;
  for (let mo = 0; mo < 12; mo++) {
    const dim = new Date(y, mo + 1, 0).getDate();
    for (let d = 1; d <= dim; d++) {
      const km = getRunKmForDateKey(dateKeyYMD(y, mo, d), byDayKm);
      yearKm += km;
      if (mo === m) monthKm += km;
    }
  }

  const recentRuns = gpsSessions.slice(0, 12).map((g) => {
    const dt = new Date(g.startedAt || Date.now());
    const dStr = `${dt.getDate()}/${dt.getMonth() + 1}/${dt.getFullYear()}`;
    const pace = g.distanceKm > 0.05 ? formatPaceMinKm(g.distanceKm, g.durationSec) : '-';
    const hr = g.avgHr ? ` HR:${g.avgHr}bpm` : '';
    const rt = g.runType ? ` [${g.runType}]` : '';
    return `${dStr}: ${g.title || g.sport}${rt} ${(g.distanceKm || 0).toFixed(2)}km dur:${formatDurationHMS(g.durationSec || 0)} pace:${pace}/km${hr} elev:+${Math.round(g.elevGain || 0)}m`;
  }).join(' | ') || 'Belum ada riwayat lari GPS/Strava';

  const prs = Object.keys(exerciseHistory).slice(0, 12).map((exName) => {
    const days = exerciseHistory[exName] || {};
    let bestW = 0, bestR = 0;
    Object.values(days).forEach((entry) => {
      const top = topSetOf(entry);
      if (top.beban > bestW || (top.beban === bestW && top.reps > bestR)) { bestW = top.beban; bestR = top.reps; }
    });
    return bestW > 0 ? `${exName}: ${bestW}kg×${bestR}` : null;
  }).filter(Boolean).join(', ') || 'Belum ada PR beban';

  const lastW = getLastKnownField('weight', today);
  const lastH = getLastKnownField('height', today);
  const sleepMap = {}; Object.keys(dailyLogs).forEach((k) => { if (dailyLogs[k].sleep != null) sleepMap[k] = dailyLogs[k].sleep; });
  const avgS = avgOf(sleepMap);
  const wpTxt = weekPlan.map((w) => `${w.day}:${w.plan}`).join(', ');
  const schTxt = schedule.map((s) => `${s.start}-${s.end} ${s.title}(${s.cat}${s.done ? ',selesai' : ''})`).join(', ');

  return [
    `Streak Mingguan: ${st.curStreak} minggu (minggu ini ${st.weekActiveDays}/${st.weeklyTarget} sesi).`,
    `Mileage Lari: Minggu ini ${st.weekKm.toFixed(2)} km (target ${appSettings.weeklyKmTarget || 15} km), Bulan ini ${monthKm.toFixed(2)} km, Tahun ini ${yearKm.toFixed(2)} km.`,
    `12 Aktivitas Terakhir (Velox & Strava): ${recentRuns}`,
    `PR Latihan Beban: ${prs}`,
    `Latihan Hari Ini (${exercises.length} gerakan): ${exercises.map((e) => `${e.name}(${e.sets.length} set)`).join(', ') || 'belum ada'}`,
    `Bio: BB ${lastW ? lastW + 'kg' : '-'}, TB ${lastH ? lastH + 'cm' : '-'}, Avg Tidur ${avgS ? fmt(avgS) + ' jam' : '-'}.`,
    `Rencana Mingguan Saat Ini: ${wpTxt}`,
    `Agenda Hari Ini: ${schTxt || 'kosong'}`
  ].join('\n');
}

function extractAndApplyVeloxActions(rawReply) {
  const logs = [];
  const cleaned = String(rawReply || '').replace(/<velox_action>([\s\S]*?)<\/velox_action>/gi, (_, jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr.trim());
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      arr.forEach((act) => {
        const res = executeAppAction(act);
        if (res) logs.push(res);
      });
    } catch (_) {}
    return '';
  }).trim();
  return cleaned + (logs.length ? buildActionResultCard(logs) : '');
}

async function callOnlineAI(userText, photoDataUrl, attachedFile = null) {
  const athleteCtx = buildAthleteContextForAI();
  const sys = `Kamu adalah Velox Coach Pro, pelatih lari (running coach), strength & conditioning specialist, dan sports nutritionist elit berbahasa Indonesia.
Kamu TERHUBUNG LANGSUNG dengan seluruh data olahraga pengguna di aplikasi Velox & Strava tanpa perlu langganan tambahan:
${athleteCtx}

ATURAN JAWABAN:
1. Berpikir secara mendalam dan sistematis sebelum menjawab pertanyaan kompleks (analisis latihan, periodisasi, cedera, strategi race, evaluasi data GPX/CSV, atau perbandingan pace/HR). Jawab langsung ke inti, praktis, dan berbasis sport science (VDOT/Jack Daniels, zona pace Easy/Tempo/Interval/Long Run, progressive overload, recovery).
2. Gunakan format Markdown yang rapi: **teks tebal**, daftar poin terstruktur, dan **Tabel Markdown** (\`| Hari | Sesi | Target |\`, tanpa tag HTML \`<br>\` di dalam sel tabel) saat menyajikan program latihan, perbandingan pace/zona, atau ringkasan data.
3. Jika pengguna mengirim link YouTube (transkrip otomatis dilampirkan di pesan user), pelajari isinya lalu rangkum ilmu utamanya dan kaitkan dengan latihan pengguna.
4. Jika pengguna melampirkan **file** (GPX, TCX, CSV, JSON, TXT) atau **foto/screenshot** (Strava, jam GPS, makanan, sepatu, form gym), baca seluruh angka, metrik, dan detail visualnya dengan teliti, lalu berikan analisis mendalam beserta rekomendasi aksi konkret.
5. Jika pengguna meminta dibuatkan **Program Latihan** (misal: Lari 10K sub 60 menit, Half Marathon 21K non-stop, 5K PB, atau program Gym/Workout), sajikan tabel program lengkapnya DAN sertakan blok JSON di paling akhir jawaban persis dengan tag berikut agar otomatis diterapkan ke Rencana Mingguan aplikasi:
<velox_action>{"type":"program","title":"Program 10K Sub 60","weeklyKmTarget":28,"weekPlan":[{"day":"Senin","plan":"Rest / Core Mobility"},{"day":"Selasa","plan":"Interval 6x800m @ 5:35/km"},{"day":"Rabu","plan":"Strength Gym Upper/Core"},{"day":"Kamis","plan":"Tempo Run 5km @ 5:55/km"},{"day":"Jumat","plan":"Rest"},{"day":"Sabtu","plan":"Easy Run 4km @ 6:45/km"},{"day":"Minggu","plan":"Long Run 10-12km @ 6:50/km"}]}</velox_action>`;

  const priorTurns = chatHistory.slice(-7, -1).filter((m) => m && m.text && !m.photo).map((m) => ({
    role: m.role === 'ai' ? 'assistant' : 'user',
    content: String(m.text).replace(/<div class="acr-box">[\s\S]*?<\/div><\/div>/g, '').slice(0, 1200)
  }));

  const combinedText = attachedFile
    ? `${userText || 'Analisis file terlampir ini secara mendalam.'}\n\n[LAMPIRAN FILE: ${attachedFile.name}]\n${attachedFile.content}`
    : userText;

  const isComplexQuery = Boolean(attachedFile)
    || (combinedText && (combinedText.length > 120 || /\b(analisis|evaluasi|program|rencana|kenapa|mengapa|banding|strategi|cedera|pace|zone|zona|vdot|marathon|hm|10k|5k|nutrisi|kalori|grafik|split)\b/i.test(combinedText)));

  const userContent = photoDataUrl
    ? [{ type: 'text', text: combinedText || 'Analisis foto/screenshot ini secara detail dan akurat.' }, { type: 'image_url', image_url: { url: photoDataUrl } }]
    : combinedText;

  const baseModel = aiSettings.model || 'llama-3.3-70b-versatile';
  const chosenModel = photoDataUrl
    ? 'meta-llama/llama-4-scout-17b-16e-instruct'
    : (isComplexQuery && baseModel === 'llama-3.3-70b-versatile' ? 'openai/gpt-oss-120b' : baseModel);

  const payload = {
    endpoint: aiSettings.endpoint || undefined,
    model: chosenModel,
    messages: [{ role: 'system', content: sys }, ...priorTurns, { role: 'user', content: userContent }],
    max_tokens: 4096,
    reasoning_effort: isComplexQuery ? 'high' : 'medium'
  };
  if (aiSettings.apiKey) payload.apiKey = aiSettings.apiKey;
  const res = await fetch(`${API_BASE}/.netlify/functions/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Error ' + res.status); }
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || data.error);
  const msgObj = data.choices && data.choices[0] && data.choices[0].message;
  const rawContent = (msgObj && msgObj.content ? msgObj.content : '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (!rawContent) throw new Error('Coach tidak mengembalikan teks. Coba kirim ulang atau ganti model.');
  return extractAndApplyVeloxActions(rawContent);
}

function summarizeAttachedTextFile(name, rawText) {
  const lower = (name || '').toLowerCase();
  const text = String(rawText || '');
  if (lower.endsWith('.gpx')) {
    try {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      const pts = Array.from(doc.querySelectorAll('trkpt'));
      if (pts.length >= 2) {
        let distM = 0; let elevGain = 0; let prevEle = null;
        const times = [];
        const haversine = (aLat, aLon, bLat, bLon) => {
          const R = 6371000; const toR = (d) => (d * Math.PI) / 180;
          const dLat = toR(bLat - aLat); const dLon = toR(bLon - aLon);
          const a = Math.sin(dLat / 2) ** 2 + Math.cos(toR(aLat)) * Math.cos(toR(bLat)) * Math.sin(dLon / 2) ** 2;
          return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        };
        let prev = null;
        pts.forEach((pt) => {
          const lat = parseFloat(pt.getAttribute('lat'));
          const lon = parseFloat(pt.getAttribute('lon'));
          const eleEl = pt.querySelector('ele');
          const timeEl = pt.querySelector('time');
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
          if (prev) distM += haversine(prev.lat, prev.lon, lat, lon);
          prev = { lat, lon };
          if (eleEl) {
            const ele = parseFloat(eleEl.textContent);
            if (Number.isFinite(ele)) { if (prevEle !== null && ele > prevEle) elevGain += ele - prevEle; prevEle = ele; }
          }
          if (timeEl) { const ms = Date.parse(timeEl.textContent); if (Number.isFinite(ms)) times.push(ms); }
        });
        const durSec = times.length >= 2 ? Math.max(1, (times[times.length - 1] - times[0]) / 1000) : 0;
        const km = distM / 1000;
        const paceSec = km > 0.05 && durSec > 0 ? durSec / km : 0;
        const paceStr = paceSec > 0 ? `${Math.floor(paceSec / 60)}:${String(Math.round(paceSec % 60)).padStart(2, '0')}/km` : 'N/A';
        return `Ringkasan GPX (${pts.length} trackpoints):\n- Jarak Total: ${km.toFixed(2)} km\n- Durasi: ${Math.round(durSec / 60)} menit (${Math.round(durSec)} detik)\n- Pace Rata-rata: ${paceStr}\n- Elevation Gain: ${Math.round(elevGain)} m\n\nCuplikan XML:\n${text.slice(0, 3500)}`;
      }
    } catch (_) { /* fallback to raw snippet */ }
  }
  return text.slice(0, 12000);
}

let currentAttachedPhoto = null;
let currentAttachedFile = null;
document.getElementById('chatPhotoBtn').addEventListener('click', () => document.getElementById('chatPhotoInput').click());
document.getElementById('chatPhotoInput').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  const isImage = (f.type && f.type.startsWith('image/')) || /\.(png|jpe?g|webp|gif)$/i.test(f.name || '');
  if (isImage) {
    currentAttachedFile = null;
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxD = 1280; let w = img.width, h = img.height;
        if (w > maxD || h > maxD) { if (w > h) { h = Math.round((h * maxD) / w); w = maxD; } else { w = Math.round((w * maxD) / h); h = maxD; } }
        const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
        const dataUrl = c.toDataURL('image/jpeg', 0.85);
        currentAttachedPhoto = { dataUrl, name: f.name };
        document.getElementById('chatPhotoThumb').src = dataUrl;
        document.getElementById('chatPhotoThumb').style.display = 'block';
        document.getElementById('chatPhotoName').textContent = f.name;
        document.getElementById('chatPhotoPreviewWrap').classList.add('show'); e.target.value = '';
      };
      img.src = r.result;
    };
    r.readAsDataURL(f);
  } else {
    currentAttachedPhoto = null;
    const r = new FileReader();
    r.onload = () => {
      const content = summarizeAttachedTextFile(f.name, r.result);
      currentAttachedFile = { name: f.name, content };
      document.getElementById('chatPhotoThumb').style.display = 'none';
      document.getElementById('chatPhotoName').textContent = `📄 ${f.name}`;
      document.getElementById('chatPhotoPreviewWrap').classList.add('show'); e.target.value = '';
    };
    r.readAsText(f);
  }
});
document.getElementById('chatPhotoRemoveBtn').addEventListener('click', () => {
  currentAttachedPhoto = null;
  currentAttachedFile = null;
  document.getElementById('chatPhotoThumb').style.display = 'block';
  document.getElementById('chatPhotoPreviewWrap').classList.remove('show');
});

function autoResizeChatInput() { chatInput.style.height = 'auto'; chatInput.style.height = Math.min(chatInput.scrollHeight, 104) + 'px'; }
async function processAiTurn(text, photoUrl, attachedFile = null) {
  showTypingIndicator();
  if (!photoUrl && !attachedFile && text) { const cmd = tryParseCommand(text); if (cmd) { hideTypingIndicator(); pushChatBubble('ai', cmd); return; } }
  if (aiSettings.online) {
    try { const rep = await callOnlineAI(text, photoUrl, attachedFile); hideTypingIndicator(); pushChatBubble('ai', rep); }
    catch (err) { hideTypingIndicator(); pushChatBubble('ai', `${generateCoachReply(text)} (${err.message})`); }
  } else {
    setTimeout(() => { hideTypingIndicator(); pushChatBubble('ai', (photoUrl || attachedFile) ? 'Lampiran diterima (Offline). Aktifkan mode Online di kanan atas untuk analisis AI Vision & File.' : generateCoachReply(text)); }, 320);
  }
}
async function sendChat() {
  const text = chatInput.value.trim(), photo = currentAttachedPhoto, file = currentAttachedFile;
  if (!text && !photo && !file) return;
  const photoUrl = photo ? photo.dataUrl : null;
  const displayMsg = file ? `${text ? text + '\n' : ''}📎 File: ${file.name}` : text;
  currentAttachedPhoto = null; currentAttachedFile = null;
  document.getElementById('chatPhotoThumb').style.display = 'block';
  document.getElementById('chatPhotoPreviewWrap').classList.remove('show');
  chatInput.value = ''; autoResizeChatInput(); pushChatBubble('user', displayMsg, photoUrl); await processAiTurn(text, photoUrl, file);
}
document.getElementById('chatSendBtn').addEventListener('click', sendChat);
chatInput.addEventListener('input', autoResizeChatInput);
chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });
chatInput.addEventListener('focus', () => {
  document.body.classList.add('keyboard-open');
  setTimeout(() => { chatArea.scrollTop = chatArea.scrollHeight; }, 120);
});
chatInput.addEventListener('blur', () => {
  setTimeout(() => {
    if (document.activeElement !== chatInput) document.body.classList.remove('keyboard-open');
  }, 120);
});

document.getElementById('aiSettingsToggle').addEventListener('click', () => { const p = document.getElementById('aiSettingsPanel'); p.style.display = p.style.display === 'none' ? 'block' : 'none'; });
function refreshApiKeyDisplay() { document.getElementById('apiKeyMasked').textContent = aiSettings.apiKey ? aiSettings.apiKey.slice(0, 4) + '••••' + aiSettings.apiKey.slice(-4) : 'Default (Server)'; }
function updateChatModeUI() { const d = document.getElementById('aiModeDesc'); d.textContent = aiSettings.online ? 'Mode Online (AI Vision Aktif)' : 'Logika lokal instan di HP — gratis & ringan.'; d.style.color = aiSettings.online ? 'var(--orange-hi)' : 'var(--text-2)'; }
document.getElementById('aiModeSeg').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { document.getElementById('aiModeSeg').querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); aiSettings.online = b.dataset.mode === 'online'; updateChatModeUI(); saveState(); }));
document.getElementById('aiEndpoint').addEventListener('input', function () { aiSettings.endpoint = this.value; saveState(); });
document.getElementById('aiModel').addEventListener('input', function () { aiSettings.model = this.value; saveState(); });
document.getElementById('apiKeyEditBtn').addEventListener('click', () => { document.getElementById('apiKeyDisplayRow').style.display = 'none'; document.getElementById('apiKeyEditRow').style.display = 'flex'; document.getElementById('aiApiKeyInput').value = aiSettings.apiKey || ''; });
document.getElementById('apiKeySaveBtn').addEventListener('click', () => { aiSettings.apiKey = document.getElementById('aiApiKeyInput').value.trim(); document.getElementById('apiKeyEditRow').style.display = 'none'; document.getElementById('apiKeyDisplayRow').style.display = 'flex'; refreshApiKeyDisplay(); saveState(); });

/* =========================================================
   BOOT
   ========================================================= */
initNativeShell(async (deepLinkUrl) => {
  if (deepLinkUrl.startsWith('ferro://strava-callback')) {
    try {
      const sess = await processStravaDeepLink(deepLinkUrl, stravaSettings);
      if (sess && sess.accessToken) {
        stravaSettings.accessToken = sess.accessToken;
        stravaSettings.refreshToken = sess.refreshToken;
        stravaSettings.expiresAt = sess.expiresAt;
        stravaSettings.athlete = sess.athlete;
        saveState(); updateStravaUIStatus(); closeStravaModal();
        showToast('✓ Strava terhubung — mengimpor riwayat & menyelaraskan data HP…');
        await handleImportFullStravaArchive();
        if (stravaSettings.autoCloudSync !== false) await handleCloudSyncBridge(true);
      }
    } catch (err) { showToast(err.message || 'Gagal menghubungkan Strava'); }
  }
});

/* Theme Mode Engine (Dark / Light) */
function applyThemeMode(theme, skipSave = false) {
  const isLight = theme === 'light';
  appSettings.theme = isLight ? 'light' : 'dark';
  document.body.classList.toggle('theme-light', isLight);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', isLight ? '#f5f4ef' : '#09090b');
  const toggleBtn = document.getElementById('themeToggleBtn');
  if (toggleBtn) toggleBtn.innerHTML = isLight ? '<i class="ph-bold ph-moon"></i>' : '<i class="ph-bold ph-sun"></i>';
  const selTheme = document.getElementById('setThemeMode');
  if (selTheme) selTheme.value = appSettings.theme;
  setNativeSystemTheme(isLight);
  if (!skipSave) saveState();
  renderWeekRingStrip();
  if (currentDetailSession && document.getElementById('runDetailModal').classList.contains('show') && currentDetailView === '3d') {
    attach3DRouteViewer('detail3DContainer', currentDetailSession.points || [], { isLight });
  }
}

const themeToggleBtnEl = document.getElementById('themeToggleBtn');
if (themeToggleBtnEl) {
  themeToggleBtnEl.addEventListener('click', () => {
    hapticTap('light');
    applyThemeMode(appSettings.theme === 'light' ? 'dark' : 'light');
    showToast(appSettings.theme === 'light' ? '☀ Mode Terang aktif' : '🌙 Mode Gelap aktif');
  });
}

/* Settings Modal Wiring */
function populateSettingsModal() {
  const th = document.getElementById('setThemeMode');
  const wt = document.getElementById('setWeeklyTarget');
  const wkm = document.getElementById('setWeeklyKmTarget');
  const lck = document.getElementById('setLockWidgetBtn');
  const stStat = document.getElementById('setStravaStatus');
  const aiMod = document.getElementById('setAiModel');
  if (th) th.value = appSettings.theme || 'dark';
  if (wt) wt.value = String(appSettings.weeklyStreakTarget || 2);
  if (wkm) wkm.value = String(appSettings.weeklyKmTarget || 15);
  if (lck) {
    lck.textContent = cardioSettings.lockScreenCard ? 'ON' : 'OFF';
    lck.classList.toggle('strava', !!cardioSettings.lockScreenCard);
  }
  if (stStat) stStat.textContent = stravaSettings.accessToken ? 'Terhubung ke Strava ✓' : 'Belum terhubung';
  if (aiMod) aiMod.value = aiSettings.model || 'llama-3.3-70b-versatile';
  const ageEl = document.getElementById('setProfileAge');
  const genEl = document.getElementById('setProfileGender');
  if (ageEl) ageEl.value = appSettings.age ? String(appSettings.age) : '';
  if (genEl) genEl.value = appSettings.gender || 'M';
}

const setThemeModeEl = document.getElementById('setThemeMode');
if (setThemeModeEl) {
  setThemeModeEl.addEventListener('change', (e) => {
    applyThemeMode(e.target.value);
    showToast(appSettings.theme === 'light' ? '☀ Mode Terang aktif' : '🌙 Mode Gelap aktif');
  });
}

const openSettingsBtnEl = document.getElementById('openSettingsBtn');
if (openSettingsBtnEl) {
  openSettingsBtnEl.addEventListener('click', () => {
    hapticTap('light');
    populateSettingsModal();
    document.getElementById('settingsModal').classList.add('show');
  });
}
document.getElementById('settingsClose').addEventListener('click', () => document.getElementById('settingsModal').classList.remove('show'));
document.getElementById('settingsModal').addEventListener('click', (e) => { if (e.target.id === 'settingsModal') document.getElementById('settingsModal').classList.remove('show'); });
document.getElementById('setWeeklyTarget').addEventListener('change', (e) => {
  appSettings.weeklyStreakTarget = Math.max(1, Math.min(7, parseInt(e.target.value, 10) || 2));
  renderHomeDashboard(); refreshCalendarDots(); saveState();
  showToast(`✓ Target streak: ${appSettings.weeklyStreakTarget} sesi/minggu`);
});
document.getElementById('setWeeklyKmTarget').addEventListener('change', (e) => {
  appSettings.weeklyKmTarget = Math.max(5, parseFloat(e.target.value) || 15);
  renderHomeDashboard(); saveState();
});
const setProfileAgeEl = document.getElementById('setProfileAge');
if (setProfileAgeEl) {
  setProfileAgeEl.addEventListener('change', (e) => {
    const v = parseInt(e.target.value, 10);
    appSettings.age = v >= 12 && v <= 90 ? v : null;
    saveState();
  });
}
const setProfileGenderEl = document.getElementById('setProfileGender');
if (setProfileGenderEl) {
  setProfileGenderEl.addEventListener('change', (e) => {
    appSettings.gender = e.target.value === 'F' ? 'F' : 'M';
    saveState();
  });
}
document.getElementById('setLockWidgetBtn').addEventListener('click', async () => {
  if (!cardioSettings.lockScreenCard) await requestNativeNotificationPermission();
  cardioSettings.lockScreenCard = !cardioSettings.lockScreenCard;
  populateSettingsModal(); renderHomeDashboard(); refreshSettingsUI(); saveState();
});
document.getElementById('setOpenStravaBtn').addEventListener('click', () => {
  document.getElementById('settingsModal').classList.remove('show');
  openStravaModal();
});
document.getElementById('setAiModel').addEventListener('change', (e) => {
  aiSettings.model = e.target.value;
  document.getElementById('aiModel').value = aiSettings.model;
  saveState();
  showToast(`✓ Model Coach: ${aiSettings.model}`);
});
document.getElementById('setOpenAiConfigBtn').addEventListener('click', () => {
  document.getElementById('settingsModal').classList.remove('show');
  goToScreen('chat');
  document.getElementById('aiSettingsPanel').style.display = 'block';
});

// Fast First-Paint Startup (Doherty Threshold < 400ms, prevents cold-launch WebView jank/ANR)
applyThemeMode(appSettings.theme || 'dark', true);
updateStravaUIStatus();
updateDateDisplays();
refreshSettingsUI();
renderRestTimer();
document.getElementById('rangeToggle').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.range === uiState.range));
document.getElementById('bodyMetricSwitch').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.metric === bodyMetric));
document.getElementById('aiModeSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b.dataset.mode === 'online') === !!aiSettings.online));
document.getElementById('aiEndpoint').value = aiSettings.endpoint || '';
document.getElementById('aiModel').value = aiSettings.model || '';
refreshApiKeyDisplay();
updateChatModeUI();
initGpsModule();

// Defer off-screen tab lists, SVG route thumbnails, charts & native widget bridge past first frame
requestAnimationFrame(() => {
  renderWeekPlan();
  renderSchedule();
  switchCardioSubView(currentCardioType);
  refreshCalendarDots();
  setTimeout(() => {
    renderGpsSessions();
    renderAllCharts();
    renderChatHistory();
    syncVeloxNativeWidget();
    if (gpsTracker && typeof gpsTracker.restoreIfActiveInBackground === 'function') {
      gpsTracker.restoreIfActiveInBackground().then((restored) => {
        if (restored) {
          document.getElementById('gpsControlsIdle').style.display = 'none';
          document.getElementById('gpsControlsActive').style.display = 'flex';
          document.getElementById('gpsPauseBtn').innerHTML = gpsTracker.state === 'paused'
            ? '<i class="ph-fill ph-play"></i> Lanjut'
            : '<i class="ph-fill ph-pause"></i> Jeda';
          showToast('⚡ Melanjutkan rekaman GPS latar belakang');
        }
      }).catch(() => {});
    }
  }, 60);
});
if (stravaSettings.accessToken && stravaSettings.autoCloudSync !== false) {
  setTimeout(() => { handleCloudSyncBridge(true); }, 2200);
}

let saveTimer;
document.querySelector('.app-main').addEventListener('input', () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveState, 400); });
window.addEventListener('beforeunload', saveState);
