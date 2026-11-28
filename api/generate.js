export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { imageBase64, mimeType, platform, customPrompt, userApiKey } = req.body;

    if (!imageBase64 || !platform) {
      return res.status(400).json({ error: 'Data gambar atau platform tujuan tidak lengkap.' });
    }

    // Ambil 1 API Key (prioritaskan BYOK user, lalu pilih 1 acak dari server)
    let activeApiKey = '';
    if (userApiKey && userApiKey.trim() !== '') {
      activeApiKey = userApiKey.trim();
    } else {
      const multiKeys = (process.env.GEMINI_API_KEYS || '').split(',').map(k => k.trim()).filter(Boolean);
      const singleKey = (process.env.GEMINI_API_KEY || '').trim();
      const keyPool = Array.from(new Set([...multiKeys, ...(singleKey ? [singleKey] : [])]));

      if (keyPool.length > 0) {
        activeApiKey = keyPool[Math.floor(Math.random() * keyPool.length)];
      }
    }

    if (!activeApiKey) {
      return res.status(500).json({ error: 'API Key belum dikonfigurasi di server Vercel.' });
    }

    const platformRules = {
      adobe: 'Adobe Stock: Title max 70 chars, descriptive, no trademark. First 10 keywords highest priority. Desc max 150 chars.',
      shutterstock: 'Shutterstock: Title 50-70 chars. Desc is main search title (120-190 chars, max 200 chars), rich in keywords.',
      getty: 'Getty Images / iStock: Factual commercial title max 75 chars. Objective description without hype words.',
      dreamstime: 'Dreamstime: Title max 80 chars. Unique description (100-180 chars) that MUST differ from title.',
      other: 'Microstock (Freepik/Vecteezy): SEO title max 70 chars. Descriptive usage & style summary (100-160 chars).'
    };

    const rule = platformRules[platform] || platformRules.adobe;
    const promptText = `Expert Microstock SEO generator. Analyze image and output English metadata for ${rule} ${customPrompt ? 'Context: ' + customPrompt : ''}
Rules: Generate 48-50 unique lowercase keywords (1-2 words each, no punctuation). Return ONLY valid JSON:
{"title":"...","description":"...","keywords":["kw1","kw2"]}`;

    // Batasi waktu tunggu ke Google maksimal 8.5 detik agar tidak kena 10s Timeout Vercel
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8500);

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${activeApiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: promptText },
              { inlineData: { mimeType: mimeType || 'image/jpeg', data: imageBase64 } }
            ]
          }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json'
          }
        })
      }
    );

    clearTimeout(timeoutId);
    const data = await response.json();

    if (!response.ok) {
      const msg = data?.error?.message || `Error HTTP ${response.status}`;
      return res.status(response.status).json({ error: msg });
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return res.status(502).json({ error: 'Respons kosong dari Google AI. Silakan klik Generate ulang.' });
    }

    const parsed = JSON.parse(rawText);
    const cleanKeywords = Array.from(
      new Set(
        (parsed.keywords || [])
          .map(k => String(k).toLowerCase().replace(/[^a-z0-9 ]/g, '').trim())
          .filter(k => k.length > 1)
      )
    ).slice(0, 50);

    return res.status(200).json({
      title: parsed.title || '',
      description: parsed.description || '',
      keywords: cleanKeywords
    });

  } catch (error) {
    if (error.name === 'AbortError') {
      return res.status(504).json({
        error: 'Server Google AI merespons terlalu lambat (>8.5 detik). Silakan klik Generate sekali lagi.'
      });
    }
    return res.status(500).json({ error: `Kesalahan server: ${error.message}` });
  }
}
