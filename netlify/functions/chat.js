async function fetchYouTubeContext(text) {
  if (!text || typeof text !== 'string') return '';
  const ytMatch = text.match(/(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/);
  if (!ytMatch) return '';
  const videoId = ytMatch[1];
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;

  let title = '';
  let author = '';
  let transcript = '';

  try {
    const oembedRes = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`);
    if (oembedRes.ok) {
      const oe = await oembedRes.json();
      title = oe.title || '';
      author = oe.author_name || '';
    }
  } catch (_) {}

  try {
    const htmlRes = await fetch(watchUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      const capMatch = html.match(/"captionTracks":\s*(\[[^\]]+\])/);
      if (capMatch) {
        const tracks = JSON.parse(capMatch[1]);
        const picked = tracks.find((t) => /^id/.test(t.languageCode)) || tracks.find((t) => /^en/.test(t.languageCode)) || tracks[0];
        if (picked && picked.baseUrl) {
          const xmlRes = await fetch(picked.baseUrl);
          if (xmlRes.ok) {
            const xml = await xmlRes.text();
            const lines = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((m) =>
              m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/<[^>]+>/g, '').trim()
            );
            transcript = lines.join(' ').slice(0, 4200);
          }
        }
      }
    }
  } catch (_) {}

  if (!title && !transcript) return '';
  return `\n\n[REFERENSI VIDEO YOUTUBE DARI USER]\nJudul: ${title || videoId}\nChannel: ${author || '-'}\n${transcript ? 'Transkrip/Isi Video: ' + transcript : 'Transkrip tidak tersedia, bahas berdasarkan topik judul dan ilmu olahraga terkait.'}`;
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };

  try {
    const body = JSON.parse(event.body || '{}');
    const endpoint = body.endpoint || process.env.GROQ_ENDPOINT || 'https://api.groq.com/openai/v1/chat/completions';
    let model = body.model || process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
    if (['llama-3.1-8b-instant', 'llama3-8b-8192', 'openai/gpt-oss-20b'].includes(model)) {
      model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
    }

    const messages = Array.isArray(body.messages) ? [...body.messages] : null;
    if (!messages) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Format pesan tidak valid (messages array required)' }) };
    }

    const hasImage = messages.some((m) => Array.isArray(m.content) && m.content.some((c) => c && c.type === 'image_url'));
    if (hasImage && (!model || (!model.includes('vision') && !model.includes('llama-4')))) {
      model = 'meta-llama/llama-4-scout-17b-16e-instruct';
    }

    // Enrich with YouTube transcript/metadata if the latest user message includes a YouTube URL
    const lastUserIdx = [...messages].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx !== -1) {
      const realIdx = messages.length - 1 - lastUserIdx;
      const msgContent = messages[realIdx].content;
      const textToScan = typeof msgContent === 'string'
        ? msgContent
        : (Array.isArray(msgContent) ? (msgContent.find((c) => c.type === 'text')?.text || '') : '');
      const ytContext = await fetchYouTubeContext(textToScan);
      if (ytContext) {
        if (typeof msgContent === 'string') {
          messages[realIdx] = { ...messages[realIdx], content: msgContent + ytContext };
        } else if (Array.isArray(msgContent)) {
          messages[realIdx] = {
            ...messages[realIdx],
            content: msgContent.map((c) => (c.type === 'text' ? { ...c, text: c.text + ytContext } : c))
          };
        }
      }
    }

    const apiKey = process.env.GROQ_API_KEY || body.apiKey;
    const max_tokens = Math.min(8192, Math.max(800, Number(body.max_tokens) || 4096));
    if (!apiKey) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'API key belum tersedia. Set GROQ_API_KEY di Netlify atau Pengaturan AI.' })
      };
    }

    const reqPayload = { model, messages, max_tokens, temperature: 0.45 };
    if (/gpt-oss/i.test(model)) {
      reqPayload.reasoning_effort = body.reasoning_effort || 'medium';
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey
      },
      body: JSON.stringify(reqPayload)
    });

    const data = await res.json();
    return { statusCode: res.status, headers, body: JSON.stringify(data) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: String(err) }) };
  }
};
