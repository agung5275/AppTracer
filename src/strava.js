import { API_BASE, isNative, openOAuthUrl, closeExternalBrowser } from './native.js';

const STRAVA_ENDPOINT = `${API_BASE}/.netlify/functions/strava`;
const SYNC_ENDPOINT = `${API_BASE}/.netlify/functions/sync`;

export function decodePolyline(encoded) {
  if (!encoded || typeof encoded !== 'string') return [];
  const points = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    let b, shift = 0, result = 0;
    do { b = encoded.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    shift = 0; result = 0;
    do { b = encoded.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

export async function checkStravaServerEnv() {
  try {
    const res = await fetch(STRAVA_ENDPOINT);
    const data = await res.json();
    return !!(data && data.hasServerEnv);
  } catch (_) {
    return false;
  }
}

export function buildStravaOAuthUrl(clientId) {
  const state = isNative()
    ? 'native'
    : 'web:' + encodeURIComponent(window.location.origin + window.location.pathname);
  const url = new URL(STRAVA_ENDPOINT);
  url.searchParams.set('action', 'auth');
  if (clientId) url.searchParams.set('client_id', clientId.trim());
  url.searchParams.set('state', state);
  return url.toString();
}

export async function startStravaConnect(stravaSettings) {
  const url = buildStravaOAuthUrl(stravaSettings.clientId);
  await openOAuthUrl(url);
}

export async function processStravaDeepLink(urlStr, stravaSettings) {
  await closeExternalBrowser();
  const parsed = new URL(urlStr.replace('ferro://', 'https://velox.local/'));
  const err = parsed.searchParams.get('error');
  if (err) throw new Error('Otorisasi Strava ditolak: ' + err);

  const sessionRaw = parsed.searchParams.get('session');
  if (sessionRaw) {
    const sess = JSON.parse(decodeURIComponent(sessionRaw));
    return {
      accessToken: sess.access_token,
      refreshToken: sess.refresh_token,
      expiresAt: sess.expires_at,
      athlete: sess.athlete || null
    };
  }

  const code = parsed.searchParams.get('code');
  if (!code) return null;

  const res = await fetch(STRAVA_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'exchange',
      client_id: stravaSettings.clientId || undefined,
      client_secret: stravaSettings.clientSecret || undefined,
      code
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.message || data.error || 'Gagal menukar token Strava. Periksa Client ID & Secret.');
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_at,
    athlete: data.athlete ? {
      id: data.athlete.id,
      firstname: data.athlete.firstname,
      lastname: data.athlete.lastname,
      profile: data.athlete.profile
    } : null
  };
}

export async function ensureFreshStravaToken(stravaSettings, saveCb) {
  if (!stravaSettings.accessToken) throw new Error('Akun Strava belum terhubung.');
  const nowSec = Math.floor(Date.now() / 1000);
  if (stravaSettings.expiresAt && stravaSettings.expiresAt - nowSec > 120) return stravaSettings.accessToken;
  if (!stravaSettings.refreshToken) return stravaSettings.accessToken;

  const res = await fetch(STRAVA_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'refresh',
      client_id: stravaSettings.clientId || undefined,
      client_secret: stravaSettings.clientSecret || undefined,
      refresh_token: stravaSettings.refreshToken
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(data.error || 'Token Strava kedaluwarsa, sambungkan ulang.');
  stravaSettings.accessToken = data.access_token;
  stravaSettings.refreshToken = data.refresh_token || stravaSettings.refreshToken;
  stravaSettings.expiresAt = data.expires_at;
  if (saveCb) saveCb();
  return stravaSettings.accessToken;
}

export function buildGpxXml(session) {
  const sportLabel = session.sport === 'Ride' ? 'cycling' : session.sport === 'Walk' ? 'walking' : 'running';
  const startIso = new Date(session.startedAt || Date.now()).toISOString();
  const safeName = String(session.title || 'Velox Run').replace(/[<>&]/g, '');
  const pts = (session.points || []).map((p) => {
    const t = new Date(p.ts || Date.now()).toISOString();
    const ele = p.alt != null ? `<ele>${Number(p.alt).toFixed(1)}</ele>` : '';
    return `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">${ele}<time>${t}</time></trkpt>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Velox Sport App" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${safeName}</name><time>${startIso}</time></metadata>
  <trk>
    <name>${safeName}</name>
    <type>${sportLabel}</type>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>`;
}

export async function uploadGpsSessionToStrava(session, stravaSettings, saveCb) {
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  if (session.points && session.points.length >= 2) {
    const gpx = buildGpxXml(session);
    const res = await fetch(STRAVA_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'upload_gpx',
        access_token: accessToken,
        gpx,
        name: session.title || `Velox ${session.sport}`,
        sport_type: session.sport || 'Run',
        workout_type: session.workoutTypeCode != null ? session.workoutTypeCode : undefined,
        description: `Tracked with Velox (${session.runType || session.sport || 'Run'}) · ${(session.distanceKm || 0).toFixed(2)} km · ${session.kcal || 0} kcal`
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || data.message || 'Gagal upload GPX ke Strava.');
    return data;
  }

  return await createManualStravaActivity({
    name: session.title || `Velox ${session.sport}`,
    sport_type: session.sport || 'Run',
    start_date_local: new Date(session.startedAt || Date.now()).toISOString(),
    elapsed_time: Math.max(60, Math.round(session.durationSec || 600)),
    distance: Math.round((session.distanceKm || 0) * 1000),
    description: 'Logged via Velox Sport'
  }, stravaSettings, saveCb);
}

export async function createManualStravaActivity(payload, stravaSettings, saveCb) {
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  const res = await fetch(STRAVA_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create_activity', access_token: accessToken, ...payload })
  });
  const data = await res.json();
  if (!res.ok || data.errors || data.error) throw new Error(data.message || data.error || 'Gagal mencatat ke Strava.');
  return data;
}

export async function fetchStravaActivities(stravaSettings, saveCb, perPage = 50, page = 1) {
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  const res = await fetch(STRAVA_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'activities', access_token: accessToken, per_page: perPage, page })
  });
  const data = await res.json();
  if (!res.ok || !Array.isArray(data)) throw new Error((data && (data.message || data.error)) || 'Gagal mengambil aktivitas Strava.');
  return data;
}

export async function fetchStravaHistoryArchive(stravaSettings, saveCb, maxPages = 4, onProgress) {
  const all = [];
  const perPage = 50;
  for (let p = 1; p <= maxPages; p++) {
    if (onProgress) onProgress(p, all.length);
    const batch = await fetchStravaActivities(stravaSettings, saveCb, perPage, p);
    if (!batch.length) break;
    all.push(...batch);
    if (batch.length < perPage) break;
  }
  return all;
}

export async function fetchStravaActivityDetail(activityId, stravaSettings, saveCb) {
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  // Try direct Strava API v3 first (supports CORS with Bearer token, faster & avoids proxy bottleneck), fallback to proxy
  try {
    const directRes = await fetch(`https://www.strava.com/api/v3/activities/${encodeURIComponent(activityId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (directRes.ok) return await directRes.json();
  } catch (_) {}
  const res = await fetch(STRAVA_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'activity_detail', access_token: accessToken, activity_id: activityId })
  });
  const data = await res.json();
  if (!res.ok || data.errors) throw new Error((data && data.message) || 'Gagal memuat detail split Strava.');
  return data;
}

export async function fetchStravaActivityStreams(activityId, stravaSettings, saveCb) {
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  let data = null;
  try {
    const directRes = await fetch(
      `https://www.strava.com/api/v3/activities/${encodeURIComponent(activityId)}/streams?keys=latlng,altitude&key_by_type=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (directRes.ok) data = await directRes.json();
  } catch (_) {}

  if (!data) {
    try {
      const res = await fetch(STRAVA_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'activity_streams', access_token: accessToken, activity_id: activityId })
      });
      if (res.ok) data = await res.json();
    } catch (_) {}
  }

  const latlngArr = data && data.latlng && Array.isArray(data.latlng.data)
    ? data.latlng.data
    : (Array.isArray(data) ? (data.find((s) => s.type === 'latlng') || {}).data : null);
  const altArr = data && data.altitude && Array.isArray(data.altitude.data)
    ? data.altitude.data
    : (Array.isArray(data) ? (data.find((s) => s.type === 'altitude') || {}).data : null);

  if (!Array.isArray(latlngArr) || latlngArr.length < 2) return { points: [], elevGain: 0 };

  let elevGain = 0;
  let prevAlt = null;
  const points = latlngArr
    .map((pair, idx) => {
      if (!Array.isArray(pair) || pair.length < 2) return null;
      const alt = Array.isArray(altArr) && Number.isFinite(altArr[idx]) ? altArr[idx] : 0;
      if (Array.isArray(altArr) && Number.isFinite(altArr[idx])) {
        if (prevAlt !== null && alt - prevAlt > 0.4 && alt - prevAlt < 12) elevGain += alt - prevAlt;
        prevAlt = alt;
      }
      return { lat: pair[0], lng: pair[1], alt: Math.round(alt * 10) / 10 };
    })
    .filter(Boolean);

  return { points, elevGain: Math.round(elevGain) };
}

export async function fetchStravaAthleteProfile(stravaSettings, saveCb) {
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  const res = await fetch(STRAVA_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'athlete_profile', access_token: accessToken })
  });
  const data = await res.json();
  if (!res.ok || data.errors) throw new Error((data && data.message) || 'Gagal memuat profil atlet Strava.');
  return data;
}

export async function updateStravaAthleteWeight(weightKg, stravaSettings, saveCb) {
  if (!weightKg || weightKg < 25 || weightKg > 250) return null;
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  const res = await fetch(STRAVA_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_athlete', access_token: accessToken, weight: weightKg })
  });
  return await res.json().catch(() => null);
}

export async function pullCloudSyncState(stravaSettings, saveCb) {
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  const res = await fetch(SYNC_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pull', access_token: accessToken })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) {
    throw new Error((data && data.error) || `Server sync bermasalah (HTTP ${res.status}). Coba lagi atau pakai Kode Sync.`);
  }
  return data;
}

export async function pushCloudSyncState(snapshot, stravaSettings, saveCb) {
  const accessToken = await ensureFreshStravaToken(stravaSettings, saveCb);
  const res = await fetch(SYNC_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'push', access_token: accessToken, snapshot })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) {
    throw new Error((data && data.error) || `Gagal menyimpan sync ke server (HTTP ${res.status}).`);
  }
  return data;
}

export function mergeVeloxSnapshots(local, remote) {
  if (!remote || typeof remote !== 'object') return local;
  const preferRemote = (remote.syncedAt || remote.updatedAt || 0) >= (local.updatedAt || 0);

  // Merge dailyLogs (tinggi badan, berat badan, tidur, skipping, treadmill, lari)
  const mergedLogs = { ...(local.dailyLogs || {}) };
  Object.entries(remote.dailyLogs || {}).forEach(([dk, rDay]) => {
    const lDay = mergedLogs[dk];
    if (!lDay) { mergedLogs[dk] = rDay; return; }
    const lCardio = lDay.cardio || {};
    const rCardio = rDay.cardio || {};
    const mergeArr = (a, b) => {
      const aa = Array.isArray(a) ? a : [];
      const bb = Array.isArray(b) ? b : [];
      return bb.length > aa.length ? bb : (aa.length > bb.length ? aa : (preferRemote ? bb : aa));
    };
    mergedLogs[dk] = {
      cardio: {
        skipping: mergeArr(lCardio.skipping, rCardio.skipping),
        lari: mergeArr(lCardio.lari, rCardio.lari),
        treadmill: mergeArr(lCardio.treadmill, rCardio.treadmill)
      },
      cardioSets: { ...(lDay.cardioSets || {}), ...(rDay.cardioSets || {}) },
      sleep: preferRemote ? (rDay.sleep ?? lDay.sleep) : (lDay.sleep ?? rDay.sleep),
      height: preferRemote ? (rDay.height ?? lDay.height) : (lDay.height ?? rDay.height),
      weight: preferRemote ? (rDay.weight ?? lDay.weight) : (lDay.weight ?? rDay.weight)
    };
  });

  // Merge workoutSessions (exercises & sets)
  const mergedWorkouts = { ...(local.workoutSessions || {}) };
  Object.entries(remote.workoutSessions || {}).forEach(([dk, rSess]) => {
    const lSess = mergedWorkouts[dk];
    if (!lSess) { mergedWorkouts[dk] = rSess; return; }
    const lCount = (lSess.exercises || []).reduce((a, e) => a + (e.sets ? e.sets.length : 0), 0);
    const rCount = (rSess.exercises || []).reduce((a, e) => a + (e.sets ? e.sets.length : 0), 0);
    if (rCount > lCount || (rCount === lCount && preferRemote)) mergedWorkouts[dk] = rSess;
  });

  // Merge gpsSessions (deduplicate by stravaId or id)
  const seenIds = new Set();
  const seenStrava = new Set();
  const mergedGps = [];
  const pushGps = (list) => {
    (list || []).forEach((g) => {
      if (!g || !g.id) return;
      if (g.stravaId && seenStrava.has(g.stravaId)) return;
      if (seenIds.has(g.id)) return;
      seenIds.add(g.id);
      if (g.stravaId) seenStrava.add(g.stravaId);
      mergedGps.push(g);
    });
  };
  if (preferRemote) { pushGps(remote.gpsSessions); pushGps(local.gpsSessions); }
  else { pushGps(local.gpsSessions); pushGps(remote.gpsSessions); }
  mergedGps.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));

  return {
    dailyLogs: mergedLogs,
    workoutSessions: mergedWorkouts,
    exerciseHistory: { ...(local.exerciseHistory || {}), ...(remote.exerciseHistory || {}) },
    exerciseTargets: { ...(local.exerciseTargets || {}), ...(remote.exerciseTargets || {}) },
    cardioTargets: { ...(local.cardioTargets || {}), ...(remote.cardioTargets || {}) },
    cardioSettings: { ...(local.cardioSettings || {}), ...(remote.cardioSettings || {}) },
    appSettings: { ...(local.appSettings || {}), ...(remote.appSettings || {}) },
    weekPlan: preferRemote && Array.isArray(remote.weekPlan) ? remote.weekPlan : local.weekPlan,
    schedule: preferRemote && Array.isArray(remote.schedule) ? remote.schedule : local.schedule,
    gpsSessions: mergedGps.slice(0, 250),
    updatedAt: Math.max(local.updatedAt || 0, remote.syncedAt || remote.updatedAt || Date.now())
  };
}
