import { projectPointsIsotropic, formatDurationHMS, formatPaceFromSec } from './gps.js';

export function generateActivityShareCard(session, { template = 'solar', bgImageUrl = null } = {}) {
  return new Promise((resolve) => {
    const W = 1080, H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const drawAll = (bgImg) => {
      // 1. Background
      if (template === 'photo' && bgImg) {
        const scale = Math.max(W / bgImg.width, H / bgImg.height);
        const dw = bgImg.width * scale, dh = bgImg.height * scale;
        ctx.drawImage(bgImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
        const grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, 'rgba(9,9,11,0.45)');
        grad.addColorStop(0.55, 'rgba(9,9,11,0.35)');
        grad.addColorStop(1, 'rgba(9,9,11,0.88)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      } else if (template === 'editorial') {
        ctx.fillStyle = '#ECEAE4';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(13,13,16,0.06)';
        ctx.lineWidth = 2;
        for (let x = -H; x < W + H; x += 22) {
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke();
        }
      } else {
        ctx.fillStyle = '#09090B';
        ctx.fillRect(0, 0, W, H);
        const rad = ctx.createRadialGradient(W * 0.5, H * 0.16, 20, W * 0.5, H * 0.2, 680);
        rad.addColorStop(0, 'rgba(255, 85, 22, 0.34)');
        rad.addColorStop(1, 'rgba(9, 9, 11, 0)');
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = 'rgba(255,255,255,0.04)';
        for (let y = 36; y < H; y += 36) {
          for (let x = 36; x < W; x += 36) {
            ctx.beginPath(); ctx.arc(x, y, 1.5, 0, Math.PI * 2); ctx.fill();
          }
        }
      }

      const isLight = template === 'editorial';
      const ink = isLight ? '#0D0D10' : '#F5F5F7';
      const subInk = isLight ? '#52525B' : '#A1A1AA';
      const accent = '#FF5516';

      // 2. Top Brand Header
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(82, 92, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = ink;
      ctx.font = '700 32px "Space Grotesk", sans-serif';
      ctx.fillText('VELOX', 106, 103);

      const dt = new Date(session.startedAt || Date.now());
      ctx.fillStyle = subInk;
      ctx.textAlign = 'right';
      ctx.font = '600 24px "JetBrains Mono", monospace';
      ctx.fillText(dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase(), W - 76, 102);
      ctx.textAlign = 'left';

      // 3. Title & Run Type Badge
      ctx.fillStyle = accent;
      ctx.font = '700 26px "JetBrains Mono", monospace';
      ctx.fillText((session.runType || session.sport || 'RUN').toUpperCase(), 76, 178);
      ctx.fillStyle = ink;
      ctx.font = '700 54px "Space Grotesk", sans-serif';
      ctx.fillText(String(session.title || 'Velox Run').slice(0, 26), 76, 240);

      // 4. Route Polyline (Isotropic centered!)
      const mapBoxY = 290, mapBoxH = 520;
      const pts = projectPointsIsotropic(session.points || [], W - 180, mapBoxH, 24);
      if (pts.length >= 2) {
        ctx.save();
        ctx.translate(90, mapBoxY);
        ctx.shadowColor = 'rgba(255,85,22,0.5)';
        ctx.shadowBlur = 18;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 10;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, 11, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(pts[pts.length - 1].x, pts[pts.length - 1].y, 13, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      } else {
        ctx.strokeStyle = isLight ? 'rgba(13,13,16,0.16)' : 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(90, mapBoxY + mapBoxH / 2); ctx.lineTo(W - 90, mapBoxY + mapBoxH / 2); ctx.stroke();
      }

      // 5. Big Telemetry Stats Grid
      const distKm = (session.distanceKm || 0).toFixed(2);
      const avgPaceSec = session.distanceKm > 0.05 ? Math.round((session.durationSec || 0) / session.distanceKm) : 0;
      const statsY = 930;

      ctx.fillStyle = subInk;
      ctx.font = '600 24px "JetBrains Mono", monospace';
      ctx.fillText('JARAK', 76, statsY);
      ctx.fillStyle = ink;
      ctx.font = '700 116px "Space Grotesk", sans-serif';
      ctx.fillText(distKm, 72, statsY + 105);
      const distWidth = ctx.measureText(distKm).width;
      ctx.fillStyle = accent;
      ctx.font = '700 38px "Space Grotesk", sans-serif';
      ctx.fillText('KM', 72 + distWidth + 16, statsY + 105);

      const col2X = 580;
      ctx.fillStyle = subInk;
      ctx.font = '600 24px "JetBrains Mono", monospace';
      ctx.fillText('AVG PACE', col2X, statsY);
      ctx.fillStyle = ink;
      ctx.font = '700 84px "JetBrains Mono", monospace';
      ctx.fillText(formatPaceFromSec(avgPaceSec), col2X, statsY + 86);

      // Bottom 3-column bar
      const row2Y = 1150;
      const items = [
        ['WAKTU', formatDurationHMS(session.durationSec || 0)],
        ['ELEVASI', `+${Math.round(session.elevGain || 0)} m`],
        [session.avgHr ? 'HEART RATE' : 'KALORI', session.avgHr ? `${session.avgHr} bpm` : `${session.kcal || 0} kcal`]
      ];
      items.forEach(([lbl, val], idx) => {
        const x = 76 + idx * 330;
        ctx.fillStyle = subInk;
        ctx.font = '600 21px "JetBrains Mono", monospace';
        ctx.fillText(lbl, x, row2Y);
        ctx.fillStyle = ink;
        ctx.font = '700 42px "JetBrains Mono", monospace';
        ctx.fillText(val, x, row2Y + 52);
      });

      // Footer line
      ctx.fillStyle = subInk;
      ctx.font = '500 20px "JetBrains Mono", monospace';
      ctx.fillText('RECORDED WITH VELOX SPORT TELEMETRY', 76, H - 56);

      resolve(canvas.toDataURL('image/png'));
    };

    if (template === 'photo' && bgImageUrl) {
      const img = new Image();
      img.onload = () => drawAll(img);
      img.onerror = () => drawAll(null);
      img.src = bgImageUrl;
    } else {
      drawAll(null);
    }
  });
}
