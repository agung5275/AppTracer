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

// Ramer-Douglas-Peucker simplification preserves turns, loops, and tight corners accurately
function perpendicularDistDeg(pt, a, b) {
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;
  if (dx === 0 && dy === 0) return Math.hypot(pt.lng - a.lng, pt.lat - a.lat);
  const t = ((pt.lng - a.lng) * dx + (pt.lat - a.lat) * dy) / (dx * dx + dy * dy);
  const clamped = Math.max(0, Math.min(1, t));
  return Math.hypot(pt.lng - (a.lng + clamped * dx), pt.lat - (a.lat + clamped * dy));
}

function rdpFilter(points, eps) {
  if (points.length <= 2) return points;
  let maxD = 0;
  let maxIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistDeg(points[i], first, last);
    if (d > maxD) { maxD = d; maxIdx = i; }
  }
  if (maxD > eps) {
    const left = rdpFilter(points.slice(0, maxIdx + 1), eps);
    const right = rdpFilter(points.slice(maxIdx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

export function decimatePoints(points, maxPts = 360) {
  if (!Array.isArray(points) || points.length <= maxPts) return points || [];
  let eps = 0.000018; // ~2m tolerance preserves sharp loops
  let simplified = rdpFilter(points, eps);
  while (simplified.length > maxPts && eps < 0.0005) {
    eps *= 1.45;
    simplified = rdpFilter(points, eps);
  }
  if (simplified.length <= maxPts) return simplified;
  const step = (simplified.length - 1) / (maxPts - 1);
  const out = [];
  for (let i = 0; i < maxPts; i++) out.push(simplified[Math.round(i * step)]);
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
    y: offsetY + (maxLat - p.lat) * scale,
    alt: p.alt || 0
  }));
}

// Project GPS points onto an interactive 3D isometric terrain stage
export function projectPoints3D(points, width, height, { yawDeg = -32, pitchDeg = 54, elevScale = 0.22, pad = 16 } = {}) {
  if (!points || points.length < 2) return { path: [], ground: [], gridLines: [] };
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const alts = points.map((p) => Number(p.alt || 0));
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const minAlt = Math.min(...alts), maxAlt = Math.max(...alts);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));

  const spanX = Math.max((maxLng - minLng) * cosLat, 0.00018);
  const spanY = Math.max(maxLat - minLat, 0.00018);
  const maxSpan = Math.max(spanX, spanY);
  const altSpan = Math.max(8, maxAlt - minAlt);

  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch), sinP = Math.sin(pitch);

  const projectUnit = (nx, ny, nz) => {
    const rx = nx * cosY - ny * sinY;
    const ry = nx * sinY + ny * cosY;
    const sx = rx;
    const sy = ry * cosP - nz * sinP;
    return { sx, sy };
  };

  // Sample grid corners + route to fit viewport nicely
  const normPts = points.map((p) => {
    const nx = (((p.lng - minLng) * cosLat) / maxSpan - (spanX / maxSpan) * 0.5) * 1.5;
    const ny = -(((p.lat - minLat) / maxSpan) - (spanY / maxSpan) * 0.5) * 1.5;
    const nz = ((Number(p.alt || 0) - minAlt) / altSpan) * elevScale + 0.08;
    return { nx, ny, nz };
  });

  const gridLines = [];
  for (let g = -1; g <= 1; g += 0.5) {
    gridLines.push([projectUnit(-1.05, g * 1.05, 0), projectUnit(1.05, g * 1.05, 0)]);
    gridLines.push([projectUnit(g * 1.05, -1.05, 0), projectUnit(g * 1.05, 1.05, 0)]);
  }

  const allRaw = [
    ...normPts.map((u) => projectUnit(u.nx, u.ny, u.nz)),
    ...normPts.map((u) => projectUnit(u.nx, u.ny, 0)),
    ...gridLines.flat()
  ];
  const minSx = Math.min(...allRaw.map((p) => p.sx));
  const maxSx = Math.max(...allRaw.map((p) => p.sx));
  const minSy = Math.min(...allRaw.map((p) => p.sy));
  const maxSy = Math.max(...allRaw.map((p) => p.sy));

  const scale = Math.min((width - pad * 2) / Math.max(0.01, maxSx - minSx), (height - pad * 2) / Math.max(0.01, maxSy - minSy));
  const offX = (width - (maxSx - minSx) * scale) / 2 - minSx * scale;
  const offY = (height - (maxSy - minSy) * scale) / 2 - minSy * scale;

  const mapPt = (p) => ({ x: offX + p.sx * scale, y: offY + p.sy * scale });
  return {
    path: normPts.map((u) => mapPt(projectUnit(u.nx, u.ny, u.nz))),
    ground: normPts.map((u) => mapPt(projectUnit(u.nx, u.ny, 0))),
    gridLines: gridLines.map(([a, b]) => [mapPt(a), mapPt(b)])
  };
}

export function draw3DRouteOnContext(ctx, points, { x = 0, y = 0, width = 360, height = 220, yawDeg = -32, pitchDeg = 54, lightTheme = false } = {}) {
  ctx.save();
  ctx.translate(x, y);
  const { path, ground, gridLines } = projectPoints3D(points, width, height, { yawDeg, pitchDeg, pad: 18 });
  if (path.length < 2) {
    ctx.strokeStyle = lightTheme ? 'rgba(13,13,16,0.16)' : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(24, height * 0.55);
    ctx.lineTo(width - 24, height * 0.45);
    ctx.stroke();
    ctx.restore();
    return false;
  }

  // 1. Perspective 3D Grid Base
  ctx.strokeStyle = lightTheme ? 'rgba(13,13,16,0.09)' : 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  gridLines.forEach(([a, b]) => {
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  });

  // 2. Ground shadow track
  ctx.strokeStyle = lightTheme ? 'rgba(13,13,16,0.18)' : 'rgba(0,0,0,0.65)';
  ctx.lineWidth = Math.max(4, width * 0.014);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ground.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();

  // 3. Translucent Elevation Curtain (vertical struts connecting ground to 3D elevated route)
  const stride = Math.max(1, Math.floor(path.length / 44));
  ctx.strokeStyle = 'rgba(255, 85, 22, 0.24)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < path.length; i += stride) {
    ctx.beginPath();
    ctx.moveTo(ground[i].x, ground[i].y);
    ctx.lineTo(path[i].x, path[i].y);
    ctx.stroke();
  }

  // 4. Elevated 3D Glowing Route Polyline
  ctx.shadowColor = 'rgba(255, 85, 22, 0.55)';
  ctx.shadowBlur = Math.max(8, width * 0.025);
  ctx.strokeStyle = '#FF5516';
  ctx.lineWidth = Math.max(3.5, width * 0.013);
  ctx.beginPath();
  path.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();
  ctx.shadowBlur = 0;

  // 5. Start & Finish 3D Pin Stems
  const sTop = path[0], sBot = ground[0];
  const fTop = path[path.length - 1], fBot = ground[ground.length - 1];
  const pinR = Math.max(4.5, width * 0.014);
  [[sTop, sBot, '#ECEAE4', '#09090B'], [fTop, fBot, '#FF5516', '#FFFFFF']].forEach(([top, bot, fill, stroke]) => {
    ctx.strokeStyle = fill;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(bot.x, bot.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(top.x, top.y, pinR, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  });

  ctx.restore();
  return true;
}

export function renderRouteSvgThumbnail(points, width = 88, height = 64) {
  const { path, ground, gridLines } = projectPoints3D(points || [], width, height, { yawDeg: -30, pitchDeg: 56, pad: 7 });
  if (path.length < 2) {
    return `<svg viewBox="0 0 ${width} ${height}" class="gps-mini-svg"><line x1="12" y1="${height / 2}" x2="${width - 12}" y2="${height / 2}" stroke="rgba(255,85,22,0.35)" stroke-width="2" stroke-dasharray="4 4"/></svg>`;
  }
  const pathStr = path.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const groundStr = ground.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const gridSvg = gridLines.slice(0, 6).map(([a, b]) =>
    `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="rgba(255,255,255,0.08)" stroke-width="0.7"/>`
  ).join('');
  const first = path[0], last = path[path.length - 1];
  return `<svg viewBox="0 0 ${width} ${height}" class="gps-mini-svg">
    ${gridSvg}
    <polyline points="${groundStr}" fill="none" stroke="rgba(0,0,0,0.45)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${pathStr}" fill="none" stroke="#FF5516" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${first.x.toFixed(1)}" cy="${first.y.toFixed(1)}" r="2.6" fill="#ECEAE4"/>
    <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3" fill="#FF5516" stroke="#FFFFFF" stroke-width="1"/>
  </svg>`;
}

export function attach3DRouteViewer(containerId, points, { isLight = false } = {}) {
  const host = document.getElementById(containerId);
  if (!host) return;
  if (!points || points.length < 2) {
    host.innerHTML = '<div style="height:100%; display:flex; align-items:center; justify-content:center; color:var(--text-3); font-size:12px;">Aktivitas indoor / tanpa rute GPS</div>';
    return;
  }
  host.innerHTML = '';
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.cursor = 'grab';
  canvas.style.touchAction = 'none';
  host.appendChild(canvas);

  const hint = document.createElement('div');
  hint.className = 'mockup3d-hint';
  hint.textContent = '3D ROUTE · GESER UNTUK PUTAR';
  host.appendChild(hint);

  let yawDeg = -32;
  let pitchDeg = 54;

  const draw = () => {
    const rect = host.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(280, Math.round(rect.width || 360));
    const h = Math.max(180, Math.round(rect.height || 215));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    draw3DRouteOnContext(ctx, points, { x: 0, y: 0, width: w, height: h, yawDeg, pitchDeg, lightTheme: isLight });
  };

  let dragging = false, lastX = 0, lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    canvas.style.cursor = 'grabbing';
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    yawDeg += (e.clientX - lastX) * 0.45;
    pitchDeg = Math.max(20, Math.min(78, pitchDeg + (e.clientY - lastY) * 0.35));
    lastX = e.clientX; lastY = e.clientY;
    draw();
  });
  const stopDrag = () => { dragging = false; canvas.style.cursor = 'grab'; };
  canvas.addEventListener('pointerup', stopDrag);
  canvas.addEventListener('pointercancel', stopDrag);
  requestAnimationFrame(draw);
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
  const w = 400, h = 96, pad = 8;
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
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" class="detail-pace-svg">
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
  setTimeout(() => {
    if (!detailMapInstance) return;
    detailMapInstance.invalidateSize();
    detailMapInstance.fitBounds(poly.getBounds(), { padding: [22, 22] });
  }, 380);
}

export const RUN_WORKOUT_TYPES = {
  'Easy Run': {
    stravaWorkoutType: 0,
    targetKm: 5,
    paceMinSec: 380,
    paceMaxSec: 440,
    paceLabel: '6\'20" – 7\'20"/km',
    targetZone: 'Z2 · Aerobic Base',
    goalTitle: 'Bangun Kapasitas Aerobik & Efisiensi Lemak',
    targetDesc: 'Pace santai terkontrol (masih bisa bicara kalimat penuh). Jangan kebut agar pemulihan tetap terjaga.',
    coachCue: 'Jaga napas rileks · Cadence ~165–175 spm'
  },
  'Tempo': {
    stravaWorkoutType: 3,
    targetKm: 6,
    paceMinSec: 315,
    paceMaxSec: 350,
    paceLabel: '5\'15" – 5\'50"/km',
    targetZone: 'Z3–Z4 · Lactate Threshold',
    goalTitle: 'Naikkan Ambang Laktat & Tahan Pace Cepat',
    targetDesc: '1 km warmup → 4 km pace stabil menantang → 1 km cooldown. Fokus ritme napas konstan.',
    coachCue: 'Warmup dulu 1 km sebelum masuk pace target'
  },
  'Interval': {
    stravaWorkoutType: 3,
    targetKm: 5,
    paceMinSec: 265,
    paceMaxSec: 310,
    paceLabel: '4\'25" – 5\'10"/km',
    targetZone: 'Z4–Z5 · VO2 Max Speed',
    goalTitle: 'Tingkatkan Kecepatan Puncak & VO2 Max',
    targetDesc: 'Format 6×400m/800m cepat diselingi 90s jog ringan. Tekan tombol Lap di tiap pergantian repetisi.',
    coachCue: 'Tekan tombol Lap tiap selesai interval cepat'
  },
  'Long Run': {
    stravaWorkoutType: 2,
    targetKm: 12,
    paceMinSec: 375,
    paceMaxSec: 435,
    paceLabel: '6\'15" – 7\'15"/km',
    targetZone: 'Z2–Z3 · Endurance Stamina',
    goalTitle: 'Ketahanan Otot Kaki, Sendi & Mental Jarak Jauh',
    targetDesc: 'Mulai lebih lambat 15s/km di 3 km awal. Minum tiap 20–25 menit untuk mencegah drop di akhir.',
    coachCue: 'Simpan tenaga 60% awal · Negative split di 2 km terakhir'
  },
  'Recovery': {
    stravaWorkoutType: 0,
    targetKm: 3.5,
    paceMinSec: 420,
    paceMaxSec: 510,
    paceLabel: '7\'00" – 8\'30"/km',
    targetZone: 'Z1 · Active Recovery',
    goalTitle: 'Alirkan Darah & Segarkan Otot Setelah Sesi Berat',
    targetDesc: 'Sangat santai tanpa target kecepatan. Jika pace terlalu cepat, turunkan agar jantung tetap rendah.',
    coachCue: 'Dilarang ngebut · Fokus langkah ringan & postur tegak'
  },
  'Race': {
    stravaWorkoutType: 1,
    targetKm: 10,
    paceMinSec: 285,
    paceMaxSec: 345,
    paceLabel: '4\'45" – 5\'45"/km',
    targetZone: 'Z4–Z5 · Race Effort / PB',
    goalTitle: 'Eksekusi Maksimal Target Waktu Lomba / Time Trial',
    targetDesc: 'Split per 1 km tercatat otomatis. Jaga pace rata-rata stabil di paruh pertama lalu push di 30% akhir.',
    coachCue: 'Pantau Avg Pace & Split KM untuk kejar PB'
  }
};

export function evaluateRunPaceGuidance(runType, curPaceSec) {
  const cfg = RUN_WORKOUT_TYPES[runType] || RUN_WORKOUT_TYPES['Easy Run'];
  if (!curPaceSec || curPaceSec <= 0 || curPaceSec > 1200) {
    return { status: 'idle', label: 'Menunggu sinyal gerak…' };
  }
  if (curPaceSec < cfg.paceMinSec) {
    return { status: 'fast', label: `▲ Terlalu cepat (target ${cfg.paceLabel})` };
  }
  if (curPaceSec > cfg.paceMaxSec) {
    return { status: 'slow', label: `▼ Naikkan sedikit (target ${cfg.paceLabel})` };
  }
  return { status: 'on', label: `✓ Pace On-Target (${cfg.targetZone.split('·')[0].trim()})` };
}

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
    this.customTargetKm = null;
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
    this.smoothedAlt = null;
    this.accuracy = null;
    this.currentSpeedKmh = 0;
    this.currentPaceSec = 0;
    this.startedAt = null;
    this.elapsedBeforePause = 0;
    this.resumedAt = null;

    // 2D Kalman Filter state for Web/PWA fallback
    this.kalman = { lat: 0, lng: 0, variance: -1, lastMs: 0 };
    this.speedWindow = [];
  }

  initMap() {
    if (this.map) {
      requestAnimationFrame(() => this.map && this.map.invalidateSize());
      setTimeout(() => this.map && this.map.invalidateSize(), 180);
      return;
    }
    const el = document.getElementById(this.mapContainerId);
    if (!el) return;

    this.map = L.map(el, { zoomControl: false, attributionControl: false, preferCanvas: true }).setView([-6.2, 106.816666], 15);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(this.map);
    this.polyline = L.polyline([], { color: '#FF5516', weight: 4.5, opacity: 0.96, lineJoin: 'round' }).addTo(this.map);
    this.marker = L.circleMarker([-6.2, 106.816666], { radius: 7, color: '#FFFFFF', weight: 2.5, fillColor: '#FF5516', fillOpacity: 1 }).addTo(this.map);
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObs = new ResizeObserver(() => {
        if (this.map) this.map.invalidateSize();
      });
      this._resizeObs.observe(el);
    }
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
    this.satUsed = snap.satUsed || 0;
    this.satTotal = snap.satTotal || 0;
    this.multiBand = !!snap.multiBand;
    this.nativeCadence = snap.cadence || 0;
    this.currentSpeedKmh = snap.speedKmh || 0;
    this.currentPaceSec = this.currentSpeedKmh > 0.5 ? Math.round(3600 / this.currentSpeedKmh) : 0;
    this.currentSplitPaceSec = snap.currentSplitPaceSec || this.currentPaceSec || 0;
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
    }, 500);
  }

  getElapsedSec() {
    if (this.state === 'idle') return 0;
    if (this.state === 'paused') return this.elapsedBeforePause;
    if (hasNativeBgGps()) return this.elapsedBeforePause;
    return this.elapsedBeforePause + (Date.now() - this.resumedAt) / 1000;
  }

  dynamicMetForSpeed(speedKmh) {
    if (this.sport === 'Ride') {
      if (speedKmh < 16) return 4.5;
      if (speedKmh < 20) return 6.8;
      if (speedKmh < 25) return 8.5;
      return 10.5;
    }
    // ACSM / Compendium dynamic running & walking MET
    if (speedKmh < 4.5) return 3.3;
    if (speedKmh < 6.2) return 4.3;
    if (speedKmh < 7.4) return 6.0;
    if (speedKmh < 8.4) return 7.2;
    if (speedKmh < 9.6) return 8.8;
    if (speedKmh < 11.2) return 10.0;
    if (speedKmh < 13.0) return 11.5;
    return 12.8;
  }

  estimatedKcal(weightKg = 65, profile = null) {
    const w = Number(weightKg) > 25 ? Number(weightKg) : 65;
    const durSec = this.getElapsedSec();
    if (durSec <= 0) return 0;
    const avgKmh = (this.distanceKm > 0.05 && durSec > 10)
      ? (this.distanceKm / (durSec / 3600))
      : this.currentSpeedKmh;
    const met = this.dynamicMetForSpeed(avgKmh > 0.5 ? avgKmh : (this.sport === 'Walk' ? 4.8 : 7.5));
    let factor = 1.0;
    if (profile && profile.gender === 'F') factor *= 0.92;
    if (profile && Number(profile.age) > 30) {
      factor *= Math.max(0.84, 1.0 - (Number(profile.age) - 30) * 0.0025);
    }
    return Math.round(met * w * (durSec / 3600) * factor);
  }

  estimatedCadence() {
    if (this.nativeCadence > 0 && this.state === 'running') return this.nativeCadence;
    if (this.state !== 'running' || this.currentSpeedKmh < 2.2) return 0;
    if (this.sport === 'Ride') return Math.min(105, Math.max(60, Math.round(58 + this.currentSpeedKmh * 1.4)));
    if (this.sport === 'Walk') return Math.min(138, Math.max(95, Math.round(92 + this.currentSpeedKmh * 7)));
    return Math.min(198, Math.max(148, Math.round(142 + this.currentSpeedKmh * 3.1)));
  }

  markLap() {
    if (this.state !== 'running') return false;
    hapticTap('heavy');
    const nowSec = this.getElapsedSec();
    const lapDur = Math.max(1, nowSec - this.lastLapElapsed);
    const lapDist = Math.max(0.02, this.distanceKm - this.lastLapDist);
    if (lapDist < 0.02) return false;
    this.manualLaps.push({
      km: `L${this.manualLaps.length + 1}`,
      timeSec: Math.round(lapDur),
      paceSec: Math.round(lapDur / lapDist),
      elevDelta: 0
    });
    this.lastLapElapsed = nowSec;
    this.lastLapDist = this.distanceKm;
    this._emit();
    return true;
  }

  async start(opts = {}) {
    const ok = await ensureLocationPermission();
    if (!ok) throw new Error('Izin lokasi GPS belum diberikan.');
    this.initMap();
    await hapticTap('medium');

    this.state = 'running';
    this.voiceCoach = opts.voiceCoach !== false;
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
    this.smoothedAlt = null;
    this.currentSpeedKmh = 0;
    this.currentPaceSec = 0;
    this.startedAt = Date.now();
    this.elapsedBeforePause = 0;
    this.resumedAt = Date.now();
    this.kalman = { lat: 0, lng: 0, variance: -1, lastMs: 0 };
    this.speedWindow = [];
    if (this.polyline) this.polyline.setLatLngs([]);

    if (hasNativeBgGps()) {
      await startNativeBgGps(this.sport, this.runType, this.voiceCoach !== false);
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
    this.currentSpeedKmh = 0;
    this.currentPaceSec = 0;
    if (hasNativeBgGps()) await pauseNativeBgGps();
    else { await stopGpsWatch(this.watchId); this.watchId = null; clearInterval(this.timerInterval); }
    this._emit();
  }

  async resume() {
    if (this.state !== 'paused') return;
    await hapticTap('medium');
    this.state = 'running';
    this.resumedAt = Date.now();
    this.kalman.variance = -1;
    this.speedWindow = [];
    if (hasNativeBgGps()) await resumeNativeBgGps();
    else {
      this.watchId = await startGpsWatch((pt) => this._handlePoint(pt), (err) => console.warn('GPS:', err));
      clearInterval(this.timerInterval);
      this.timerInterval = setInterval(() => this._emit(), 1000);
    }
    this._emit();
  }

  async stopAndCollect(weightKg = 65, profile = null, hrStats = null) {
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
      kcal: this.estimatedKcal(weightKg, profile),
      avgHr: hrStats && hrStats.avgHr ? hrStats.avgHr : null,
      maxHr: hrStats && hrStats.maxHr ? hrStats.maxHr : null,
      splits: baseSplits,
      points: decimatePoints(this.points, 360),
      stravaSynced: false,
      stravaId: null
    };

    this.state = 'idle';
    this.points = [];
    this.splits = [];
    this.manualLaps = [];
    this.distanceKm = 0;
    this.elevGain = 0;
    this.smoothedAlt = null;
    this.currentSpeedKmh = 0;
    this.currentPaceSec = 0;
    this.kalman = { lat: 0, lng: 0, variance: -1, lastMs: 0 };
    this.speedWindow = [];
    this._emit();
    return session;
  }

  _handlePoint(pt) {
    const acc = Math.max(2.5, pt.acc || 25);
    this.accuracy = Math.round(acc);
    const nowMs = pt.ts || Date.now();
    const maxKmh = this.sport === 'Ride' ? 75 : this.sport === 'Walk' ? 16 : 36;
    const sinceLastMs = this.kalman.lastMs > 0 ? Math.max(0, nowMs - this.kalman.lastMs) : 0;

    if (this.points.length > 0 && acc > (sinceLastMs > 12000 ? 34 : 24)) { this._emit(); return; }
    if (this.points.length === 0 && acc > 42) { this._emit(); return; }

    const prev = this.points[this.points.length - 1];
    if (prev) {
      const rawKm = haversineKm(prev.lat, prev.lng, pt.lat, pt.lng);
      const rawDt = Math.max(0.5, (nowMs - prev.ts) / 1000);
      const rawSpeed = (rawKm / rawDt) * 3600;
      if (rawSpeed > maxKmh * 1.25 || (rawKm * 1000 > 45 && acc > 16)) { this._emit(); return; }
    }

    // 2D Accuracy-Adaptive Kalman Filter
    if (this.kalman.variance < 0) {
      this.kalman = { lat: pt.lat, lng: pt.lng, variance: acc * acc, lastMs: nowMs };
    } else {
      const dtSec = Math.max(0.2, (nowMs - this.kalman.lastMs) / 1000);
      const q = this.sport === 'Ride' ? 7.5 : this.sport === 'Walk' ? 1.8 : 4.2;
      this.kalman.variance += dtSec * q * q;
      const k = this.kalman.variance / (this.kalman.variance + acc * acc);
      this.kalman.lat += k * (pt.lat - this.kalman.lat);
      this.kalman.lng += k * (pt.lng - this.kalman.lng);
      this.kalman.variance = (1 - k) * this.kalman.variance;
      this.kalman.lastMs = nowMs;
    }

    const filteredPt = { lat: this.kalman.lat, lng: this.kalman.lng, alt: pt.alt || 0, acc: this.accuracy, ts: nowMs };
    const dopplerMoving = pt.speed != null && pt.speed >= 0.45;
    const dopplerStationary = pt.speed != null && pt.speed < 0.35 && acc <= 18;

    if (prev) {
      const dKm = haversineKm(prev.lat, prev.lng, filteredPt.lat, filteredPt.lng);
      const dMeters = dKm * 1000;
      const dtSec = Math.max(0.5, (nowMs - prev.ts) / 1000);
      const instSpeedKmh = (dKm / dtSec) * 3600;
      const minStep = dopplerStationary ? Math.max(3.0, acc * 0.45) : 1.15;

      if (dMeters < minStep || instSpeedKmh > maxKmh) {
        if (dopplerStationary) { this.currentSpeedKmh = 0; this.currentPaceSec = 0; }
        this._emit();
        return;
      }

      this.distanceKm += dKm;
      this.speedWindow.push({ ts: nowMs, m: dMeters });
      while (this.speedWindow.length && nowMs - this.speedWindow[0].ts > 8000) this.speedWindow.shift();
      const winDist = this.speedWindow.reduce((a, b) => a + b.m, 0);
      const winSec = this.speedWindow.length >= 2
        ? Math.max(1.8, (this.speedWindow[this.speedWindow.length - 1].ts - this.speedWindow[0].ts) / 1000)
        : dtSec;
      const pathSpeed = ((winDist / 1000) / winSec) * 3600;
      const targetSpeed = (dopplerMoving && acc <= 15) ? (pt.speed * 3.6 * 0.58 + pathSpeed * 0.42) : pathSpeed;
      const emaAlpha = Math.abs(targetSpeed - this.currentSpeedKmh) > 2.4 ? 0.58 : 0.34;
      this.currentSpeedKmh = this.currentSpeedKmh > 0 ? (this.currentSpeedKmh * (1 - emaAlpha) + targetSpeed * emaAlpha) : targetSpeed;
      this.currentPaceSec = this.currentSpeedKmh > 0.5 ? Math.round(3600 / this.currentSpeedKmh) : 0;
      const splitDistKm = this.distanceKm - (this.nextSplitKm - 1);
      const splitSec = Math.max(0, this.getElapsedSec() - this.lastSplitElapsed);
      this.currentSplitPaceSec = (splitDistKm >= 0.03 && splitSec >= 1.5)
        ? Math.round(splitSec / splitDistKm)
        : this.currentPaceSec;

      if (pt.alt) {
        if (this.smoothedAlt == null) this.smoothedAlt = pt.alt;
        else {
          const prevAlt = this.smoothedAlt;
          this.smoothedAlt = prevAlt * 0.75 + pt.alt * 0.25;
          const dAlt = this.smoothedAlt - prevAlt;
          if (dAlt > 0.35 && dAlt < 12) this.elevGain += dAlt;
        }
        filteredPt.alt = Math.round(this.smoothedAlt * 10) / 10;
      }

      if (this.distanceKm >= this.nextSplitKm) {
        const nowElapsed = this.getElapsedSec();
        const splitTime = Math.max(1, nowElapsed - this.lastSplitElapsed);
        const elevDelta = this.lastSplitAlt != null && this.smoothedAlt != null ? Math.round(this.smoothedAlt - this.lastSplitAlt) : 0;
        this.splits.push({ km: this.nextSplitKm, timeSec: Math.round(splitTime), paceSec: Math.round(splitTime), elevDelta });
        this.nextSplitKm++;
        this.lastSplitElapsed = nowElapsed;
        this.lastSplitAlt = this.smoothedAlt;
        hapticTap('heavy');
      }
    } else if (pt.alt) {
      this.smoothedAlt = pt.alt;
      this.lastSplitAlt = pt.alt;
    }

    this.points.push(filteredPt);
    if (this.map && this.polyline && this.marker) {
      const latlng = [filteredPt.lat, filteredPt.lng];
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
        satUsed: this.satUsed || 0,
        satTotal: this.satTotal || 0,
        multiBand: !!this.multiBand,
        speedKmh: this.currentSpeedKmh,
        currentPaceSec: this.currentPaceSec,
        currentSplitPaceSec: this.currentSplitPaceSec || this.currentPaceSec || 0,
        cadence: this.estimatedCadence(),
        splits: this.manualLaps.length ? this.manualLaps : this.splits
      });
    }
  }
}
