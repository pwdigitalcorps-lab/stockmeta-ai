export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { imageBase64, mimeType, platform, customPrompt, userApiKey } = req.body;

    if (!imageBase64 || !platform) {
      return res.status(400).json({ error: 'Data gambar atau platform tujuan tidak lengkap.' });
    }

    // Ambil API Key
    let keyPool = [];
    if (userApiKey && userApiKey.trim() !== '') {
      keyPool = [userApiKey.trim()];
    } else {
      const multiKeys = (process.env.GEMINI_API_KEYS || '').split(',').map(k => k.trim()).filter(Boolean);
      const singleKey = (process.env.GEMINI_API_KEY || '').trim();
      keyPool = Array.from(new Set([...multiKeys, ...(singleKey ? [singleKey] : [])]));
      
      // Acak urutan
      for (let i = keyPool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [keyPool[i], keyPool[j]] = [keyPool[j], keyPool[i]];
      }
    }

    if (keyPool.length === 0) {
      return res.status(500).json({ error: 'API Key belum dikonfigurasi.' });
    }

    const platformRules = {
      adobe: {
        name: 'Adobe Stock',
        titleRule: 'Max 70 chars, descriptive, no trademark, first 10 keywords are top priority.',
        descRule: 'Brief 1-2 sentence description (max 150 chars).',
        kwRule: '48-50 highly relevant keywords, no duplicates, lowercase, order by priority.'
      },
      shutterstock: {
        name: 'Shutterstock',
        titleRule: 'Brief 50-70 chars.',
        descRule: 'SEO-rich description used as search title (120-190 chars, max 200 chars).',
        kwRule: '48-50 natural search term keywords, no duplicates, lowercase.'
      },
      getty: {
        name: 'Getty Images / iStock',
        titleRule: 'Factual or commercial title (max 75 chars).',
        descRule: 'Objective description without hyperbole (amazing, best, etc).',
        kwRule: '48-50 conceptual and precise keywords, lowercase.'
      },
      dreamstime: {
        name: 'Dreamstime',
        titleRule: 'Attractive and unique title (max 80 chars).',
        descRule: 'Unique description (100-180 chars), must NOT be identical to the title.',
        kwRule: '48-50 keywords from general to specific, lowercase.'
      },
      other: {
        name: 'General Microstock (Freepik / Vecteezy)',
        titleRule: 'SEO-friendly natural title (max 70 chars).',
        descRule: 'Informatif visual style and usage description (100-160 chars).',
        kwRule: '48-50 mix of visual, color, and object keywords, lowercase.'
      }
    };

    const selectedRule = platformRules[platform] || platformRules.adobe;

    // Prompt yang dipersingkat & dioptimalkan agar respons secepat kilat (fast mode, no-thinking)
    const systemPrompt = `Act as an expert Microstock SEO generator. Analyze the image and generate metadata optimized for ${selectedRule.name} in English.

Platform rules for ${selectedRule.name}:
- Title: ${selectedRule.titleRule}
- Description: ${selectedRule.descRule}
- Keywords: ${selectedRule.kwRule}
${customPrompt ? `- Add context: "${customPrompt}"` : ''}

CRITICAL REQUIREMENT: Return ONLY a valid JSON object. No conversation, no markdown backticks, no reasoning, no "thinking" process. Answer instantly.
Format:
{"title": "...", "description": "...", "keywords": ["kw1", "kw2", ... "kw50"]}`;

    const requestPayload = {
      contents: [
        {
          parts: [
            { text: systemPrompt },
            {
              inlineData: {
                mimeType: mimeType || 'image/jpeg',
                data: imageBase64
              }
            }
          ]
        }
      ],
      // Gunakan generationConfig yang ketat untuk menghentikan "thinking" dan mempercepat respons
      generationConfig: {
        temperature: 0.15, // Temperature rendah agar tidak ragu-ragu/lambat
        responseMimeType: 'application/json'
      }
    };

    // Gunakan model Flash karena paling cepat
    const modelsToTry = ['gemini-3.8-flash', 'gemini-3.8-flash-lite'];
    let lastErrorStatus = 500;
    let lastErrorMessage = 'Semua API Key dan model sedang sibuk.';

    for (const modelName of modelsToTry) {
      for (const apiKey of keyPool) {
        try {
          // Buat controller abort untuk timeout dini (8 detik) agar server kita yang memutus sebelum Vercel timeout (10 detik)
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 7800);

          const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(requestPayload),
              signal: controller.signal
            }
          );

          clearTimeout(timeoutId);
          const data = await response.json();

          if (response.ok) {
            const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!rawText) continue;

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
          }

          lastErrorStatus = response.status;
          lastErrorMessage = data?.error?.message || `HTTP ${response.status}`;
          
          if ([429, 500, 503].includes(response.status)) continue;
        } catch (fetchErr) {
          // Jika abort/timeout, langsung beralih ke key/model berikutnya
          console.warn(`Gagal coba model ${modelName}:`, fetchErr.message);
          continue;
        }
      }
    }

    return res.status(lastErrorStatus).json({ 
      error: lastErrorMessage,
      fallbackSuggest: true // Berikan sinyal kepada browser untuk mencoba direct access ke API Google
    });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
