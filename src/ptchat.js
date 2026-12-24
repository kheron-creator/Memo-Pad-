// PT in the Pad panel (preview, practice mode). Two looks to try side by side:
//  Look 3 "Hold to talk": hold the ring, speak, let go; PT sorts what you said into Gratitude, Done, Mind Sweep and more.
//  Look 6 "Living cards": chat with PT; it answers with small cards you can use (pillar sliders, triggers, Eisenhower grid).
// Open with ?look=3 or ?look=6. Look 6 is practice mode (nothing saved). Look 3's ring also sits on every Pad tab and saves for real.
import { supabase } from './cloud.js';
import { noteFull } from './notetext.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const TOUCH = matchMedia('(pointer: coarse)').matches;
const PILLARS = ['mentally', 'emotionally', 'professionally', 'physically', 'socially', 'romantically'];
const KIND = { trigger: ['Trigger added', 'a'], tick: ['Ticked', 'm'], pillar: ['Pillar', 'g'], gratitude: ['Gratitude', 'g'], done: ['Done list', 'm'], sweep: ['To-do list', 'a'], notes: ['Notes', 'b'], sprint: ['Sprints', 'a'], journal: ['Journal', 'b'], reflections: ['Reflections', 'b'], quotes: ['Quotes', 'b'], memory: ['PT remembers', 'g'] };
const QUADS = [['do', 'Do'], ['schedule', 'Schedule'], ['delegate', 'Delegate'], ['drop', 'Drop']];
const STARTERS = ['Evening check-in', 'Sweep my mind', 'Log a win', 'How am I doing today?'];
const MIC = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const SEND = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
const BACK = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const PEN = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
const BOX = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V9M10 13h4"/></svg>';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s[0].toUpperCase() + s.slice(1);

// which look: ?look=3 / ?look=6 in the link wins, then the last one used
const fromUrl = new URLSearchParams(location.search).get('look');
let look = fromUrl === '3' || fromUrl === '6' ? fromUrl : localStorage.getItem('mp.ptlook') || '6';
localStorage.setItem('mp.ptlook', look);

let goTo = () => {}, tickSweep = async () => false;
let toast = () => {}, getPad = () => null, rerender = () => {}, saveEntry = async () => {}, openPt = () => {}, reload = () => {}, goBack = () => {};
export function ptInit(o) { toast = o.toast; getPad = o.getPad; rerender = o.rerender; saveEntry = o.save; openPt = o.openPt || openPt; reload = o.reload || reload; goBack = o.back || goBack; goTo = o.go || goTo; tickSweep = o.tickSweep || tickSweep; dayThread = o.dayThread || dayThread; }
let dayThread = () => [];

// practice copies of today's pad, so the cards can be used without saving anything
let prac = null;
function practice() {
  const P = getPad(); if (!P) return null;
  if (!prac || prac.day !== P.day) prac = { day: P.day, pillars: { ...P.pillars }, trig: P.trig.map(t => ({ ...t })), quad: {}, sweep: P.sweep.filter(x => x.status === 'todo').slice(0, 12).map(x => ({ id: x.id, title: x.title })) };
  return prac;
}
function snapshot() {
  const P = getPad(), p = practice(); if (!P) return {};
  return { triggers: p.trig.map(t => `${t.name}${t.done ? ' (done)' : ''}`), mind_sweep_open: p.sweep.map(x => x.title).slice(0, 20), done_today: P.done.map(x => x.title).slice(0, 15), gratitude_today: P.gratitude.map(x => x.title).slice(0, 10), reflections_today: P.reflections.map(x => x.title).slice(0, 5), pillars_today: p.pillars, journal_today: (P.journal || []).filter(x => x.on_date === P.day).map(x => x.title).slice(0, 3) };
}
// what PT needs beyond today's snapshot: to-dos by day, sprints, notes, held things, and gentle nudges worked out from the time
async function padExtra() {
  const P = getPad(); if (!P) return {};
  const today = localDay(), hr = new Date().getHours(), open = (P.sweep || []).filter(x => x.status === 'todo');
  const dd = d => new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const overdue = open.filter(x => x.on_date && x.on_date < today), later = open.filter(x => x.on_date && x.on_date > today), now = open.filter(x => !x.on_date || x.on_date === today);
  let sprints = [];
  try { const r = await supabase.from('micro_sprints').select('id,data,updated_at').order('updated_at', { ascending: false }).limit(20); sprints = (r.data || []).filter(x => (x.data?.status || 'active') === 'active').map(x => { const t = (x.data.tasks || []).filter(y => !y.draft && !y.cp); const next = t.find(y => !y.done); return { name: x.data.name, done: t.filter(y => y.done).length, of: t.length, next: next?.text || '', quiet_days: Math.floor((Date.now() - new Date(x.updated_at).getTime()) / 864e5) }; }); } catch {}
  const held = ((await memLoad().catch(() => [])) || []).filter(isHeld).map(x => x.note.slice(2)).slice(0, 8);
  const nudges = [];
  overdue.slice(0, 3).forEach(x => nudges.push(`overdue to-do: "${x.title}" (was for ${dd(x.on_date)})`));
  sprints.filter(x => x.quiet_days >= 3 && x.next).slice(0, 2).forEach(x => nudges.push(`sprint gone quiet: "${x.name}" (${x.quiet_days} days), next step "${x.next}"`));
  // quick wins: the shortest open to-dos for now (overdue first) and each sprint's next step, so PT can offer one easy thing to do now
  const quick_wins = [...overdue, ...now].sort((a, b) => a.title.length - b.title.length).slice(0, 4).map(x => x.title).concat(sprints.filter(x => x.next).slice(0, 2).map(x => `${x.next} (sprint: ${x.name})`));
  return {
    todo_overdue: overdue.slice(0, 10).map(x => `${x.title} (${dd(x.on_date)})`), todo_later: later.slice(0, 12).map(x => `${x.title} (${dd(x.on_date)})`),
    sprints: sprints.slice(0, 8).map(x => `${x.name}: ${x.done}/${x.of} steps${x.next ? `, next "${x.next}"` : ''}`),
    notes: (P.notes || []).slice(0, 12).map(x => x.title), pillar_notes_today: P.pnotes || {}, quotes_recent: (P.quotes || []).slice(0, 5).map(x => x.title),
    held, nudges, quick_wins,
    // My day: every entry so far today, in order (time · kind · text), so PT can give feedback on the day
    day_thread: (() => { try { return dayThread().slice(-40).map(x => `${new Date(x.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${x.kind} · ${String(x.text).slice(0, 110)}`); } catch { return []; } })(),
  };
}
// your own Journal practices (Faith, Family…): PT tags entries that fit with #name
function practiceNames() { try { return (JSON.parse(localStorage.getItem('mp.practices') || '[]') || []).map(x => String(x.name || '')).filter(Boolean).slice(0, 12); } catch { return []; } }
export async function ptAsk(body) { return ask(body); }
async function ask(body) {
  const { data } = await supabase.auth.getSession(); const tok = data?.session?.access_token;
  if (!tok) throw new Error('Sign in to talk to PT.');
  const r = await fetch('/api/pt', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ ...body, pad: { ...snapshot(), ...(body.extra || {}) }, today: localDay(), now: new Date().toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error === 'not_configured' ? 'PT needs the Anthropic key on this deployment.' : j.error === 'bad_key' ? 'Claude turned down PT\'s key. Make a new key and paste it into Vercel again.' : j.error === 'busy' ? 'PT is busy. Try again in a moment.' : j.error === 'sign_in' ? 'Sign in to talk to PT.' : j.error === 'cut_off' || j.error === 'failed' || r.status === 504 ? 'PT lost its thread on that one. Try again, or ask for something shorter.' : 'PT could not answer (' + (j.error || r.status) + ').');
  return j;
}
const filed = items => items.length ? `<div class="ptfiled">${items.map(x => { const k = KIND[x.kind] || [x.kind, 'b']; return `<div class="ptf"><span class="ptchip ${k[1]}">${k[0]}</span><span>${esc(x.text)}</span></div>`; }).join('')}<div class="ptnote">Practice mode: shown here, not saved to your Progress Pad.</div></div>` : '';

// ---------- the panel ----------
export function ptPart() {
  const title = memView ? 'Memory Box' : hist ? (hist.day ? esc(dayName(hist.day)) : 'Your talks') : 'PT';
  const back = memView ? 'data-mem="close" aria-label="Back to PT"' : hist ? `data-hist="${hist.day ? 'days' : 'close'}" aria-label="Back"` : 'data-ptback="1" aria-label="Back to your Pad"';
  const right = memView || hist ? '<span class="ptib" aria-hidden="true"></span>' : `<button type="button" class="ptib" data-hist="open" aria-label="Past talks">${CLOCK}</button><button type="button" class="ptib" data-mem="open" aria-label="Memory Box">${BOX}</button>${conv && conv.length ? `<button type="button" class="ptib" data-new="1" aria-label="New talk">${PEN}</button>` : ''}`;
  return `<div class="pt" id="ptRoot"><header class="pttop"><button type="button" class="ptib" ${back}>${BACK}</button><div class="ptttl"><span class="ptav">PT</span><b>${title}</b></div><div class="ptright">${right}</div></header>${memView ? memPart() : hist ? histPart() : convPart()}</div>`;
}
export function ptMount() {
  const root = document.getElementById('ptRoot'); if (!root) return;
  root.querySelectorAll('[data-hist]').forEach(b => b.onclick = e => { e.stopPropagation(); const v = b.dataset.hist; if (v === 'open') openHist(); else if (v === 'close') { hist = null; rerender(); } else if (v === 'days') { hist = { days: hist.days }; rerender(); } else openDay(v); });
  root.querySelectorAll('[data-mem]').forEach(b => b.onclick = async e => { e.stopPropagation(); const v = b.dataset.mem;
    if (v === 'open') { memView = true; mem = null; rerender(); await memLoad(); rerender(); autoTag(); } else if (v === 'close') { memView = false; rerender(); } else { await memForget(v); rerender(); } });
  const mq = root.querySelector('.ptmemq'); if (mq) mq.oninput = () => { memQ = mq.value; memFilter(root); };
  root.querySelectorAll('[data-mtag]').forEach(b => b.onclick = e => { e.stopPropagation(); memTag = memTag === b.dataset.mtag ? '' : b.dataset.mtag; memFilter(root); });
  root.querySelectorAll('[data-pin]').forEach(b => b.onclick = async e => { e.stopPropagation(); await memPin(b.dataset.pin); rerender(); });
  root.querySelector('[data-memcheck]')?.addEventListener('click', e => { e.stopPropagation(); localStorage.setItem(MEMCHECK, localDay()); memView = false; talk('Let’s do my Memory Box check.'); });
  if (memView) memFilter(root);
  const mf = root.querySelector('.ptmemadd'); if (mf) mf.onsubmit = async e => { e.preventDefault(); e.stopPropagation(); const t = mf.querySelector('input').value.trim(); if (t) { await memSave([t]); rerender(); } };
  root.querySelectorAll('[data-pp]').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); document.getElementById(b.dataset.pp)?.click(); });
  root.querySelector('[data-ptback]')?.addEventListener('click', e => { e.stopPropagation(); stopPt(); goBack(); });
  root.querySelector('[data-new]')?.addEventListener('click', e => { e.stopPropagation(); conv = []; convFresh = true; rerender(); });
  bindGo(root);
  if (!hist) bindConv(root); else jumpCheck();
}

// ---------- PT memory: short notes PT keeps about you (preferences, routines, people), read every talk (memopad_pt_memory) ----------
let mem = null, memErr = '', memView = false;
async function memLoad() {
  if (mem) return mem;
  const q = await supabase.from('memopad_pt_memory').select('id,note,created_at').order('created_at', { ascending: false }).limit(200);
  memErr = q.error ? (/memopad_pt_memory|relation|schema cache|404/i.test(q.error.message || q.error.code || '') ? 'PT’s memory is almost ready: it needs one setup step in Supabase.' : 'Could not load what PT knows (' + q.error.message + ').') : '';
  mem = q.error ? [] : q.data; return mem;
}
async function memSave(notes) {
  const { data } = await supabase.auth.getSession(); const u = data?.session?.user?.id; if (!u || !notes?.length) return [];
  const have = new Set((await memLoad()).map(x => norm(bodyOf(x.note)))), add = notes.map(x => String(x).trim().slice(0, 200)).filter(x => x && !have.has(norm(bodyOf(x))));
  if (!add.length) return [];
  const r = await supabase.from('memopad_pt_memory').insert(add.map(note => ({ user_id: u, note }))).select('id,note,created_at');
  if (r.error) return [];
  mem = [...r.data, ...mem]; autoTag(); return r.data;
}
async function memForget(id) { const r = await supabase.from('memopad_pt_memory').delete().eq('id', id); if (r.error) toast('Could not forget that: ' + r.error.message, true); else mem = (mem || []).filter(x => x.id !== id); }
// sounds like something to do (not a fact about them): need to, have to, must, ASAP, remind me…
const looksTodo = t => /\b(need|must|ought)\s+to\b|\b(i|we)\s*(really\s+|still\s+|also\s+)?(have|got|should)\s+to\b|\b(asap|urgent(ly)?|by (today|tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|end of (the )?(day|week)))\b|\b(remind me|don'?t (let me )?forget|to-?do)\b|^\s*(call|email|send|share|book|pay|buy|ring|text|message|follow up|chase|finish|sort|fix|reply)\b/i.test(t);
const isHeld = x => String(x?.note || x || '').startsWith('⏳ ');
// Memory Box tags: each note starts with "#tag " (PT adds it; older or typed notes get tagged automatically in the background)
const TAGS = { goals: 'Goals', routine: 'Routine', helps: 'What helps', blocks: 'What gets in the way', people: 'People', projects: 'Projects', promises: 'Promises', style: 'Coaching style', permissions: 'Permissions', faith: 'Faith', wins: 'Wins', other: 'Other' };
// a pinned note starts with "📌 " and is always read by PT, however old it is
const PIN = '📌 ', isPinned = n => String(n?.note ?? n ?? '').startsWith(PIN), core = n => String(n || '').replace(/^📌 /, '');
const tagOf = n => { const m = /^#([a-z]+)\s+/.exec(core(n)); return m && TAGS[m[1]] ? m[1] : ''; };
const bodyOf = n => tagOf(n) ? core(n).replace(/^#[a-z]+\s+/, '') : core(n);
// what PT reads each talk: pinned notes and the always-on kinds (goals, promises, permissions, coaching style) first, then the newest of the rest
const ALWAYS = ['goals', 'promises', 'permissions', 'style'];
function memForPT(list) {
  const known = (list || []).filter(x => !isHeld(x)), keep = known.filter(x => isPinned(x) || ALWAYS.includes(tagOf(x.note))).slice(0, 50);
  return [...keep, ...known.filter(x => !keep.includes(x))].slice(0, 100).map(x => x.note);
}
async function memPin(id) {
  const x = (mem || []).find(y => y.id === id); if (!x) return;
  const note = (isPinned(x) ? core(x.note) : PIN + x.note).slice(0, 200);
  const r = await supabase.from('memopad_pt_memory').update({ note }).eq('id', id); if (r.error) toast('Could not pin that: ' + r.error.message, true); else x.note = note;
}
// monthly Memory Box check: PT offers it once a month, or you start it from the box
const MEMCHECK = 'pt_memcheck', memCheckDue = () => { const l = localStorage.getItem(MEMCHECK); return (mem || []).filter(x => !isHeld(x)).length >= 5 && (!l || (Date.now() - new Date(l + 'T12:00').getTime()) / 864e5 >= 30); };
let tagging = false, memQ = '', memTag = '';
async function autoTag() {
  if (tagging || !mem) return; const todo = mem.filter(x => !isHeld(x) && !tagOf(x.note)).slice(0, 80); if (!todo.length) return;
  tagging = true;
  try {
    const r = await ask({ mode: 'tags', notes: todo.map(x => core(x.note)) });
    for (const { i, tag } of r.tags || []) {
      const x = todo[i]; if (!x || tagOf(x.note)) continue; const note = ((isPinned(x) ? PIN : '') + '#' + tag + ' ' + core(x.note)).slice(0, 200);
      const u = await supabase.from('memopad_pt_memory').update({ note }).eq('id', x.id); if (!u.error) x.note = note;
    }
    if (memView) rerender();
  } catch {} finally { tagging = false; }
}
function memFilter(root) {
  const q = norm(memQ);
  root.querySelectorAll('.ptmemrow[data-tag]').forEach(r => { r.hidden = !!(memTag && r.dataset.tag !== memTag) || !!(q && !norm(r.dataset.find).includes(q)); });
  root.querySelectorAll('[data-mtag]').forEach(b => b.classList.toggle('on', b.dataset.mtag === memTag));
}
function memPart() {
  const known = (mem || []).filter(x => !isHeld(x)), count = {}; known.forEach(x => { const g = tagOf(x.note) || 'other'; count[g] = (count[g] || 0) + 1; });
  const chips = Object.keys(TAGS).filter(k => count[k]).map(k => `<button type="button" class="ptmemchip" data-mtag="${k}">${TAGS[k]} <i>${count[k]}</i></button>`).join('');
  const row = x => { const g = tagOf(x.note), b = bodyOf(x.note), p = isPinned(x); return `<div class="ptmemrow${p ? ' pinned' : ''}" data-tag="${g || 'other'}" data-find="${esc(b + ' ' + (TAGS[g] || ''))}">${g ? `<em class="ptmemtag">${TAGS[g]}</em>` : ''}<span>${esc(b)}</span><button type="button" class="ptmempin" data-pin="${x.id}" aria-pressed="${p}" aria-label="${p ? 'Unpin' : 'Pin so PT always reads it'}" title="${p ? 'Pinned: PT always reads this' : 'Pin so PT always reads it'}">📌</button><button type="button" data-mem="${x.id}" aria-label="Forget this">×</button></div>`; };
  const sorted = [...known.filter(isPinned), ...known.filter(x => !isPinned(x))];
  return `<div class="ptmem"><p class="ptmemhint">PT keeps short notes from your talks in your Memory Box (your goals, routines, people and what helps you) and reads them every time, so it gets to know you. Each note is tagged automatically. 📌 Pin what PT must never lose sight of (goals, promises and how you like to be coached are always read). Remove anything that's wrong.</p>
    ${known.length >= 3 ? '<button type="button" class="pthbtn ptmemcheck" data-memcheck="1">✓ Check my Memory Box with PT</button>' : ''}
    ${known.length > 3 ? `<input type="search" class="ptmemq" placeholder="Search your Memory Box…" aria-label="Search your Memory Box" value="${esc(memQ)}"><div class="ptmemchips">${chips}</div>` : ''}
    ${(mem || []).some(isHeld) ? `<h6 class="ptmemh">Waiting to check with you</h6>${mem.filter(isHeld).map(x => `<div class="ptmemrow held"><span>${esc(x.note.slice(2))}</span><button type="button" data-mem="${x.id}" aria-label="Drop this">×</button></div>`).join('')}<h6 class="ptmemh">In the box</h6>` : ''}
    ${mem == null ? '<div class="pempty">Loading…</div>' : memErr ? `<div class="pempty">${esc(memErr)}</div>` : known.length ? sorted.map(row).join('') : '<div class="pempty">Nothing yet. Talk to PT and it will start to learn what helps you.</div>'}
    ${memErr ? '' : '<form class="ptmemadd"><input type="text" maxlength="200" placeholder="Put something in the box for PT to remember…" aria-label="Something for PT to remember"><button type="submit">Add</button></form>'}</div>`;
}
// what they usually do on this weekday: achieved and planned triggers on the same weekday over the last six weeks
let pat = null, patDay = '';
async function weekdayPatterns(forDay) {
  const today = forDay || localDay(); if (pat && patDay === today) return pat;
  const days = [1, 2, 3, 4, 5, 6].map(w => addDays(today, -7 * w));
  const [st, as] = await Promise.all([
    supabase.from('date_trigger_states').select('on_date,trigger_id').eq('status', 'achieved').in('on_date', days),
    supabase.from('date_assignments').select('on_date,trigger_id').eq('kind', 'trigger').in('on_date', [...days, today]),
  ]);
  const L = await triggerLib().catch(() => []), name = Object.fromEntries(L.map(t => [t.id, t.name]));
  const done = {}, planned = {}; (st.data || []).forEach(r => { (done[r.trigger_id] ||= new Set()).add(r.on_date); });
  (as.data || []).forEach(r => { if (r.trigger_id) (planned[r.trigger_id] ||= new Set()).add(r.on_date); });
  const wd = WD[new Date(today + 'T12:00').getDay()];
  pat = [...new Set([...Object.keys(done), ...Object.keys(planned)])].filter(id => name[id])
    .map(id => ({ id, d: done[id]?.size || 0, p: [...(planned[id] || [])].filter(x => x !== today).length, now: planned[id]?.has(today) }))
    .filter(x => x.d >= 2 || x.p >= 3).sort((a, b) => b.d - a.d || b.p - a.p).slice(0, 25)
    .map(x => `${name[x.id]}: done ${x.d} of the last 6 ${wd}s${x.now ? ' (planned today)' : ' (NOT on today’s list)'}`);
  patDay = today; return pat;
}

// ---------- PT chat history: one thread per day, synced through Supabase (memopad_pt_log) ----------
let hist = null; // null | { days, loading?, err? } | { days, day, rows }
const localDay = () => { const P = getPad(); if (P?.day) return P.day; const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const dayName = d => { const t = localDay(), y = new Date(new Date(t) - 864e5).toISOString().slice(0, 10); return d === t ? 'Today' : d === y ? 'Yesterday' : new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }); };
const noTable = e => /memopad_pt_log|relation|schema cache|404/i.test(e?.message || e?.code || '');
async function logTurn(said, res) {
  try { await supabase.from('memopad_pt_log').insert({ day: localDay(), said, reply: res?.reply || null, items: res?.items || [] }); } catch {}
}
async function openHist() {
  hist = { days: null, loading: true }; rerender();
  const q = await supabase.from('memopad_pt_log').select('day,said,created_at').order('created_at', { ascending: false }).limit(1000);
  if (q.error) { hist = { days: [], err: noTable(q.error) ? 'History is almost ready: it needs one setup step in Supabase.' : 'Could not load your history (' + q.error.message + ').' }; rerender(); return; }
  const by = new Map(); for (const r of q.data) { const g = by.get(r.day) || { day: r.day, n: 0, first: r.said }; g.n++; g.first = r.said; by.set(r.day, g); }
  hist = { days: [...by.values()] }; rerender();
}
async function openDay(day) {
  const days = hist?.days || []; hist = { days, day, rows: null }; rerender();
  const q = await supabase.from('memopad_pt_log').select('said,reply,items,created_at').eq('day', day).order('created_at');
  hist = { days, day, rows: q.error ? [] : q.data, err: q.error ? 'Could not load this day.' : '' }; rerender();
}
function histPart() {
  if (hist.day) {
    const rows = hist.rows;
    return `<div class="ptthread pthist">${rows == null ? '<div class="pempty">Loading…</div>' : rows.length ? rows.map(r => `<div class="ptu">${esc(r.said)}<small>${new Date(r.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</small></div>
        <div class="ptp"><span class="ptav">PT</span><div class="ptpb">${r.reply ? `<div class="ptpt ptfmt">${fmtReply(r.reply)}</div>` : ''}${(r.items || []).length ? `<div class="ptfiled">${filedRows(r.items)}</div>` : ''}</div></div>`).join('') : `<div class="pempty">${esc(hist.err || 'Nothing on this day.')}</div>`}</div>`;
  }
  const days = hist.days;
  return `<div class="pthist">${hist.loading ? '<div class="pempty">Loading…</div>' : hist.err ? `<div class="pempty">${esc(hist.err)}</div>` : days.length ? `<div class="ptdays">${days.map(d => `<button type="button" class="ptday" data-hist="${d.day}"><b>${esc(dayName(d.day))}</b><span>${esc(d.first.slice(0, 90))}</span><em>${d.n} ${d.n === 1 ? 'talk' : 'talks'}</em></button>`).join('')}</div>` : '<div class="pempty">No threads yet. Talk to PT and each day becomes a thread here.</div>'}`;
}

// ---------- PT tab: a real conversation, especially about your entries ----------
// Talk or type; PT answers, reflects back what it notices in your pad and asks one follow-up at a time.
// Anything clearly worth logging (a win, gratitude, a to-do, a reflection) is still filed straight away and shown under PT's reply.
// Today's talk is kept in memopad_pt_log, so it carries on across devices and shows in History.
let conv = null, convDay = '', convBusy = false, convFresh = false, convDraft = '', recent = null, recentAt = 0;
// PT keeps the pad gently filled: what's still empty today, in an order that fits the day and the time
// (mornings: gratitude and the day's to-dos; afternoons: wins; evenings: reflect, journal, plan tomorrow; Sunday/Monday: prep the week).
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function padGaps() {
  const P = getPad(); if (!P) return [];
  const d = new Date(), hr = d.getHours(), wd = d.getDay(), week = wd === 0 || wd === 1 || (wd === 6 && hr >= 17);
  const rated = Object.keys(P.pillars || {}).length, open = P.sweep.filter(x => x.status === 'todo').length;
  const g = {
    gratitude: P.gratitude.length < 3 && { key: 'gratitude', label: 'Gratitude', say: 'Help me with my gratitude for today', why: `gratitude (${P.gratitude.length} of 3 today)` },
    week: week && { key: 'week', label: wd === 1 ? 'Set up my week' : 'Prep for the week', say: 'Help me prepare for the week ahead, especially business', why: 'a Mind Sweep to prepare the week ahead, business first (clients, pipeline, content, admin and finance, team)' },
    sweep: { key: 'sweep', label: hr < 15 ? 'What needs doing today' : 'Clear my head', say: hr < 15 ? 'Help me sort what needs doing today' : 'Help me clear my head', why: `a Mind Sweep of things to do (${open} open)` },
    done: P.done.length < 1 && { key: 'done', label: 'Log my wins', say: 'Help me log my wins today', why: 'the Done list (no wins logged yet today)' },
    pillars: rated < 6 && { key: 'pillars', label: 'Check in on my pillars', say: 'Check in on my six pillars with me', why: `the Six Pillars (${rated} of 6 rated today)` },
    reflect: hr >= 12 && !P.reflections.length && { key: 'reflect', label: hr < 17 ? 'How’s today going?' : 'Reflect on today', say: hr < 17 ? 'Help me take stock of how today is going' : 'Help me reflect on today', why: 'a reflection (none today): ask it indirectly, e.g. what went well, what they would do differently, what they learned, and file their answer as reflections' },
    journal: !(P.journal || []).some(x => x.on_date === P.day) && { key: 'journal', label: hr < 12 ? 'How am I feeling?' : 'Journal for a minute', say: hr < 12 ? 'Ask me how I’m feeling today' : 'Give me something to journal about', why: 'a journal entry about their feelings and thoughts (none today): invite it indirectly, e.g. how something left them feeling, what is on their mind, and file the answer as journal' },
    triggers: !(P.trig || []).length ? { key: 'triggers', label: 'Set my triggers', say: 'Which triggers should I do today?', why: `today's triggers (none planned yet): suggest the ones they usually do on a ${WD[wd]}` }
      : hr >= 12 && P.trig.some(t => !t.done) && { key: 'triggers', label: 'Tick my triggers', say: 'Let’s go through my triggers for today', why: `ticking today's triggers (${P.trig.filter(t => t.done).length} of ${P.trig.length} done)` },
    sprints: { key: 'sprints', label: 'Next step on a sprint', say: 'What’s the next step on one of my sprints?', why: 'their micro sprints: the next small step on one, or a new sprint for something big on their Mind Sweep tasks' },
    quotes: !(P.quotes || []).some(x => x.on_date === P.day) && { key: 'quotes', label: 'A quote for today', say: 'Help me find a quote for today', why: 'a quote for today (none yet): something they read, heard or said that is worth keeping' },
    winddown: hr >= 19 && { key: 'winddown', label: 'Wind down with me', say: 'Wind down with me', why: 'an evening wind-down: replay today’s wins, then one gratitude and one reflection' },
    dayjournal: hr >= 19 && { key: 'dayjournal', label: 'Piece together my journal', say: 'Piece together my journal for today', why: 'their day journal: PT writes one journal entry from every piece of today (pillar notes, wins, gratitude, reflections, notes, sprints, this chat) and files it' },
    weekly: (wd === 0 || (wd === 6 && hr >= 17)) && { key: 'weekly', label: 'Weekly review', say: 'Do my weekly review with me', why: 'the weekly review: their week in pillars, wins and quotes, then plan Monday’s triggers' },
    quick: open > 0 && hr < 22 && { key: 'quick', label: 'A quick win now', say: 'Give me a quick win I can do now', why: `a quick win: one small, easy to-do or sprint step they could do in the next few minutes (${open} open)` },
    tomorrow: hr >= 17 && { key: 'tomorrow', label: 'Plan tomorrow', say: 'Plan tomorrow with me', why: `planning tomorrow (${WD[(wd + 1) % 7]}): its triggers and the one thing that makes it a win` },
  };
  // business and tasks, feelings (journal) and looking back (reflection) take turns, so PT never only talks tasks
  let order = hr < 12 ? ['week', 'triggers', 'gratitude', 'quick', 'journal', 'sweep', 'pillars', 'sprints', 'quotes']
    : hr < 17 ? ['week', 'triggers', 'done', 'quick', 'journal', 'sweep', 'sprints', 'reflect', 'pillars', 'gratitude', 'quotes']
    : ['winddown', 'dayjournal', 'reflect', 'journal', 'triggers', 'week', 'done', 'pillars', 'gratitude', 'quick', 'quotes', 'tomorrow'];
  if (g.weekly) order.unshift('weekly');
  return order.map(k => g[k]).filter(Boolean);
}
function dayHello() {
  const d = new Date(), hr = d.getHours(), wd = d.getDay(), part = hr < 5 ? 'Late night' : hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : 'evening', name = WD[wd];
  const first = padGaps()[0], P0 = getPad() || {};
  const lead = hr < 5 ? `${name}, late night.` : `${name} ${part}.`;
  const ask = !first ? 'Your pad is looking full today. Lovely work. Anything else on your mind?'
    : first.key === 'week' ? (wd === 1 ? "New week. Shall we set it up together, starting with business?" : "Let's get you ready for the week ahead, starting with business.")
    : first.key === 'gratitude' ? 'Shall we start gently? What are you grateful for today?'
    : first.key === 'sweep' ? "Let's clear your head. What's on your plate? Say it all and I'll sort it."
    : first.key === 'done' ? "What have you got done so far? Small wins count."
    : first.key === 'reflect' ? 'How did today go? Tell me one thing that went well.'
    : first.key === 'pillars' ? 'How are you feeling in yourself today?'
    : first.key === 'triggers' ? (P0.trig?.length ? 'How are your triggers going today? Tell me what you’ve done.' : 'Shall we set up today’s triggers? I can suggest the ones you usually do.')
    : first.key === 'weekly' ? 'Shall we look back on your week together, and set up Monday?'
    : first.key === 'winddown' ? 'Time to wind down. Shall we look back on today together?'
    : first.key === 'sprints' ? 'What’s the next small step on one of your sprints?'
    : first.key === 'quotes' ? 'Heard or read anything today worth keeping as a quote?'
    : first.key === 'journal' ? "What's been on your mind today?"
    : 'Shall we plan tomorrow together?';
  return `${lead} ${ask}`;
}
const TALK_STARTERS = ['Talk through today’s entries', 'Help me reflect on my week', 'Something’s on my mind', 'Plan tomorrow with me'];
async function loadConv() {
  const day = localDay(); if (convDay === day && conv) return; convDay = day; conv = [];
  const q = await supabase.from('memopad_pt_log').select('said,reply,items,created_at').eq('day', day).order('created_at').limit(60);
  if (q.error || !q.data?.length || convFresh) return;
  // keep anything said while this was loading after the saved talk
  conv = [...q.data.flatMap(r => [{ role: 'user', text: r.said }, ...(r.reply || (r.items || []).length ? [{ role: 'assistant', text: r.reply || '', items: r.items || [], saved: true }] : [])]), ...conv];
  rerender();
}
// PT can act on the pad, not just file entries: add or plan triggers, tick them, rate pillars, tick Mind Sweep items
let lib = null, libAt = 0;
async function triggerLib() {
  if (lib && Date.now() - libAt < 12e4) return lib;
  const q = await supabase.from('triggers').select('id,name').is('deleted_at', null).order('name').limit(400);
  lib = q.error ? [] : q.data; libAt = Date.now(); return lib;
}
const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const dayWord = (d, today) => d === today ? 'today' : d === addDays(today, 1) ? 'tomorrow' : new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const addDays = (d, n) => new Date(new Date(d + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
function dayFrom(v, today) {
  v = String(v || '').trim().toLowerCase();
  if (!v || v === 'today') return today; if (v === 'tomorrow') return addDays(today, 1);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= today && v <= addDays(today, 60) ? v : null;
}
const PILL = ['mentally', 'emotionally', 'professionally', 'physically', 'socially', 'romantically'];
async function doActions(acts) {
  const { data } = await supabase.auth.getSession(); const u = data?.session?.user?.id; if (!u || !acts?.length) return [];
  const today = localDay(), done = [];
  for (const a of acts.slice(0, 8)) {
    try {
      if (a.type === 'add_trigger') {
        const name = String(a.name || '').trim().slice(0, 120); if (!name) continue;
        const L = await triggerLib(); let t = L.find(x => norm(x.name) === norm(name));
        if (!t) { const r = await supabase.from('triggers').insert({ user_id: u, name, emoji: null }).select('id,name').single(); if (r.error) throw r.error; t = r.data; L.push(t); }
        const days = [...new Set((a.dates?.length ? a.dates : ['today']).map(d => dayFrom(d, today)).filter(Boolean))].slice(0, 31);
        for (const day of days) {
          const q = await supabase.from('date_assignments').select('position,trigger_id').eq('user_id', u).eq('on_date', day);
          if ((q.data || []).some(x => x.trigger_id === t.id)) continue;
          const r = await supabase.from('date_assignments').insert({ user_id: u, on_date: day, kind: 'trigger', trigger_id: t.id, position: (q.data || []).reduce((m, x) => Math.max(m, x.position), -1) + 1 }); if (r.error) throw r.error;
        }
        done.push({ kind: 'trigger', text: `${t.name} · ${days.length === 1 ? (days[0] === today ? 'today' : days[0] === addDays(today, 1) ? 'tomorrow' : new Date(days[0] + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })) : days.length + ' days'}` });
      } else if (a.type === 'tick_trigger') {
        const L = await triggerLib(), t = L.find(x => norm(x.name) === norm(a.name)) || L.find(x => norm(x.name).includes(norm(a.name)) || norm(a.name).includes(norm(x.name))); if (!t) continue;
        const times = Math.max(1, Math.min(20, +a.value || 1));
        const r = await supabase.from('date_trigger_states').upsert({ user_id: u, on_date: today, trigger_id: t.id, status: 'achieved', times_done: times, updated_at: new Date().toISOString() }, { onConflict: 'user_id,on_date,trigger_id' }); if (r.error) throw r.error;
        const P = getPad(); if (P && !P.done.some(d => d.title === t.name)) await supabase.from('writing_entries').insert({ user_id: u, on_date: today, kind: 'done', title: t.name.slice(0, 500), notes: 'Trigger · MemoPad' });
        done.push({ kind: 'tick', text: t.name + (times > 1 ? ` ×${times}` : '') });
      } else if (a.type === 'rate_pillar') {
        const p = norm(a.name).split(' ')[0], v = Math.round(+a.value); if (!PILL.includes(p) || !(v >= 1 && v <= 10)) continue;
        const r = await supabase.from('pillar_entries').upsert({ user_id: u, on_date: today, pillar_id: p, rating: v, updated_at: new Date().toISOString() }, { onConflict: 'user_id,on_date,pillar_id' }); if (r.error) throw r.error;
        done.push({ kind: 'pillar', text: `${cap(p)} ${v}/10` });
      } else if (a.type === 'add_sweep' || a.type === 'move_sweep') {
        const day = dayFrom((a.dates || [])[0] || 'today', today) || today, P = getPad();
        if (a.type === 'add_sweep') {
          const r = await supabase.from('mind_sweep_items').insert({ user_id: u, on_date: day, title: String(a.name).slice(0, 500), status: 'todo' }).select('id').single(); if (r.error) throw r.error; a.ref = { t: 'mind_sweep_items', id: r.data.id };
        } else {
          const open = (P?.sweep || []).filter(y => y.status === 'todo'), x = open.find(y => norm(y.title) === norm(a.name)) || open.find(y => norm(y.title).includes(norm(a.name)) || norm(a.name).includes(norm(y.title))); if (!x) continue;
          const r = await supabase.from('mind_sweep_items').update({ on_date: day, updated_at: new Date().toISOString() }).eq('id', x.id).eq('user_id', u); if (r.error) throw r.error; a.name = x.title;
        }
        done.push({ kind: 'sweep', text: `${a.name} · ${dayWord(day, today)}`, ...(a.ref ? { ref: a.ref, raw: String(a.name) } : {}) });
      } else if (a.type === 'sort_sweep') {
        // Eisenhower box for an open to-do; "drop" only moves it to the Drop box, nothing is deleted
        const q = QUADS.find(y => y[0] === norm(a.text)), k = norm(a.name); if (!q || !k) continue;
        const open = (getPad()?.sweep || []).filter(y => y.status === 'todo'), x = open.find(y => norm(y.title) === k) || open.find(y => norm(y.title).includes(k) || k.includes(norm(y.title))); if (!x) continue;
        const r = await supabase.from('mind_sweep_items').update({ priority: q[0], updated_at: new Date().toISOString() }).eq('id', x.id).eq('user_id', u); if (r.error) throw r.error;
        done.push({ kind: 'sweep', text: `${x.title} · ${q[1]}` });
      } else if (a.type === 'add_note') {
        const title = String(a.name).slice(0, 200), body = String(a.text || '').trim();
        const r = await supabase.from('memopad_notes').insert({ user_id: u, title, body: body && norm(body) !== norm(title) ? body : null }).select('id').single(); if (r.error) throw r.error;
        done.push({ kind: 'notes', text: title, ref: { t: 'memopad_notes', id: r.data.id } });
      } else if (a.type === 'pillar_note') {
        const p = norm(a.name).split(' ')[0], t = String(a.text || '').trim(); if (!PILL.includes(p) || !t) continue;
        const q = await supabase.from('pillar_entries').select('rating,notes').eq('user_id', u).eq('on_date', today).eq('pillar_id', p).maybeSingle();
        const notes = [q.data?.notes, t].filter(Boolean).join('\n').slice(0, 4000);
        const r = await supabase.from('pillar_entries').upsert({ user_id: u, on_date: today, pillar_id: p, rating: q.data?.rating ?? 5, notes, updated_at: new Date().toISOString() }, { onConflict: 'user_id,on_date,pillar_id' }); if (r.error) throw r.error;
        done.push({ kind: 'pillar', text: `${cap(p)}: ${t}` });
      } else if (a.type === 'add_sprint') {
        const name = String(a.name).slice(0, 120), steps = String(a.text || '').split('|').map(x => x.trim()).filter(Boolean).slice(0, 12);
        const id = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'sprint') + '-' + Date.now().toString(36);
        const r = await supabase.from('micro_sprints').insert({ user_id: u, id, data: { name, start: today, status: 'active', tasks: steps.map(x => ({ text: x.slice(0, 160) })), activity: [] } }); if (r.error) throw r.error;
        done.push({ kind: 'sprint', text: `${name}${steps.length ? ` · ${steps.length} steps` : ''}` });
      } else if (a.type === 'add_sprint_step') {
        const t = String(a.text || '').trim(); if (!t) continue;
        const q = await supabase.from('micro_sprints').select('id,data').eq('user_id', u); const L = q.data || [];
        const x = L.find(y => norm(y.data?.name) === norm(a.name)) || L.find(y => norm(y.data?.name).includes(norm(a.name)) || norm(a.name).includes(norm(y.data?.name))); if (!x) continue;
        const d = x.data, tk = d.tasks || (d.tasks = []), at = tk.findIndex(y => y.draft); tk.splice(at < 0 ? tk.length : at, 0, { text: t.slice(0, 160) });
        const r = await supabase.from('micro_sprints').update({ data: d }).eq('user_id', u).eq('id', x.id); if (r.error) throw r.error;
        done.push({ kind: 'sprint', text: `${d.name}: ${t}` });
      } else if (a.type === 'hold') {
        const t = String(a.text || a.name).trim(); if (!t) continue;
        // a to-do is never held (Kheron 2026-12-24): "I need to … ASAP" goes straight on today's To-do list
        if (looksTodo(t)) {
          const r = await supabase.from('mind_sweep_items').insert({ user_id: u, on_date: today, title: t.slice(0, 500), status: 'todo' }).select('id').single(); if (r.error) throw r.error;
          done.push({ kind: 'sweep', text: `${t} · today`, ref: { t: 'mind_sweep_items', id: r.data.id }, raw: t }); continue;
        }
        const saved = await memSave(['⏳ ' + t.slice(0, 196)]); if (saved.length) done.push({ kind: 'memory', text: 'Kept to check: ' + t.slice(0, 80), ref: { t: 'memopad_pt_memory', id: saved[0].id } });
      } else if (a.type === 'forget') {
        const M = await memLoad(), k = norm(bodyOf(a.name)), x = M.find(y => norm(bodyOf(y.note)) === k) || M.find(y => norm(bodyOf(y.note)).includes(k) || k.includes(norm(bodyOf(y.note)))); if (!x || !k) continue;
        await memForget(x.id); done.push({ kind: 'memory', text: bodyOf(x.note).slice(0, 80), gone: true });
      } else if (a.type === 'pin') {
        const M = (await memLoad()).filter(y => !isHeld(y)), k = norm(bodyOf(a.name)), x = M.find(y => norm(bodyOf(y.note)) === k) || M.find(y => norm(bodyOf(y.note)).includes(k) || k.includes(norm(bodyOf(y.note)))); if (!x || !k || isPinned(x)) continue;
        await memPin(x.id); done.push({ kind: 'memory', text: '📌 ' + bodyOf(x.note).slice(0, 80), ref: { t: 'memopad_pt_memory', id: x.id } });
      } else if (a.type === 'resolve_hold') {
        const M = (await memLoad()).filter(isHeld), x = M.find(y => norm(y.note.slice(2)) === norm(a.name)) || M.find(y => norm(y.note).includes(norm(a.name)) || norm(a.name).includes(norm(y.note.slice(2)))); if (x) await memForget(x.id);
      } else if (a.type === 'tick_sweep') {
        const P = getPad(), x = (P?.sweep || []).filter(y => y.status === 'todo').find(y => norm(y.title) === norm(a.name)) || (P?.sweep || []).filter(y => y.status === 'todo').find(y => norm(y.title).includes(norm(a.name))); if (!x) continue;
        const r = await supabase.from('mind_sweep_items').update({ status: 'achieved', updated_at: new Date().toISOString() }).eq('id', x.id).eq('user_id', u); if (r.error) throw r.error;
        await supabase.from('writing_entries').insert({ user_id: u, on_date: today, kind: 'done', title: x.title.slice(0, 500), notes: 'Ticked off in MemoPad' });
        done.push({ kind: 'tick', text: x.title });
      }
    } catch (e) { toast('PT could not do that: ' + (e.message || e), true); }
  }
  if (done.length) reload();
  return done;
}
// What PT notices by itself (Kheron 2026-12-24), no setup needed: to-dos stuck for two weeks, pillar drops of 3+ points with
// what was written around them, and your own anchors, so PT can hand your words back at the right moment.
const STUCK_DAYS = 14, STUCK_KEY = 'pt_stuck_asked';
const stuckAsked = () => { try { return JSON.parse(localStorage.getItem(STUCK_KEY) || '{}') || {}; } catch { return {}; } };
function stuckTodos() {
  const today = localDay(), before = addDays(today, -STUCK_DAYS), week = addDays(today, -7), asked = stuckAsked();
  return (getPad()?.sweep || []).filter(x => x.status === 'todo' && x.on_date && String(x.on_date).slice(0, 10) <= before && x.priority !== 'drop' && !(asked[x.id] > week))
    .sort((a, b) => (a.on_date < b.on_date ? -1 : 1)).slice(0, 5);
}
// once PT has asked about a stuck to-do, it leaves that one alone for a week
function markStuck(list, reply) {
  const r = norm(reply), hit = list.filter(x => { const k = norm(x.title).split(' ').slice(0, 4).join(' '); return k && r.includes(k); }); if (!hit.length) return;
  const today = localDay(), week = addDays(today, -7), keep = Object.fromEntries(Object.entries(stuckAsked()).filter(([, d]) => d > week));
  hit.forEach(x => { keep[x.id] = today; }); try { localStorage.setItem(STUCK_KEY, JSON.stringify(keep)); } catch {}
}
// falls of 3+ points between ratings at most three days apart, newest first
export function pillarDrops(rows) {
  const by = {}; rows.forEach(r => { (by[r.pillar_id] ||= []).push(r); });
  return Object.entries(by).flatMap(([p, l]) => {
    l.sort((a, b) => (a.on_date < b.on_date ? -1 : 1));
    return l.slice(1).map((x, i) => ({ p, day: x.on_date, was: l[i].rating, now: x.rating, gap: (new Date(x.on_date) - new Date(l[i].on_date)) / 864e5 })).filter(x => x.was - x.now >= 3 && x.gap <= 3);
  }).sort((a, b) => (a.day < b.day ? 1 : -1));
}
let seenC = null, seenAt = 0;
async function noticed() {
  if (seenC && Date.now() - seenAt < 3e5) return seenC;
  const from = addDays(localDay(), -42);
  const [pi, an] = await Promise.all([
    supabase.from('pillar_entries').select('on_date,pillar_id,rating').gte('on_date', from).lte('on_date', localDay()).limit(400),
    supabase.from('writing_entries').select('title,notes').eq('kind', 'reflections').or('title.ilike."%anchor:%",notes.ilike."%anchor:%"').order('on_date', { ascending: false }).limit(12),
  ]);
  const drops = pillarDrops((pi.data || []).filter(x => x.rating)).slice(0, 6);
  const days = [...new Set(drops.flatMap(x => [x.day, addDays(x.day, -1)]))];
  const w = days.length ? await supabase.from('writing_entries').select('on_date,kind,title,notes').in('on_date', days).in('kind', ['journal', 'reflections', 'done']).limit(200) : { data: [] };
  const around = d => (w.data || []).filter(x => x.on_date === d && !/^(Trigger · )?MemoPad$/.test(x.notes || '')).sort((a, b) => (a.kind === 'done') - (b.kind === 'done')).slice(0, 4).map(x => String(x.title).slice(0, 90));
  seenC = {
    drops: drops.map(x => ({ pillar: x.p, day: x.day, from: x.was, to: x.now, day_before: around(addDays(x.day, -1)), that_day: around(x.day) })),
    anchors: (an.data || []).map(x => `${x.title} ${x.notes && x.notes !== x.title ? x.notes : ''}`.replace(/\s+/g, ' ').trim().slice(0, 220)),
  };
  seenAt = Date.now(); return seenC;
}
// the last two weeks of entries, so PT can talk about them (not just today's)
async function recentEntries() {
  if (recent && Date.now() - recentAt < 3e5) return recent;
  const since = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  const q = await supabase.from('writing_entries').select('on_date,kind,title,notes').gte('on_date', since).order('on_date', { ascending: false }).limit(120);
  recent = q.error ? [] : q.data.map(x => ({ d: x.on_date, k: x.kind, t: x.title, n: x.notes && x.notes !== x.title && !/^(MemoPad|Ticked off in MemoPad|Added in MemoPad)$/.test(x.notes) ? String(x.notes).slice(0, 400) : undefined }));
  // Six Pillars notes and MemoPad Notes too, so the weekly review and day journal can piece everything together
  const [pn, mn] = await Promise.all([
    supabase.from('pillar_entries').select('on_date,pillar_id,rating,notes').gte('on_date', since).not('notes', 'is', null).order('on_date', { ascending: false }).limit(90),
    supabase.from('memopad_notes').select('title,body,created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(30),
  ]).catch(() => [{}, {}]);
  (pn?.data || []).filter(x => String(x.notes || '').trim()).forEach(x => recent.push({ d: x.on_date, k: 'pillar:' + x.pillar_id, t: `${x.rating}/10`, n: String(x.notes).slice(0, 600) }));
  (mn?.data || []).forEach(x => recent.push({ d: String(x.created_at).slice(0, 10), k: 'note', t: x.title, n: x.body ? noteFull(x).slice(0, 400) : undefined }));
  recent.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  recentAt = Date.now(); return recent;
}
// a filed entry in the chat is tappable: it opens that tab with the entry lit up; an open Mind Sweep task can be ticked right here (it goes on the Done list)
const nrm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Kheron: PT's reply laid out so it's easy to take in: what PT says in short lines, then the question on its own line in bold
function fmtReply(t) {
  t = String(t || '').trim(); if (!t) return '';
  const paras = t.includes('\n') ? t.split(/\n+/) : [t];
  const sents = paras.flatMap(p => p.match(/[^.!?]+(?:[.!?]+["'”’)]*|$)\s*/g) || [p]).map(x => x.trim()).filter(Boolean);
  let q = sents.length; while (q > 0 && /\?["'”’)]*$/.test(sents[q - 1])) q--;
  if (q === sents.length || q === 0) q = sents.length > 1 && /\?/.test(sents[sents.length - 1]) ? sents.length - 1 : q;
  const say = sents.slice(0, q), ask = sents.slice(q);
  const lines = []; for (let i = 0; i < say.length; i += 2) lines.push(say.slice(i, i + 2).join(' '));
  return lines.map(l => `<p>${esc(l)}</p>`).join('') + (ask.length ? `<p class="ptq">${esc(ask.join(' '))}</p>` : '');
}
// What PT remembers stays out of the way (Kheron 2026-12-24: "it should be hidden behind a button"):
// a reply shows what was filed on the pad, and anything that went into the Memory Box folds into one small button.
function filedRows(items) {
  const mem = items.filter(x => x.kind === 'memory' && !x.gone), rest = items.filter(x => !(x.kind === 'memory' && !x.gone));
  return rest.map(chipRow).join('') + (mem.length ? `<button type="button" class="ptmemnote" data-mem="open" aria-label="Open your Memory Box">${BOX}<span>Memory Box · ${mem.length}</span></button>` : '');
}
function chipRow(x) {
  const k = KIND[x.kind] || [x.kind, 'b'], P = getPad();
  const open = x.kind === 'sweep' && P && (P.sweep || []).find(y => nrm(y.title) === nrm(x.raw ?? x.text) || nrm(y.title) === nrm(x.text));
  const tick = open ? `<button type="button" class="ptftk${open.status === 'achieved' ? ' on' : ''}" data-tk="${esc(open.title)}" aria-label="${open.status === 'achieved' ? 'Done' : 'Tick it off'}"></button>` : '';
  if (x.gone) return `<div class="ptf ptgone"><span class="ptchip ${k[1]}">${x.kind === 'memory' ? 'Forgotten' : 'Removed'}</span><span class="ptft">${esc(x.text)}</span></div>`;
  if (x.ref && chipEdit === x.ref.id) return chipEditor(x);
  // tap the card: open it to edit, move or delete (Kheron). Cards PT can't edit still open their place in the Pad.
  const go = x.ref && COL[x.ref.t] ? `data-ed="${esc(x.ref.id)}"` : x.kind === 'memory' ? 'data-mem="open"' : `data-go="${esc(x.kind)}" data-gt="${esc(x.text)}"`;
  return `<div class="ptf ptgo" ${go} role="button" tabindex="0">${tick}<span class="ptchip ${k[1]}">${k[0]}</span><span class="ptft">${esc(x.text)}</span></div>`;
}
// sections a card can move between: writing sections + the To-do list
const MOVE = ['reflections', 'gratitude', 'journal', 'quotes', 'done', 'sweep'];
let chipEdit = '', chipKind = '';
function chipEditor(x) {
  const mem = x.kind === 'memory', movable = MOVE.includes(x.kind), cur = chipKind || x.kind;
  const secs = movable ? `<div class="ptfsecs" role="radiogroup" aria-label="Section">${MOVE.map(m => { const k = KIND[m]; return `<button type="button" class="ptchip ${k[1]}${m === cur ? ' on' : ''}" data-mv="${m}" role="radio" aria-checked="${m === cur}">${k[0]}</button>`; }).join('')}</div>` : `<div class="ptfsecs"><span class="ptchip ${(KIND[x.kind] || [0, 'b'])[1]} on">${(KIND[x.kind] || [x.kind])[0]}</span></div>`;
  return `<form class="ptf ptfedit" data-fs="${esc(x.ref.t)}|${esc(x.ref.id)}">${secs}<textarea rows="3" maxlength="${mem ? 200 : 500}" aria-label="Edit">${esc(x.raw ?? x.text)}</textarea><div class="ptfbar"><button type="button" class="ptfdel">${mem ? 'Forget' : 'Delete'}</button>${mem ? '' : `<button type="button" class="ptfopen" data-go="${esc(cur)}" data-gt="${esc(x.raw ?? x.text)}">Open</button>`}<button type="button" class="ptfc">Cancel</button><button type="submit" class="ptfsave">Save</button></div></form>`;
}
// edit or delete what PT saved, right in the chat (Kheron). A memory's Forget = "don't remember that".
const COL = { writing_entries: 'title', mind_sweep_items: 'title', memopad_notes: 'title', memopad_pt_memory: 'note' };
function chipFind(id) { for (const m of [...(conv || []), ...(hist?.rows || [])]) for (const x of m.items || []) if (x.ref?.id === id) return { m, x }; return null; }
async function chipLog() { try { const today = localDay(); const { data } = await supabase.auth.getSession(); const u = data?.session?.user?.id; if (!u) return; /* keep the day's history in step */ const q = await supabase.from('memopad_pt_log').select('id,items').eq('user_id', u).in('day', [...new Set([today, hist?.day].filter(Boolean))]); for (const r of q.data || []) { const items = (r.items || []).map(y => { const f = y.ref && chipFind(y.ref.id); return f ? f.x : y; }); await supabase.from('memopad_pt_log').update({ items }).eq('id', r.id); } } catch {} }
async function chipDel(t, id) {
  const f = chipFind(id); if (!f || !COL[t]) return;
  const r = await supabase.from(t).delete().eq('id', id); if (r.error) { toast('Could not delete that: ' + r.error.message, true); return; }
  if (t === 'memopad_pt_memory') mem = (mem || []).filter(y => y.id !== id);
  f.x.gone = true; chipEdit = ''; chipKind = ''; toast(t === 'memopad_pt_memory' ? 'PT won’t remember that ✓' : 'Deleted ✓', false, 1800); reload(); rerender(); chipLog();
}
async function chipSave(t, id, text, kind) {
  const f = chipFind(id); text = String(text || '').trim(); if (!f || !COL[t] || !text) return;
  kind = kind || f.x.kind; const moving = kind !== f.x.kind && MOVE.includes(kind) && MOVE.includes(f.x.kind);
  try {
    if (moving && t === 'writing_entries' && kind !== 'sweep') {
      // same table: just change its section (keeps its day and any notes)
      const r = await supabase.from(t).update({ kind, title: text.slice(0, 500) }).eq('id', id); if (r.error) throw r.error;
    } else if (moving) {
      const ref = await saveEntry(kind, text, true); if (!ref?.id) throw new Error('not saved');
      const r = await supabase.from(t).delete().eq('id', id); if (r.error) throw r.error;
      f.x.ref = ref;
    } else {
      const r = await supabase.from(t).update({ [COL[t]]: text.slice(0, t === 'memopad_pt_memory' ? 200 : 500) }).eq('id', id); if (r.error) throw r.error;
      if (t === 'memopad_pt_memory') mem = (mem || []).map(y => y.id === id ? { ...y, note: text } : y);
    }
  } catch (err) { toast('Could not save that: ' + (err.message || err), true); return; }
  f.x.text = text; f.x.raw = text; if (moving) f.x.kind = kind;
  chipEdit = ''; chipKind = ''; toast(moving ? `Moved to ${KIND[kind][0]} ✓` : 'Saved ✓', false, 1600); reload(); rerender(); chipLog();
}
function bindGo(root) {
  const stop = el => ['pointerdown', 'pointerup', 'click', 'keydown'].forEach(ev => el.addEventListener(ev, e => e.stopPropagation()));
  root.querySelectorAll('[data-ed]').forEach(b => { b.onclick = e => { e.stopPropagation(); chipEdit = b.dataset.ed; chipKind = ''; rerender(); setTimeout(() => { const i = document.querySelector('#padList .ptfedit textarea'); if (i) { i.style.height = 'auto'; i.style.height = i.scrollHeight + 2 + 'px'; i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 30); };
    b.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } }; });
  root.querySelectorAll('.ptfedit').forEach(f => { const i = f.querySelector('textarea'), [t, id] = f.dataset.fs.split('|'); stop(i); stop(f);
    i.addEventListener('input', () => { i.style.height = 'auto'; i.style.height = i.scrollHeight + 2 + 'px'; });
    f.querySelectorAll('[data-mv]').forEach(c => c.onclick = e => { e.stopPropagation(); chipKind = c.dataset.mv; f.querySelectorAll('[data-mv]').forEach(y => { const on = y === c; y.classList.toggle('on', on); y.setAttribute('aria-checked', on); }); const o = f.querySelector('.ptfopen'); if (o) o.dataset.go = chipKind; });
    f.onsubmit = e => { e.preventDefault(); e.stopPropagation(); chipSave(t, id, i.value, chipKind); };
    f.querySelector('.ptfdel').onclick = e => { e.stopPropagation(); chipDel(t, id); };
    f.querySelector('.ptfc').onclick = e => { e.stopPropagation(); chipEdit = ''; chipKind = ''; rerender(); };
    const o = f.querySelector('.ptfopen'); if (o) o.onclick = e => { e.stopPropagation(); chipEdit = ''; chipKind = ''; hist = null; goTo(o.dataset.go, o.dataset.gt); }; });
  root.querySelectorAll('[data-tk]').forEach(b => b.onclick = async e => { e.stopPropagation(); if (b.classList.contains('on')) return; b.disabled = true; try { if (await tickSweep(b.dataset.tk)) { b.classList.add('on'); } } catch (err) { toast('Could not tick that: ' + (err.message || err), true); } b.disabled = false; });
  root.querySelectorAll('.ptgo[data-go]').forEach(b => b.onclick = e => { e.stopPropagation(); hist = null; goTo(b.dataset.go, b.dataset.gt); });
}
function bubble(m, i) {
  if (m.role === 'user') return `<div class="ptu">${esc(m.text)}</div>`;
  const items = m.items || [];
  return `<div class="ptp"><span class="ptav">PT</span><div class="ptpb">${m.text ? `<div class="ptpt${m.typing ? ' typing' : m.err ? ' err' : ' ptfmt'}" data-ci="${i}">${m.typing || m.err ? esc(m.shown ?? m.text) : fmtReply(m.text)}</div>` : ''}${!m.typing && items.length ? `<div class="ptfiled">${filedRows(items)}</div>` : ''}</div></div>`;
}
function convPart() {
  if (h.target !== 'pt') { if (h.state === 'listening') stopRec(); h = fresh('pt'); }
  if (conv == null) loadConv();
  const list = conv || [], listening = h.state === 'listening';
  const live = (h.said + ' ' + h.live).trim(), parts = live.split(/\s+/), last = parts.pop() || '';
  const liveHtml = listening ? `<div class="ptu ptlive"><span class="ptsaid">${live ? `${esc(parts.join(' '))} <span class="glow">${esc(last)}</span>` : 'Listening…'}</span></div>` : '';
  const cap = listening ? 'Listening… tap the mic to send' : convBusy ? 'PT is thinking…' : '';
  const touchCap = 'Tap the mic to talk · tap again to send';
  const box = `<form class="ptconvin"><div class="ptbox"><textarea rows="1" maxlength="3000" placeholder="${list.length ? 'Reply to PT…' : 'Talk to PT…'}" aria-label="Message PT" enterkeyhint="send">${esc(convDraft)}</textarea><div class="ptboxrow"><span class="ptboxcap">${esc(cap)}</span>${SR ? `<button type="button" class="ptring ptmini${listening ? ' on' : ''}" aria-label="Talk to PT"><span class="ptmic">${MIC}</span></button>` : ''}<button type="submit" class="ptsend${convDraft.trim() ? ' has' : ''}" aria-label="Send"${convBusy ? ' disabled' : ''}>${SEND}</button></div></div>${listening ? '' : playStrip()}</form>`;
  if (!list.length) {
    const hr = new Date().getHours(), hello = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
    const words = live ? `${esc(parts.join(' '))} <span class="glow">${esc(last)}</span>` : listening ? 'Listening…' : convBusy ? esc(conv?.[0]?.text || '') : '';
    const gp = padGaps(), chips = [...gp.slice(0, 3).map(x => [x.label, x.say]), ...(gp.length > 1 ? [['Fill my pad with me', 'Help me fill out my pad, one gentle question at a time']] : TALK_STARTERS.slice(0, 2).map(t => [t, t]))].slice(0, 4);
    const bars = listening ? `<div class="ptbars on" aria-hidden="true">${Array.from({ length: 24 }, (_, i) => `<i style="animation-delay:${(i * 73) % 900}ms"></i>`).join('')}</div>` : '';
    return `<div class="pth ptconv ptempty${listening ? ' on' : ''}${convBusy ? ' busy' : ''}" data-target="pt">
      <div class="ptwel"><div class="ptorb" aria-hidden="true"></div><h2>${hello}</h2><p>${esc(dayHello())}</p><div class="ptsaid" aria-live="polite">${words}</div>${bars}</div>
      <div class="ptstart">${chips.map(([l, t]) => `<button type="button" data-say="${esc(t)}">${esc(l)}</button>`).join('')}</div>
      ${box}${SR && !listening && !convBusy ? `<div class="ptfoot">${touchCap}</div>` : ''}</div>`;
  }
  return `<div class="pth ptconv${listening ? ' on' : ''}${convBusy ? ' busy' : ''}" data-target="pt">
    <div class="ptthread" aria-live="polite">${list.map(bubble).join('')}${liveHtml}${convBusy ? '<div class="ptp"><span class="ptav">PT</span><div class="ptdots"><i></i><i></i><i></i></div></div>' : ''}</div>
    ${box}</div>`;
}
let convStick = false;
function bindConv(root) {
  ringMount();
  const f = root.querySelector('.ptconvin'); if (!f) return;
  const ta = f.querySelector('textarea');
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; }; grow();
  if (!f.dataset.bound) { // the box is kept (not rebuilt) while you type, so bind it once
    f.dataset.bound = '1';
    const sendB = f.querySelector('.ptsend');
    ta.addEventListener('input', () => { convDraft = ta.value; grow(); sendB?.classList.toggle('has', !!ta.value.trim()); });
    ta.addEventListener('focus', () => setTimeout(() => { const l = document.getElementById('padList'); if (l && conv && conv.length) l.scrollTop = l.scrollHeight; }, 350));
    ta.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !TOUCH) { e.preventDefault(); f.requestSubmit(); } });
    f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); talk(ta.value); });
    ['pointerdown', 'pointerup', 'click'].forEach(t => ta.addEventListener(t, e => e.stopPropagation()));
  }
  root.querySelectorAll('[data-say]').forEach(b => b.onclick = e => { e.stopPropagation(); talk(b.dataset.say); });
  const list = document.getElementById('padList');
  if (convStick && list) { list.scrollTop = list.scrollHeight; convStick = false; }
  jumpCheck();
}
// ↓ jump to the latest message (Kheron 2026-12-21: a button like the Claude app's, pointing down, in MemoPad green)
// Kheron 2026-12-24: the same ↓ on every chat, wherever it is: the full PT chat, chat history, the little chat on any tab, and Look 6.
// The chat scrolls inside #padList on a phone and with the page on a big screen, so find whichever is scrolling.
let jumpBtn = null, jumpTo = null;
const scrollerOf = el => { let e = el; while (e && e !== document.body) { const o = getComputedStyle(e).overflowY; if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 4) return e; e = e.parentElement; } return document.scrollingElement; };
const onScreen = el => !!(el && el.offsetParent && el.getClientRects().length);
// the end of each kind of chat: what should be on screen after the ↓ is tapped, and where the ↓ sits (just above the chat's bottom edge, never on the reply box)
const viewBox = s => s === document.scrollingElement ? { top: 0, bottom: innerHeight } : s.getBoundingClientRect();
function chatEnd() {
  const full = document.querySelector('#ptRoot .ptconvin');
  if (onScreen(full)) {
    const s = scrollerOf(full); if (s.scrollHeight - s.scrollTop - s.clientHeight < 240) return null;
    const r = full.getBoundingClientRect(), v = viewBox(s), w = full.closest('.pt') || full;
    return { go: () => s.scrollTo({ top: s.scrollHeight, behavior: 'smooth' }), y: Math.min(r.top, v.bottom) - 12, x: w.getBoundingClientRect().left + w.getBoundingClientRect().width / 2 };
  }
  const ends = [document.querySelector('#ptRoot .ptthread.pthist'), document.querySelector('#ptRoot .ptc .ptin'), ...document.querySelectorAll('.ptminic .ptconvin')];
  for (const el of ends) {
    if (!onScreen(el)) continue;
    const s = scrollerOf(el), v = viewBox(s), r = el.getBoundingClientRect(), chat = el.closest('.ptminic, .ptc, .pthist') || el, c = chat.getBoundingClientRect();
    // only while you're in the chat (its top is on screen or above) and its end is out of sight below
    if (!(c.top < v.bottom - 60 && c.bottom > v.top && r.bottom - v.bottom > 80)) continue;
    // and only if the chat is really what you can see there (not tucked behind another screen)
    const t0 = Math.max(c.top, v.top, 0), t1 = Math.min(c.bottom, v.bottom, innerHeight);
    if ([0.25, 0.5, 0.75].some(f => chat.contains(document.elementFromPoint(c.left + c.width / 2, t0 + (t1 - t0) * f)))) return { go: () => { const t = el.classList.contains('pthist') ? el.lastElementChild || el : el; t.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, y: Math.min(v.bottom, innerHeight) - 16, x: c.left + c.width / 2 };
  }
  return null;
}
function jumpCheck() {
  if (!jumpBtn) {
    jumpBtn = document.createElement('button'); jumpBtn.type = 'button'; jumpBtn.className = 'ptjump'; jumpBtn.hidden = true;
    jumpBtn.setAttribute('aria-label', 'Go to the latest message'); jumpBtn.title = 'Go to the latest message';
    jumpBtn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg>';
    jumpBtn.addEventListener('click', e => { e.stopPropagation(); jumpTo?.go(); });
    document.body.appendChild(jumpBtn);
    document.addEventListener('scroll', () => requestAnimationFrame(jumpCheck), true);
    window.addEventListener('resize', jumpCheck);
  }
  jumpTo = chatEnd();
  jumpBtn.hidden = !jumpTo;
  if (jumpTo) { jumpBtn.style.top = Math.max(8, jumpTo.y - 44) + 'px'; jumpBtn.style.left = jumpTo.x + 'px'; }
}
// weekly review: the last seven days in numbers PT can talk through (pillar averages, trigger counts); wins and quotes come from recent entries
async function weekSummary() {
  const today = localDay(), from = addDays(today, -6);
  const [pi, st] = await Promise.all([
    supabase.from('pillar_entries').select('on_date,pillar_id,rating').gte('on_date', from).lte('on_date', today),
    supabase.from('date_trigger_states').select('trigger_id,times_done').eq('status', 'achieved').gte('on_date', from).lte('on_date', today),
  ]);
  const avg = {}; (pi.data || []).forEach(r => { (avg[r.pillar_id] ||= []).push(r.rating); });
  const L = await triggerLib().catch(() => []), name = Object.fromEntries(L.map(t => [t.id, t.name])), cnt = {};
  (st.data || []).forEach(r => { const n = name[r.trigger_id]; if (n) cnt[n] = (cnt[n] || 0) + (r.times_done || 1); });
  return { from, to: today, pillars_avg: Object.fromEntries(Object.entries(avg).map(([k, v]) => [k, Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10])), triggers_done: Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([n, c]) => `${n} ×${c}`) };
}
async function talk(text) {
  text = String(text || '').trim(); if (!text || convBusy) return;
  if (!conv) conv = [];
  conv.push({ role: 'user', text }); convDraft = ''; convBusy = true; convStick = true; rerender();
  let r, stuck = [];
  try {
    const entries = await recentEntries().catch(() => []);
    const trigLib = (await triggerLib().catch(() => [])).map(t => t.name).slice(0, 200);
    const wantWeek = /week/i.test(text) || conv.some(m => m.role === 'user' && /weekly review/i.test(m.text)) || new Date().getDay() === 0;
    const week = wantWeek ? await weekSummary().catch(() => null) : null;
    // weekly review plans Monday, so on a Sunday PT sees Monday's usual triggers
    const pday = conv.some(m => m.role === 'user' && /weekly review/i.test(m.text)) && new Date().getDay() === 0 ? addDays(localDay(), 1) : undefined;
    const [memory, patterns] = await Promise.all([memLoad().then(memForPT).catch(() => []), weekdayPatterns(pday).then(p => pday ? p.map(x => x.replace('today’s list', 'Monday’s list').replace('(planned today)', '(planned for Monday)')) : p).catch(() => [])]);
    const extra = await padExtra().catch(() => ({}));
    stuck = stuckTodos();
    const seen = { stuck: stuck.map(x => ({ todo: x.title, since: String(x.on_date).slice(0, 10), ...(x.priority ? { box: x.priority } : {}) })), ...(await noticed().catch(() => ({}))) };
    const check = memCheckDue(); if (check) localStorage.setItem(MEMCHECK, localDay());
    r = await ask({ mode: 'talk', tab: h.target && h.target !== 'pt' ? h.target : '', practices: practiceNames(), extra, entries, library: trigLib, memory, memCheck: check, patterns, week, seen, gaps: padGaps().map(x => x.why), history: conv.filter(m => !m.err).slice(-16).map(m => ({ role: m.role, text: m.text || (m.items || []).map(x => x.text).join('; ') })) });
  } catch (e) { convBusy = false; conv.push({ role: 'assistant', text: e.message, err: true }); convStick = true; rerender(); return; }
  const m = { role: 'assistant', text: r.reply || 'Got it.', items: r.items || [], shown: '', typing: true };
  markStuck(stuck, m.text);
  convBusy = false; conv.push(m); convStick = true; rerender();
  const words = m.text.split(/(\s+)/); let i = 0;
  await new Promise(res => { const t = setInterval(() => { i += 6; m.shown = words.slice(0, i).join(''); const el = document.querySelector(`#padList .ptpt[data-ci="${conv.indexOf(m)}"]`); if (el) el.textContent = m.shown; if (i >= words.length) { clearInterval(t); res(); } }, 26); });
  m.typing = false; m.shown = null;
  const saved = [];
  for (const x of m.items) { try { const ref = await saveEntry(x.kind, x.text, true); saved.push(ref?.id ? { ...x, ref } : x); } catch (err) { toast('Could not save “' + x.text.slice(0, 40) + '”: ' + (err.message || err), true); } }
  const acted = await doActions(r.actions || []);
  const learnt = await memSave(r.remember || []).catch(() => []);
  m.items = [...saved, ...acted, ...learnt.map(x => ({ kind: 'memory', text: bodyOf(x.note), ref: { t: 'memopad_pt_memory', id: x.id } }))]; const n = m.items.filter(x => x.kind !== 'memory').length; if (n) { navigator.vibrate?.(15); toast(`Done on your Progress Pad ✓`, false, 2200); }
  logTurn(text, { reply: m.text, items: m.items });
  recent = null; convStick = true; rerender();
}

// ---------- Look 3: hold to talk (PT tab, Today and every section tab) ----------
// PT sorts what you said across sections and saves it straight away. Each talk is kept as chat history (one thread per day).
// A section tab (Mind Sweep, Done, Gratitude, Journal, Reflect, Quotes): what you say goes straight into that section.
const HINT = {
  pt: 'Tell PT about your day.<br>Wins, gratitude, to-dos, how you feel.', today: 'Tap the mic and talk about your day. PT sorts it into the right places.',
  sweep: 'Tap the mic and say what’s on your mind to do.', done: 'Tap the mic and say a win.', gratitude: 'Tap the mic and say what you’re grateful for.',
  journal: 'Tap the mic and talk it out. It saves to Let’s Journal.', reflections: 'Tap the mic and say what went well, or what you’d change.', quotes: 'Tap the mic and say a quote to keep.',
};
const BIG = t => t === 'pt'; // the PT tab is the big hold-anywhere mic; every other tab gets a small one at the side
let h = { target: '', state: 'idle', said: '', live: '', res: null, typing: false, saved: false };
let rec = null, recWant = false, pressAt = 0, tapMode = false;
const fresh = target => ({ target, state: 'idle', said: '', live: '', res: null, typing: false, saved: false });
function resHtml() {
  if (!h.res) return '';
  const items = h.res.items || [];
  return `<div class="ptreply">${esc(h.res.reply)}</div>${items.length ? `<div class="ptfiled">${items.map((x, i) => { const k = KIND[x.kind] || [x.kind, 'b']; return `<div class="ptf"><span class="ptchip ${k[1]}">${k[0]}</span><span>${esc(x.text)}</span>${h.saved ? '<span class="ptok">✓</span>' : `<button type="button" class="ptx" data-x="${i}" aria-label="Leave this one out">×</button>`}</div>`; }).join('')}</div>` : ''}
    <div class="ptacts">${h.saved ? '<span class="ptsaved">Saved to your Progress Pad ✓</span>' : items.length ? '<button type="button" class="ptsave">Save all to my pad</button>' : ''}<button type="button" class="ptagain">${h.saved ? 'Say something else' : 'Start again'}</button></div>`;
}
// living cards tabs: PT's line with a small hold-to-talk ring beside it. PT sorts what you say into every section.
function sidePart(target, greet, compact) {
  if (conv == null) loadConv();
  // compact (Sprints, Kheron): nothing on show until the PT logo is tapped, then just the little chat
  if (compact && h.state === 'idle' && !h.res) return mini ? `<div class="pth ptside ptcompact" data-target="${target}">${miniPart()}</div>` : '';
  const listening = h.state === 'listening', busy = h.state === 'thinking', words = (h.said + ' ' + h.live).trim(), parts = words.split(/\s+/), last = parts.pop() || '';
  const line = words && !h.res ? `${esc(parts.join(' '))} <span class="glow">${esc(last)}</span>` : esc(greet || '');
  const cap = listening ? 'Listening… tap the mic to send' : busy ? 'PT is sorting it…' : SR ? 'Tap the mic and talk to PT. Tap again to send.' : '';
  const bars = listening ? `<div class="ptbars on" aria-hidden="true">${Array.from({ length: 18 }, (_, i) => `<i style="animation-delay:${(i * 73) % 900}ms"></i>`).join('')}</div>` : '';
  return `<div class="pth ptside${listening ? ' on' : ''}${busy ? ' busy' : ''}" data-target="${target}">
    <div class="ptsrow"><span class="ptav">PT</span><div class="ptsb"><div class="ptsaid" aria-live="polite">${line}</div>${bars}${h.res ? '' : `<div class="ptcap">${cap}</div>`}</div>
    ${SR && !h.res ? `<button type="button" class="ptring" aria-label="Tap to talk to PT"><span class="ptmic">${MIC}</span></button>` : ''}</div>
    ${h.res ? `<div class="ptsres">${resHtml()}</div>` : ''}
    ${mini ? miniPart() : `<button type="button" class="ptmopen">💬 Chat with PT here</button>`}
  </div>`;
}
// Kheron: a thin player under the reply box (previous, play/pause, next) that drives the main player
const PREV = '<svg viewBox="0 0 32 32" width="18" height="18" fill="currentColor"><rect x="6" y="7" width="3.4" height="18" rx="1.2"/><path d="M26 7.5v17a1 1 0 0 1-1.5.9L11 16.9a1 1 0 0 1 0-1.8l13.5-8.5a1 1 0 0 1 1.5.9z"/></svg>';
const NEXT = '<svg viewBox="0 0 32 32" width="18" height="18" fill="currentColor"><rect x="22.6" y="7" width="3.4" height="18" rx="1.2"/><path d="M6 7.5v17a1 1 0 0 0 1.5.9L21 16.9a1 1 0 0 0 0-1.8L7.5 6.6A1 1 0 0 0 6 7.5z"/></svg>';
export const PP_PLAY = '<svg viewBox="0 0 64 64" width="16" height="16" fill="currentColor"><path d="M18 10 L54 32 L18 54 Z"/></svg>', PP_PAUSE = '<svg viewBox="0 0 64 64" width="16" height="16" fill="currentColor"><path d="M16 10 h10 v44 h-10 Z M38 10 h10 v44 h-10 Z"/></svg>';
function playStrip() {
  const a = document.getElementById('audio'), on = a && !a.paused, t = (document.getElementById('ttl')?.textContent || '').trim();
  return `<div class="ptplay"><span class="ptplayt">${esc(t || 'MemoPad')}</span><button type="button" data-pp="prevCh" aria-label="Previous affirmation">${PREV}</button><button type="button" class="pp${on ? ' on' : ''}" data-pp="play" aria-label="Play or pause">${on ? PP_PAUSE : PP_PLAY}</button><button type="button" data-pp="nextCh" aria-label="Next affirmation">${NEXT}</button></div>`;
}
// a little chat under the PT line on every strip tab (Kheron): talk or type, PT answers here and you stay on the tab
let mini = false;
function miniPart() {
  const list = conv || [], from = Math.max(0, list.length - 4);
  const shown = list.slice(from).map((m, i) => bubble(m, from + i)).join('');
  const box = `<form class="ptconvin"><textarea rows="1" maxlength="3000" placeholder="${list.length ? 'Reply to PT…' : 'Type to PT…'}" aria-label="Message PT" enterkeyhint="send">${esc(convDraft)}</textarea><button type="submit" class="ptsend" aria-label="Send"${convBusy ? ' disabled' : ''}>${SEND}</button></form>`;
  // Kheron: a fold button and a ↓ that jumps to the reply box, so the tab underneath is never far away
  const top = `<div class="ptmtop"><button type="button" class="ptmclose" aria-label="Fold the chat away">▴ Fold chat</button>${list.length > 1 ? '<button type="button" class="ptmdown" aria-label="Jump to the newest message">↓ Latest</button>' : ''}</div>`;
  return `<div class="ptminic">${top}${from > 0 ? `<button type="button" class="ptcont ptmore">See the whole chat (${list.length}) ›</button>` : ''}<div class="ptthread" aria-live="polite">${shown}${convBusy ? '<div class="ptp"><span class="ptav">PT</span><div class="ptdots"><i></i><i></i><i></i></div></div>' : ''}</div>${box}
    <div class="ptmrow"><button type="button" class="ptmclose">Close chat</button><button type="button" class="ptcont">Open full chat ›</button></div></div>`;
}
function bindMini(root) {
  root.querySelector('.ptmopen')?.addEventListener('click', e => { e.stopPropagation(); mini = true; if (conv == null) loadConv(); rerender(); setTimeout(() => document.querySelector('#padList .ptminic textarea')?.focus(), 30); });
  root.querySelectorAll('.ptmclose').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); mini = false; rerender(); }));
  root.querySelector('.ptmdown')?.addEventListener('click', e => { e.stopPropagation(); root.querySelector('.ptminic .ptconvin')?.scrollIntoView({ block: 'end', behavior: 'smooth' }); });
  const f = root.querySelector('.ptminic .ptconvin'); if (f) {
    const ta = f.querySelector('textarea'), grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; }; grow();
    if (!f.dataset.bound) {
      f.dataset.bound = '1';
      ta.addEventListener('input', () => { convDraft = ta.value; grow(); });
      ta.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !TOUCH) { e.preventDefault(); f.requestSubmit(); } });
      f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); talk(ta.value); });
      ['pointerdown', 'pointerup', 'click'].forEach(t => ta.addEventListener(t, e => e.stopPropagation()));
    }
  }
  const mc = root.querySelector('.ptminic'); if (mc) bindGo(mc);
  jumpCheck();
}
export function ringPart(target, greet, compact) {
  if (h.target !== target) { if (h.state === 'listening') stopRec(); h = fresh(target); }
  if (!BIG(target)) return sidePart(target, greet, compact);
  const big = true, words = (h.said + ' ' + h.live).trim(), parts = words.split(/\s+/), last = parts.pop() || '';
  const text = words ? `${esc(parts.join(' '))} <span class="glow">${esc(last)}</span>` : h.state === 'idle' && big ? `<span class="pthint">${HINT[target]}</span>` : '';
  const listening = h.state === 'listening', busy = h.state === 'thinking';
  const bars = Array.from({ length: big ? 28 : 20 }, (_, i) => `<i style="animation-delay:${(i * 73) % 900}ms"></i>`).join('');
  const caption = listening ? 'Listening… tap the mic to finish' : busy ? (big ? 'PT is sorting it…' : 'Saving…') : SR ? 'Tap the mic to talk · tap again to finish' : 'Voice needs Chrome or Safari. Type below instead';
  const res = resHtml();
  return `<div class="pth${!h.res && !h.typing ? ' hold' : ''}${listening ? ' on' : ''}${busy ? ' busy' : ''}" data-target="${target}">
    ${big || words ? `<div class="ptsaid" aria-live="polite">${text}</div>` : ''}
    ${h.res ? '' : `<button type="button" class="ptring" aria-label="Tap to talk"><span class="ptmic">${MIC}</span></button>
    ${big || listening ? `<div class="ptbars${listening ? ' on' : ''}" aria-hidden="true">${bars}</div>` : ''}
    ${big ? '<div class="ptchips"><span class="ptchip g">Gratitude</span><span class="ptchip m">Done list</span><span class="ptchip a">Mind Sweep</span></div>' : ''}
    <div class="ptcap">${caption}</div>`}
    ${res}
    ${big ? (h.typing ? `<form class="pttype"><textarea rows="3" maxlength="3000" placeholder="Type what you'd say…"></textarea><button type="submit">Sort it</button></form>` : h.res || h.state !== 'idle' ? '' : '<button type="button" class="pttypebtn">Type instead</button>') : ''}
  </div>`;
}
function hold() { return ringPart('pt'); }
export function ringMount() {
  const root = document.querySelector('#padList .pth'); if (!root) return;
  // computer: hold anywhere on the empty PT panel, or hold the mic. Phone: only the mic button listens, so swiping never starts it.
  const ring = root.querySelector('.ptring');
  if (ring && !ring.dataset.bound && (!h.res || BIG(h.target))) {
    ring.dataset.bound = '1';
    const skip = e => ring === root && (!!(conv && conv.length) || !!e.target.closest('button:not(.ptring),textarea,input,form,a,.ptthread'));
    ring.addEventListener('pointerdown', e => { if (skip(e)) return; e.preventDefault();
      touchDown(e); });
    ring.addEventListener('contextmenu', e => e.preventDefault());
  }
  root.querySelector('.ptagain')?.addEventListener('click', () => { h = fresh(h.target); rerender(); });
  root.querySelectorAll('.ptcont').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); convStick = true; openPt(); }));
  if (!BIG(h.target)) bindMini(root);
  root.querySelectorAll('.ptx').forEach(b => b.onclick = () => { h.res.items.splice(+b.dataset.x, 1); rerender(); });
  root.querySelector('.ptsave')?.addEventListener('click', async e => {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Saving…'; let ok = 0;
    for (const x of h.res.items) { try { await saveEntry(x.kind, x.text, true); ok++; } catch (err) { toast('Could not save “' + x.text.slice(0, 40) + '”: ' + (err.message || err), true); } }
    if (ok) { h.saved = true; navigator.vibrate?.(15); toast(`Saved ${ok} to your Progress Pad ✓`, false, 2500); }
    rerender();
  });
  root.querySelector('.pttypebtn')?.addEventListener('click', () => { h.typing = true; rerender(); document.querySelector('.pttype textarea')?.focus(); });
  root.querySelector('.pttype')?.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); const t = e.target.querySelector('textarea').value.trim(); if (t) { h.said = t; h.typing = false; sortIt(); } });
}
function bindHold() { ringMount(); }
// Phone mic: hold it and talk, let go to send. Double tap to keep it on (tap once more to send).
// Moving your finger (a swipe) cancels, so scrolling never starts it. Some iPhones only allow the mic to start when a
// tap ends; there a hold can't start it, so we remember that and use double tap.
let press = null, lastTap = 0, holdBlocked = localStorage.getItem('mp.pthold') === '0', fromHold = false, hintT = 0;
function touchDown(e) {
  if (h.state === 'thinking') return;
  press = { id: e.pointerId, x: e.clientX, y: e.clientY };
}
// Like the Claude app: tap once to start talking, tap again to stop and send. A swipe never starts it.
addEventListener('pointermove', e => { if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) press = null; }, true);
addEventListener('pointercancel', e => { if (press && e.pointerId === press.id) press = null; }, true);
addEventListener('pointerup', e => {
  if (!press || e.pointerId !== press.id) return; press = null;
  if (h.state === 'listening') { stopRec(); return; }
  fromHold = false; tapMode = true; startRec();
}, true);

// the player sets the iPhone audio session to 'playback', which blocks the microphone: switch to play-and-record while listening
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let sessWas = null;
function micSession(on) {
  const a = navigator.audioSession; if (!a) return;
  try { if (on) { if (sessWas == null) sessWas = a.type; a.type = 'play-and-record'; } else if (sessWas != null) { a.type = sessWas === 'play-and-record' ? 'auto' : sessWas; sessWas = null; } } catch {}
}
function startRec() {
  const target = h.target;
  if (!SR) { if (BIG(target)) { document.querySelector('#ptRoot .ptconvin textarea')?.focus(); return; } else document.querySelector('#padList .padadd input, #padList .padadd textarea')?.focus(); return; }
  h = { ...fresh(target), state: 'listening' }; recWant = true;
  const r = new SR(); rec = r; r.lang = navigator.language || 'en-GB'; r.interimResults = true; r.continuous = true;
  r.onresult = ev => { if (rec !== r) return; let fin = '', live = ''; for (let i = 0; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) fin += ' ' + t; else live += ' ' + t; } h.said = fin.trim(); h.live = live.trim(); paintSaid(); };
  r.onerror = ev => { if ((ev.error === 'not-allowed' || ev.error === 'service-not-allowed') && fromHold && TOUCH && !holdBlocked) { holdBlocked = true; localStorage.setItem('mp.pthold', '0'); recWant = false; fromHold = false; toast('On this phone, double tap the mic to talk, then tap once to send.', false, 3500); return; }
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { recWant = false; if (!(h.said + h.live).trim()) toast(IOS ? 'PT can’t hear you yet. On your iPhone open Settings, then your browser (Chrome or Safari), and turn on Microphone and Speech Recognition.' : 'Allow the microphone to talk to PT.', true); } };
  r.onend = () => { if (rec !== r) return; rec = null; if (recWant && h.state === 'listening') { try { startRec2(); return; } catch {} } finish(); };
  micSession(true);
  try { r.start(); navigator.vibrate?.(12); } catch { toast('Could not start the microphone.', true); h.state = 'idle'; micSession(false); }
  rerender();
}
function startRec2() { const keep = h.said; const r = new SR(); rec = r; r.lang = navigator.language || 'en-GB'; r.interimResults = true; r.continuous = true;
  r.onresult = ev => { if (rec !== r) return; let fin = '', live = ''; for (let i = 0; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) fin += ' ' + t; else live += ' ' + t; } h.said = (keep + ' ' + fin).trim(); h.live = live.trim(); paintSaid(); };
  r.onerror = () => {}; r.onend = () => { if (rec !== r) return; rec = null; finish(); }; try { r.start(); } catch { rec = null; finish(); } }
// Tap again = stop at once. iPhone speech recognition often ignores stop() in continuous mode, so don't wait for it:
// keep what was heard (final + live words), drop the recogniser, and move on.
function stopRec() { recWant = false; const r = rec; rec = null; if (r) { try { r.abort(); } catch { try { r.stop(); } catch {} } } if (h.state === 'listening') finish(); }
async function finish() {
  micSession(false);
  if (h.state !== 'listening') return; h.said = (h.said + ' ' + h.live).trim(); h.live = '';
  if (!h.said) { h.state = 'idle'; rerender(); return; }
  // talking on any Pad tab carries on as one chat with PT, in the PT tab
  // on a strip tab the little chat opens right there, so you stay on the tab (Kheron)
  const t = h.said, big = BIG(h.target); h = fresh(big ? 'pt' : h.target);
  if (!big) mini = true; talk(t);
}
function paintSaid() { const el = document.querySelector('#padList .pth .ptsaid'); if (!el) { rerender(); return; } const words = (h.said + ' ' + h.live).trim().split(/\s+/), last = words.pop() || ''; el.innerHTML = `${esc(words.join(' '))} <span class="glow">${esc(last)}</span>`; }
async function sortIt() {
  h.state = 'thinking'; rerender(); navigator.vibrate?.(8);
  try { const r = await ask({ mode: 'sort', text: h.said }); h.res = r; h.state = 'done'; logTurn(h.said, r); }
  catch (e) { toast(e.message, true); h.state = 'idle'; rerender(); return; }
  // saves straight away: no Save button to press
  const items = h.res.items || []; let ok = 0;
  for (const x of items) { try { await saveEntry(x.kind, x.text, true); ok++; } catch (err) { toast('Could not save “' + x.text.slice(0, 40) + '”: ' + (err.message || err), true); } }
  if (ok) { h.saved = true; navigator.vibrate?.(15); toast(`Saved ${ok} to your Progress Pad ✓`, false, 2500); }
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
    if (chatRec) { const c = chatRec; chatRec = null; c.onend = null; c.onresult = null; try { c.abort(); } catch { try { c.stop(); } catch {} } rerender(); if (draft.trim()) send(draft); return; }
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
  jumpCheck();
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
// open the little chat from anywhere (the PT logo on Sprints)
export function ptMiniOpen() { mini = true; if (conv == null) loadConv(); rerender(); setTimeout(() => document.querySelector('#padList .ptminic textarea')?.focus(), 30); }
export function ptMiniOn() { return mini; }
// moving to another tab folds the little chat, so the tab's own lists come first (Kheron)
export function ptMiniFold() { if (!convBusy) mini = false; }
export function stopPt() { stopRec(); if (chatRec) try { chatRec.stop(); } catch {} }
// "Plan your day with PT": jump into the PT chat and let PT lead three short questions.
export function ptPlan(text) { stopRec(); openPt(); talk(text); }

// Full-screen PT (like the Claude app): size the panel to the part of the screen you can see, so the keyboard never covers the box
const VV = window.visualViewport;
export function ptFit() {
  const v = document.getElementById('padView'); if (!v) return;
  if (!document.body.classList.contains('ptfull') || !VV) { v.style.removeProperty('--vvh'); v.style.removeProperty('--vvt'); document.body.classList.remove('ptkb'); return; }
  v.style.setProperty('--vvh', VV.height + 'px'); v.style.setProperty('--vvt', VV.offsetTop + 'px');
  document.body.classList.toggle('ptkb', innerHeight - VV.height > 120);
}
VV?.addEventListener('resize', ptFit); VV?.addEventListener('scroll', ptFit);
