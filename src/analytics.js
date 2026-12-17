// Open-Source Running Science & Telemetry Engine
// Integrates:
// - Jack Daniels VDOT & Peter Riegel Race Predictor (Runalyze-style)
// - Banister TRIMP & Acute:Chronic Workload Ratio (ACWR)
// - Endurain-style Running Shoe / Gear Mileage Tracker
// - Standard BLE Heart Rate Service (0x180D / 0x2A37) Live Connector

export function calculateVdot(distanceMeters, timeSeconds) {
  if (!(distanceMeters >= 1200) || !(timeSeconds > 120)) return 0;
  const tMin = timeSeconds / 60.0;
  const velMpm = distanceMeters / tMin;
  if (velMpm < 60 || velMpm > 460) return 0;
  const vo2 = 0.182258 * velMpm + 0.000104 * velMpm * velMpm + 2.213;
  const pctVo2Max =
    0.8 +
    0.1894393 * Math.exp(-0.012778 * tMin) +
    0.2989558 * Math.exp(-0.1932605 * tMin);
  if (pctVo2Max <= 0) return 0;
  const vdot = vo2 / pctVo2Max;
  return vdot >= 18 && vdot <= 88 ? Math.round(vdot * 10) / 10 : 0;
}

export function predictRiegelTimeSec(baseTimeSec, baseDistM, targetDistM, fatigueFactor = 1.06) {
  if (!(baseTimeSec > 0) || !(baseDistM > 0) || !(targetDistM > 0)) return 0;
  return Math.round(baseTimeSec * Math.pow(targetDistM / baseDistM, fatigueFactor));
}

export function estimateBestVdotAndPredictions(gpsSessions) {
  const ninetyDaysAgo = Date.now() - 90 * 86400000;
  let bestVdot = 0;
  let bestRef = null;
  (gpsSessions || []).forEach((s) => {
    if (!s || s.sport !== 'Run' || s.startedAt < ninetyDaysAgo) return;
    if (!(s.distanceKm >= 1.5) || !(s.durationSec > 180)) return;
    const v = calculateVdot(s.distanceKm * 1000, s.durationSec);
    if (v > bestVdot) {
      bestVdot = v;
      bestRef = s;
    }
  });
  if (!bestVdot) {
    (gpsSessions || []).forEach((s) => {
      if (!s || s.sport !== 'Run' || !(s.distanceKm >= 1.5) || !(s.durationSec > 180)) return;
      const v = calculateVdot(s.distanceKm * 1000, s.durationSec);
      if (v > bestVdot) {
        bestVdot = v;
        bestRef = s;
      }
    });
  }
  if (!bestVdot || !bestRef) return { vdot: 0, predictions: [] };
  const baseDist = bestRef.distanceKm * 1000;
  const baseSec = bestRef.durationSec;
  return {
    vdot: bestVdot,
    sourceTitle: bestRef.title || 'Best Run',
    predictions: [
      { label: '5K', km: 5, sec: predictRiegelTimeSec(baseSec, baseDist, 5000) },
      { label: '10K', km: 10, sec: predictRiegelTimeSec(baseSec, baseDist, 10000) },
      { label: 'HM 21.1K', km: 21.0975, sec: predictRiegelTimeSec(baseSec, baseDist, 21097.5) },
      { label: 'FM 42.2K', km: 42.195, sec: predictRiegelTimeSec(baseSec, baseDist, 42195, 1.07) }
    ]
  };
}

// Compute session TRIMP (uses HR when available, pace intensity fallback when HR absent)
export function sessionTrimp(s, age = 28) {
  if (!s || !(s.durationSec > 60)) return 0;
  const durMin = s.durationSec / 60;
  const maxHr = Math.max(150, 208 - 0.7 * (Number(age) || 28));
  const restHr = 60;
  let hrRatio = 0.55;
  if (s.avgHr && s.avgHr > restHr) {
    hrRatio = Math.max(0.2, Math.min(1.0, (s.avgHr - restHr) / Math.max(40, maxHr - restHr)));
  } else if (s.distanceKm > 0.1) {
    const speedKmh = s.distanceKm / (s.durationSec / 3600);
    hrRatio = Math.max(0.32, Math.min(0.95, 0.25 + (speedKmh / 18) * 0.65));
  }
  return Math.round(durMin * hrRatio * 0.64 * Math.exp(1.92 * hrRatio));
}

export function computeTrainingLoadAcwr(gpsSessions, age = 28) {
  const now = Date.now();
  const dayMs = 86400000;
  let acuteLoad = 0;
  let chronicLoad = 0;
  (gpsSessions || []).forEach((s) => {
    if (!s || !s.startedAt) return;
    const diffDays = (now - s.startedAt) / dayMs;
    if (diffDays < 0 || diffDays > 28) return;
    const tr = sessionTrimp(s, age);
    chronicLoad += tr;
    if (diffDays <= 7) acuteLoad += tr;
  });
  const acuteAvg = acuteLoad / 7;
  const chronicAvg = chronicLoad / 28;
  const acwr = chronicAvg >= 4 ? Math.round((acuteAvg / chronicAvg) * 100) / 100 : (acuteAvg > 0 ? 1.0 : 0);
  let status = 'Belum cukup data';
  let badge = 'idle';
  if (acwr > 0) {
    if (acwr < 0.8) { status = 'Detraining / Segar'; badge = 'slow'; }
    else if (acwr <= 1.3) { status = 'Optimal Sweet Spot'; badge = 'on'; }
    else if (acwr <= 1.5) { status = 'Tinggi (Waspada)'; badge = 'fast'; }
    else { status = 'Overreaching / Risiko Cedera'; badge = 'fast'; }
  }
  return {
    acuteTrimp: Math.round(acuteLoad),
    chronicWeeklyAvg: Math.round(chronicLoad / 4),
    acwr,
    status,
    badge
  };
}

// Endurain-style Shoe Mileage Calculation
export function computeShoeStats(shoes, gpsSessions) {
  return (shoes || []).map((shoe) => {
    let km = Number(shoe.initialKm) || 0;
    let count = 0;
    (gpsSessions || []).forEach((s) => {
      if (!s || !(s.distanceKm > 0)) return;
      if (s.shoeId === shoe.id || (!s.shoeId && shoe.isDefault && s.sport === 'Run')) {
        km += Number(s.distanceKm) || 0;
        count++;
      }
    });
    const maxKm = Math.max(100, Number(shoe.maxKm) || 700);
    const pct = Math.min(100, Math.round((km / maxKm) * 100));
    return {
      ...shoe,
      usedKm: Math.round(km * 10) / 10,
      runCount: count,
      maxKm,
      pct,
      retiredSoon: pct >= 85
    };
  });
}

// Web Bluetooth Standard Heart Rate Profile (0x180D / 0x2A37)
export function parseBleHeartRate(dataView) {
  const flags = dataView.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  return is16Bit ? dataView.getUint16(1, true) : dataView.getUint8(1);
}

export class BleHeartRateClient {
  constructor(onBpm, onState) {
    this.device = null;
    this.char = null;
    this.onBpm = onBpm;
    this.onState = onState;
    this.samples = [];
  }

  isSupported() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  async connect() {
    if (!this.isSupported()) {
      throw new Error('Bluetooth HR Sensor tidak didukung di WebView ini (pakai browser Chrome/Android atau smartwatch Strava).');
    }
    this.device = await navigator.bluetooth.requestDevice({
      filters: [{ services: ['heart_rate'] }]
    });
    this.device.addEventListener('gattserverdisconnected', () => {
      if (this.onState) this.onState({ connected: false, name: '' });
    });
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService('heart_rate');
    this.char = await service.getCharacteristic('heart_rate_measurement');
    await this.char.startNotifications();
    this.char.addEventListener('characteristicvaluechanged', (e) => {
      const bpm = parseBleHeartRate(e.target.value);
      if (bpm > 30 && bpm < 235) {
        this.samples.push(bpm);
        if (this.onBpm) this.onBpm(bpm);
      }
    });
    if (this.onState) this.onState({ connected: true, name: this.device.name || 'HR Sensor' });
    return this.device.name || 'HR Sensor';
  }

  disconnect() {
    try { if (this.device && this.device.gatt && this.device.gatt.connected) this.device.gatt.disconnect(); } catch (_) {}
    if (this.onState) this.onState({ connected: false, name: '' });
  }

  resetStats() { this.samples = []; }

  getStats() {
    if (!this.samples.length) return { avgHr: null, maxHr: null };
    const sum = this.samples.reduce((a, b) => a + b, 0);
    return {
      avgHr: Math.round(sum / this.samples.length),
      maxHr: Math.max(...this.samples)
    };
  }
}
