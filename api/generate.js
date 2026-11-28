export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { imageBase64, mimeType, platform, customPrompt, userApiKey } = req.body;

    if (!imageBase64 || !platform) {
      return res.status(400).json({ error: 'Data gambar atau platform tujuan tidak lengkap.' });
    }

    // 1. Kumpulkan daftar API Key yang tersedia
    let keyPool = [];

    if (userApiKey && userApiKey.trim() !== '') {
      // Prioritaskan API Key pribadi jika diisi oleh pengguna di menu BYOK
      keyPool = [userApiKey.trim()];
    } else {
      // Ambil dari GEMINI_API_KEYS (dipisah koma) dan GEMINI_API_KEY (single key)
      const multiKeys = (process.env.GEMINI_API_KEYS || '')
        .split(',')
        .map(k => k.trim())
        .filter(Boolean);
      const singleKey = (process.env.GEMINI_API_KEY || '').trim();

      keyPool = Array.from(new Set([...multiKeys, ...(singleKey ? [singleKey] : [])]));

      // Acak urutan key (load balancing sederhana) agar kuota terpakai merata
      for (let i = keyPool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [keyPool[i], keyPool[j]] = [keyPool[j], keyPool[i]];
      }
    }

    if (keyPool.length === 0) {
      return res.status(500).json({
        error: 'API Key belum dikonfigurasi di server Vercel maupun di pengaturan pengguna.'
      });
    }

    const platformRules = {
      adobe: {
        name: 'Adobe Stock',
        titleRule: 'Maksimal 70 karakter, deskriptif, lugas, tanpa pengulangan kata berlebihan, dan tanpa nama merek/artis.',
        descRule: 'Deskripsi singkat 1-2 kalimat yang jelas menggambarkan subjek, suasana, dan komposisi (maksimal 150 karakter).',
        kwRule: 'Urutkan 10 kata kunci PALING RELEVAN di posisi 1-10 karena algoritma Adobe Stock memberi bobot tertinggi pada 10 kata pertama.'
      },
      shutterstock: {
        name: 'Shutterstock',
        titleRule: 'Judul singkat sekitar 50-70 karakter untuk referensi internal.',
        descRule: 'SANGAT PENTING: Kolom Description adalah judul utama di mesin pencari Shutterstock. Buat deskripsi kaya kata kunci, natural, dan akurat sepanjang 120-190 karakter (maksimal 200 karakter).',
        kwRule: 'Sertakan kombinasi kata kunci spesifik (objek, warna, aksi) dan konseptual (suasana, tema komersial).'
      },
      getty: {
        name: 'Getty Images / iStock',
        titleRule: 'Judul jurnalistik/editorial atau komersial yang lugas dan faktual (maksimal 75 karakter).',
        descRule: 'Deskripsi objektif menjelaskan siapa/apa, di mana, dan konteks visualnya tanpa kata-kata hiperbola seperti "amazing" atau "best".',
        kwRule: 'Gunakan istilah konseptual yang presisi, hindari sinonim berlebihan yang tidak relevan.'
      },
      dreamstime: {
        name: 'Dreamstime',
        titleRule: 'Judul menarik dan deskriptif (maksimal 80 karakter) yang berbeda dari isi deskripsi.',
        descRule: 'Deskripsi lengkap dan unik (tidak boleh sama persis dengan judul) sepanjang 100-180 karakter.',
        kwRule: 'Urutkan dari kata kunci yang paling umum ke paling spesifik.'
      },
      other: {
        name: 'General Microstock (Freepik / Vecteezy / 123RF)',
        titleRule: 'Judul SEO-friendly yang jelas dan mudah dicari pembeli (maksimal 70 karakter).',
        descRule: 'Deskripsi informatif mencakup subjek utama, gaya visual, dan potensi penggunaan desain (100-160 karakter).',
        kwRule: 'Campuran kata kunci objek utama, gaya visual, warna dominan, dan kegunaan desain.'
      }
    };

    const selectedRule = platformRules[platform] || platformRules.adobe;

    const systemPrompt = `Anda adalah pakar SEO Microstock profesional. Analisis gambar yang diberikan dan buat metadata komersial dalam Bahasa Inggris yang dioptimalkan khusus untuk platform ${selectedRule.name}.

Aturan Khusus Platform (${selectedRule.name}):
- Aturan Judul: ${selectedRule.titleRule}
- Aturan Deskripsi: ${selectedRule.descRule}
- Aturan Keywords: ${selectedRule.kwRule}
${customPrompt ? `- Konteks tambahan dari kontributor: "${customPrompt}"` : ''}

Ketentuan Wajib:
1. Semua output (title, description, keywords) WAJIB dalam Bahasa Inggris standar microstock.
2. Buat TEPAT 48 hingga 50 keywords (JANGAN lebih dari 50 keywords), masing-masing berupa kata tunggal atau frasa pendek 2 kata, huruf kecil semua, tanpa duplikat, dan tanpa karakter khusus/tanda baca.
3. Jangan sertakan merek dagang terdaftar (trademark) atau nama orang terkenal kecuali diminta secara eksplisit.
4. Kembalikan respons HANYA dalam format JSON valid tanpa markdown backticks, dengan struktur persis seperti ini:
{
  "title": "...",
  "description": "...",
  "keywords": ["kw1", "kw2", "..."]
}`;

    const requestPayload = JSON.stringify({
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
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json'
      }
    });

    // 2. Daftar model berurutan (Utama -> Cadangan Lite jika kuota utama penuh)
    const modelsToTry = ['gemini-3.8-flash', 'gemini-3.8-flash-lite'];
    let lastErrorStatus = 500;
    let lastErrorMessage = 'Semua API Key dan model sedang mencapai batas kuota.';

    // 3. Eksekusi dengan rotasi Key & Fallback Model
    for (const modelName of modelsToTry) {
      for (const apiKey of keyPool) {
        try {
          const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: requestPayload
            }
          );

          const data = await response.json();

          if (response.ok) {
            const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!rawText) continue;

            const parsed = JSON.parse(rawText);
            const cleanKeywords = Array.from(
              new Set(
                (parsed.keywords || [])
                  .map(k => String(k).toLowerCase().trim())
                  .filter(k => k.length > 0)
              )
            ).slice(0, 50);

            return res.status(200).json({
              title: parsed.title || '',
              description: parsed.description || '',
              keywords: cleanKeywords
            });
          }

          lastErrorStatus = response.status;
          lastErrorMessage = data?.error?.message || `Error HTTP ${response.status}`;

          // Jika key tidak valid (400/403) atau kena rate limit (429), lanjut ke key/model berikutnya
          if ([400, 403, 404, 429, 500, 503].includes(response.status)) {
            console.warn(`Gagal pada model ${modelName} (HTTP ${response.status}), mencoba cadangan berikutnya...`);
            continue;
          }
        } catch (fetchErr) {
          console.warn(`Network/Parse error pada model ${modelName}:`, fetchErr.message);
          continue;
        }
      }
    }

    // Jika semua kombinasi key dan model gagal
    if (lastErrorStatus === 429) {
      return res.status(429).json({
        error: 'Semua kuota server sementara penuh (Rate Limit). Tunggu 1 menit lalu coba lagi, atau masukkan API Key Gemini pribadi Anda di tombol Pengaturan pojok kanan atas.'
      });
    }

    return res.status(lastErrorStatus).json({ error: lastErrorMessage });

  } catch (error) {
    console.error('Server Error:', error);
    return res.status(500).json({
      error: `Gagal memproses gambar: ${error.message}`
    });
  }
}
