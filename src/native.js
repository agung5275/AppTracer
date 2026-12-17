import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Geolocation } from '@capacitor/geolocation';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const VeloxWidget = registerPlugin('VeloxWidget');
const VeloxGps = registerPlugin('VeloxGps');

export const API_BASE = Capacitor.isNativePlatform()
  ? 'https://ferro-pwa.netlify.app'
  : '';

export function isNative() {
  return Capacitor.isNativePlatform();
}

export function registerHardwareBackHandler(handler) {
  if (!isNative() || typeof handler !== 'function') return;
  try {
    App.addListener('backButton', ({ canGoBack }) => {
      handler(!!canGoBack);
    });
  } catch (_) {}
}

export function registerAppResumeHandler(handler) {
  if (typeof handler !== 'function') return;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') handler();
  });
  if (isNative()) {
    try {
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) handler();
      });
    } catch (_) {}
  }
}

export async function setNativeSystemTheme(isLight) {
  if (!isNative()) return;
  try {
    await StatusBar.setStyle({ style: isLight ? Style.Light : Style.Dark });
  } catch (_) {}
  try {
    if (window.VeloxInsets && typeof window.VeloxInsets.setLightBars === 'function') {
      window.VeloxInsets.setLightBars(!!isLight);
    }
  } catch (_) {}
}

export async function initNativeShell(onDeepLink) {
  if (isNative()) {
    try {
      if (window.VeloxInsets) {
        const sat = Number(window.VeloxInsets.getTopDp() || 0);
        const sab = Number(window.VeloxInsets.getBottomDp() || 0);
        const ime = Number(window.VeloxInsets.getImeDp() || 0);
        document.documentElement.style.setProperty('--android-sat', sat + 'px');
        document.documentElement.style.setProperty('--android-sab', sab + 'px');
        document.documentElement.style.setProperty('--android-ime', ime + 'px');
        document.body.classList.toggle('keyboard-open', ime > 0);
      }
    } catch (_) {}
    try {
      await StatusBar.setOverlaysWebView({ overlay: true });
      await StatusBar.setStyle({ style: Style.Dark });
    } catch (_) {}
    try { await SplashScreen.hide(); } catch (_) {}
    try {
      App.addListener('appUrlOpen', (event) => {
        if (event && event.url && onDeepLink) onDeepLink(event.url);
      });
    } catch (_) {}
  } else {
    const params = new URLSearchParams(window.location.search);
    if (params.get('strava_code') || params.get('strava_session') || params.get('strava_error')) {
      if (onDeepLink) {
        const fakeUrl = new URL('ferro://strava-callback');
        if (params.get('strava_code')) fakeUrl.searchParams.set('code', params.get('strava_code'));
        if (params.get('strava_session')) fakeUrl.searchParams.set('session', params.get('strava_session'));
        if (params.get('strava_error')) fakeUrl.searchParams.set('error', params.get('strava_error'));
        onDeepLink(fakeUrl.toString());
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }
}

export async function updateNativeWidget(payload) {
  if (!isNative() || !Capacitor.isPluginAvailable('VeloxWidget')) return;
  try { await VeloxWidget.updateWidget(payload); } catch (_) {}
}

export function hasNativeBgGps() {
  return isNative() && Capacitor.isPluginAvailable('VeloxGps');
}

export async function startNativeBgGps(sport, runType, voiceCoach = true) {
  if (!hasNativeBgGps()) return false;
  await VeloxGps.startTracking({ sport, runType, voiceCoach: !!voiceCoach });
  return true;
}

export async function pauseNativeBgGps() {
  if (!hasNativeBgGps()) return;
  await VeloxGps.pauseTracking();
}

export async function resumeNativeBgGps() {
  if (!hasNativeBgGps()) return;
  await VeloxGps.resumeTracking();
}

export async function stopNativeBgGps() {
  if (!hasNativeBgGps()) return null;
  const snap = await getNativeGpsSnapshot();
  await VeloxGps.stopTracking();
  return snap;
}

export async function getNativeGpsSnapshot() {
  if (!hasNativeBgGps()) return null;
  try {
    const res = await VeloxGps.getSnapshot();
    return res && res.snapshot ? JSON.parse(res.snapshot) : null;
  } catch (_) {
    return null;
  }
}

export async function clearNativeGpsSnapshot() {
  if (!hasNativeBgGps()) return;
  try { await VeloxGps.clearSnapshot(); } catch (_) {}
}

export async function warmUpNativeGps() {
  if (!hasNativeBgGps()) return;
  try { await VeloxGps.warmUpGps(); } catch (_) {}
}

export async function stopWarmUpNativeGps() {
  if (!hasNativeBgGps()) return;
  try { await VeloxGps.stopWarmUp(); } catch (_) {}
}

export async function requestBatteryOptExemption() {
  if (!hasNativeBgGps()) return true;
  try {
    const res = await VeloxGps.requestBatteryOptimizationExemption();
    return res ? !!res.ignoring : true;
  } catch (_) {
    return true;
  }
}

export async function hapticTap(style = 'light') {
  if (!isNative()) return;
  try {
    if (style === 'medium') await Haptics.impact({ style: ImpactStyle.Medium });
    else if (style === 'heavy') await Haptics.impact({ style: ImpactStyle.Heavy });
    else if (style === 'success') await Haptics.notification({ type: NotificationType.Success });
    else await Haptics.impact({ style: ImpactStyle.Light });
  } catch (_) {}
}

export async function openExternalUrl(url) {
  if (isNative()) await Browser.open({ url, toolbarColor: '#09090B' });
  else window.open(url, '_blank', 'noopener');
}

export async function openOAuthUrl(url) {
  if (isNative()) await Browser.open({ url, toolbarColor: '#09090B' });
  else window.location.href = url;
}

export async function closeExternalBrowser() {
  if (isNative()) { try { await Browser.close(); } catch (_) {} }
}

export async function requestNativeNotificationPermission() {
  if (isNative()) {
    try {
      const check = await LocalNotifications.checkPermissions();
      if (check.display === 'granted') return true;
      const req = await LocalNotifications.requestPermissions();
      return req.display === 'granted';
    } catch (_) { return false; }
  }
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try { return (await Notification.requestPermission()) === 'granted'; } catch (_) { return false; }
}

export async function sendNativeNotification(title, body, idNum) {
  const id = idNum || Math.floor(Date.now() % 2147483000);
  if (isNative()) {
    try {
      await LocalNotifications.schedule({
        notifications: [{ id, title, body, smallIcon: 'ic_stat_ferro', iconColor: '#FF5516', schedule: { at: new Date(Date.now() + 250) } }]
      });
      return true;
    } catch (_) {}
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body, icon: './icon-192.png' }); return true; } catch (_) {}
  }
  return false;
}

export async function syncScheduledAlarms(scheduleList, enabled) {
  if (!isNative()) return;
  try {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications && pending.notifications.length) {
      await LocalNotifications.cancel({ notifications: pending.notifications });
    }
    if (!enabled || !Array.isArray(scheduleList)) return;
    const now = new Date();
    const toSchedule = [];
    scheduleList.forEach((s, idx) => {
      if (s.done || !s.start || !s.start.includes(':')) return;
      const [h, m] = s.start.split(':').map(Number);
      const fireAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0);
      if (fireAt.getTime() > now.getTime() + 5000) {
        toSchedule.push({
          id: 9000 + idx,
          title: 'Velox: ' + s.title,
          body: `Jadwal ${s.title} (${s.start}–${s.end}) dimulai sekarang.`,
          smallIcon: 'ic_stat_ferro',
          iconColor: '#FF5516',
          schedule: { at: fireAt, allowWhileIdle: true }
        });
      }
    });
    if (toSchedule.length) await LocalNotifications.schedule({ notifications: toSchedule });
  } catch (_) {}
}

export async function ensureLocationPermission() {
  if (isNative()) {
    const perm = await Geolocation.checkPermissions();
    if (perm.location === 'granted' || perm.coarseLocation === 'granted') return true;
    const req = await Geolocation.requestPermissions({ permissions: ['location'] });
    return req.location === 'granted' || req.coarseLocation === 'granted';
  }
  return 'geolocation' in navigator;
}

export async function startGpsWatch(onPoint, onError) {
  if (isNative()) {
    return await Geolocation.watchPosition(
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 1000 },
      (pos, err) => {
        if (err) { onError && onError(err); return; }
        if (pos && pos.coords) {
          onPoint({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            alt: pos.coords.altitude || 0,
            acc: pos.coords.accuracy || 99,
            speed: pos.coords.speed || 0,
            ts: pos.timestamp || Date.now()
          });
        }
      }
    );
  }
  if (!('geolocation' in navigator)) {
    onError && onError(new Error('GPS tidak didukung di perangkat ini'));
    return null;
  }
  return navigator.geolocation.watchPosition(
    (pos) => onPoint({
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      alt: pos.coords.altitude || 0,
      acc: pos.coords.accuracy || 99,
      speed: pos.coords.speed || 0,
      ts: pos.timestamp || Date.now()
    }),
    (err) => onError && onError(err),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 1000 }
  );
}

export async function stopGpsWatch(watchId) {
  if (watchId == null) return;
  if (isNative()) { try { await Geolocation.clearWatch({ id: watchId }); } catch (_) {} }
  else if ('geolocation' in navigator) navigator.geolocation.clearWatch(watchId);
}

export async function exportTextFileNative(filename, content, mimeType = 'application/json') {
  if (isNative()) {
    try {
      const res = await Filesystem.writeFile({ path: filename, data: content, directory: Directory.Cache, encoding: Encoding.UTF8 });
      await Share.share({ title: filename, url: res.uri, dialogTitle: 'Simpan / Bagikan File Velox' });
      return true;
    } catch (_) {}
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
  return true;
}

export async function shareImageDataUrlNative(filename, dataUrl) {
  if (isNative()) {
    try {
      const base64 = dataUrl.split(',')[1];
      const res = await Filesystem.writeFile({ path: filename, data: base64, directory: Directory.Cache });
      await Share.share({ title: 'Velox Activity', url: res.uri, dialogTitle: 'Bagikan Foto Aktivitas Velox' });
      return true;
    } catch (_) {}
  }
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}
