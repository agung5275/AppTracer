// Netlify Function: Cross-Device Velox Cloud Sync keyed by verified Strava Athlete ID
const { connectLambda, getStore } = require('@netlify/blobs');

exports.handler = async function (event) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers: corsHeaders, body: JSON.stringify({ error: 'Method not allowed' }) };

  try {
    const body = JSON.parse(event.body || '{}');
    const accessToken = body.access_token;
    const action = body.action || 'pull';
    if (!accessToken) {
      return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'Hubungkan Strava terlebih dahulu untuk sinkronisasi antar perangkat.' }) };
    }

    // Verify athlete identity directly against Strava API
    const athRes = await fetch('https://www.strava.com/api/v3/athlete', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!athRes.ok) {
      return { statusCode: 401, headers: corsHeaders, body: JSON.stringify({ error: 'Token Strava tidak valid atau kedaluwarsa.' }) };
    }
    const athlete = await athRes.json();
    if (!athlete || !athlete.id) {
      return { statusCode: 401, headers: corsHeaders, body: JSON.stringify({ error: 'Gagal membaca ID atlet Strava.' }) };
    }

    try { connectLambda(event); } catch (_) {}
    const store = getStore('velox-sync-v1');
    const key = `athlete_${athlete.id}`;

    if (action === 'pull') {
      const existing = await store.get(key, { type: 'json' }).catch(() => null);
      return {
        statusCode: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: true, athleteId: athlete.id, athleteWeight: athlete.weight || null, snapshot: existing || null })
      };
    }

    if (action === 'push') {
      if (!body.snapshot || typeof body.snapshot !== 'object') {
        return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'Snapshot data wajib dikirim.' }) };
      }
      const payload = { ...body.snapshot, syncedAt: Date.now(), athleteId: athlete.id };
      await store.setJSON(key, payload);
      return {
        statusCode: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: true, athleteId: athlete.id, syncedAt: payload.syncedAt })
      };
    }

    return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'Action sync tidak dikenal.' }) };
  } catch (err) {
    return { statusCode: 500, headers: corsHeaders, body: JSON.stringify({ error: String(err) }) };
  }
};
