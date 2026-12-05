import { projectPointsIsotropic, draw3DRouteOnContext, calcIntensityZone, formatDurationHMS, formatPaceFromSec } from './gps.js';

function drawRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function draw2DRoute(ctx, points, x, y, w, h, accent = '#FF5516', startDot = '#FFFFFF') {
  const pts = projectPointsIsotropic(points || [], w, h, 24);
  if (pts.length >= 2) {
    ctx.save();
    ctx.translate(x, y);
    ctx.shadowColor = 'rgba(255,85,22,0.48)';
    ctx.shadowBlur = 18;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = startDot;
    ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, 11, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.arc(pts[pts.length - 1].x, pts[pts.length - 1].y, 13, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return true;
  }
  return false;
}

export function generateActivityShareCard(session, { template = 'solar', bgImageUrl = null } = {}) {
  return new Promise((resolve) => {
    const W = 1080, H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const distKm = (session.distanceKm || 0).toFixed(2);
    const durStr = formatDurationHMS(session.durationSec || 0);
    const avgPaceSec = session.distanceKm > 0.05 ? Math.round((session.durationSec || 0) / session.distanceKm) : 0;
    const paceStr = formatPaceFromSec(avgPaceSec);
    const splitPaces = (session.splits || []).map((s) => s.paceSec).filter((p) => p > 0);
    const bestSplitStr = splitPaces.length ? formatPaceFromSec(Math.min(...splitPaces)) : paceStr;
    const zone = calcIntensityZone(avgPaceSec, session.avgHr);
    const dt = new Date(session.startedAt || Date.now());
    const dateStr = dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
    const runTitle = String(session.title || 'Velox Run').slice(0, 26);
    const runType = (session.runType || session.sport || 'RUN').toUpperCase();
    const accent = '#FF5516';

    const drawHeader = (ink, subInk, y = 92) => {
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(82, y, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = ink;
      ctx.font = '700 30px "Space Grotesk", sans-serif';
      ctx.fillText('VELOX', 106, y + 11);
      ctx.fillStyle = subInk;
      ctx.textAlign = 'right';
      ctx.font = '600 22px "JetBrains Mono", monospace';
      ctx.fillText(dateStr, W - 76, y + 10);
      ctx.textAlign = 'left';
    };

    const drawAll = (bgImg) => {
      // TEMPLATE 1: PHOTO + TELEMETRY (Full-bleed photo with frosted glass telemetry dock)
      if (template === 'photo') {
        if (bgImg) {
          const scale = Math.max(W / bgImg.width, H / bgImg.height);
          const dw = bgImg.width * scale, dh = bgImg.height * scale;
          ctx.drawImage(bgImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
          const grad = ctx.createLinearGradient(0, 0, 0, H);
          grad.addColorStop(0, 'rgba(9,9,11,0.55)');
          grad.addColorStop(0.45, 'rgba(9,9,11,0.12)');
          grad.addColorStop(1, 'rgba(9,9,11,0.92)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, W, H);
        } else {
          ctx.fillStyle = '#0D0D12';
          ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = 'rgba(255,255,255,0.28)';
          ctx.textAlign = 'center';
          ctx.font = '600 28px "Space Grotesk", sans-serif';
          ctx.fillText('Pilih Foto Latar di Bawah untuk Template Ini', W / 2, H * 0.42);
          ctx.textAlign = 'left';
        }
        drawHeader('#F5F5F7', '#D4D4D8');
        ctx.fillStyle = accent;
        ctx.font = '700 24px "JetBrains Mono", monospace';
        ctx.fillText(runType, 76, 165);
        ctx.fillStyle = '#F5F5F7';
        ctx.font = '700 46px "Space Grotesk", sans-serif';
        ctx.fillText(runTitle, 76, 220);

        // Glass telemetry card at bottom
        ctx.fillStyle = 'rgba(14, 14, 18, 0.78)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 2;
        drawRoundRect(ctx, 56, 860, W - 112, 420, 34);
        ctx.fill(); ctx.stroke();

        draw2DRoute(ctx, session.points, W - 390, 886, 300, 210, accent, '#FFFFFF');
        ctx.fillStyle = '#A1A1AA';
        ctx.font = '600 20px "JetBrains Mono", monospace';
        ctx.fillText('JARAK TEMPUH', 92, 922);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '700 108px "Space Grotesk", sans-serif';
        ctx.fillText(distKm, 88, 1022);
        const wKm = ctx.measureText(distKm).width;
        ctx.fillStyle = accent;
        ctx.font = '700 34px "Space Grotesk", sans-serif';
        ctx.fillText('KM', 88 + wKm + 12, 1022);

        const photoRow = [
          ['PACE RATA', paceStr],
          ['DURASI', durStr],
          ['ELEVASI', `+${Math.round(session.elevGain || 0)} m`],
          [session.avgHr ? 'HEART RATE' : 'KALORI', session.avgHr ? `${session.avgHr} bpm` : `${session.kcal || 0} kcal`]
        ];
        photoRow.forEach(([l, v], idx) => {
          const x = 92 + idx * 232;
          ctx.fillStyle = '#A1A1AA';
          ctx.font = '600 18px "JetBrains Mono", monospace';
          ctx.fillText(l, x, 1148);
          ctx.fillStyle = '#F5F5F7';
          ctx.font = '700 34px "JetBrains Mono", monospace';
          ctx.fillText(v, x, 1194);
        });
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.font = '500 18px "JetBrains Mono", monospace';
        ctx.fillText(`VELOX TELEMETRY · ${zone.code} ${zone.label.toUpperCase()}`, 92, 1250);
        resolve(canvas.toDataURL('image/png'));
        return;
      }

      // TEMPLATE 2: 3D ROUTE STAGE (Perspective 3D Terrain & Elevation Curtain)
      if (template === 'mockup3d') {
        ctx.fillStyle = '#08090C';
        ctx.fillRect(0, 0, W, H);
        const rad = ctx.createRadialGradient(W * 0.5, 500, 40, W * 0.5, 520, 620);
        rad.addColorStop(0, 'rgba(255, 85, 22, 0.25)');
        rad.addColorStop(1, 'rgba(8, 9, 12, 0)');
        ctx.fillStyle = rad; ctx.fillRect(0, 0, W, H);

        drawHeader('#F5F5F7', '#9898A3');
        ctx.fillStyle = accent;
        ctx.font = '700 22px "JetBrains Mono", monospace';
        ctx.fillText(`3D ROUTE TELEMETRY // ${runType}`, 76, 168);
        ctx.fillStyle = '#F5F5F7';
        ctx.font = '700 50px "Space Grotesk", sans-serif';
        ctx.fillText(runTitle, 76, 226);

        // 3D Stage Card
        ctx.fillStyle = '#111218';
        ctx.strokeStyle = 'rgba(255,85,22,0.34)';
        ctx.lineWidth = 2;
        drawRoundRect(ctx, 60, 266, W - 120, 560, 32);
        ctx.fill(); ctx.stroke();

        draw3DRouteOnContext(ctx, session.points || [], { x: 84, y: 286, width: W - 168, height: 500, yawDeg: -34, pitchDeg: 54 });

        // Floating zone & best split pills inside stage
        ctx.fillStyle = 'rgba(255,85,22,0.18)';
        drawRoundRect(ctx, 92, 744, 290, 54, 999); ctx.fill();
        ctx.fillStyle = '#FF7944';
        ctx.font = '700 21px "JetBrains Mono", monospace';
        ctx.fillText(`${zone.code} · ${zone.label.toUpperCase()}`, 116, 779);

        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        drawRoundRect(ctx, W - 360, 744, 268, 54, 999); ctx.fill();
        ctx.fillStyle = '#ECEAE4';
        ctx.fillText(`BEST KM: ${bestSplitStr}`, W - 336, 779);

        // Bottom 2-row telemetry grid
        ctx.fillStyle = '#9898A3';
        ctx.font = '600 22px "JetBrains Mono", monospace';
        ctx.fillText('DISTANCE', 76, 916);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '700 120px "Space Grotesk", sans-serif';
        ctx.fillText(distKm, 72, 1026);
        const w3d = ctx.measureText(distKm).width;
        ctx.fillStyle = accent;
        ctx.font = '700 36px "Space Grotesk", sans-serif';
        ctx.fillText('KM', 72 + w3d + 16, 1026);

        ctx.fillStyle = '#9898A3';
        ctx.font = '600 22px "JetBrains Mono", monospace';
        ctx.fillText('AVG PACE', 600, 916);
        ctx.fillStyle = '#FF7944';
        ctx.font = '700 84px "JetBrains Mono", monospace';
        ctx.fillText(paceStr, 600, 1012);

        const row3d = [
          ['MOVING TIME', durStr],
          ['ELEV GAIN', `+${Math.round(session.elevGain || 0)} m`],
          ['CADENCE', session.cadence ? `${session.cadence} spm` : `${session.kcal || 0} kcal`]
        ];
        row3d.forEach(([l, v], idx) => {
          const x = 76 + idx * 330;
          ctx.fillStyle = '#9898A3';
          ctx.font = '600 20px "JetBrains Mono", monospace';
          ctx.fillText(l, x, 1138);
          ctx.fillStyle = '#F5F5F7';
          ctx.font = '700 40px "JetBrains Mono", monospace';
          ctx.fillText(v, x, 1188);
        });
        ctx.fillStyle = '#5E5E6B';
        ctx.font = '500 19px "JetBrains Mono", monospace';
        ctx.fillText('VELOX 3D TERRAIN TELEMETRY', 76, H - 52);
        resolve(canvas.toDataURL('image/png'));
        return;
      }

      // TEMPLATE 3: EDITORIAL MAGAZINE (Light Paper Asymmetric Split Layout)
      if (template === 'editorial') {
        ctx.fillStyle = '#ECEAE4';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(13,13,16,0.05)';
        ctx.lineWidth = 2;
        for (let x = -H; x < W + H; x += 24) {
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke();
        }
        drawHeader('#0D0D10', '#52525B');

        ctx.strokeStyle = 'rgba(13,13,16,0.16)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(76, 136); ctx.lineTo(W - 76, 136); ctx.stroke();

        ctx.fillStyle = accent;
        ctx.font = '700 24px "JetBrains Mono", monospace';
        ctx.fillText(`ISSUE // ${runType}`, 76, 190);
        ctx.fillStyle = '#0D0D10';
        ctx.font = '700 58px "Space Grotesk", sans-serif';
        ctx.fillText(runTitle, 76, 256);

        // Left column: stacked metrics
        const edMetrics = [
          ['DISTANCE', `${distKm} KM`, '88px'],
          ['AVG PACE', `${paceStr}/km`, '64px'],
          ['DURATION', durStr, '58px'],
          ['BEST SPLIT', bestSplitStr, '52px'],
          ['INTENSITY', `${zone.code} · ${zone.label}`, '34px']
        ];
        let cy = 356;
        edMetrics.forEach(([lbl, val, sz], idx) => {
          ctx.fillStyle = '#52525B';
          ctx.font = '700 20px "JetBrains Mono", monospace';
          ctx.fillText(lbl, 76, cy);
          ctx.fillStyle = idx === 0 ? accent : '#0D0D10';
          ctx.font = `700 ${sz} "Space Grotesk", sans-serif`;
          ctx.fillText(val, 76, cy + parseInt(sz, 10) + 6);
          cy += parseInt(sz, 10) + 86;
        });

        // Right column: framed tall route
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = '#0D0D10';
        ctx.lineWidth = 3;
        drawRoundRect(ctx, 540, 324, 464, 780, 26);
        ctx.fill(); ctx.stroke();
        draw2DRoute(ctx, session.points, 560, 344, 424, 650, accent, '#0D0D10');

        ctx.fillStyle = '#52525B';
        ctx.font = '600 20px "JetBrains Mono", monospace';
        ctx.fillText(`ELEV +${Math.round(session.elevGain || 0)}M · ${session.kcal || 0} KCAL`, 572, 1066);

        ctx.strokeStyle = 'rgba(13,13,16,0.16)';
        ctx.beginPath(); ctx.moveTo(76, H - 104); ctx.lineTo(W - 76, H - 104); ctx.stroke();
        ctx.fillStyle = '#52525B';
        ctx.font = '600 20px "JetBrains Mono", monospace';
        ctx.fillText('VELOX SPORT JOURNAL // ARCHIVE EDITION', 76, H - 56);
        resolve(canvas.toDataURL('image/png'));
        return;
      }

      // TEMPLATE 4: CYBER HUD / BLUEPRINT (Technical 6-Tile Telemetry + Zone Bar)
      if (template === 'hud') {
        ctx.fillStyle = '#07090D';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(255, 85, 22, 0.08)';
        ctx.lineWidth = 1;
        for (let gx = 0; gx < W; gx += 60) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke(); }
        for (let gy = 0; gy < H; gy += 60) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke(); }

        drawHeader('#F5F5F7', '#9898A3');
        ctx.strokeStyle = 'rgba(255,85,22,0.45)';
        ctx.lineWidth = 2;
        drawRoundRect(ctx, 56, 146, W - 112, 470, 24);
        ctx.stroke();
        draw2DRoute(ctx, session.points, 76, 166, W - 152, 430, accent, '#FFFFFF');

        ctx.fillStyle = accent;
        ctx.font = '700 22px "JetBrains Mono", monospace';
        ctx.fillText(`[ ${runType} ] · ${runTitle.toUpperCase()}`, 60, 680);

        const tiles = [
          ['JARAK', `${distKm} KM`],
          ['AVG PACE', paceStr],
          ['WAKTU', durStr],
          ['BEST SPLIT', bestSplitStr],
          ['ELEVASI', `+${Math.round(session.elevGain || 0)} m`],
          [session.avgHr ? 'AVG HR' : 'CADENCE', session.avgHr ? `${session.avgHr} bpm` : `${session.cadence || 0} spm`]
        ];
        tiles.forEach(([l, v], idx) => {
          const col = idx % 2;
          const row = Math.floor(idx / 2);
          const tx = 56 + col * 492;
          const ty = 716 + row * 154;
          ctx.fillStyle = '#12151C';
          ctx.strokeStyle = 'rgba(255,255,255,0.1)';
          ctx.lineWidth = 1.5;
          drawRoundRect(ctx, tx, ty, 472, 134, 20);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#9898A3';
          ctx.font = '600 19px "JetBrains Mono", monospace';
          ctx.fillText(l, tx + 26, ty + 42);
          ctx.fillStyle = idx === 0 ? accent : '#F5F5F7';
          ctx.font = '700 48px "JetBrains Mono", monospace';
          ctx.fillText(v, tx + 26, ty + 104);
        });

        // Zone Gauge at bottom
        ctx.fillStyle = '#12151C';
        drawRoundRect(ctx, 56, 1188, W - 112, 92, 20); ctx.fill();
        ctx.fillStyle = accent;
        ctx.font = '700 20px "JetBrains Mono", monospace';
        ctx.fillText(`${zone.code} · ${zone.label.toUpperCase()}`, 84, 1226);
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        drawRoundRect(ctx, 84, 1244, W - 168, 14, 999); ctx.fill();
        ctx.fillStyle = accent;
        drawRoundRect(ctx, 84, 1244, Math.max(40, ((W - 168) * zone.pct) / 100), 14, 999); ctx.fill();
        resolve(canvas.toDataURL('image/png'));
        return;
      }

      // TEMPLATE 5: MINIMALIST STORY (Centered Clean Badge & Route Silhouette)
      if (template === 'minimal') {
        ctx.fillStyle = '#101014';
        ctx.fillRect(0, 0, W, H);
        ctx.textAlign = 'center';
        ctx.fillStyle = accent;
        ctx.font = '700 24px "JetBrains Mono", monospace';
        ctx.fillText(`● VELOX · ${dateStr}`, W / 2, 120);
        ctx.fillStyle = '#F5F5F7';
        ctx.font = '700 46px "Space Grotesk", sans-serif';
        ctx.fillText(runTitle, W / 2, 192);

        draw2DRoute(ctx, session.points, 120, 250, W - 240, 490, accent, '#ECEAE4');

        ctx.fillStyle = '#F5F5F7';
        ctx.font = '700 160px "Space Grotesk", sans-serif';
        ctx.fillText(distKm, W / 2, 920);
        ctx.fillStyle = accent;
        ctx.font = '700 34px "JetBrains Mono", monospace';
        ctx.fillText('KILOMETER', W / 2, 976);

        ctx.fillStyle = '#18181F';
        drawRoundRect(ctx, 130, 1044, W - 260, 140, 999); ctx.fill();
        ctx.fillStyle = '#A1A1AA';
        ctx.font = '600 20px "JetBrains Mono", monospace';
        ctx.fillText('PACE              WAKTU              KALORI', W / 2, 1094);
        ctx.fillStyle = '#F5F5F7';
        ctx.font = '700 38px "JetBrains Mono", monospace';
        ctx.fillText(`${paceStr}        ${durStr}        ${session.kcal || 0}`, W / 2, 1148);
        ctx.textAlign = 'left';
        resolve(canvas.toDataURL('image/png'));
        return;
      }

      // TEMPLATE 6 (DEFAULT): SOLAR FLARE (Obsidian Radial Glow Hero)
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

      const ink = '#F5F5F7';
      const subInk = '#A1A1AA';
      drawHeader(ink, subInk);

      ctx.fillStyle = accent;
      ctx.font = '700 26px "JetBrains Mono", monospace';
      ctx.fillText(runType, 76, 178);
      ctx.fillStyle = ink;
      ctx.font = '700 54px "Space Grotesk", sans-serif';
      ctx.fillText(runTitle, 76, 240);

      if (!draw2DRoute(ctx, session.points, 90, 290, W - 180, 520, accent, '#FFFFFF')) {
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(90, 550); ctx.lineTo(W - 90, 550); ctx.stroke();
      }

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
      ctx.fillText(paceStr, col2X, statsY + 86);

      const row2Y = 1150;
      const items = [
        ['WAKTU', durStr],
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
