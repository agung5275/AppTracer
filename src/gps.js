import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ensureLocationPermission,
  startGpsWatch,
  stopGpsWatch,
  hasNativeBgGps,
  startNativeBgGps,
  pauseNativeBgGps,
  resumeNativeBgGps,
  stopNativeBgGps,
  getNativeGpsSnapshot,
  clearNativeGpsSnapshot,
  hapticTap
} from './native.js';

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDurationHMS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return (h > 0 ? String(h).padStart(2, '0') + ':' : '') + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

export function formatPaceFromSec(paceSec) {
  if (!paceSec || !isFinite(paceSec) || paceSec <= 0 || paceSec > 3600) return '--\'--"';
  const m = Math.floor(paceSec / 60);
  const s = Math.round(paceSec % 60);
  if (s === 60) return `${m + 1}'00"`;
  return `${m}'${String(s).padStart(2, '0')}"`;
}

export function formatPaceMinKm(distanceKm, durationSec) {
  if (!distanceKm || distanceKm < 0.02 || !durationSec) return '--\'--"';
  return formatPaceFromSec(durationSec / distanceKm);
}

export function calcIntensityZone(paceSec, avgHr) {
  if (avgHr && avgHr > 0) {
    if (avgHr >= 172) return { code: 'Z5', label: 'VO2 Max', pct: 96 };
    if (avgHr >= 156) return { code: 'Z4', label: 'Threshold', pct: 82 };
    if (avgHr >= 140) return { code: 'Z3', label: 'Tempo', pct: 66 };
    if (avgHr >= 122) return { code: 'Z2', label: 'Aerobic', pct: 46 };
    return { code: 'Z1', label: 'Recovery', pct: 26 };
  }
  if (!paceSec || paceSec > 1200) return { code: 'Z1', label: 'Warmup', pct: 22 };
  if (paceSec <= 255) return { code: 'Z5', label: 'Sprint / VO2', pct: 95 };
  if (paceSec <= 300) return { code: 'Z4', label: 'Threshold', pct: 80 };
  if (paceSec <= 350) return { code: 'Z3', label: 'Tempo', pct: 64 };
  if (paceSec <= 420) return { code: 'Z2', label: 'Endurance', pct: 45 };
  return { code: 'Z1', label: 'Easy / Jog', pct: 28 };
}

export function decimatePoints(points, maxPts = 320) {
  if (!Array.isArray(points) || points.length <= maxPts) return points || [];
  const step = (points.length - 1) / (maxPts - 1);
  const out = [];
  for (let i = 0; i < maxPts; i++) out.push(points[Math.round(i * step)]);
  return out;
}

// Isotropic projection so oval tracks & city loops NEVER distort into rectangles
export function projectPointsIsotropic(points, width, height, pad = 8) {
  if (!points || points.length < 2) return [];
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));

  const spanX = Math.max((maxLng - minLng) * cosLat, 0.00018);
  const spanY = Math.max(maxLat - minLat, 0.00018);
  const availW = width - pad * 2;
  const availH = height - pad * 2;
  const scale = Math.min(availW / spanX, availH / spanY);

  const drawW = spanX * scale;
  const drawH = spanY * scale;
  const offsetX = pad + (availW - drawW) / 2;
  const offsetY = pad + (availH - drawH) / 2;

  return points.map((p) => ({
    x: offsetX + (p.lng - minLng) * cosLat * scale,
    y: offsetY + (maxLat - p.lat) * scale
  }));
}

export function renderRouteSvgThumbnail(points, width = 88, height = 64) {
  const projected = projectPointsIsotropic(points, width, height, 8);
  if (projected.length < 2) {
    return `<svg viewBox="0 0 ${width} ${height}" class="gps-mini-svg"><line x1="12" y1="${height / 2}" x2="${width - 12}" y2="${height / 2}" stroke="rgba(255,85,22,0.35)" stroke-width="2" stroke-dasharray="4 4"/></svg>`;
  }
  const ptsStr = projected.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const first = projected[0];
  const last = projected[projected.length - 1];
  return `<svg viewBox="0 0 ${width} ${height}" class="gps-mini-svg">
    <polyline points="${ptsStr}" fill="none" stroke="#FF5516" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${first.x.toFixed(1)}" cy="${first.y.toFixed(1)}" r="2.8" fill="#ECEAE4"/>
    <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3.2" fill="#FF5516"/>
  </svg>`;
}

export function renderSplitsTableHtml(splits) {
  if (!splits || !splits.length) {
    return '<div style="font-size:11.5px; color:var(--text-3); padding:6px 0;">Split per 1 KM (atau Lap Interval) muncul otomatis selama lari &amp; sinkronisasi Strava.</div>';
  }
  const paces = splits.map((s) => s.paceSec).filter((p) => p > 0);
  const minPace = Math.min(...paces);
  const maxPace = Math.max(...paces, minPace + 30);

  return `<div class="splits-table">
    <div class="split-row head"><span>KM</span><span>SPLIT PACE</span><span>BAR</span><span>ELEV</span></div>
    ${splits.map((s) => {
      const fasterFrac = Math.max(0.22, Math.min(1, 1 - (s.paceSec - minPace) / Math.max(45, maxPace - minPace + 15)));
      const isBest = s.paceSec === minPace && splits.length > 1;
      const elevStr = s.elevDelta != null ? `${s.elevDelta >= 0 ? '+' : ''}${Math.round(s.elevDelta)}m` : '—';
      return `<div class="split-row${isBest ? ' best' : ''}">
        <span class="mono">${s.km}</span>
        <span class="mono" style="font-weight:700; color:${isBest ? 'var(--orange-hi)' : 'var(--text)'};">${formatPaceFromSec(s.paceSec)}</span>
        <div class="split-bar-track"><div class="split-bar-fill" style="width:${Math.round(fasterFrac * 100)}%"></div></div>
        <span class="mono" style="color:var(--text-2); text-align:right;">${elevStr}</span>
      </div>`;
    }).join('')}
  </div>`;
}

export function renderSplitsPaceChartSvg(splits) {
  if (!splits || splits.length < 2) return '';
  const valid = splits.filter((s) => s.paceSec > 0);
  if (valid.length < 2) return '';
  const paces = valid.map((s) => s.paceSec);
  const minP = Math.min(...paces), maxP = Math.max(...paces, minP + 25);
  const w = 300, h = 88, pad = 10;
  const stepX = (w - pad * 2) / (valid.length - 1);
  const pts = valid.map((s, i) => ({
    x: pad + i * stepX,
    y: pad + ((s.paceSec - minP) / Math.max(1, maxP - minP)) * (h - pad * 2)
  }));
  let pathD = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const cx = (pts[i].x + pts[i + 1].x) / 2;
    pathD += ` C ${cx.toFixed(1)},${pts[i].y.toFixed(1)} ${cx.toFixed(1)},${pts[i + 1].y.toFixed(1)} ${pts[i + 1].x.toFixed(1)},${pts[i + 1].y.toFixed(1)}`;
  }
  const areaD = `${pathD} L ${pts[pts.length - 1].x.toFixed(1)},${(h - pad).toFixed(1)} L ${pts[0].x.toFixed(1)},${(h - pad).toFixed(1)} Z`;
  return `<svg viewBox="0 0 ${w} ${h}" class="detail-pace-svg">
    <defs>
      <pattern id="detailPaceHatch" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
        <line x1="0" y1="0" x2="0" y2="6" stroke="#FF5516" stroke-opacity="0.34" stroke-width="2"/>
      </pattern>
    </defs>
    <path d="${areaD}" fill="url(#detailPaceHatch)"/>
    <path d="${pathD}" fill="none" stroke="#FF5516" stroke-width="2.6" stroke-linecap="round"/>
    ${pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="#09090B" stroke="#FF5516" stroke-width="2"/>`).join('')}
  </svg>`;
}

let detailMapInstance = null;
export function renderDetailRouteMap(containerId, points) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (detailMapInstance) { try { detailMapInstance.remove(); } catch (_) {} detailMapInstance = null; }
  if (!points || points.length < 2) {
    el.innerHTML = '<div style="height:100%; display:flex; align-items:center; justify-content:center; color:var(--text-3); font-size:12px;">Aktivitas indoor / tanpa rute GPS</div>';
    return;
  }
  el.innerHTML = '';
  detailMapInstance = L.map(el, { zoomControl: false, attributionControl: false, preferCanvas: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(detailMapInstance);
  const latlngs = points.map((p) => [p.lat, p.lng]);
  const poly = L.polyline(latlngs, { color: '#FF5516', weight: 4.5, opacity: 0.98, lineJoin: 'round' }).addTo(detailMapInstance);
  L.circleMarker(latlngs[0], { radius: 6, color: '#09090B', weight: 2, fillColor: '#ECEAE4', fillOpacity: 1 }).addTo(detailMapInstance);
  L.circleMarker(latlngs[latlngs.length - 1], { radius: 7, color: '#FFFFFF', weight: 2, fillColor: '#FF5516', fillOpacity: 1 }).addTo(detailMapInstance);
  detailMapInstance.fitBounds(poly.getBounds(), { padding: [22, 22] });
  requestAnimationFrame(() => detailMapInstance && detailMapInstance.invalidateSize());
}

export const RUN_WORKOUT_TYPES = {
  'Easy Run': { stravaWorkoutType: 0, targetDesc: 'Pace santai zona Z2, bangun daya tahan aerobik.' },
  'Tempo': { stravaWorkoutType: 3, targetDesc: 'Pace stabil menantang (Z3-Z4) untuk tahan kecepatan.' },
  'Interval': { stravaWorkoutType: 3, targetDesc: 'Lari cepat berulang + jeda pemulihan (tekan Lap tiap interval).' },
  'Long Run': { stravaWorkoutType: 2, targetDesc: 'Jarak jauh konsisten membangun ketahanan kaki & mental.' },
  'Recovery': { stravaWorkoutType: 0, targetDesc: 'Jogging ringan Z1 untuk pemulihan otot.' },
  'Race': { stravaWorkoutType: 1, targetDesc: 'Upaya maksimal / Time Trial target PB.' }
};

export class LiveGpsTracker {
  constructor({ mapContainerId, onTick }) {
    this.mapContainerId = mapContainerId;
    this.onTick = onTick;
    this.map = null;
    this.polyline = null;
    this.marker = null;
    this.watchId = null;
    this.timerInterval = null;
    this.bgSyncInterval = null;

    this.state = 'idle';
    this.sport = 'Run';
    this.runType = 'Easy Run';
    this.points = [];
    this.splits = [];
    this.manualLaps = [];
    this.nextSplitKm = 1;
    this.lastSplitElapsed = 0;
    this.lastSplitAlt = null;
    this.lastLapElapsed = 0;
    this.lastLapDist = 0;

    this.distanceKm = 0;
    this.elevGain = 0;
    this.accuracy = null;
    this.currentSpeedKmh = 0;
    this.currentPaceSec = 0;
    this.startedAt = null;
    this.elapsedBeforePause = 0;
    this.resumedAt = null;
  }

  initMap() {
    if (this.map) {
      requestAnimationFrame(() => this.map && this.map.invalidateSize());
      return;
    }
    const el = document.getElementById(this.mapContainerId);
    if (!el) return;

    this.map = L.map(el, { zoomControl: false, attributionControl: false, preferCanvas: true }).setView([-6.2, 106.816666], 15);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(this.map);
    this.polyline = L.polyline([], { color: '#FF5516', weight: 4.5, opacity: 0.96, lineJoin: 'round' }).addTo(this.map);
    this.marker = L.circleMarker([-6.2, 106.816666], { radius: 7, color: '#FFFFFF', weight: 2.5, fillColor: '#FF5516', fillOpacity: 1 }).addTo(this.map);
  }

  async restoreIfActiveInBackground() {
    if (!hasNativeBgGps()) return false;
    const snap = await getNativeGpsSnapshot();
    if (!snap || !snap.active) return false;
    this.initMap();
    this._applyBgSnapshot(snap);
    this._startBgPolling();
    return true;
  }

  _applyBgSnapshot(snap) {
    this.state = snap.state || 'running';
    this.sport = snap.sport || this.sport;
    this.runType = snap.runType || this.runType;
    this.startedAt = snap.startedAt || this.startedAt;
    this.distanceKm = snap.distanceKm || 0;
    this.elevGain = snap.elevGain || 0;
    this.accuracy = snap.accuracy != null ? snap.accuracy : this.accuracy;
    this.currentSpeedKmh = snap.speedKmh || 0;
    this.currentPaceSec = this.currentSpeedKmh > 0.5 ? Math.round(3600 / this.currentSpeedKmh) : 0;
    this.elapsedBeforePause = snap.durationSec || 0;
    this.resumedAt = Date.now();
    this.points = Array.isArray(snap.points) ? snap.points : [];
    if (!this.manualLaps.length && Array.isArray(snap.splits)) this.splits = snap.splits;

    if (this.map && this.polyline && this.marker && this.points.length) {
      const latlngs = this.points.map((p) => [p.lat, p.lng]);
      this.polyline.setLatLngs(latlngs);
      const last = latlngs[latlngs.length - 1];
      this.marker.setLatLng(last);
      this.map.panTo(last, { animate: false });
    }
    this._emit();
  }

  _startBgPolling() {
    clearInterval(this.bgSyncInterval);
    this.bgSyncInterval = setInterval(async () => {
      const snap = await getNativeGpsSnapshot();
      if (snap && snap.active) this._applyBgSnapshot(snap);
    }, 1000);
  }

  getElapsedSec() {
    if (this.state === 'idle') return 0;
    if (this.state === 'paused') return this.elapsedBeforePause;
    if (hasNativeBgGps()) return this.elapsedBeforePause;
    return this.elapsedBeforePause + (Date.now() - this.resumedAt) / 1000;
  }

  estimatedKcal(weightKg = 68) {
    const met = this.sport === 'Ride' ? 7.8 : this.sport === 'Walk' ? 3.8 : 9.8;
    return Math.round(met * weightKg * (this.getElapsedSec() / 3600));
  }

  estimatedCadence() {
    if (this.state !== 'running' || this.currentSpeedKmh < 2.2) return 0;
    if (this.sport === 'Ride') return Math.min(105, Math.max(60, Math.round(58 + this.currentSpeedKmh * 1.4)));
    if (this.sport === 'Walk') return Math.min(138, Math.max(95, Math.round(92 + this.currentSpeedKmh * 7)));
    return Math.min(198, Math.max(148, Math.round(142 + this.currentSpeedKmh * 3.1)));
  }

  markLap() {
    if (this.state !== 'running') return;
    hapticTap('heavy');
    const nowSec = this.getElapsedSec();
    const lapDur = Math.max(1, nowSec - this.lastLapElapsed);
    const lapDist = Math.max(0.02, this.distanceKm - this.lastLapDist);
    this.manualLaps.push({
      km: `L${this.manualLaps.length + 1}`,
      timeSec: Math.round(lapDur),
      paceSec: Math.round(lapDur / lapDist),
      elevDelta: 0
    });
    this.lastLapElapsed = nowSec;
    this.lastLapDist = this.distanceKm;
    this._emit();
  }

  async start() {
    const ok = await ensureLocationPermission();
    if (!ok) throw new Error('Izin lokasi GPS belum diberikan.');
    this.initMap();
    await hapticTap('medium');

    this.state = 'running';
    this.points = [];
    this.splits = [];
    this.manualLaps = [];
    this.nextSplitKm = 1;
    this.lastSplitElapsed = 0;
    this.lastSplitAlt = null;
    this.lastLapElapsed = 0;
    this.lastLapDist = 0;
    this.distanceKm = 0;
    this.elevGain = 0;
    this.currentSpeedKmh = 0;
    this.currentPaceSec = 0;
    this.startedAt = Date.now();
    this.elapsedBeforePause = 0;
    this.resumedAt = Date.now();
    if (this.polyline) this.polyline.setLatLngs([]);

    if (hasNativeBgGps()) {
      await startNativeBgGps(this.sport, this.runType);
      this._startBgPolling();
    } else {
      this.watchId = await startGpsWatch((pt) => this._handlePoint(pt), (err) => console.warn('GPS:', err));
      clearInterval(this.timerInterval);
      this.timerInterval = setInterval(() => this._emit(), 1000);
    }
    this._emit();
  }

  async pause() {
    if (this.state !== 'running') return;
    await hapticTap('light');
    this.elapsedBeforePause = this.getElapsedSec();
    this.state = 'paused';
    if (hasNativeBgGps()) await pauseNativeBgGps();
    else { await stopGpsWatch(this.watchId); this.watchId = null; clearInterval(this.timerInterval); }
    this._emit();
  }

  async resume() {
    if (this.state !== 'paused') return;
    await hapticTap('medium');
    this.state = 'running';
    this.resumedAt = Date.now();
    if (hasNativeBgGps()) await resumeNativeBgGps();
    else {
      this.watchId = await startGpsWatch((pt) => this._handlePoint(pt), (err) => console.warn('GPS:', err));
      clearInterval(this.timerInterval);
      this.timerInterval = setInterval(() => this._emit(), 1000);
    }
    this._emit();
  }

  async stopAndCollect(weightKg = 68) {
    await hapticTap('success');
    if (hasNativeBgGps()) {
      clearInterval(this.bgSyncInterval);
      const finalSnap = await stopNativeBgGps();
      if (finalSnap) this._applyBgSnapshot(finalSnap);
      await clearNativeGpsSnapshot();
    } else {
      await stopGpsWatch(this.watchId);
      this.watchId = null;
      clearInterval(this.timerInterval);
    }

    const durationSec = Math.round(this.getElapsedSec());
    const baseSplits = this.manualLaps.length ? [...this.manualLaps] : [...this.splits];
    if (!this.manualLaps.length) {
      const remKm = this.distanceKm - (this.nextSplitKm - 1);
      if (remKm >= 0.15 && durationSec > this.lastSplitElapsed) {
        const remSec = durationSec - this.lastSplitElapsed;
        baseSplits.push({ km: `${(this.nextSplitKm - 1 + remKm).toFixed(2)}`, timeSec: Math.round(remSec), paceSec: Math.round(remSec / remKm), elevDelta: 0 });
      }
    }

    const avgPaceSec = this.distanceKm > 0.05 ? Math.round(durationSec / this.distanceKm) : 0;
    const avgSpeedKmh = durationSec > 0 ? Math.round((this.distanceKm / (durationSec / 3600)) * 10) / 10 : 0;
    const wtMeta = RUN_WORKOUT_TYPES[this.runType] || RUN_WORKOUT_TYPES['Easy Run'];
    const session = {
      id: 'gps_' + Date.now(),
      sport: this.sport,
      runType: this.runType,
      workoutTypeCode: wtMeta.stravaWorkoutType,
      source: 'Velox GPS',
      title: `${this.runType} (${this.sport === 'Ride' ? 'Sepeda' : this.sport === 'Walk' ? 'Jalan' : 'Lari'})`,
      startedAt: this.startedAt || Date.now(),
      durationSec,
      distanceKm: Math.round(this.distanceKm * 100) / 100,
      avgPaceSec,
      avgSpeedKmh,
      cadence: this.estimatedCadence(),
      elevGain: Math.round(this.elevGain),
      kcal: this.estimatedKcal(weightKg),
      avgHr: null,
      maxHr: null,
      splits: baseSplits,
      points: decimatePoints(this.points, 320),
      stravaSynced: false,
      stravaId: null
    };

    this.state = 'idle';
    this.points = [];
    this.splits = [];
    this.manualLaps = [];
    this.distanceKm = 0;
    this.elevGain = 0;
    this.currentSpeedKmh = 0;
    this.currentPaceSec = 0;
    this._emit();
    return session;
  }

  _handlePoint(pt) {
    this.accuracy = Math.round(pt.acc || 0);
    if (this.points.length > 0 && pt.acc > 28) { this._emit(); return; }
    const prev = this.points[this.points.length - 1];
    if (prev) {
      const dKm = haversineKm(prev.lat, prev.lng, pt.lat, pt.lng);
      const dtSec = Math.max(0.5, (pt.ts - prev.ts) / 1000);
      const instSpeedKmh = (dKm / dtSec) * 3600;
      if (dKm < 0.002 || instSpeedKmh > 55) { this._emit(); return; }
      this.distanceKm += dKm;

      // Rolling 15-second window for responsive & accurate pace (fixes 9-11 min/km lag!)
      const recentPts = [...this.points, pt].filter((x) => pt.ts - x.ts <= 15000);
      if (recentPts.length >= 2) {
        let winKm = 0;
        for (let k = 1; k < recentPts.length; k++) winKm += haversineKm(recentPts[k - 1].lat, recentPts[k - 1].lng, recentPts[k].lat, recentPts[k].lng);
        const winHrs = Math.max(1, (recentPts[recentPts.length - 1].ts - recentPts[0].ts)) / 3600000;
        this.currentSpeedKmh = winKm / winHrs;
      } else {
        this.currentSpeedKmh = instSpeedKmh;
      }
      this.currentPaceSec = this.currentSpeedKmh > 0.5 ? Math.round(3600 / this.currentSpeedKmh) : 0;

      if (pt.alt && prev.alt && pt.alt - prev.alt > 0.6 && pt.alt - prev.alt < 18) this.elevGain += pt.alt - prev.alt;

      if (this.distanceKm >= this.nextSplitKm) {
        const nowElapsed = this.getElapsedSec();
        const splitTime = Math.max(1, nowElapsed - this.lastSplitElapsed);
        const elevDelta = this.lastSplitAlt != null && pt.alt != null ? pt.alt - this.lastSplitAlt : 0;
        this.splits.push({ km: this.nextSplitKm, timeSec: Math.round(splitTime), paceSec: Math.round(splitTime), elevDelta });
        this.nextSplitKm++;
        this.lastSplitElapsed = nowElapsed;
        this.lastSplitAlt = pt.alt;
        hapticTap('heavy');
      }
    } else {
      this.lastSplitAlt = pt.alt;
    }

    this.points.push(pt);
    if (this.map && this.polyline && this.marker) {
      const latlng = [pt.lat, pt.lng];
      this.polyline.addLatLng(latlng);
      this.marker.setLatLng(latlng);
      this.map.panTo(latlng, { animate: true });
    }
    this._emit();
  }

  _emit() {
    if (this.onTick) {
      this.onTick({
        state: this.state,
        sport: this.sport,
        runType: this.runType,
        durationSec: this.getElapsedSec(),
        distanceKm: this.distanceKm,
        elevGain: this.elevGain,
        accuracy: this.accuracy,
        speedKmh: this.currentSpeedKmh,
        currentPaceSec: this.currentPaceSec,
        cadence: this.estimatedCadence(),
        splits: this.manualLaps.length ? [...this.manualLaps] : [...this.splits],
        pointsCount: this.points.length
      });
    }
  }
}
