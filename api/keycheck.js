// Temporary diagnostic (preview only): asks Claude to count tokens, which is free, and reports
// whether the key on this deployment works. Never returns the key itself.
import Anthropic from '@anthropic-ai/sdk';
const cleanKey = k => String(k || "").replace(/^\s*ANTHROPIC_API_KEY\s*=\s*/, "").replace(/[\s"']/g, "");
export default async function handler(req, res) {
  if (process.env.VERCEL_ENV === 'production') return res.status(404).json({ error: 'not here' });
  const raw = process.env.ANTHROPIC_API_KEY || '';
  const key = cleanKey(raw);
  const shape = { set: !!raw, rawLen: raw.length, len: key.length, starts: key.slice(0, 10), cleaned: raw !== key };
  try {
    const client = new Anthropic({ apiKey: key });
    const r = await client.messages.countTokens({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'hi' }] });
    let gen = null;
    try { const m = await client.messages.create({ model: 'claude-opus-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'Say ok' }] }); gen = { ok: true, stop: m.stop_reason }; }
    catch (e) { gen = { ok: false, status: e?.status, type: e?.error?.error?.type || e?.name, message: String(e?.message || '').slice(0, 300) }; }
    return res.status(200).json({ shape, count: { ok: true, tokens: r.input_tokens }, gen });
  } catch (e) {
    return res.status(200).json({ shape, count: { ok: false, status: e?.status, type: e?.error?.error?.type || e?.name, message: String(e?.message || '').slice(0, 300) } });
  }
}
