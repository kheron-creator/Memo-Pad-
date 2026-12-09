// PT in the Pad panel (preview, practice mode). Two looks to try side by side:
//  Look 3 "Hold to talk": hold the ring, speak, let go; PT sorts what you said into Gratitude, Done, Mind Sweep and more.
//  Look 6 "Living cards": chat with PT; it answers with small cards you can use (pillar sliders, triggers, Eisenhower grid).
// Open with ?look=3 or ?look=6. Practice mode: nothing is written to the Progress Pad, the page only shows what it would save.
import { supabase } from './cloud.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const PILLARS = ['mentally', 'emotionally', 'professionally', 'physically', 'socially', 'romantically'];
const KIND = { gratitude: ['Gratitude', 'g'], done: ['Done list', 'm'], sweep: ['Mind Sweep', 'a'], journal: ['Journal', 'b'], reflections: ['Reflections', 'b'], quotes: ['Quotes', 'b'] };
const QUADS = [['do', 'Do'], ['schedule', 'Schedule'], ['delegate', 'Delegate'], ['drop', 'Drop']];
const STARTERS = ['Evening check-in', 'Sweep my mind', 'Log a win', 'How am I doing today?'];
const MIC = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const SEND = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s[0].toUpperCase() + s.slice(1);

// which look: ?look=3 / ?look=6 in the link wins, then the last one used
const fromUrl = new URLSearchParams(location.search).get('look');
let look = fromUrl === '3' || fromUrl === '6' ? fromUrl : localStorage.getItem('mp.ptlook') || '6';
localStorage.setItem('mp.ptlook', look);

let toast = () => {}, getPad = () => null, rerender = () => {};
export function ptInit(o) { toast = o.toast; getPad = o.getPad; rerender = o.rerender; }

// practice copies of today's pad, so the cards can be used without saving anything
let prac = null;
function practice() {
  const P = getPad(); if (!P) return null;
  if (!prac || prac.day !== P.day) prac = { day: P.day, pillars: { ...P.pillars }, trig: P.trig.map(t => ({ ...t })), quad: {}, sweep: P.sweep.filter(x => x.status === 'todo').slice(0, 12).map(x => ({ id: x.id, title: x.title })) };
  return prac;
}
function snapshot() {
  const P = getPad(), p = practice(); if (!P) return {};
  return { triggers: p.trig.map(t => `${t.name}${t.done ? ' (done)' : ''}`), mind_sweep_open: p.sweep.map(x => x.title).slice(0, 20), done_today: P.done.map(x => x.title).slice(0, 15), gratitude_today: P.gratitude.map(x => x.title).slice(0, 10), reflections_today: P.reflections.map(x => x.title).slice(0, 5), pillars_today: p.pillars };
}
async function ask(body) {
  const { data } = await supabase.auth.getSession(); const tok = data?.session?.access_token;
  if (!tok) throw new Error('Sign in to talk to PT.');
  const r = await fetch('/api/pt', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ ...body, pad: snapshot(), now: new Date().toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error === 'not_configured' || j.error === 'bad_key' ? 'PT needs the Anthropic key on this deployment.' : j.error === 'busy' ? 'PT is busy. Try again in a moment.' : j.error === 'sign_in' ? 'Sign in to talk to PT.' : 'PT could not answer (' + (j.error || r.status) + ').');
  return j;
}
const filed = items => items.length ? `<div class="ptfiled">${items.map(x => { const k = KIND[x.kind] || [x.kind, 'b']; return `<div class="ptf"><span class="ptchip ${k[1]}">${k[0]}</span><span>${esc(x.text)}</span></div>`; }).join('')}<div class="ptnote">Practice mode: shown here, not saved to your Progress Pad.</div></div>` : '';

// ---------- the panel ----------
export function ptPart() {
  const sw = `<div class="ptlook" role="group" aria-label="Which look"><button type="button" data-look="3" class="${look === '3' ? 'on' : ''}">Look 3 · Hold to talk</button><button type="button" data-look="6" class="${look === '6' ? 'on' : ''}">Look 6 · Living cards</button></div>`;
  return `<div class="pt" id="ptRoot">${sw}${look === '3' ? hold() : chat()}</div>`;
}
export function ptMount() {
  const root = document.getElementById('ptRoot'); if (!root) return;
  root.querySelectorAll('[data-look]').forEach(b => b.onclick = () => { look = b.dataset.look; localStorage.setItem('mp.ptlook', look); stopRec(); rerender(); });
  if (look === '3') bindHold(root); else bindChat(root);
}

// ---------- Look 3: hold to talk ----------
let h = { state: 'idle', said: '', live: '', res: null, typing: false };
let rec = null, recWant = false, pressAt = 0, tapMode = false;
function hold() {
  const words = (h.said + ' ' + h.live).trim(), parts = words.split(/\s+/), last = parts.pop() || '';
  const text = words ? `${esc(parts.join(' '))} <span class="glow">${esc(last)}</span>` : h.state === 'idle' ? '<span class="pthint">Hold the ring and tell PT about your day.<br>Wins, gratitude, to-dos, how you feel.</span>' : '';
  const listening = h.state === 'listening';
  const bars = Array.from({ length: 28 }, (_, i) => `<i style="animation-delay:${(i * 73) % 900}ms"></i>`).join('');
  const caption = listening ? (tapMode ? 'Listening… tap the ring to finish' : 'Let go to log it') : h.state === 'thinking' ? 'PT is sorting it…' : SR ? 'Hold to talk · or tap to start and stop' : 'Type below. Voice needs Chrome or Safari';
  const res = h.res ? `<div class="ptreply">${esc(h.res.reply)}</div>${filed(h.res.items)}<button type="button" class="ptagain">Say something else</button>` : '';
  return `<div class="pth${listening ? ' on' : ''}${h.state === 'thinking' ? ' busy' : ''}">
    <div class="ptsaid" aria-live="polite">${text}</div>
    ${h.res ? '' : `<button type="button" class="ptring" aria-label="Hold to talk to PT"><span class="ptmic">${MIC}</span></button>
    <div class="ptbars${listening ? ' on' : ''}" aria-hidden="true">${bars}</div>
    <div class="ptchips"><span class="ptchip g">Gratitude</span><span class="ptchip m">Done list</span><span class="ptchip a">Mind Sweep</span></div>
    <div class="ptcap">${caption}</div>`}
    ${res}
    ${h.typing ? `<form class="pttype"><textarea rows="3" maxlength="3000" placeholder="Type what you'd say…"></textarea><button type="submit">Sort it</button></form>` : h.res || h.state !== 'idle' ? '' : '<button type="button" class="pttypebtn">Type instead</button>'}
  </div>`;
}
function bindHold(root) {
  const ring = root.querySelector('.ptring');
  if (ring) {
    ring.addEventListener('pointerdown', e => { e.preventDefault(); if (h.state === 'thinking') return; if (h.state === 'listening' && tapMode) { stopRec(); return; } pressAt = Date.now(); tapMode = false; startRec(); try { ring.setPointerCapture(e.pointerId); } catch {} });
    const up = () => { if (h.state !== 'listening' || tapMode) return; if (Date.now() - pressAt < 350) { tapMode = true; rerender(); return; } stopRec(); };
    ring.addEventListener('pointerup', up); ring.addEventListener('pointercancel', up);
    ring.addEventListener('contextmenu', e => e.preventDefault());
  }
  root.querySelector('.ptagain')?.addEventListener('click', () => { h = { state: 'idle', said: '', live: '', res: null, typing: false }; rerender(); });
  root.querySelector('.pttypebtn')?.addEventListener('click', () => { h.typing = true; rerender(); root.ownerDocument.querySelector('.pttype textarea')?.focus(); });
  root.querySelector('.pttype')?.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); const t = e.target.querySelector('textarea').value.trim(); if (t) { h.said = t; h.typing = false; sortIt(); } });
}
function startRec() {
  if (!SR) { h.typing = true; rerender(); return; }
  h = { state: 'listening', said: '', live: '', res: null, typing: false }; recWant = true;
  const r = new SR(); rec = r; r.lang = navigator.language || 'en-GB'; r.interimResults = true; r.continuous = true;
  r.onresult = ev => { let fin = '', live = ''; for (let i = 0; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) fin += ' ' + t; else live += ' ' + t; } h.said = fin.trim(); h.live = live.trim(); paintSaid(); };
  r.onerror = ev => { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { toast('Allow the microphone to talk to PT.', true); recWant = false; } };
  r.onend = () => { rec = null; if (recWant && h.state === 'listening') { try { startRec2(); return; } catch {} } finish(); };
  try { r.start(); navigator.vibrate?.(12); } catch { toast('Could not start the microphone.', true); h.state = 'idle'; }
  rerender();
}
function startRec2() { const keep = h.said; const r = new SR(); rec = r; r.lang = navigator.language || 'en-GB'; r.interimResults = true; r.continuous = true;
  r.onresult = ev => { let fin = '', live = ''; for (let i = 0; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) fin += ' ' + t; else live += ' ' + t; } h.said = (keep + ' ' + fin).trim(); h.live = live.trim(); paintSaid(); };
  r.onend = () => { rec = null; finish(); }; r.start(); }
function stopRec() { recWant = false; if (rec) { try { rec.stop(); } catch { finish(); } } else if (h.state === 'listening') finish(); }
function finish() { if (h.state !== 'listening') return; h.said = (h.said + ' ' + h.live).trim(); h.live = ''; if (!h.said) { h.state = 'idle'; rerender(); return; } sortIt(); }
function paintSaid() { const el = document.querySelector('#ptRoot .ptsaid'); if (!el) return; const words = (h.said + ' ' + h.live).trim().split(/\s+/), last = words.pop() || ''; el.innerHTML = `${esc(words.join(' '))} <span class="glow">${esc(last)}</span>`; }
async function sortIt() {
  h.state = 'thinking'; rerender(); navigator.vibrate?.(8);
  try { const r = await ask({ mode: 'sort', text: h.said }); h.res = r; h.state = 'done'; }
  catch (e) { toast(e.message, true); h.state = 'idle'; }
  rerender();
}

// ---------- Look 6: chat with living cards ----------
let msgs = [], busy = false, draft = '', chatRec = null;
function chat() {
  const p = practice();
  const list = msgs.map((m, i) => m.role === 'user' ? `<div class="ptu">${esc(m.text)}</div>` : `<div class="ptp"><span class="ptav">PT</span><div class="ptpb"><div class="ptpt${m.typing ? ' typing' : ''}" data-i="${i}">${esc(m.shown ?? m.text)}</div>${m.done ? (m.cards || []).map(c => card(c, p)).join('') + filed(m.items || []) : ''}</div></div>`).join('');
  const empty = !msgs.length ? `<div class="ptempty"><div class="ptp"><span class="ptav">PT</span><div class="ptpb"><div class="ptpt">Evening, how did today go? Tell me anything and I'll file it, or pick one below.</div></div></div><div class="ptstart">${STARTERS.map(s => `<button type="button" data-say="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>` : '';
  return `<div class="ptc"><div class="ptmsgs">${empty}${list}${busy ? '<div class="ptp"><span class="ptav">PT</span><div class="ptdots"><i></i><i></i><i></i></div></div>' : ''}</div>
    <form class="ptin"><input type="text" maxlength="1000" placeholder="Message PT…" value="${esc(draft)}" autocomplete="off" enterkeyhint="send" aria-label="Message PT">
    ${SR ? `<button type="button" class="ptmicb${chatRec ? ' on' : ''}" aria-label="Talk to PT">${MIC}</button>` : ''}<button type="submit" class="ptsend" aria-label="Send"${busy ? ' disabled' : ''}>${SEND}</button></form>
    <div class="ptnote">Practice mode: sliders, ticks and filing work here but nothing is saved.</div></div>`;
}
function card(c, p) {
  if (c === 'pillars') return `<div class="ptcard"><b>Rate your pillars</b>${PILLARS.map(k => { const v = p.pillars[k]; return `<label class="ptsl"><span>${cap(k)}</span><input type="range" min="1" max="10" value="${v ?? 5}" data-pp="${k}" aria-label="${k}"><em>${v ?? '–'}</em></label>`; }).join('')}</div>`;
  if (c === 'triggers') { const n = p.trig.filter(t => t.done).length; return `<div class="ptcard"><b>Today's triggers</b>${p.trig.length ? p.trig.map(t => `<button type="button" class="pttr${t.done ? ' done' : ''}" data-tr="${t.id}"><span class="ptk"></span>${esc(t.name)}</button>`).join('') + `<div class="ptbar"><i style="width:${p.trig.length ? Math.round(n / p.trig.length * 100) : 0}%"></i></div><small>${n} of ${p.trig.length}</small>` : '<small>No triggers planned for today.</small>'}</div>`; }
  if (c === 'sweep') return `<div class="ptcard"><b>Mind Sweep · tap to move</b><div class="ptq">${QUADS.map(([k, n]) => `<div class="ptqb ${k}"><small>${n}</small>${p.sweep.filter(x => (p.quad[x.id] || 'do') === k).map(x => `<button type="button" data-q="${x.id}">${esc(x.title)}</button>`).join('')}</div>`).join('')}</div></div>`;
  const P = getPad(), arr = c === 'done' ? P.done : P.gratitude;
  return `<div class="ptcard"><b>${c === 'done' ? 'Done today' : 'Gratitude today'} · ${arr.length}</b>${arr.slice(0, 6).map(x => `<div class="ptli">${esc(x.title)}</div>`).join('') || '<small>Nothing yet today.</small>'}</div>`;
}
function bindChat(root) {
  const list = document.getElementById('padList'), f = root.querySelector('.ptin'), inp = f.querySelector('input');
  inp.addEventListener('input', () => { draft = inp.value; });
  f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); send(inp.value); });
  root.querySelectorAll('[data-say]').forEach(b => b.onclick = () => send(b.dataset.say));
  root.querySelector('.ptmicb')?.addEventListener('click', () => {
    if (chatRec) { chatRec.stop(); return; }
    const r = new SR(), start = inp.value.trim(); chatRec = r; r.lang = navigator.language || 'en-GB'; r.interimResults = true; r.continuous = true;
    r.onresult = ev => { let t = ''; for (let i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript; const el = document.querySelector('#ptRoot .ptin input'); draft = ((start ? start + ' ' : '') + t.trim()).slice(0, 1000); if (el) el.value = draft; };
    r.onerror = ev => { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') toast('Allow the microphone to talk to PT.', true); };
    r.onend = () => { chatRec = null; rerender(); if (draft.trim()) send(draft); };
    try { r.start(); rerender(); } catch { chatRec = null; }
  });
  const p = practice();
  root.querySelectorAll('input[data-pp]').forEach(r => { r.oninput = () => { r.nextElementSibling.textContent = r.value; }; r.onchange = () => { const k = r.dataset.pp, was = p.pillars[k]; p.pillars[k] = +r.value; toast(was != null && was - r.value >= 3 ? `${cap(k)} dropped ${was - r.value}. Be gentle with yourself today.` : `${cap(k)}: ${r.value} (practice, not saved)`, false, 2000); }; });
  root.querySelectorAll('[data-tr]').forEach(b => b.onclick = () => { const t = p.trig.find(x => x.id === b.dataset.tr); if (!t) return; t.done = !t.done; if (t.done) toast('Nice one ✓ ' + t.name + ' (practice)', false, 2000); rerender(); });
  root.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { const id = b.dataset.q, cur = p.quad[id] || 'do', i = QUADS.findIndex(q => q[0] === cur); p.quad[id] = QUADS[(i + 1) % 4][0]; rerender(); });
  if (list && stick) { list.scrollTop = list.scrollHeight; stick = false; }
}
let stick = false;
async function send(text) {
  text = String(text || '').trim(); if (!text || busy) return;
  if (chatRec) { try { chatRec.onend = null; chatRec.stop(); } catch {} chatRec = null; }
  msgs.push({ role: 'user', text }); draft = ''; busy = true; stick = true; rerender();
  try {
    const r = await ask({ mode: 'chat', history: msgs.filter(m => !m.err).map(m => ({ role: m.role, text: m.text })) });
    const m = { role: 'assistant', text: r.reply || 'Done.', cards: r.cards, items: r.items, shown: '', typing: true, done: false };
    busy = false; msgs.push(m); stick = true; rerender();
    // type the reply out word by word, like Claude
    const words = m.text.split(/(\s+)/); let i = 0;
    await new Promise(res => { const t = setInterval(() => { i += 2; m.shown = words.slice(0, i).join(''); const el = document.querySelector(`#ptRoot .ptpt[data-i="${msgs.indexOf(m)}"]`); if (el) el.textContent = m.shown; if (i >= words.length) { clearInterval(t); res(); } }, 28); });
    m.typing = false; m.done = true; m.shown = null; stick = true; rerender();
  } catch (e) { busy = false; msgs.push({ role: 'assistant', text: e.message, err: true, done: true }); rerender(); }
}
export function stopPt() { stopRec(); if (chatRec) try { chatRec.stop(); } catch {} }
