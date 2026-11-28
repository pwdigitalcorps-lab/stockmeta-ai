// api/generate.js
// Serverless Function untuk Vercel yang menjaga keamanan GEMINI_API_KEY di sisi server

export default async function handler(req, res) {
    // Tambahkan header CORS agar aman diakses dari domain Vercel Anda
    res.setHeader('Access-Control-Allow-Credentials', true);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: { message: 'Method Not Allowed. Gunakan POST.' } });
    }

    // Ambil dan bersihkan spasi tidak sengaja pada API Key dari Environment Variables Vercel
    const rawApiKey = process.env.GEMINI_API_KEY;
    const apiKey = rawApiKey ? rawApiKey.trim() : '';

    if (!apiKey) {
        return res.status(500).json({ 
            error: { message: 'GEMINI_API_KEY tidak ditemukan. Pastikan sudah ditambahkan di Vercel Settings > Environment Variables lalu lakukan Redeploy.' } 
        });
    }

    try {
        // Pastikan req.body ter-parse dengan benar
        const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
        const { imageBase64, imageMimeType, systemInstruction, userPrompt } = body || {};

        if (!imageBase64 || !imageMimeType) {
            return res.status(400).json({ 
                error: { message: 'Data gambar tidak lengkap atau gagal terkirim ke server.' } 
            });
        }

        // Menggunakan model gemini-3.8-flash sesuai rekomendasi terbaru Google AI Studio
        const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

        const payload = {
            contents: [
                {
                    role: "user",
                    parts: [
                        { text: userPrompt },
                        {
                            inlineData: {
                                mimeType: imageMimeType,
                                data: imageBase64
                            }
                        }
                    ]
                }
            ],
            systemInstruction: {
                parts: [{ text: systemInstruction }]
            },
            generationConfig: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: "OBJECT",
                    properties: {
                        title: {
                            type: "STRING",
                            description: "SEO optimized microstock title in English"
                        },
                        description: {
                            type: "STRING",
                            description: "Detailed microstock description in English"
                        },
                        keywords: {
                            type: "ARRAY",
                            items: { type: "STRING" },
                            description: "Up to 50 relevant microstock keywords ordered by importance"
                        }
                    },
                    required: ["title", "description", "keywords"]
                }
            }
        };

        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        if (!response.ok) {
            // Tampilkan pesan error spesifik dari Google Gemini API
            const googleMsg = data?.error?.message || JSON.stringify(data);
            return res.status(response.status).json({
                error: { message: `Google API Error (${response.status}): ${googleMsg}` }
            });
        }

        // Kembalikan hasil ke frontend
        return res.status(200).json(data);

    } catch (error) {
        console.error('Serverless Function Error:', error);
        return res.status(500).json({ 
            error: { message: 'Kesalahan Server Vercel: ' + error.message } 
        });
    }
}
