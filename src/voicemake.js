// Play page: write affirmations (Claude via /api/write) and read them aloud in a natural voice (ElevenLabs via /api/tts),
// straight into one MP3 that plays on the page. No sound engine on the phone: the voice service sends MP3 pieces and we join them.
import { supabase } from './cloud.js';

export async function token() {
  const { data } = supabase ? await supabase.auth.getSession() : { data: null };
  return data?.session?.access_token || null;
}

/* ---------- Write for me: titled chapters of 50, optional introduction ---------- */
export async function writeAffirmations({ goal, n = 25, intro = true, introHow = '', tone = 'calm and steady', style = 'mixed', tok, onInfo = () => {} }) {
  const PER = 50, nCh = Math.ceil(n / PER), done = []; let got = 0;
  const call = async body => {
    for (let a = 0; ; a++) {
      const r = await fetch('/api/write', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify({ goal, tone, style, total: n, person: 'i', areas: [], include: '', ...body }) });
      if (r.ok) return (await r.json()).lines || [];
      if ((r.status === 429 || r.status >= 500) && a < 2) { await new Promise(w => setTimeout(w, 3000 * (a + 1))); continue; }
      throw new Error(r.status === 401 ? 'please sign in again on the home page' : r.status === 429 ? 'the writer is busy, try again in a minute' : 'the writer is not available right now');
    }
  };
  onInfo(n > 50 ? 'Planning your chapters…' : 'Writing your affirmations…');
  const titles = await call({ mode: 'titles', count: nCh });
  const introLines = intro ? await call({ mode: 'intro', size: String(n), introHow, title: nCh === 1 ? titles[0] || '' : '' }) : [];
  const name = k => (titles[k] || `Part ${k + 1}`).replace(/^chapter\s*\d*[:.\-\s]*/i, '').trim();
  let next = 0;
  const worker = async () => {
    while (next < nCh) {
      const k = next++, want = Math.min(PER, n - k * PER);
      const lines = await call({ count: want, chapter: name(k), avoid: done.flat().slice(-30) });
      done[k] = lines; got += lines.length; onInfo(`Writing your affirmations… ${got} of ${n}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, nCh) }, worker));
  const out = [];
  if (introLines.length) out.push('# Introduction', ...introLines);
  done.forEach((lines, k) => out.push(`# Chapter ${k + 1}: ${name(k)}`, ...lines));
  return { text: out.join('\n'), count: got, chapters: nCh, intro: introLines.length > 0 };
}

/* ---------- Read it aloud: one MP3, with captions timings and chapters ---------- */
const EL_MAX = 2300, EL_KBPS = 128;
export const OUT_OF_CREDITS = 'the natural voice has run out of credits for this month. Try a shorter one, or top up ElevenLabs';

// "# Chapter 1: Calm" lines become chapters (said aloud as the title); every other line is said with a short pause after it
export function parseLines(text) {
  return text.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(s => /^#+\s*/.test(s) ? { head: true, text: s.replace(/^#+\s*/, '') } : { text: s }).filter(x => x.text);
}
function chunks(items) {
  const out = []; let cur = null;
  const close = () => { if (cur?.lines.length) out.push(cur); cur = null; };
  items.forEach((it, k) => {
    const gap = it.head ? 1.2 : 0.7, piece = it.text + (k < items.length - 1 ? ` <break time="${gap}s" />` : '');
    if (it.head || !cur || (cur.text + ' ' + piece).length > EL_MAX) { close(); cur = { text: '', lines: [], head: it.head ? it.text : null }; }
    cur.text += (cur.text ? ' ' : '') + piece; cur.lines.push(it.text);
  });
  close(); return out;
}
async function piece(text, voiceId, prev, next) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice: voiceId, speed: 1, prev, next }) });
      if (r.ok) return await r.blob();
      const e = await r.json().catch(() => ({}));
      if (r.status === 402 || e.error === 'quota') throw new Error(OUT_OF_CREDITS);
      if (r.status < 500 && r.status !== 429) throw new Error(e.error === 'text' ? 'a section is too long' : 'the voice service said no (' + (e.error || r.status) + ')');
      if (a === 2) throw new Error('the natural voice service is not answering right now');
    } catch (err) { if (a === 2 || /said no|too long|credits/.test(err.message)) throw err; }
    await new Promise(r => setTimeout(r, 1500 * (a + 1)));
  }
  throw new Error('the natural voice service is not answering right now');
}
export async function creditsLeft() {
  try { const r = await fetch('/api/tts', { cache: 'no-store' }); if (!r.ok) return null; return await r.json(); } catch { return null; }
}
// voice is a VOICES id like "el:JBFq…"; stop() returning true cancels
export async function makeTrack(text, voice, { onInfo = () => {}, stop = () => false } = {}) {
  const items = parseLines(text), cs = chunks(items), voiceId = voice.replace(/^el:/, '');
  if (!cs.length) throw new Error('there are no words to read');
  const need = cs.reduce((s, c) => s + c.text.replace(/<break[^>]*>/g, '').length, 0), cr = await creditsLeft();
  if (cr && cr.left < need) {
    const when = cr.resets ? new Date(cr.resets * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null;
    throw new Error(`not enough natural voice credits for this one: it needs about ${need.toLocaleString()} and ${cr.left.toLocaleString()} are left${when ? ` (they top up on ${when})` : ''}. Nothing was used`);
  }
  const blobs = [], words = [], chapters = []; let t = 0; const t0 = Date.now();
  const jobs = new Map(), get = n => { if (n < cs.length && !jobs.has(n)) jobs.set(n, piece(cs[n].text, voiceId, cs[n - 1]?.lines.at(-1) || '', cs[n + 1]?.lines[0] || '')); return jobs.get(n); };
  for (let n = 0; n < cs.length; n++) {
    if (stop()) throw new Error('stopped');
    get(n); get(n + 1); get(n + 2);
    const left = n > 1 ? Math.max(1, Math.round((Date.now() - t0) / n * (cs.length - n) / 60000)) : null;
    onInfo(`Making it in your voice… ${Math.round(n / cs.length * 100)}%${left ? ` · about ${left} min left` : ''}. Keep this page open.`);
    const blob = await get(n); jobs.delete(n);
    const c = cs[n], dur = blob.size * 8 / (EL_KBPS * 1000), a = t;
    if (c.head) chapters.push({ t: a, title: c.head.slice(0, 80) }); else if (!chapters.length) chapters.push({ t: 0, title: 'Start' });
    // spread the words over this piece by length (good enough for captions)
    const toks = c.lines.flatMap(l => { const ws = l.split(/\s+/).filter(Boolean); if (ws.length && !/[.!?…]["'”’)]*$/.test(ws.at(-1))) ws[ws.length - 1] += '.'; return ws; });
    const tot = toks.reduce((s, w) => s + w.length + 1, 0) * 1.15; let acc = 0;
    toks.forEach(w => { const st = a + acc / tot * dur; acc += w.length + 1; words.push({ text: w, start: st, end: a + acc / tot * dur }); });
    blobs.push(blob); t += dur;
  }
  return { blob: new Blob(blobs, { type: 'audio/mpeg' }), words, chapters, duration: t, lines: (() => { let intro = false; return items.filter(x => { if (x.head) { intro = /^introduction/i.test(x.text); return false; } return !intro; }).length; })() };
}
