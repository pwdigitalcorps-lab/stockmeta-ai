module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');

  const multiKeys = (process.env.GEMINI_API_KEYS || '').split(',').map(k => k.trim()).filter(Boolean);
  const singleKey = (process.env.GEMINI_API_KEY || '').trim();
  const keyPool = Array.from(new Set([...multiKeys, ...(singleKey ? [singleKey] : [])]));

  if (keyPool.length === 0) {
    return res.status(500).json({ error: 'API Key belum diatur di Environment Variables Vercel.' });
  }

  const chosenKey = keyPool[Math.floor(Math.random() * keyPool.length)];
  return res.status(200).json({ key: chosenKey });
};
