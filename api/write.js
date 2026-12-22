// "Write for me" on MemoPad Create: Claude writes affirmations from the user's own choices.
// Needs ANTHROPIC_API_KEY in Vercel (Production and Preview). Without it the page uses its built-in lines.
// Signed-in MemoPad users only, at most 50 lines per call (the page asks chapter by chapter, up to 1,000).
// mode 'titles' plans the chapter titles first; mode 'intro' writes the spoken introduction from the basic template
// ("Thank you for pressing play, let's make progress today." + title, short intro, benefits), or in the person's own way (introHow).
import Anthropic from '@anthropic-ai/sdk';

// Tidy a pasted key: drop spaces, line breaks, quotes and a leading "ANTHROPIC_API_KEY=".
const cleanKey = k => String(k || "").replace(/^\s*ANTHROPIC_API_KEY\s*=\s*/, "").replace(/[\s"']/g, "");

export const config = { maxDuration: 90 };

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://hiwgaywnfxzeptflxrsi.supabase.co';
const ANON = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhpd2dheXduZnh6ZXB0Zmx4cnNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc3NDQyNDcsImV4cCI6MjEwMzMyMDI0N30.Kce8oAmx7SSkoytOuGZTaD8jDc84bM2yQ5rqUuw3hxw';
const s = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const PERSON = { i: 'Write every line in the first person (I, me, my).', you: 'Write every line in the second person, as if a coach is speaking to them (you, your).', mix: 'Mix first person ("I am…") and second person ("You are…") lines, roughly half and half.' };
const SYSTEM = `You write spoken affirmations for MemoPad, an app by Progress Today. They are read aloud by a voice over a lofi beat.
Rules:
- One affirmation per line, 4 to 16 words, present tense, positive, believable, specific to what the person told you.
- Easy to say out loud: plain words, no emojis, no hashtags, no numbering, no quotation marks.
- Vary how lines start; do not repeat a line or a near-copy of one already listed.
- Keep it warm and encouraging. Never give medical, legal or money advice, and never promise outcomes like cures or guaranteed income.
- If the person's request is unsafe or not something to affirm, write gentle, general self-worth affirmations instead.
Make it sound like it was written for this one person, not a poster:
- Take their words literally. Reuse their own phrases and name their real situations (the meeting, the gym, their kids, the exam). At least two thirds of the lines must be clearly about what they asked for, not general self-worth.
- Vary the shape: short punchy lines next to longer flowing ones, some "I choose…", "I get to…", "Today I…", "When…, I…", "My…", "Every time…". No more than one line in five may start with "I am".
- Prefer concrete, sensory, everyday moments over abstract words.
- Avoid stock phrases: worthy of love, abundance, the universe, my journey, limitless, unstoppable, align, manifest, best self, highest self, positive energy, deserve all good things, vibration. Use them only if the person used them first.`;
const STYLE = {
  simple: 'Style: simple. Short, plain, everyday lines (mostly 4 to 9 words), easy to remember and repeat.',
  vivid: 'Style: vivid. Paint small, specific moments with the senses (what they see, hear, feel in the body), like little scenes from their day.',
  coach: 'Style: coach. Direct and motivating, focused on actions and choices they make today, with a little grit and humour where it fits.',
};
// a different pair of angles each time, so two requests never read alike
const ANGLES = ['the body and breath', 'small daily actions', 'how they speak to themselves', 'other people and relationships', 'setbacks and bouncing back', 'their future self looking back', 'gratitude for what is already here', 'courage in one specific moment', 'rest and pace', 'what they are letting go of', 'pride in progress so far', 'the morning and the night', 'decisions and boundaries', 'joy and play'];
const pickAngles = () => { const a = [...ANGLES].sort(() => Math.random() - 0.5); return a.slice(0, 3).join(', '); };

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
  const mode = b?.mode === 'titles' || b?.mode === 'intro' ? b.mode : 'lines';
  const style = STYLE[b?.style] || 'Style: mixed. Blend simple lines, vivid little moments and direct coach-like lines.';
  const about = [`What they want: ${s(b?.goal, 300) || 'to feel confident and make steady progress'}.`, `Feel: ${s(b?.tone, 40) || 'calm and encouraging'}.`, style].join('\n');
  const nCh = Math.min(20, Math.max(1, Math.round(+b?.count || 1)));
  const count = Math.min(50, Math.max(3, Math.round(+b?.count || 10)));
  const areas = (Array.isArray(b?.areas) ? b.areas : []).map(x => s(x, 30)).filter(Boolean).slice(0, 6);
  const avoid = (Array.isArray(b?.avoid) ? b.avoid : []).map(x => s(x, 160)).filter(Boolean).slice(-60);
  const asks = {
    titles: `Plan the chapter titles for a spoken affirmation track of ${nCh} chapter${nCh > 1 ? 's' : ''}, about 50 affirmations each.\n${about}\nWrite exactly ${nCh} chapter titles, in listening order: 2 to 6 words each, title case, no numbers, no "Chapter", no punctuation at the end. Each chapter covers a different side of what they want, building from grounding and self-belief towards action and living it. Every title must be different.`,
    intro: [
      `Write the spoken introduction that opens a ${s(b?.size, 10) || ''} line affirmation track, read once before the affirmations start.`,
      about,
      `Track title: ${s(b?.title, 80) || 'make up a short, warm title (2 to 6 words) from what they want'}.`,
      s(b?.introHow, 300)
        ? `Write it the way they asked: ${s(b.introHow, 300)}. Still begin with exactly "Thank you for pressing play, let's make progress today." unless they asked for a different opening, and keep it under about 120 words.`
        : `Follow this template exactly, in this order, and keep it short (about 50 to 90 words in all):
1. First paragraph: exactly "Thank you for pressing play, let's make progress today." then "This is <the track title>."
2. Second paragraph: one or two sentences introducing what this track is about, in the second person ("you").
3. Third paragraph: the benefits, one or two sentences on what these affirmations can help with in their day.
End there: the affirmations start straight after, so no "let's begin", no breathing instructions, no headings.`,
      'Each paragraph is one item in the list. Plain words for speaking aloud.',
    ].filter(Boolean).join('\n'),
  };
  const ask = mode !== 'lines' ? asks[mode] : [
    `Write exactly ${count} affirmations.`,
    b?.chapter ? `This set is one chapter of a longer track. Chapter theme: ${s(b.chapter, 80)}. Keep every line on that theme while still tied to what they want.` : '',
    `What they want: ${s(b?.goal, 300) || 'to feel confident and make steady progress'}.`,
    s(b?.why, 300) && `Why it matters to them: ${s(b.why, 300)}.`,
    areas.length && `Life areas to cover: ${areas.join(', ')}.`,
    `Feel: ${s(b?.tone, 40) || 'calm and encouraging'}.`,
    style,
    `For this set, draw especially on these angles: ${pickAngles()}.`,
    PERSON[b?.person] || PERSON.i,
    s(b?.include, 200) && `Weave in these words or ideas where they fit naturally: ${s(b.include, 200)}.`,
    avoid.length && `Already written (do not repeat these):\n${avoid.join('\n')}`,
  ].filter(Boolean).join('\n');

  try {
    const client = new Anthropic({ apiKey: cleanKey(process.env.ANTHROPIC_API_KEY) });
    const msg = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: mode === 'lines' && (+b?.total || count) <= 50 ? 'medium' : 'low', // short tracks get a little more thought; long chaptered ones stay quick
        format: { type: 'json_schema', schema: { type: 'object', additionalProperties: false, required: ['lines'], properties: { lines: { type: 'array', items: { type: 'string' } } } } },
      },
      system: SYSTEM,
      messages: [{ role: 'user', content: ask }],
    });
    if (msg.stop_reason === 'refusal') return res.status(422).json({ error: 'refused' });
    const text = msg.content.filter(x => x.type === 'text').map(x => x.text).join('');
    const raw = JSON.parse(text).lines || [];
    if (mode === 'intro') return res.status(200).json({ lines: raw.map(x => s(x, 1200)).filter(Boolean).slice(0, 4) });
    const lines = raw.map(x => s(x, 200).replace(/^["'“”\d.)\-•\s]+|["'“”]+$/g, '')).filter(Boolean).slice(0, mode === 'titles' ? nCh : count);
    return res.status(200).json({ lines });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'busy' });
    if (e instanceof Anthropic.AuthenticationError) return res.status(503).json({ error: 'bad_key' });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: 'claude', status: e.status, detail: s(e.message, 300) });
    return res.status(500).json({ error: 'failed', detail: s(e?.message, 200) });
  }
}
