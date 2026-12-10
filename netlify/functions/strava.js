// Netlify Function: Strava OAuth2 & API v3 Bridge for Velox Native & Web
exports.handler = async function (event) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders };
  }

  const host = event.headers['x-forwarded-host'] || event.headers.host || 'ferro-pwa.netlify.app';
  const proto = event.headers['x-forwarded-proto'] || 'https';
  const callbackUrl = `${proto}://${host}/.netlify/functions/strava?action=callback`;

  try {
    if (event.httpMethod === 'GET') {
      const qs = event.queryStringParameters || {};
      const action = qs.action || '';

      if (action === 'auth') {
        const clientId = qs.client_id || process.env.STRAVA_CLIENT_ID;
        if (!clientId) {
          return {
            statusCode: 400,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
            body: renderHtmlPage('Client ID Strava Belum Diisi', 'Masukkan Strava Client ID terlebih dahulu di menu Strava pada aplikasi Velox.')
          };
        }
        const state = qs.state || 'native';
        const authUrl = new URL('https://www.strava.com/oauth/authorize');
        authUrl.searchParams.set('client_id', clientId);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('redirect_uri', callbackUrl);
        authUrl.searchParams.set('approval_prompt', 'auto');
        authUrl.searchParams.set('scope', 'read,profile:read_all,profile:write,activity:read_all,activity:write');
        authUrl.searchParams.set('state', state);
        return { statusCode: 302, headers: { Location: authUrl.toString() } };
      }

      if (action === 'callback') {
        const code = qs.code || '';
        const error = qs.error || '';
        const state = qs.state || 'native';

        if (error) {
          return {
            statusCode: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
            body: renderHandoffPage('Otorisasi Dibatalkan', `Strava mengembalikan status: ${error}`, `ferro://strava-callback?error=${encodeURIComponent(error)}`, state)
          };
        }

        const envClientId = process.env.STRAVA_CLIENT_ID;
        const envClientSecret = process.env.STRAVA_CLIENT_SECRET;
        if (code && envClientId && envClientSecret) {
          const tokenRes = await fetch('https://www.strava.com/oauth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              client_id: envClientId,
              client_secret: envClientSecret,
              code,
              grant_type: 'authorization_code'
            })
          });
          const tokenData = await tokenRes.json();
          if (tokenData && tokenData.access_token) {
            const payload = encodeURIComponent(JSON.stringify({
              access_token: tokenData.access_token,
              refresh_token: tokenData.refresh_token,
              expires_at: tokenData.expires_at,
              athlete: tokenData.athlete ? {
                id: tokenData.athlete.id,
                firstname: tokenData.athlete.firstname,
                lastname: tokenData.athlete.lastname,
                profile: tokenData.athlete.profile,
                weight: tokenData.athlete.weight || null
              } : null
            }));
            return {
              statusCode: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
              body: renderHandoffPage('Strava Terhubung', 'Mengalihkan kembali ke aplikasi Velox…', `ferro://strava-callback?session=${payload}`, state)
            };
          }
        }

        return {
          statusCode: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
          body: renderHandoffPage('Otorisasi Strava Berhasil', 'Kembali ke Velox untuk menyelesaikan koneksi akun.', `ferro://strava-callback?code=${encodeURIComponent(code)}`, state)
        };
      }

      return {
        statusCode: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: true, app: 'Velox', callbackUrl, hasServerEnv: !!(process.env.STRAVA_CLIENT_ID && process.env.STRAVA_CLIENT_SECRET) })
      };
    }

    if (event.httpMethod === 'POST') {
      const body = JSON.parse(event.body || '{}');
      const action = body.action || '';

      if (action === 'exchange') {
        const clientId = body.client_id || process.env.STRAVA_CLIENT_ID;
        const clientSecret = body.client_secret || process.env.STRAVA_CLIENT_SECRET;
        if (!clientId || !clientSecret || !body.code) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'client_id, client_secret, dan code wajib ada.' }) };
        }
        const res = await fetch('https://www.strava.com/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code: body.code, grant_type: 'authorization_code' })
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      if (action === 'refresh') {
        const clientId = body.client_id || process.env.STRAVA_CLIENT_ID;
        const clientSecret = body.client_secret || process.env.STRAVA_CLIENT_SECRET;
        if (!clientId || !clientSecret || !body.refresh_token) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'Data refresh token tidak lengkap.' }) };
        }
        const res = await fetch('https://www.strava.com/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, refresh_token: body.refresh_token, grant_type: 'refresh_token' })
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      if (action === 'upload_gpx') {
        const { access_token, gpx, name, sport_type, description, workout_type } = body;
        if (!access_token || !gpx) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'access_token dan GPX wajib ada.' }) };
        }
        const form = new FormData();
        form.append('file', new Blob([gpx], { type: 'application/gpx+xml' }), 'velox-run.gpx');
        form.append('data_type', 'gpx');
        form.append('name', name || 'Velox Outdoor Session');
        form.append('sport_type', sport_type || 'Run');
        if (workout_type != null) form.append('workout_type', String(workout_type));
        if (description) form.append('description', description);

        const res = await fetch('https://www.strava.com/api/v3/uploads', {
          method: 'POST',
          headers: { Authorization: `Bearer ${access_token}` },
          body: form
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      if (action === 'create_activity') {
        const { access_token, name, sport_type, start_date_local, elapsed_time, distance, description } = body;
        if (!access_token) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'access_token wajib ada.' }) };
        }
        const res = await fetch('https://www.strava.com/api/v3/activities', {
          method: 'POST',
          headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name || 'Velox Training',
            sport_type: sport_type || 'Workout',
            start_date_local: start_date_local || new Date().toISOString(),
            elapsed_time: Math.max(60, Math.round(elapsed_time || 1800)),
            distance: distance || 0,
            description: description || 'Logged via Velox Sport'
          })
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      if (action === 'activities') {
        const { access_token, per_page, page, before, after } = body;
        if (!access_token) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'access_token wajib ada.' }) };
        }
        const url = new URL('https://www.strava.com/api/v3/athlete/activities');
        url.searchParams.set('per_page', String(Math.min(100, Math.max(1, per_page || 50))));
        url.searchParams.set('page', String(Math.max(1, page || 1)));
        if (before) url.searchParams.set('before', String(before));
        if (after) url.searchParams.set('after', String(after));
        const res = await fetch(url.toString(), {
          headers: { Authorization: `Bearer ${access_token}` }
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      if (action === 'activity_detail') {
        const { access_token, activity_id } = body;
        if (!access_token || !activity_id) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'access_token dan activity_id wajib ada.' }) };
        }
        const res = await fetch(`https://www.strava.com/api/v3/activities/${encodeURIComponent(activity_id)}`, {
          headers: { Authorization: `Bearer ${access_token}` }
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      if (action === 'activity_streams') {
        const { access_token, activity_id } = body;
        if (!access_token || !activity_id) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'access_token dan activity_id wajib ada.' }) };
        }
        const res = await fetch(`https://www.strava.com/api/v3/activities/${encodeURIComponent(activity_id)}/streams?keys=latlng,altitude&key_by_type=true`, {
          headers: { Authorization: `Bearer ${access_token}` }
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      if (action === 'athlete_profile') {
        const { access_token } = body;
        if (!access_token) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'access_token wajib ada.' }) };
        }
        const res = await fetch('https://www.strava.com/api/v3/athlete', {
          headers: { Authorization: `Bearer ${access_token}` }
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      if (action === 'update_athlete') {
        const { access_token, weight } = body;
        if (!access_token || !weight) {
          return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'access_token dan weight wajib ada.' }) };
        }
        const res = await fetch(`https://www.strava.com/api/v3/athlete?weight=${encodeURIComponent(weight)}`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${access_token}` }
        });
        const data = await res.json();
        return { statusCode: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
      }

      return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'Action tidak dikenal.' }) };
    }

    return { statusCode: 405, headers: corsHeaders, body: JSON.stringify({ error: 'Method not allowed' }) };
  } catch (err) {
    return { statusCode: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ error: String(err) }) };
  }
};

function renderHtmlPage(title, msg) {
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
  <style>body{background:#0A0A0C;color:#F5F5F7;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;margin:0}
  .card{max-width:400px;background:#16161A;border:1px solid rgba(255,255,255,.1);border-radius:24px;padding:28px;text-align:center}
  h1{font-size:20px;margin:0 0 10px}p{color:#98989D;font-size:14px;line-height:1.5;margin:0}</style></head>
  <body><div class="card"><h1>${title}</h1><p>${msg}</p></div></body></html>`;
}

function renderHandoffPage(title, msg, deepLink, state) {
  const safeDeepLink = deepLink.replace(/"/g, '&quot;');
  const isWeb = state && state.startsWith('web:');
  let webRedirect = '';
  if (isWeb) {
    try {
      const origin = decodeURIComponent(state.slice(4));
      if (/^https?:\/\//.test(origin)) {
        const u = new URL(origin);
        const dlUrl = new URL(deepLink.replace('ferro://', 'https://velox.local/'));
        dlUrl.searchParams.forEach((v, k) => u.searchParams.set('strava_' + k, v));
        webRedirect = u.toString();
      }
    } catch (_) {}
  }
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
  <style>body{background:#0A0A0C;color:#F5F5F7;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;margin:0}
  .card{max-width:380px;width:100%;background:#16161A;border:1px solid rgba(255,90,31,.35);border-radius:26px;padding:28px;text-align:center}
  .dot{width:14px;height:14px;border-radius:50%;background:#FF5A1F;margin:0 auto 14px;box-shadow:0 0 18px #FF5A1F}
  h1{font-size:20px;margin:0 0 8px}p{color:#98989D;font-size:13.5px;line-height:1.5;margin:0 0 20px}
  a.btn{display:inline-block;background:#FF5A1F;color:#0A0A0C;font-weight:700;text-decoration:none;padding:13px 22px;border-radius:999px;font-size:14px}</style></head>
  <body><div class="card"><div class="dot"></div><h1>${title}</h1><p>${msg}</p>
  <a class="btn" href="${webRedirect || safeDeepLink}">Buka Velox</a></div>
  <script>setTimeout(function(){ window.location.href = ${JSON.stringify(webRedirect || deepLink)}; }, 220);</script></body></html>`;
}
