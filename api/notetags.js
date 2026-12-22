// MemoPad Notes: automatic tags. The page sends a few untagged notes (title + opening text);
// Claude gives each one to three short tags, reusing the person's existing tags where they fit.
// Signed-in users only. Needs ANTHROPIC_API_KEY (already set for PT).
import Anthropic from '@anthropic-ai/sdk';

// Tidy a pasted key: drop spaces, line breaks, quotes and a leading "ANTHROPIC_API_KEY=".
const cleanKey = k => String(k || "").replace(/^\s*ANTHROPIC_API_KEY\s*=\s*/, "").replace(/[\s"']/g, "");

export const config = { maxDuration: 60 };

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://hiwgaywnfxzeptflxrsi.supabase.co';
const ANON = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhpd2dheXduZnh6ZXB0Zmx4cnNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc3NDQyNDcsImV4cCI6MjEwMzMyMDI0N30.Kce8oAmx7SSkoytOuGZTaD8jDc84bM2yQ5rqUuw3hxw';
const s = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const tagClean = t => String(t || '').toLowerCase().replace(/^#/, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
const OUT = { type: 'object', additionalProperties: false, required: ['notes'], properties: {
  notes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['i', 'tags'], properties: { i: { type: 'integer' }, tags: { type: 'array', items: { type: 'string' } } } } },
} };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'not_configured' });
  let fromHost = ''; try { fromHost = new URL(req.headers.origin || req.headers.referer || '').host; } catch {}
  if (!fromHost || fromHost !== req.headers.host) return res.status(403).json({ error: 'origin' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'sign_in' });
  const who = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${token}` } });
  if (!who.ok) return res.status(401).json({ error: 'sign_in' });

  let b = req.body; if (typeof b === 'string') try { b = JSON.parse(b); } catch { b = {}; }
  const notes = (Array.isArray(b?.notes) ? b.notes : []).slice(0, 40).map((x, i) => `${i}. ${s(x, 600)}`).join('\n');
  if (!notes) return res.status(200).json({ notes: [] });
  const known = [...new Set((Array.isArray(b?.known) ? b.known : []).map(tagClean).filter(Boolean))].slice(0, 80);
  try {
    const client = new Anthropic({ apiKey: cleanKey(process.env.ANTHROPIC_API_KEY) });
    const msg = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: OUT } },
      system: 'You file notes for a personal notes app, the way a tidy assistant would. Tags are short, lowercase, one or two words joined by a hyphen, no #.',
      messages: [{ role: 'user', content: `Their tags so far: ${known.length ? known.join(', ') : '(none yet)'}\n\nNotes (number. title and opening text):\n${notes}\n\nGive every note 1 to 3 tags that say what it's about (topic, project, person or kind of note, e.g. concept, recipe, how-to, client, faith, business-idea). Reuse their existing tags whenever one fits, so similar notes share tags. i = the note's number.` }],
    });
    if (msg.stop_reason === 'refusal') return res.status(422).json({ error: 'refused' });
    const out = JSON.parse(msg.content.filter(x => x.type === 'text').map(x => x.text).join(''));
    return res.status(200).json({ notes: (out.notes || []).filter(x => Number.isInteger(x.i)).map(x => ({ i: x.i, tags: [...new Set((x.tags || []).map(tagClean).filter(t => t.length > 1))].slice(0, 3) })) });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'busy' });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: 'claude', status: e.status });
    return res.status(500).json({ error: 'failed' });
  }
}
