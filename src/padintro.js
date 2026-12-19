// Progress Pad introduction (first time the Pad opens) and Tutorial mode (one quiet line per tab while you learn).
// Intro: 1 welcome, 2 tick triggers you like (grouped), 3 say what you want to hear → MemoPad prompts saved to Notes, 4 tutorial on/off.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

// Every example comes from the Progress Pad's own trigger library, grouped so people can tick freely.
// Each group also carries the MemoPad prompts it suggests (what you might want to hear).
export const TRIGGER_GROUPS = [
  { k: 'morning', t: '🌅 Morning and mindset', items: [['🛏️', 'Make my bed'], ['🥤', 'Drink water'], ['🧘', 'Take 5 minutes of stillness'], ['🍃', 'Do a 2-minute breathing exercise'], ['❤️', 'Reflect on one thing I\'m grateful for'], ['👂', 'Listen to affirmations'], ['☀️', 'Get 10 minutes of sunlight or fresh air'], ['🍳', 'Cook breakfast'], ['🌤️', 'The Alignment Hour'], ['🤏', 'Keep it minimal today']],
    hear: ['Affirmations for a calm, steady morning: I start slowly, I am grateful, I choose my pace', 'Affirmations for being grounded and present before the day gets busy'] },
  { k: 'faith', t: '🙏 Faith', items: [['🙏', 'Have a prayerful moment'], ['📖', 'Bible study'], ['🎶', 'Listen to gospel'], ['🙏', 'Learn the Lord\'s Prayer'], ['👨‍👦', 'Pray: Relationship (Our Father)'], ['✨', 'Pray: Worship (Hallowed be your name)'], ['🕊️', 'Pray: Surrender (Your will be done)'], ['🍞', 'Pray: Provision (Daily bread)'], ['🤲', 'Pray: Forgiveness (Forgive as I forgive)'], ['🛡️', 'Pray: Protection (Deliver us from evil)'], ['🙌', 'Pray: Praise (Yours is the glory)']],
    hear: ['Faith affirmations: I am loved, guided and provided for', 'Affirmations on surrender and trust: I let go of what I cannot carry'] },
  { k: 'body', t: '💪 Body and energy', items: [['💪', '10 push-ups'], ['💪', '25 push-ups x 4'], ['🤸', 'Stretch for 5 minutes'], ['🚶', 'Go for a walk'], ['🌳', 'Solo nature walk'], ['💪', 'Exercise'], ['🏋️', 'Gym weights'], ['🎾', 'Squash'], ['🪜', 'Take the stairs'], ['🥗', 'Cook a healthy meal'], ['🍽️', 'Take a proper lunch break away from my desk'], ['💈', 'Get a trim']],
    hear: ['Affirmations for energy and looking after my body: I move, I rest, I fuel myself well', 'Affirmations for showing up to train even when I don\'t feel like it'] },
  { k: 'focus', t: '🎯 Focus and planning', items: [['🧠', 'Mind Sweep: brain dump everything on my mind'], ['📋', 'Sort tasks with the Eisenhower Matrix'], ['🍅', 'Start a 25-minute Pomodoro focus block'], ['☕', 'Take a 5-minute Pomodoro break'], ['🥇', 'Lock in 1 win'], ['🎯', 'Review my top 3 goals for the week'], ['🗓️', 'Plan tomorrow'], ['📋', 'Review what\'s unfinished'], ['⏱️', 'Check time blocks'], ['📆', 'Check diary and events'], ['🕑', 'Schedule my mind sweep tasks'], ['⚡', 'Tackle tasks on my active Mind Sweep'], ['🗂️', 'Close unnecessary tabs'], ['🌙', 'After dinner: one main task']],
    hear: ['Affirmations for focus: one thing at a time, I finish what I start', 'Affirmations for a clear head: I don\'t have to hold it all, I write it down and choose'] },
  { k: 'work', t: '💼 Work and pipeline', items: [['📄', 'Get a pipeline update'], ['📈', 'Review my high-level pipeline'], ['📨', 'Follow up one lead'], ['📞', 'Phone a client'], ['💻', 'Review recent meeting action points'], ['👷', 'Prepare client slides'], ['🤝', 'Sync with my assistant'], ['📤', 'Clear my inbox to zero'], ['🚆', 'Admin in transit']],
    hear: ['Affirmations for confidence at work: I speak up, I follow up, I deliver', 'Affirmations for a full pipeline: opportunities find me and I act on them'] },
  { k: 'content', t: '🎥 Content and creating', items: [['🎥', 'Create some content'], ['🎥', 'Record, edit, filter, caption, schedule, save'], ['✂️', 'Edit content'], ['🚰', 'Filtering'], ['🔤', 'Captioning'], ['📆', 'Scheduling'], ['🎤', 'Record a rap or a voice note'], ['📣', 'Post about my work']],
    hear: ['Affirmations for creating boldly: my voice matters, done is better than perfect', 'Affirmations for showing up online consistently and without fear'] },
  { k: 'money', t: '💶 Money and admin', items: [['💶', 'Money management'], ['🧮', 'Sync with my accountant'], ['🧾', 'Sort my expenses'], ['🔄', 'Update my diary changes']],
    hear: ['Affirmations for calm with money: I look at my numbers and I make good choices'] },
  { k: 'home', t: '🏠 Home and tidy', items: [['🧹', 'Tidy my workspace'], ['🧹', 'Tidy up'], ['🧺', 'Declutter my room for 10 minutes'], ['🧺', 'Laundry'], ['🚙', 'Tidy up the car'], ['🚗', 'Clean the car'], ['🔋', 'Charge the door camera battery']],
    hear: ['Affirmations for an organised home: a clear space gives me a clear mind'] },
  { k: 'people', t: '❤️ People and kindness', items: [['👨‍👩‍👧', 'Family time'], ['📱', 'Check in with a family member or friend'], ['📆', 'Schedule time with a friend this week'], ['💬', 'Give someone a genuine compliment'], ['🎁', 'Do one random act of kindness'], ['🧑‍🍳', 'Act of service'], ['🏚️', 'Set a boundary between work and home time']],
    hear: ['Affirmations for loving relationships: I am present, patient and kind', 'Affirmations for healthy boundaries: I protect my time and my people'] },
  { k: 'learn', t: '📚 Learning and play', items: [['📖', 'Read for 10 minutes'], ['🎓', 'Learn something new for 10 minutes'], ['🤖', 'Learn Claude Code'], ['🔤', 'Scrabble'], ['♟️', 'Chess']],
    hear: ['Affirmations for growth: I learn fast, I enjoy getting better'] },
  { k: 'evening', t: '🌙 Evening and reflecting', items: [['📝', 'Write down 3 wins from today'], ['📔', 'Journal my thoughts for 5 minutes'], ['📵', 'Close Instagram and choose to journal'], ['🎚️', 'Rate my six pillars'], ['🌙', 'Wind down screens 30 minutes before bed']],
    hear: ['Affirmations for a peaceful evening: today was enough, I rest well', 'Sleep affirmations: I let the day go and wake up refreshed'] },
];

const K = { intro: u => 'mp.padIntro.' + u, tut: 'mp.tutorial', tutSeen: 'mp.tutSeen' };
export const introDone = uid => !!localStorage.getItem(K.intro(uid));
export const tutorialOn = () => localStorage.getItem(K.tut) !== '0';
export function setTutorial(on) { localStorage.setItem(K.tut, on ? '1' : '0'); if (on) localStorage.removeItem(K.tutSeen); document.querySelectorAll('.tutsw').forEach(x => { x.checked = on; }); tutPaint(); }

/* ---------- the introduction ---------- */
const SHOW = 4; let open = new Set();
const SAMPLE = 12;
let dlg = null, ctx = null, step = 0, picks = new Set(), said = '', tutPick = true;
function build() {
  if (dlg) return dlg;
  dlg = document.createElement('div'); dlg.className = 'cv ppin'; dlg.id = 'ppIntro';
  dlg.innerHTML = '<div class="box ppinbox" role="dialog" aria-label="Welcome to your Progress Pad"><div class="ppinbar"><i></i><i></i><i></i><i></i></div><div class="ppinbody"></div><div class="ppinacts"></div></div>';
  document.body.appendChild(dlg);
  dlg.addEventListener('click', onClick);
  dlg.addEventListener('input', e => { if (e.target.id === 'ppinSaid') { said = e.target.value; paintPrompts(); } });
  dlg.addEventListener('change', e => { if (e.target.id === 'ppinTut') tutPick = e.target.checked; });
  return dlg;
}
export function openPadIntro(c) {
  ctx = c; build(); step = 0; picks = new Set(); open = new Set(); said = ''; tutPick = true;
  const have = new Set((c.libNames || []).map(n => n.toLowerCase()));
  TRIGGER_GROUPS.forEach(g => g.items.forEach(([, n]) => { if (have.has(n.toLowerCase())) picks.add(n); }));
  paint(); dlg.classList.add('open');
}
const close = () => dlg?.classList.remove('open');
const pickedGroups = () => TRIGGER_GROUPS.filter(g => g.items.some(([, n]) => picks.has(n)));
function prompts() {
  const out = [];
  const s = said.trim().replace(/[.!?]+$/, '');
  if (s) out.push(`Affirmations for: ${s}`);
  pickedGroups().forEach(g => g.hear.forEach(h => out.push(h)));
  if (!out.length) out.push(TRIGGER_GROUPS[0].hear[0], TRIGGER_GROUPS[3].hear[0], TRIGGER_GROUPS[10].hear[0]);
  return [...new Set(out)].slice(0, 10);
}
function paintPrompts() { const box = dlg?.querySelector('.ppinpr'); if (box) box.innerHTML = prompts().map((p, i) => `<div class="ppinp"><span>${esc(p)}</span></div>`).join(''); }
function paint() {
  const body = dlg.querySelector('.ppinbody'), acts = dlg.querySelector('.ppinacts');
  dlg.querySelectorAll('.ppinbar i').forEach((x, i) => x.classList.toggle('on', i <= step));
  if (step === 0) {
    body.innerHTML = `<h3>Welcome to your Progress Pad</h3>
      <p class="lead">One place to plan your day, clear your head and see your progress. Three things to know:</p>
      <ol class="ppin3"><li><b>Triggers</b> are small cues that build your day by design, like drinking water or a 25-minute focus block.</li><li><b>The Pad</b> holds your to-do list, Done list, journal and Six Pillars. Talk or type, and PT files it.</li><li><b>MemoPad</b> plays you the words you need to hear, as affirmations.</li></ol>
      <p class="ppinsm">It takes about a minute. You can change everything later.</p>`;
    acts.innerHTML = '<button type="button" class="ppingh" data-a="skip">Skip for now</button><button type="button" class="pill" data-a="next">Let\'s start</button>';
  } else if (step === 1) {
    body.innerHTML = `<h3>Pick your triggers</h3>
      <p class="lead">These are real triggers from the Pad. Tick any that sound like you. There's no right number.</p>
      ${TRIGGER_GROUPS.map(g => { const all = open.has(g.k) || g.items.length <= SHOW + 1, items = all ? g.items : g.items.filter(([, n], i) => i < SHOW || picks.has(n)); return `<h5>${esc(g.t)}</h5><div class="ppinch">${items.map(([e, n]) => `<button type="button" data-n="${esc(n)}" aria-pressed="${picks.has(n)}" class="${picks.has(n) ? 'on' : ''}"><span>${e}</span>${esc(n)}</button>`).join('')}${all ? '' : `<button type="button" class="ppinmore" data-more="${g.k}">＋ ${g.items.length - items.length} more</button>`}</div>`; }).join('')}
      <p class="ppinsm">They all go into your trigger library, ready to plan any day. If today is empty, we'll put up to 12 on today so you can see how it looks. Keep or remove them, and plan tomorrow from your library.</p>`;
    acts.innerHTML = `<button type="button" class="ppingh" data-a="back">Back</button><span class="ppinn">${picks.size} picked</span><button type="button" class="pill" data-a="next">Next</button>`;
  } else if (step === 2) {
    body.innerHTML = `<h3>What would you like to hear?</h3>
      <p class="lead">In a sentence, what do you want more of? MemoPad turns it into affirmations.</p>
      <div class="ppinsay"><input type="text" id="ppinSaid" maxlength="300" placeholder="e.g. calm mornings and confidence at work" value="${esc(said)}" autocomplete="off">${SpeechRec ? '<button type="button" class="ppinmic" data-a="mic" aria-label="Say it instead">🎙</button>' : ''}</div>
      <h5>Your MemoPad prompts</h5><p class="ppinsm">Made from what you said and the triggers you picked. They're saved in your Notes. Over the next few days, MemoPad will offer them to you one at a time.</p>
      <div class="ppinpr"></div>`;
    paintPrompts();
    acts.innerHTML = '<button type="button" class="ppingh" data-a="back">Back</button><button type="button" class="pill" data-a="next">Next</button>';
  } else {
    body.innerHTML = `<h3>Tutorial mode</h3>
      <p class="lead">While you're new, each Pad tab shows one quiet line on how it works, with a "Show me". Tap "Got it" and it won't come back.</p>
      <label class="ppinrow big"><input type="checkbox" id="ppinTut" ${tutPick ? 'checked' : ''}> Tutorial mode on</label>
      <p class="ppinsm">Turn it on or off any time in ☰ More settings.</p>`;
    acts.innerHTML = '<button type="button" class="ppingh" data-a="back">Back</button><button type="button" class="pill" data-a="finish">Start using my Pad</button>';
  }
  body.scrollTop = 0; dlg.querySelector('.ppinbox').scrollTop = 0;
}
let rec = null;
function onClick(e) {
  if (e.target === dlg) return; // no closing by tapping outside: it's easy to lose your picks
  const mo = e.target.closest('[data-more]');
  if (mo) { open.add(mo.dataset.more); const b = dlg.querySelector('.ppinbody'), y = b.scrollTop; paint(); b.scrollTop = y; return; }
  const ch = e.target.closest('.ppinch button');
  if (ch) { const n = ch.dataset.n; picks.has(n) ? picks.delete(n) : picks.add(n); ch.classList.toggle('on', picks.has(n)); ch.setAttribute('aria-pressed', picks.has(n)); const c = dlg.querySelector('.ppinn'); if (c) c.textContent = `${picks.size} picked`; return; }
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  if (a === 'skip') { localStorage.setItem(K.intro(ctx.uid), 'skipped'); close(); ctx.toast?.('No problem. Start the introduction again any time from ☰ More settings.'); }
  if (a === 'next') { step++; paint(); }
  if (a === 'back') { step = Math.max(0, step - 1); paint(); }
  if (a === 'finish') finish(true);
  if (a === 'mic') listen(e.target.closest('button'));
}
function listen(btn) {
  if (rec) { try { rec.abort(); } catch {} rec = null; btn.classList.remove('on'); return; }
  rec = new SpeechRec(); rec.lang = 'en-GB'; rec.interimResults = true; btn.classList.add('on');
  const base = said ? said.trim() + ' ' : '';
  rec.onresult = ev => { said = base + [...ev.results].map(r => r[0].transcript).join(' '); const i = $('ppinSaid'); if (i) i.value = said; paintPrompts(); };
  rec.onend = rec.onerror = () => { rec = null; btn.classList.remove('on'); };
  try { rec.start(); } catch { rec = null; btn.classList.remove('on'); }
}
let saving = false;
async function finish(andClose) {
  if (saving) return; saving = true;
  const btn = dlg.querySelector('[data-a="finish"]'); if (btn) { btn.disabled = true; btn.textContent = 'Setting up your Pad…'; }
  const { supabase, uid, day } = ctx; let made = 0, planned = 0, note = false, err = '';
  try {
    const names = [...picks];
    if (names.length) {
      const all = TRIGGER_GROUPS.flatMap(g => g.items), emo = Object.fromEntries(all.map(([e, n]) => [n, e]));
      const lib = await supabase.from('triggers').select('id,name').eq('user_id', uid).is('deleted_at', null);
      if (lib.error) throw lib.error;
      const by = Object.fromEntries((lib.data || []).map(t => [t.name.toLowerCase(), t.id]));
      const fresh = names.filter(n => !by[n.toLowerCase()]);
      if (fresh.length) { const r = await supabase.from('triggers').insert(fresh.map(n => ({ user_id: uid, name: n, emoji: emo[n] || null }))).select('id,name'); if (r.error) throw r.error; (r.data || []).forEach(t => { by[t.name.toLowerCase()] = t.id; }); made = fresh.length; }
      // a small taste of today (only if today has nothing planned yet); everything else waits in the library
      const a = await supabase.from('date_assignments').select('position,trigger_id').eq('user_id', uid).eq('on_date', day);
      if (a.error) throw a.error;
      if (!(a.data || []).length) {
        let pos = 0;
        const add = names.map(n => by[n.toLowerCase()]).filter(Boolean).slice(0, SAMPLE).map(id => ({ user_id: uid, on_date: day, kind: 'trigger', trigger_id: id, position: pos++ }));
        if (add.length) { const r = await supabase.from('date_assignments').insert(add); if (r.error) throw r.error; planned = add.length; }
      }
    }
    const body = ['Prompts to turn into affirmations in MemoPad (Reader › Write for me):', '', ...prompts().map(p => '• ' + p)].join('\n');
    const n = await supabase.from('memopad_notes').insert({ user_id: uid, title: 'My MemoPad prompts', body, pinned: true });
    note = !n.error;
  } catch (e2) { err = e2.message || String(e2); }
  saving = false;
  if (err) { if (btn) { btn.disabled = false; btn.textContent = 'Try again'; } ctx.toast?.('Could not finish setting up: ' + err, true); return; }
  localStorage.setItem(K.intro(uid), 'done'); setTutorial(tutPick);
  savePrompts(uid, prompts(), day);
  if (andClose) close();
  const bits = [picks.size ? `${picks.size} trigger${picks.size > 1 ? 's' : ''} in your library` : '', planned ? `${planned} on today to try` : '', note ? 'your prompts are pinned in Notes' : ''].filter(Boolean);
  ctx.toast?.(bits.length ? `Your Pad is ready: ${bits.join(', ')}.` : 'Your Pad is ready.');
  ctx.onDone?.();
}

/* ---------- Tutorial mode: one quiet line per tab ---------- */
const TUT = {
  pt: ['Talk or type anything on your mind. PT files it in the right place for you.', '.ptconvin, .ptconv, textarea'],
  today: ['Your day at a glance. Tap the circle to tick a trigger (tap it twice if you did it twice), tap the words to change them. ＋ adds more.', '.prow, .padadd'],
  sweep: ['Empty your head here first. Then drag each task into Do, Schedule, Delegate or Drop.', '.padadd, .egrip'],
  done: ['Every win counts, planned or not. Ticked triggers and tasks land here on their own.', '.padadd'],
  sprints: ['Turn a bigger goal into small steps. PT can suggest the steps for you.', 'button'],
  journal: ['What\'s on your heart and mind? Write it, or tap the mic and say it.', 'textarea, .padadd, .pmic'],
  reflections: ['One lesson from today. Writing it down turns friction into something useful.', '.padadd'],
  gratitude: ['One thing you\'re grateful for. Small counts.', '.padadd'],
  pillars: ['Rate six areas of life from 1 to 10. A big drop is a sign to slow down and check in.', 'input[type=range]'],
  quotes: ['Anything that struck you, said or read. Lines you ☆ in MemoPad land here too.', '.padadd'],
  notes: ['Plain notes, not journal entries. Your MemoPad prompts are pinned here.', '.pq, .padadd, input'],
};
const seen = () => { try { return new Set(JSON.parse(localStorage.getItem(K.tutSeen)) || []); } catch { return new Set(); } };
let curSec = '';
export function tutPaint(sec = curSec) {
  curSec = sec; const host = $('padView'); if (!host) return;
  let el = $('padTut');
  const t = TUT[sec], show = t && tutorialOn() && !seen().has(sec) && !host.hidden;
  if (!show) { if (el) el.hidden = true; return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'padTut'; el.className = 'padtut'; el.setAttribute('role', 'note');
    $('padList').before(el);
    el.addEventListener('click', e => {
      e.stopPropagation(); const a = e.target.closest('button')?.dataset.t; if (!a) return;
      if (a === 'got') { const s = seen(); s.add(curSec); localStorage.setItem(K.tutSeen, JSON.stringify([...s])); el.classList.add('out'); setTimeout(() => { el.classList.remove('out'); tutPaint(); }, 250); }
      if (a === 'show') { const L = $('padList'), x = L && [...L.querySelectorAll(TUT[curSec][1])].find(n => n.getClientRects().length); if (x) { x.scrollIntoView({ block: 'center', behavior: 'smooth' }); x.classList.remove('tipglow'); void x.offsetWidth; x.classList.add('tipglow'); setTimeout(() => x.classList.remove('tipglow'), 4300); } }
      if (a === 'off') setTutorial(false);
    });
  }
  el.innerHTML = `<span class="pttx"><b>Tutorial</b> ${esc(t[0])}</span><span class="ptacts"><button type="button" data-t="show">Show me</button><button type="button" data-t="got">Got it</button><button type="button" data-t="off" aria-label="Turn tutorial mode off" title="Turn tutorial mode off">✕</button></span>`;
  el.hidden = false;
}

// ☰ More settings: Tutorial mode switch and "Pad introduction"
export function initPadIntroSettings(open) {
  const p = $('pop'); if (!p || $('tutRow')) return;
  const h = [...p.querySelectorAll('h5')].find(x => x.textContent.trim() === 'Progress Pad'); if (!h) return;
  h.insertAdjacentHTML('afterend', '<div class="row" id="tutRow"><span>Tutorial mode (tips on each Pad tab)</span><input type="checkbox" class="tutsw" aria-label="Tutorial mode"></div><button class="act" id="ppIntroBtn" type="button">🌱 Pad introduction: pick triggers and prompts</button><a class="act" id="tutVidBtn" href="/tutorials/" style="display:block;text-align:center;text-decoration:none">🎬 Tutorial videos</a>');
  const sw = p.querySelector('#tutRow .tutsw'); sw.checked = tutorialOn(); sw.onchange = e => setTutorial(e.target.checked);
  $('ppIntroBtn').onclick = e => { e.stopPropagation(); p.classList.remove('open'); open(); };
}

/* ---------- MemoPad prompts, offered later: one at a time, at most once a day, from the day after the intro ---------- */
const PK = uid => 'mp.padPrompts.' + uid;
const getP = uid => { try { return JSON.parse(localStorage.getItem(PK(uid))) || null; } catch { return null; } };
const setP = (uid, v) => localStorage.setItem(PK(uid), JSON.stringify(v));
function savePrompts(uid, list, day) { setP(uid, { list: list.map(t => ({ t, used: false })), from: day, last: day }); }
// sec: the Pad tab showing; only calm tabs get a nudge, and never while a tutorial line is showing
export function nudgePaint({ uid, day, sec, onWrite }) {
  const host = $('padView'); let el = $('padNudge');
  const st = uid && getP(uid), next = st?.list.find(x => !x.used);
  const tutShowing = $('padTut') && !$('padTut').hidden;
  const show = next && !host?.hidden && ['today', 'done', 'notes'].includes(sec) && day > st.last && !tutShowing;
  if (!show) { if (el) el.hidden = true; return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'padNudge'; el.className = 'padtut padnudge'; el.setAttribute('role', 'note');
    $('padList').before(el);
  }
  el.innerHTML = `<span class="pttx"><b>✦ Ready to hear this?</b> ${esc(next.t)}</span><span class="ptacts"><button type="button" data-n="write">Make it</button><button type="button" data-n="later">Not today</button></span>`;
  el.onclick = e => {
    e.stopPropagation(); const a = e.target.closest('button')?.dataset.n; if (!a) return;
    const s2 = getP(uid); s2.last = day;
    if (a === 'write') { const it = s2.list.find(x => x.t === next.t); if (it) it.used = true; setP(uid, s2); el.hidden = true; onWrite(next.t); }
    else { setP(uid, s2); el.hidden = true; }
  };
  el.hidden = false;
}
