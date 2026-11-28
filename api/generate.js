// api/generate.js
// Serverless Function untuk Vercel yang menjaga keamanan GEMINI_API_KEY di sisi server

export default async function handler(req, res) {
    // Hanya izinkan metode POST
    if (req.method !== 'POST') {
        return res.status(405).json({ error: { message: 'Method Not Allowed. Gunakan POST.' } });
    }

    // Ambil API Key dari Environment Variables Vercel
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return res.status(500).json({ 
            error: { message: 'GEMINI_API_KEY belum dikonfigurasi di Environment Variables Vercel.' } 
        });
    }

    try {
        const { imageBase64, imageMimeType, systemInstruction, userPrompt } = req.body;

        if (!imageBase64 || !imageMimeType) {
            return res.status(400).json({ 
                error: { message: 'Data gambar tidak lengkap.' } 
            });
        }

        // Gunakan model Gemini 2.5 Flash yang stabil dan cepat untuk produksi publik
        const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;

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
            return res.status(response.status).json({
                error: { message: data.error?.message || 'Terjadi kesalahan pada Gemini API.' }
            });
        }

        // Kembalikan hasil ke frontend
        return res.status(200).json(data);

    } catch (error) {
        console.error('Serverless Function Error:', error);
        return res.status(500).json({ 
            error: { message: 'Terjadi kesalahan internal server: ' + error.message } 
        });
    }
}
