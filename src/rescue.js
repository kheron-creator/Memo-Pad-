// Safety net for anything you say into MemoPad (like Wispr Flow's history).
// Every speech recogniser on the page is watched: the words are copied to this device the moment they're heard,
// and every few seconds into a note in Notes › Recordings. If the page crashes, reloads or PT fails,
// the words are still there, and the next time MemoPad opens anything not yet in Notes is sent there.
// Import this FIRST in a page's entry file, so every other module gets the watched recogniser.
import { supabase } from './cloud.js';

const KEY = 'mp.rescue', FOLDER = 'Recordings', JOIN_MS = 5000, MIN_WORDS = 3, KEEP_DAYS = 14, MAX_TAKES = 100;
const SECS = { pt: 'PT', today: 'Today', sweep: 'To-do list', done: 'Done list', write: 'Journal', journal: 'Journal', gratitude: 'Gratitude', reflections: 'Reflect', quotes: 'Quotes', notes: 'Notes', sprints: 'Sprints', pillars: 'Six Pillars', day: 'My day' };

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
let takes = load();
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(takes)); } catch { /* full: prune harder */ takes = takes.slice(-20); try { localStorage.setItem(KEY, JSON.stringify(takes)); } catch {} } };
const words = s => (s.trim().match(/\S+/g) || []).length;
const where = () => {
  const p = location.pathname.replace(/\.html$/, '').replace(/^\//, '');
  if (p && p !== 'index') return p.charAt(0).toUpperCase() + p.slice(1);
  const s = localStorage.getItem('mp.padsec');
  return localStorage.getItem('mp.viz') === 'pad' && s ? 'Pad › ' + (SECS[s] || s) : 'MemoPad';
};
const when = t => new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(',', '').replace(' am', 'am').replace(' pm', 'pm');

// ---------- watch every recogniser ----------
let last = null; // the take the most recent recogniser wrote to
function hook(r) {
  let take = null, base = '';
  const begin = () => {
    const now = Date.now(), w = where();
    // a recogniser restarted straight after the last one (iPhone stops every so often) carries on the same take
    if (last && !last.live && now - last.t1 < JOIN_MS && last.src === w) { take = last; base = take.text; take.live = true; }
    else { take = { id: now.toString(36) + Math.random().toString(36).slice(2, 6), t0: now, t1: now, text: '', src: w, live: true, synced: false }; base = ''; takes.push(take); }
    last = take;
  };
  r.addEventListener('start', () => { if (!take) begin(); });
  r.addEventListener('result', ev => {
    if (!take) begin();
    let t = ''; for (let i = 0; i < ev.results.length; i++) t += ' ' + ev.results[i][0].transcript;
    take.text = (base + ' ' + t).replace(/\s+/g, ' ').trim().slice(0, 20000); take.t1 = Date.now(); take.synced = false;
    store(); soon(take);
  });
  const end = () => { if (!take || !take.live) return; take.live = false; take.t1 = Date.now(); store(); syncTake(take); take = null; };
  r.addEventListener('end', end);
  r.addEventListener('error', () => setTimeout(end, 1500)); // 'end' normally follows; this is a backstop
  // code that stops a recogniser by dropping its handlers and calling abort() still ends the take
  for (const m of ['stop', 'abort']) { const f = r[m]; if (typeof f === 'function') r[m] = function () { setTimeout(end, 800); return f.apply(this, arguments); }; }
}
for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
  const Orig = window[name]; if (typeof Orig !== 'function' || Orig.__rescue) continue;
  // a plain function returning the real recogniser keeps instanceof, the prototype and Safari's native class working
  const Watched = function () { const r = new Orig(...arguments); try { hook(r); } catch {} return r; };
  Watched.prototype = Orig.prototype; Watched.__rescue = true;
  try { window[name] = Watched; } catch {}
}

// ---------- copy to Notes › Recordings ----------
const timers = new Map();
function soon(take) {
  // while talking: at most every 4s, and 1.5s after the last word
  const t = timers.get(take.id) || { first: Date.now() };
  clearTimeout(t.h); t.h = setTimeout(() => { timers.delete(take.id); syncTake(take); }, Date.now() - t.first > 4000 ? 0 : 1500);
  timers.set(take.id, t);
}
let busy = Promise.resolve(), noMeta = false, onSaved = null, uidCache = null;
async function uid() {
  if (!supabase) return null;
  if (uidCache) return uidCache;
  const { data } = await supabase.auth.getSession().catch(() => ({ data: null }));
  return (uidCache = data?.session?.user?.id || null);
}
supabase?.auth.onAuthStateChange((ev, s) => { uidCache = s?.user?.id || null; if (uidCache) setTimeout(flush, 500); });
function syncTake(take) { busy = busy.then(() => push(take)).catch(() => {}); return busy; }
async function push(take) {
  if (take.synced || words(take.text) < MIN_WORDS) return;
  const u = await uid(); if (!u) return;
  const text = take.text, title = `🎙 ${when(take.t0)} · ${take.src}`, body = text, now = new Date().toISOString();
  const meta = noMeta ? {} : { folder: FOLDER, tags: ['recording'] };
  let r;
  if (take.cloudId) {
    r = await supabase.from('memopad_notes').update({ title, body, updated_at: now }).eq('id', take.cloudId).eq('user_id', u).select('id');
    if (!r.error && !r.data?.length) { take.cloudId = null; return push(take); } // deleted in Notes: start a fresh one
  } else {
    r = await supabase.from('memopad_notes').insert({ user_id: u, title, body, ...meta }).select('id').single();
    if (r.error && !noMeta && /folder|tags|column/i.test(r.error.message || '')) { noMeta = true; return push(take); }
    if (!r.error) { take.cloudId = r.data.id; onSaved?.(); }
  }
  if (r.error) return;
  if (take.text === text) take.synced = true;
  store();
}
function flush() { for (const t of takes) if (!t.synced && !t.live) syncTake(t); }

// ---------- on open: rescue what didn't make it ----------
const cutoff = Date.now() - KEEP_DAYS * 864e5;
const crashed = takes.filter(t => t.live && words(t.text) >= MIN_WORDS);
takes = takes.filter(t => t.t1 > cutoff || !t.synced).slice(-MAX_TAKES);
takes.forEach(t => { t.live = false; });
store();
setTimeout(flush, 1500);
addEventListener('online', flush);
addEventListener('pagehide', store);

// main.js passes its toast, and a refresh for the Notes list
export function rescueInit({ toast, saved } = {}) {
  onSaved = saved || null;
  if (crashed.length && toast) toast(`Your last recording was kept. Find it in Notes › ${FOLDER}.`, false, 6000);
}
// the newest takes on this device (newest first), for showing or copying back
export const recentTakes = (n = 10) => takes.slice(-n).reverse();
