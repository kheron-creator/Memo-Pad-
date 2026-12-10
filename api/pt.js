// PT chat for the Pad panel (preview, practice mode): Claude reads today's pad that the page sends
// and either sorts something you said into the right sections (mode 'sort', Look 3: hold to talk)
// or answers in a chat with small working cards (mode 'chat', Look 6: living cards).
// It never writes to the database; the page shows what it would have saved.
// Needs ANTHROPIC_API_KEY in Vercel (already set for "Write for me"). Signed-in users only.
import Anthropic from '@anthropic-ai/sdk';
export const config = { maxDuration: 60 };

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://hiwgaywnfxzeptflxrsi.supabase.co';
const ANON = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhpd2dheXduZnh6ZXB0Zmx4cnNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc3NDQyNDcsImV4cCI6MjEwMzMyMDI0N30.Kce8oAmx7SSkoytOuGZTaD8jDc84bM2yQ5rqUuw3hxw';
const s = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const KINDS = ['gratitude', 'done', 'sweep', 'journal', 'reflections', 'quotes'];
const CARDS = ['pillars', 'triggers', 'sweep', 'done', 'gratitude'];

const SYSTEM = `You are PT (Progress Trainer), a warm, encouraging coach inside the Progress Pad, a journaling and habit app by Progress Today.
The Progress Pad has: Triggers (small daily habits to tick), Mind Sweep (open loops / to-dos, sorted with the Eisenhower matrix: do, schedule, delegate, drop),
Done list (wins), Gratitude, Let's Journal, Reflections, Quotes, and Six Life Pillars rated 1 to 10 daily (mentally, emotionally, professionally, physically, socially, romantically).
A drop of 3+ points in a pillar is a "disaster pattern" worth a gentle question.
Style: British English, short, calm, clean and encouraging. No emojis, no lists unless asked, never more than 3 short sentences in a reply.
Use the person's own words when filing things. Never give medical, legal or financial advice.`;

const SORT = { type: 'object', additionalProperties: false, required: ['items', 'reply'], properties: {
  reply: { type: 'string' },
  items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'text'], properties: { kind: { type: 'string', enum: KINDS }, text: { type: 'string' } } } },
} };
const CHAT = { type: 'object', additionalProperties: false, required: ['reply', 'cards', 'items'], properties: {
  reply: { type: 'string' },
  cards: { type: 'array', items: { type: 'string', enum: CARDS } },
  items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'text'], properties: { kind: { type: 'string', enum: KINDS }, text: { type: 'string' } } } },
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
  const mode = b?.mode === 'sort' ? 'sort' : 'chat';
  const pad = s(JSON.stringify(b?.pad || {}), 6000);
  const now = s(b?.now, 40);
  let messages;
  if (mode === 'sort') {
    messages = [{ role: 'user', content: `Time now: ${now}. Today's pad so far (JSON): ${pad}\n\nThe person just said this out loud:\n"${s(b?.text, 3000)}"\n\nSplit it into separate entries and file each one in the right section: gratitude (things they are thankful for), done (things they finished or wins), sweep (things they still need to do), journal (longer feelings or thoughts), reflections (lessons, what went well or what to change), quotes (a quote they want to keep). Keep their own words, lightly tidied, one idea per entry. Skip filler. Then write a one-sentence encouraging reply that celebrates any win and, if useful, suggests the next small step.` }];
  } else {
    const hist = (Array.isArray(b?.history) ? b.history : []).slice(-12).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: s(m.text, 2000) || '…' }));
    while (hist.length && hist[0].role !== 'user') hist.shift();
    if (!hist.length || hist[hist.length - 1].role !== 'user') return res.status(400).json({ error: 'no_message' });
    hist[hist.length - 1].content = `Time now: ${now}. Today's pad (JSON): ${pad}\n\n${hist[hist.length - 1].content}`;
    messages = hist;
  }
  const extra = mode === 'chat' ? `\nYou reply in a chat. Alongside your short reply you can show small working cards the person can use right in the chat:
pillars (six sliders to rate today), triggers (today's triggers to tick), sweep (open Mind Sweep items in an Eisenhower grid), done (today's wins), gratitude (today's gratitude).
Pick 0 to 3 cards that help with what they asked. For an evening or daily check-in, show pillars and triggers. For planning or feeling overwhelmed, show sweep.
If their message contains something to log (a win, a gratitude, a to-do, a reflection), also return it in items so the app can file it.` : '';
  try {
    const client = new Anthropic();
    const msg = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 1500,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: mode === 'sort' ? SORT : CHAT } },
      system: SYSTEM + extra,
      messages,
    });
    if (msg.stop_reason === 'refusal') return res.status(422).json({ error: 'refused' });
    const out = JSON.parse(msg.content.filter(x => x.type === 'text').map(x => x.text).join(''));
    const items = (out.items || []).filter(x => KINDS.includes(x.kind)).map(x => ({ kind: x.kind, text: s(x.text, 500) })).filter(x => x.text).slice(0, 12);
    return res.status(200).json({ reply: s(out.reply, 600), items, cards: [...new Set((out.cards || []).filter(c => CARDS.includes(c)))].slice(0, 3) });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'busy' });
    if (e instanceof Anthropic.AuthenticationError) return res.status(503).json({ error: 'bad_key' });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: 'claude', status: e.status, detail: s(e.message, 300) });
    return res.status(500).json({ error: 'failed', detail: s(e?.message, 200) });
  }
}
