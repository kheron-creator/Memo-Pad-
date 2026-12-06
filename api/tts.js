// ElevenLabs text to speech for MemoPad Create. Runs on Vercel so the API key never reaches the browser.
// Needs the Vercel environment variable ELEVENLABS_API_KEY. No sign-in needed: it only answers requests
// from MemoPad's own pages, only with the voices listed here, and only short texts (one affirmation line at a time).
const VOICES = {
  JBFqnCBsd6RMkjVDRZzb: 'George', Xb7hH8MSUJpSbSDYk0k2: 'Alice', EXAVITQu4vr4xnSDxMaL: 'Sarah',
  nPczCjzI2devNBz1zQrb: 'Brian', SAz9YHcvj6GT2YYXdXww: 'River', bIHbv24MWmeRgasZH58o: 'Will',
};
const MAX_CHARS = 2500; // long prayers are one line too

export default async function handler(req, res) {
  const key = process.env.ELEVENLABS_API_KEY;
  // GET: how many voice credits are left this month, so the Reader can check before a long MP3
  if (req.method === 'GET') {
    if (!key) return res.status(503).json({ error: 'not_configured' });
    const r = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': key } }).catch(() => null);
    if (!r?.ok) return res.status(502).json({ error: 'elevenlabs' });
    const s = await r.json();
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ left: Math.max(0, (s.character_limit || 0) - (s.character_count || 0)), limit: s.character_limit || 0, resets: s.next_character_count_reset_unix || null });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!key) return res.status(503).json({ error: 'not_configured' });
  // Only our own pages (same site) may use it, so other websites can't spend the credits.
  const from = req.headers.origin || req.headers.referer || '';
  let fromHost = ''; try { fromHost = new URL(from).host; } catch {}
  if (!fromHost || fromHost !== req.headers.host) return res.status(403).json({ error: 'origin' });
  let body = req.body; if (typeof body === 'string') try { body = JSON.parse(body); } catch { body = {}; }
  const text = String(body?.text || '').trim(), voice = String(body?.voice || '');
  const speed = Math.min(1.2, Math.max(0.7, +body?.speed || 1)); // ElevenLabs allows 0.7 to 1.2
  // the lines before and after: ElevenLabs uses them so each line flows on naturally (not read like a fresh start)
  const prev = String(body?.prev || '').slice(-500), next = String(body?.next || '').slice(0, 500);
  if (!VOICES[voice]) return res.status(400).json({ error: 'voice' });
  if (!text || text.length > MAX_CHARS) return res.status(400).json({ error: 'text', max: MAX_CHARS });
  const call = vs => fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2', voice_settings: vs, ...(prev ? { previous_text: prev } : {}), ...(next ? { next_text: next } : {}) }),
  });
  const smooth = { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true };
  let r = await call({ ...smooth, speed });
  if ((r.status === 400 || r.status === 422) && speed !== 1) r = await call(smooth); // pace not accepted: read at normal pace
  if (!r.ok) {
    const detail = await r.text().catch(() => '');
    if (/quota_exceeded/.test(detail)) return res.status(402).json({ error: 'quota', detail: detail.slice(0, 300) }); return res.status(502).json({ error: 'elevenlabs', status: r.status, detail: detail.slice(0, 300) });
  }
  const buf = Buffer.from(await r.arrayBuffer());
  res.setHeader('Content-Type', 'audio/mpeg'); res.setHeader('Cache-Control', 'no-store');
  return res.status(200).send(buf);
}
