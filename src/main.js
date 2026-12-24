import { rescueInit } from './rescue.js'; // first: watches every microphone recogniser (crash-safe copy into Notes › Recordings)
import { lineRepeater, RATES } from './linerep.js';
import './style.css';
import {
  supabase, configured, BUCKET, TABLE, FREE_STORAGE, MAX_FILE,
  rowToTrack, trackToRow, cacheAll, cachePut, cacheDel, audioGet, audioPut, audioDel, audioKeys, cacheClear, onOtherWindowWrite,
} from './cloud.js';
import { transcriptChapters } from './chapters.js';
import { parseScript, alignToAsr, spreadOverVoice, scriptChapters } from './script.js';
import { displayStarts } from './sync.js';
import { peaksFromMp3, wordPeaks } from './peaks.js';
import { LOFI_DRAW } from './lofi.js';
import { pushDays, otherDays } from './listentime.js';
import { initBeatLayer } from './beatlayer.js';
import { initTips } from './tips.js';
import { openPadIntro, introDone, tutPaint, initPadIntroSettings, nudgePaint } from './padintro.js';
import { dayClock, clockLook } from './dayclock.js';
import { ptInit, ptPart, ptMount, ptPlan, stopPt, ringPart, ringMount, ptAsk, ptMiniOpen, ptMiniOn, ptMiniFold, ptFit, PP_PLAY, PP_PAUSE } from './ptchat.js';
// preview links ?look=3 / ?look=6 open straight on PT in the Pad panel
// ?embed=1&sec=sweep: MemoPad running as the Pad in the side window of another MemoPad page.
// It shows only the Pad, and keeps its own tab choice so it never changes the main page's.
const EMBED = new URLSearchParams(location.search).has('embed') && window.parent !== window;
if (EMBED) {
  document.documentElement.classList.add('embed');
  const sec = new URLSearchParams(location.search).get('sec') || 'sweep', own = ['mp.viz', 'mp.padsec', 'mp.side'];
  const g = Storage.prototype.getItem, st = Storage.prototype.setItem;
  Storage.prototype.getItem = function (k) { if (this === localStorage && own.includes(k)) return k === 'mp.viz' ? 'pad' : k === 'mp.side' ? 'ch' : (g.call(sessionStorage, 'mp.e.padsec') || sec); return g.call(this, k); };
  Storage.prototype.setItem = function (k, v) { if (this === localStorage && own.includes(k)) { if (k === 'mp.padsec') st.call(sessionStorage, 'mp.e.padsec', v); return; } return st.call(this, k, v); };
}
if (/[?&]look=[36]\b/.test(location.search)) { localStorage.setItem('mp.viz', 'pad'); localStorage.setItem('mp.padsec', 'pt'); }
import { popOutSweep } from './sweep.js';
import { speakBlob } from './tts.js';
import { noteFull, notePreview, notePaths, photoUrls } from './notetext.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
const THEMES = {
  pt: ['#25DD5F', '#FFB000', '#EB7100', '#E10195'],
  cool: ['#B3D5DD', '#5197A8', '#25DD5F', '#FFCD5E'],
  rainbow: ['#00E5FF', '#25DD5F', '#FFE600', '#FF8A00', '#E10195', '#9B5CFF'],
};
// chapters lead with amber; green is kept for playing / active states
const CHAP_COLS = ['#FFB000', '#E10195', '#5197A8', '#EB7100', '#FFCD5E', '#B3D5DD'];
const DEFAULT_CATS = ['Confidence', 'Tasks', 'Mornings', 'Mindset', 'Gratitude'];
const BPS = 20; // waveform bars per second
const MB = 1048576;
let theme = localStorage.getItem('vma.theme') || 'pt', model = localStorage.getItem('vma.model') || (matchMedia('(pointer:coarse)').matches ? 'Xenova/whisper-tiny.en' : 'Xenova/whisper-base.en');
const SIGN_SECS = 12 * 3600; let signedAt = 0; // audio links last 12 hours and are renewed before they run out
let tracks = [], cur = null; // {id,user_id,title,category,audio_path,duration,peaks,words,chapters,is_shared,added,blob?}
let mode = 'wave';
let user = null;
let catFilter = '';
let srcUrl = null;

// ---------- helpers ----------
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pad = n => String(n).padStart(2, '0');
// the big clock: minutes and seconds (hours too on long tracks)
const clockFmt = s => { s = Math.floor(Math.max(0, s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return h ? `${h}:${pad(m)}:${pad(x)}` : `${pad(m)}:${pad(x)}`; };
const short = s => { s = Math.max(0, s || 0); return `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`; };
function lerpCol(cols, f) { f = clamp(f, 0, 1) * (cols.length - 1); const i = Math.min(cols.length - 2, Math.floor(f)), k = f - i; const a = hex(cols[i]), b = hex(cols[i + 1]); return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * k)).join(',')})`; }
function hex(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function status(t, err) { const s = $('status'); s.textContent = t || ''; s.className = 'status' + (err ? ' err' : ''); }
let toastT;
function toast(t, warn, ms = 4200, action) {
  const el = $('toast'); el.textContent = t; el.className = 'toast show' + (warn ? ' warn' : '');
  [].concat(action || []).forEach(a => { const b = document.createElement('button'); b.className = 'tact'; b.textContent = a.label; b.onclick = () => { el.className = 'toast'; clearTimeout(toastT); a.run(); }; el.append(' ', b); });
  clearTimeout(toastT); toastT = setTimeout(() => el.className = 'toast', ms);
}
const mb = b => b >= 1024 * MB ? (b / 1024 / MB).toFixed(b < 10240 * MB ? 2 : 1) + ' GB' : (b / MB).toFixed(b < 10 * MB ? 1 : 0) + ' MB';
const isOwn = t => !!(t && user && t.user_id === user.id);
const norm = s => (s || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newAC = () => new (window.AudioContext || window.webkitAudioContext)();
// decode straight to a lower sample rate: far less memory for long recordings on phones
async function decodeAt(blob, sr) {
  const O = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!O) return decode(blob);
  try { return await new O(1, 1, sr).decodeAudioData(await blob.arrayBuffer()); } catch { return decode(blob); }
}
function fileDuration(f) {
  return new Promise(res => { const a = document.createElement('audio'), u = URL.createObjectURL(f); let done = false; const fin = v => { if (done) return; done = true; URL.revokeObjectURL(u); res(v); };
    a.preload = 'metadata'; a.onloadedmetadata = () => fin(isFinite(a.duration) ? a.duration : 0); a.onerror = () => fin(0); setTimeout(() => fin(0), 8000); a.src = u; });
}
async function decode(blob) { const ac = newAC(); try { return await ac.decodeAudioData(await blob.arrayBuffer()); } finally { ac.close && ac.close(); } }

// ---------- saving (Supabase is the source of truth, IndexedDB is the offline cache) ----------
function save(t = cur, now) {
  if (!t || !isOwn(t)) return Promise.resolve();
  cachePut(t);
  clearTimeout(t._save);
  const run = async () => {
    const { error } = await supabase.from(TABLE).update(trackToRow(t, false)).eq('id', t.id);
    if (error) { status('Could not save to MemoPad: ' + error.message, true); throw error; }
  };
  if (now) return run();
  t._save = setTimeout(() => run().catch(() => {}), 700);
  return Promise.resolve();
}

// ---------- sign in ----------
function showAuth(msg) {
  $('app').hidden = true; $('auth').hidden = false;
  if (msg) { $('authMsg').textContent = msg; $('authMsg').className = 'authmsg'; }
}
$('authForm').onsubmit = async e => {
  e.preventDefault();
  const m = $('authMsg'); m.className = 'authmsg ok'; m.textContent = 'Signing in…'; $('authGo').disabled = true;
  const { error } = await supabase.auth.signInWithPassword({ email: $('authEmail').value.trim(), password: $('authPass').value });
  $('authGo').disabled = false;
  if (error) { m.className = 'authmsg'; m.textContent = /invalid/i.test(error.message) ? 'That email and password did not match. Try again.' : error.message; }
  else m.textContent = '';
};
$('authGoogle').onclick = async () => {
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/', queryParams: { prompt: 'select_account' } } });
  if (error) { $('authMsg').className = 'authmsg'; $('authMsg').textContent = error.message; }
};
$('signOut').onclick = async () => {
  if (!confirm('Sign out of MemoPad on this device?')) return;
  audio.pause(); await supabase.auth.signOut(); await cacheClear(); location.reload();
};

// ---------- start ----------
async function start(u) {
  if (user && user.id === u.id) return;
  user = u; setTimeout(() => { try { padData = null; if (vizStyle === 'pad') padLoad(); sideTab(localStorage.getItem('mp.side')); } catch {} }, 0);
  $('auth').hidden = true; $('app').hidden = false;
  $('whoTxt').textContent = u.email || 'Signed in'; $('whoSide').textContent = u.email || '';
  // instant: show the offline cache, then refresh from Supabase
  const cached = (await cacheAll()).filter(t => t.user_id === u.id || t.is_shared);
  tracks = cached.map(t => ({ ...t, peaks: t.peaks ? Float32Array.from(t.peaks) : null })).sort((a, b) => b.added - a.added);
  loadPlaylists(); loadFavs(); loadChFavs(); loadStats(); loadPP(); offline = new Set(await audioKeys());
  renderCats(); renderLib(); if (!openDeep()) { if (tracks[0]) select(tracks[0]); else showEmpty(); }
  requestAnimationFrame(loop);
  await refresh();
  syncListens(); syncTime(true);
  importSharedPlaylist();
  if (sessionStorage.getItem('mp.deep') && !openDeep()) { sessionStorage.removeItem('mp.deep'); toast('That memo is not shared with you, or it was removed.', true); }
  refreshStorage();
  initTips();
  try { initPadIntroSettings(padIntro); } catch {}
}
// light list first; the big parts (transcript, waveform, script) only for memos that changed since this device saw them
const LIGHT = 'id,user_id,title,category,audio_path,duration_s,chapters,is_shared,is_public,created_at,updated_at';
async function refresh() {
  const { data, error } = await supabase.from(TABLE).select(LIGHT).order('created_at', { ascending: false });
  if (error) { if (!tracks.length) status('Offline. Showing what is saved on this device.'); return; }
  const prev = new Map(tracks.map(t => [t.id, t]));
  const need = data.filter(r => { const p = prev.get(r.id); return !p || p.updated_at !== r.updated_at; }).map(r => r.id);
  const heavy = new Map();
  if (need.length) {
    const h = await supabase.from(TABLE).select('id,words,peaks,description').in('id', need);
    if (h.error) { if (!tracks.length) status('Could not load your memos. Check your connection.', true); return; }
    h.data.forEach(r => heavy.set(r.id, r));
  }
  const changed = new Set(need);
  const fresh = data.map(r => {
    const p = prev.get(r.id);
    if (!changed.has(r.id)) { const t = rowToTrack({ ...r, words: p.words, peaks: null, description: p.description }); t.peaks = p.peaks; t.blob = p.blob; return t; }
    const t = rowToTrack({ ...r, ...heavy.get(r.id) }); if (p) { t.blob = p.blob; if (!t.peaks && p.peaks) t.peaks = p.peaks; } return t;
  });
  // keep the selected object if it still exists, so playback isn't interrupted
  const curId = cur && cur.id;
  if (cur) { const f = fresh.find(t => t.id === curId); if (f && f.updated_at === cur.updated_at) fresh[fresh.indexOf(f)] = cur; else if (f) { Object.assign(cur, f); fresh[fresh.indexOf(f)] = cur; } }
  const gone = tracks.filter(t => !fresh.some(f => f.id === t.id));
  gone.forEach(t => cacheDel(t.id));
  tracks = fresh; tracks.forEach(t => { if (changed.has(t.id)) cachePut(t); });
  renderCats(); renderLib();
  if (!curId || !tracks.some(t => t.id === curId)) { cur = null; tracks[0] ? select(tracks[0]) : showEmpty(); }
  else if (changed.has(curId)) { renderChapters(); renderTranscript(); drawOverview(); updateMain(); }
}

// ---------- storage meter ----------
let storageUsed = 0;
let orphans = [];
$('orphBtn').onclick = async () => {
  // check again against the database before removing anything
  const { data, error } = await supabase.from(TABLE).select('audio_path').eq('user_id', user.id);
  if (error) { toast('Could not check your memos: ' + error.message, true); return; }
  const used = new Set(data.map(r => r.audio_path));
  const del = orphans.map(f => `${user.id}/${f.name}`).filter(p => !used.has(p));
  if (!del.length) { refreshStorage(); return; }
  const r = await supabase.storage.from(BUCKET).remove(del);
  if (r.error) { toast('Could not remove them: ' + r.error.message, true); return; }
  toast(`Removed ${del.length} leftover file${del.length === 1 ? '' : 's'}.`); refreshStorage();
};
async function refreshStorage() {
  let used = null; // add up my own audio files
  const l = await supabase.storage.from(BUCKET).list(user.id, { limit: 1000 });
  if (!l.error && Array.isArray(l.data)) used = l.data.reduce((a, f) => a + (f.metadata?.size || 0), 0);
  if (used == null) { $('storeTxt').textContent = 'Storage use is not available offline.'; return; }
  storageUsed = used;
  // files with no memo (left behind by an upload that stopped half way), older than an hour
  const hour = Date.now() - 3600e3, paths = new Set(tracks.map(t => t.audio_path)), pend = new Set([...pendingDel.keys()]);
  orphans = (l.data || []).filter(f => f.id && !paths.has(`${user.id}/${f.name}`) && !pend.has(f.name.replace(/\.\w+$/, '')) && Date.parse(f.created_at || 0) < hour);
  const ob = $('orphBtn'); ob.hidden = !orphans.length;
  if (orphans.length) ob.textContent = `Remove ${orphans.length} leftover file${orphans.length === 1 ? '' : 's'} (${mb(orphans.reduce((a, f) => a + (f.metadata?.size || 0), 0))})`;
  const pct = used / FREE_STORAGE * 100, warn = pct >= 70;
  $('storeBar').style.width = Math.min(100, pct).toFixed(1) + '%'; $('storeBar').classList.toggle('warn', warn);
  $('storeTxt').textContent = `${mb(used)} of 100 GB used (${pct < 1 ? pct.toFixed(1) : Math.round(pct)}%)${warn ? ' · nearly full' : ''}`;
  $('storeTxt').classList.toggle('warn', warn);
  if (warn && !sessionStorage.getItem('mp.warned')) { sessionStorage.setItem('mp.warned', '1'); toast(`MemoPad storage is ${Math.round(pct)}% full (${mb(used)} of 100 GB). Delete old memos or compress more to make room.`, true, 7000); }
}

// ---------- adding audio ----------
$('drop').onclick = e => { if (e.target.id !== 'chooseBtn') $('file').click(); };
$('chooseBtn').onclick = $('browse').onclick = () => $('file').click();
$('libSearchBtn').onclick = () => { const w = $('libSearch'); w.hidden = !w.hidden; if (!w.hidden) $('libq').focus(); else if ($('libq').value) { $('libq').value = ''; renderLib(); } };
// a document of affirmations (Word, PDF, text) goes to Create, where it becomes a voice track
const isDoc = f => /\.(docx|pdf|rtf|txt|md|markdown|html?|pages|doc|odt)$/i.test(f.name) || /^(text\/|application\/(pdf|rtf|vnd\.openxml))/.test(f.type);
$('file').onchange = async e => {
  const all = [...e.target.files], docs = all.filter(isDoc), media = all.filter(f => !isDoc(f)); e.target.value = '';
  if (media.length) queueFiles(media);
  if (docs.length) {
    try { const { readDoc } = await import('./doctext.js'); sessionStorage.setItem('mp.doc', JSON.stringify({ name: docs[0].name, text: await readDoc(docs[0]) })); location.href = '/reader.html?doc'; }
    catch (err) { toast('Could not read ' + docs[0].name + ': ' + (err.message || err) + '.', true); }
  }
};
let dragN = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragN++; document.body.classList.add('dragging'); $('drop').classList.add('over'); });
addEventListener('dragleave', e => { e.preventDefault(); if (--dragN <= 0) { dragN = 0; document.body.classList.remove('dragging'); $('drop').classList.remove('over'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault(); dragN = 0; document.body.classList.remove('dragging'); $('drop').classList.remove('over');
  if (!user) return;
  const files = [...e.dataTransfer.files];
  files.filter(f => /\.(srt|vtt)$/i.test(f.name)).forEach(f => f.text().then(importSRT));
  queueFiles(files.filter(f => /^(audio|video)\//.test(f.type) || /\.(mp3|wav|m4a|aac|ogg|flac|mp4|mov|webm)$/i.test(f.name)));
});
let queue = Promise.resolve();
// intoPl: a playlist id; each file that uploads is added to the end of it, in the order picked
function queueFiles(files, intoPl) {
  let added = 0;
  files.forEach((f, k) => {
    queue = queue.then(() => { if (intoPl) status(`Adding ${k + 1} of ${files.length} to your playlist…`); return addFile(f); }).then(t => {
      if (t && intoPl) { const p = playlists.find(x => x.id === intoPl); if (p) { p.items.push({ m: t.id, label: t.title }); added++; savePlaylists(); } }
      if (intoPl && k === files.length - 1) { const p = playlists.find(x => x.id === intoPl); toast(`${added} of ${files.length} added to "${p ? p.name : 'your playlist'}" ✓`, added < files.length, 6000); }
    }).catch(() => {});
  });
  closeLib();
}

// Every upload is compressed on this device first (Standard preset), then stored in Supabase.
async function addFile(f, preCompressed) {
  if (!navigator.onLine) { toast('You are offline. Connect to the internet to add audio.', true); return; }
  const before = f.size, base = f.name.replace(/\.[^.]+$/, '');
  uploading(true);
  try {
    status(`Reading ${f.name}…`); prog(3);
    const d0 = preCompressed ? 0 : await fileDuration(f), p = settingsFor('standard', d0, 49);
    if (lowPower && d0 > 1800) p.sr = Math.min(p.sr, 22050); // long recordings on a phone: keep memory low
    let ab;
    try { ab = preCompressed ? await decodeAt(f, 8000) : await decodeAt(f, p.sr); }
    catch (err) { throw new Error(before > 60 * MB ? `${f.name} is too long for this device to read in one go. Try adding it on a computer, or split it into parts under about 60 minutes` : `could not read the audio in ${f.name}`); }
    let out = f;
    if (!preCompressed) {
      status(`Compressing ${mb(before)}…`);
      if (!d0) Object.assign(p, settingsFor('standard', ab.duration, 49), lowPower && ab.duration > 1800 ? { sr: Math.min(p.sr, 22050) } : {});
      const blob = await compress(ab, p, { trim: $('cvTrim').checked, norm: $('cvNorm').checked, fmt: 'mp3' }, x => { prog(5 + 70 * x); status(`Compressing ${mb(before)}… ${Math.round(x * 100)}%`); });
      out = new File([blob], base + '.mp3', { type: 'audio/mpeg' });
      if (out.size >= before && /mpeg|mp3/.test(f.type + f.name)) { out = f; }
      else { ab = null; ab = await decodeAt(out, 8000); } // only needed for the waveform and length
    }
    if (out.size > MAX_FILE) throw new Error(`it is still ${mb(out.size)} after compressing. The free plan allows up to 50 MB per file. Try the Voice memo preset or "Fit under a size" in Convert or compress`);
    if (storageUsed && storageUsed + out.size > FREE_STORAGE) throw new Error('MemoPad storage is full (100 GB). Delete some memos first');
    const t = {
      id: crypto.randomUUID(), user_id: user.id, title: base.replace(/[_]+/g, ' ').trim() || 'Untitled', category: catFilter && catFilter[0] !== '\u0001' ? catFilter : null, description: null,
      duration: ab.duration, peaks: computePeaks(ab), words: [], chapters: [], is_shared: false, added: Date.now(), blob: out,
    };
    t.chapters = silenceChapters(t.peaks, ab.duration);
    const ext = out.type === 'audio/wav' ? 'wav' : 'mp3';
    t.audio_path = `${user.id}/${t.id}.${ext}`;
    status(`Uploading ${mb(out.size)}…`); prog(80);
    const up = await supabase.storage.from(BUCKET).upload(t.audio_path, out, { contentType: out.type || 'audio/mpeg', upsert: false });
    if (up.error) throw new Error('upload failed: ' + up.error.message);
    const ins = await supabase.from(TABLE).insert({ id: t.id, user_id: user.id, audio_path: t.audio_path, ...trackToRow(t, true) }).select().single();
    if (ins.error) { await supabase.storage.from(BUCKET).remove([t.audio_path]); throw new Error('could not save: ' + ins.error.message); }
    t.updated_at = ins.data.updated_at; t.added = Date.parse(ins.data.created_at) || t.added;
    tracks.unshift(t); cachePut(t); audioPut(t.id, out);
    renderCats(); renderLib(); cur = null; await select(t);
    prog(null); status('');
    const saved = Math.max(0, Math.round((1 - out.size / before) * 100));
    toast(out === f ? `Added "${t.title}" (${mb(out.size)}).` : `Compressed ${mb(before)} → ${mb(out.size)}${saved ? ` (${saved}% smaller)` : ''}. Saved to MemoPad ✓`);
    storageUsed += out.size; refreshStorage();
    return t;
  } catch (err) {
    prog(null); status('');
    toast(`Could not add ${f.name}: ${err.message || err}.`, true, 8000);
  } finally { uploading(false); }
}
let upBusy = false;
function uploading(on) { upBusy = on; updateMain(); }

function computePeaks(ab) {
  const ch = ab.getChannelData(0), ch2 = ab.numberOfChannels > 1 ? ab.getChannelData(1) : null, n = Math.max(1, Math.ceil(ab.duration * BPS)), step = Math.max(1, Math.floor(ch.length / n)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = i * step; j < (i + 1) * step && j < ch.length; j += 4) { const v = ch2 ? (ch[j] + ch2[j]) / 2 : ch[j]; s += v * v; c++; } out[i] = Math.sqrt(s / (c || 1)); }
  let mx = 0; for (const v of out) mx = Math.max(mx, v); for (let i = 0; i < n; i++) out[i] = Math.pow(out[i] / (mx || 1), 0.7);
  return out;
}
// chapters from pauses, before any transcript exists
function silenceChapters(p, dur) {
  const chs = [{ t: 0, title: 'Start' }], thr = 0.08; let run = 0;
  for (let i = 0; i < p.length; i++) { if (p[i] < thr) run++; else { if (run >= BPS * 1.4) { const t = i / BPS - 0.15; if (t - chs[chs.length - 1].t >= 15 && dur - t > 5) chs.push({ t, title: 'Part ' + (chs.length + 1) }); } run = 0; } }
  if (chs.length === 1 && dur > 90) { for (let t = 60; t < dur - 10; t += 60) chs.push({ t, title: 'Part ' + (chs.length + 1) }); }
  return chs;
}

// ---------- library ----------
function allCats() {
  const custom = JSON.parse(localStorage.getItem('mp.cats') || '[]');
  const used = tracks.map(t => t.category).filter(Boolean);
  return [...new Set([...DEFAULT_CATS, ...custom, ...used])];
}
function renderCats() {
  const C = $('cats'); C.innerHTML = '';
  const fb = document.createElement('button'); fb.className = 'favcat'; fb.textContent = '★ Favourites'; fb.onclick = () => openFavs(); C.appendChild(fb);
  ['', NEWEST, LOVED, PLS, ...allCats()].forEach(c => {
    const b = document.createElement('button'); b.textContent = c === NEWEST ? '🆕 Recently added' : c === LOVED ? '♥ Loved' : c === PLS ? '▶ Playlists' : c || 'All'; b.className = (c === catFilter ? 'on' : '') + (c === LOVED ? ' lovedcat' : c === PLS ? ' plcat' : '');
    b.onclick = () => { catFilter = c; renderCats(); renderLib(); }; C.appendChild(b);
  });
}
$('libq').addEventListener('input', () => renderLib());
function textOf(t) { if (t._text == null) t._text = norm(t.words.map(w => w.text).join(' ')); return t._text; }
// ---------- Voice Memos style: tap a memo to open a small player right in the list ----------
let libFold = false, foldT = 0;
// once a memo is playing, its box folds down to a slim row with a progress line (tap the row to open it again)
audio.addEventListener('play', () => { clearTimeout(foldT); foldT = setTimeout(() => { if (!audio.paused && !libFold && document.querySelector('#lib .vexp:not(.vpk)')) { libFold = true; renderLib(); } }, 1500); });
const IC = {
  heart: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 7.9 3.6 4.5 7 4.5c2.1 0 3.6 1.2 5 3 1.4-1.8 2.9-3 5-3 3.4 0 5.6 3.4 4.3 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/></svg>',
  heartOn: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 7.9 3.6 4.5 7 4.5c2.1 0 3.6 1.2 5 3 1.4-1.8 2.9-3 5-3 3.4 0 5.6 3.4 4.3 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/></svg>',
  wave: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="3" y="10" width="2" height="4" rx="1"/><rect x="7" y="7" width="2" height="10" rx="1"/><rect x="11" y="4" width="2" height="16" rx="1"/><rect x="15" y="8" width="2" height="8" rx="1"/><rect x="19" y="10.5" width="2" height="3" rx="1"/></svg>',
  back: '<svg viewBox="0 0 52 52" width="30" height="30" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M26 9a17 17 0 1 1-15.6 10.2"/><path d="M26 3v12l-8-6z" fill="currentColor" stroke="none"/><text x="26" y="33" font-size="15" font-weight="800" text-anchor="middle" fill="currentColor" stroke="none" font-family="Poppins">15</text></svg>',
  fwd: '<svg viewBox="0 0 52 52" width="30" height="30" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M26 9a17 17 0 1 0 15.6 10.2"/><path d="M26 3v12l8-6z" fill="currentColor" stroke="none"/><text x="26" y="33" font-size="15" font-weight="800" text-anchor="middle" fill="currentColor" stroke="none" font-family="Poppins">15</text></svg>',
  play: '<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><rect x="5.5" y="4" width="4.5" height="16" rx="1.2"/><rect x="14" y="4" width="4.5" height="16" rx="1.2"/></svg>',
  bin: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
};
// the ⋯ menu on an open memo, like Voice Memos
function libMoreBtn(t, row) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'vmore'; b.title = 'More options'; b.setAttribute('aria-label', 'More options');
  b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  b.onclick = e => { e.stopPropagation(); const open = row.querySelector('.vmenu'); if (open) { open.remove(); return; } row.appendChild(libMenu(t, row)); };
  return b;
}
function libMenu(t, row) {
  const m = document.createElement('div'); m.className = 'vmenu'; const own = isOwn(t), hasTx = t.words.length > 0;
  const items = [
    own && ['Rename', '✎', () => renameInList(t, row)],
    own && !hasTx && ['Transcribe', '✍', () => { t._txFailed = false; enqueueTranscribe(t, false); }],
    hasTx && ['Favourite this line', '☆', () => $('mainBtn').click()],
    hasTx && ['Copy transcript', '⧉', () => copyText(t.words.map(w => w.text).join(' ').replace(/\s+([,.!?;:])/g, '$1'))],
    ['Edit in the full player', '〰', () => closeLib()],
    ['Share', '↗', () => $('shareBtn').click()],
    ['Add to a playlist', '+', () => openAddPl({ m: t.id, label: t.title })],
    ['Open from a trigger', '⚡', () => openTrigPick(t)],
    own && ['Delete', '🗑', () => deleteTrack(t), 'del'],
  ].filter(Boolean);
  items.forEach(([label, ic, run, cls]) => { const x = document.createElement('button'); x.type = 'button'; if (cls) x.className = cls; x.innerHTML = `<span>${label}</span><i>${ic}</i>`; x.onclick = e => { e.stopPropagation(); m.remove(); run(); }; m.appendChild(x); });
  m.addEventListener('click', e => e.stopPropagation());
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!m.contains(e.target) && !e.target.closest('.vmore')) { m.remove(); document.removeEventListener('pointerdown', off, true); } }, true));
  return m;
}
function renameInList(t, row) {
  const nm = row.querySelector('.nm'); if (!nm) return; libEditing = true; nm.contentEditable = 'true'; nm.classList.add('editing'); nm.focus();
  const r = document.createRange(); r.selectNodeContents(nm); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  const stop = e => e.stopPropagation(); nm.addEventListener('click', stop);
  nm.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); nm.blur(); } if (e.key === 'Escape') { nm.textContent = t.title; nm.blur(); } });
  nm.addEventListener('blur', () => { nm.contentEditable = 'false'; nm.removeEventListener('click', stop); const v = nm.textContent.trim(); libEditing = false; if (v && v !== t.title) { t.title = v; if (t === cur) $('ttl').textContent = v; save(t); toast('Renamed ✓', false, 1500); } renderLib(); }, { once: true });
}
function libRowPlayer(t) {
  const x = document.createElement('div'); x.className = 'vexp';
  x.innerHTML = `<div class="vbar"><i></i><b></b></div><div class="vtimes"><span class="vnow">0:00</span><span class="vrem">-${short(t.duration)}</span></div>
    <div class="vctl"><button type="button" class="vb vwave" title="Open the full player" aria-label="Open the full player">${IC.wave}</button><span class="vmid"><button type="button" class="vb" data-a="back" aria-label="Back 15 seconds">${IC.back}</button><button type="button" class="vb vplay" data-a="play" aria-label="Play">${audio.paused ? IC.play : IC.pause}</button><button type="button" class="vb" data-a="fwd" aria-label="Forward 15 seconds">${IC.fwd}</button></span>${isOwn(t) ? `<button type="button" class="vb vbin" title="Delete" aria-label="Delete ${esc(t.title)}">${IC.bin}</button>` : '<span class="vb"></span>'}</div>`;
  x.addEventListener('click', e => e.stopPropagation());
  x.querySelector('.vwave').onclick = () => closeLib();
  x.querySelector('[data-a=back]').onclick = () => jump(-15);
  x.querySelector('[data-a=fwd]').onclick = () => jump(15);
  x.querySelector('.vplay').onclick = () => togglePlay();
  x.querySelector('.vbin')?.addEventListener('click', () => deleteTrack(t));
  const bar = x.querySelector('.vbar'); let dragging = false;
  const seek = e => { const r = bar.getBoundingClientRect(); audio.currentTime = clamp((e.clientX - r.left) / r.width, 0, 1) * dur(); updateLibRow(); };
  bar.addEventListener('pointerdown', e => { dragging = true; bar.setPointerCapture(e.pointerId); seek(e); });
  bar.addEventListener('pointermove', e => dragging && seek(e));
  bar.addEventListener('pointerup', () => dragging = false);
  return x;
}
function updateLibRow() {
  const th = document.querySelector('#lib .vthin i'); if (th && cur) th.style.width = clamp((audio.currentTime || 0) / (dur() || 1), 0, 1) * 100 + '%';
  const x = document.querySelector('#lib .vexp:not(.vpk)'); if (!x || !cur) return;
  const t = audio.currentTime || 0, D = dur() || 1, pc = clamp(t / D, 0, 1) * 100 + '%';
  x.querySelector('.vbar i').style.width = pc; x.querySelector('.vbar b').style.left = pc;
  x.querySelector('.vnow').textContent = short(t); x.querySelector('.vrem').textContent = '-' + short(Math.max(0, D - t));
}

// the memo you played most recently sits at the top of the list
const recentKey = () => 'mp.recent.' + (user ? user.id : 'x');
let _recent = null, recentSnap = null; // the list order only changes when you pick another memo, so the one playing stays put
function recentMap() { if (!_recent) { try { _recent = JSON.parse(localStorage.getItem(recentKey())) || {}; } catch { _recent = {}; } } return _recent; }
function markRecent(t) { if (!t) return; const R = recentMap(); R[t.id] = Date.now(); try { localStorage.setItem(recentKey(), JSON.stringify(R)); } catch {} }
let libEditing = false, peek = null, peekT = 0;
const canHover = matchMedia('(hover: hover) and (pointer: fine)').matches; // peek: a memo opened in the list while another keeps playing
// the drop-down for a memo you tapped while another is playing: the music only changes when you press Play
// get the audio ready while the memo is dropped down, so pressing Play starts it straight away (Safari and iPhone only allow sound right inside the tap)
function prepAudio(t) {
  if (t._readyUrl || t._prepping || t === cur) return;
  t._prepping = (async () => {
    try {
      const blob = t.blob || await audioGet(t.id);
      if (blob) { t.blob = blob; t._readyUrl = URL.createObjectURL(blob); return; }
      const { data } = await supabase.storage.from(BUCKET).createSignedUrl(t.audio_path, SIGN_SECS);
      if (data) { t._readyUrl = data.signedUrl; t._readyAt = Date.now(); }
    } catch { /* falls back to the normal load */ } finally { t._prepping = null; }
  })();
}
// a dropped-down memo that isn't playing yet: the same player as usual; the current memo keeps playing until you press Play
function peekBox(t) {
  const x = document.createElement('div'); x.className = 'vexp vpk';
  const D = t.duration || 0, saved = +localStorage.getItem('mp.pos.' + t.id) || 0;
  let st = saved >= 5 && saved < D - 10 ? saved : 0;
  x.innerHTML = `<div class="vbar"><i></i><b></b></div><div class="vtimes"><span class="vnow"></span><span class="vrem"></span></div>
    <div class="vctl"><button type="button" class="vb vwave" title="Open in the full player" aria-label="Open in the full player">${IC.wave}</button><span class="vmid"><button type="button" class="vb" data-a="back" aria-label="Back 15 seconds">${IC.back}</button><button type="button" class="vb vplay" data-a="play" aria-label="Play ${esc(t.title)}">${IC.play}</button><button type="button" class="vb" data-a="fwd" aria-label="Forward 15 seconds">${IC.fwd}</button></span>${isOwn(t) ? `<button type="button" class="vb vbin" title="Delete" aria-label="Delete ${esc(t.title)}">${IC.bin}</button>` : '<span class="vb"></span>'}</div>`;
  const show = () => { const pc = (D ? clamp(st / D, 0, 1) * 100 : 0) + '%'; x.querySelector('.vbar i').style.width = pc; x.querySelector('.vbar b').style.left = pc; x.querySelector('.vnow').textContent = short(st); x.querySelector('.vrem').textContent = '-' + short(Math.max(0, D - st)); };
  show(); prepAudio(t);
  x.addEventListener('click', e => e.stopPropagation());
  const go = open => {
    clearTimeout(peekT); peek = null; stopPlaylist(); libFold = false; skipResume = true;
    if (t._readyUrl && Date.now() - (t._readyAt || Date.now()) > (SIGN_SECS - 600) * 1000) t._readyUrl = null; // links run out after a while
    const ready = !!t._readyUrl;
    const p = select(t); // with the audio ready, this swaps the track right now, inside your tap
    if (ready) playFrom(st); else p.then(() => { if (cur === t) playFrom(st); });
    if (open) closeLib();
    renderLib();
  };
  x.querySelector('.vplay').onclick = () => go(false);
  x.querySelector('.vwave').onclick = () => go(true);
  x.querySelector('[data-a=back]').onclick = () => { st = Math.max(0, st - 15); show(); };
  x.querySelector('[data-a=fwd]').onclick = () => { st = Math.min(Math.max(0, D - 1), st + 15); show(); };
  x.querySelector('.vbin')?.addEventListener('click', () => { peek = null; deleteTrack(t); });
  const bar = x.querySelector('.vbar'); let dragging = false;
  const seek = e => { const r = bar.getBoundingClientRect(); st = clamp((e.clientX - r.left) / r.width, 0, 1) * D; show(); };
  bar.addEventListener('pointerdown', e => { dragging = true; bar.setPointerCapture(e.pointerId); seek(e); });
  bar.addEventListener('pointermove', e => dragging && seek(e));
  bar.addEventListener('pointerup', () => dragging = false);
  return x;
}
function renderLib() {
  if (libEditing || document.querySelector('#lib .vmenu')) return;
  const L = $('lib'); L.innerHTML = '';
  const q = norm($('libq').value.trim());
  const ok = t => catFilter !== PLS && (!catFilter || catFilter === NEWEST || (catFilter === LOVED ? isLoved(t) : t.category === catFilter)) && (!q || norm(t.title).includes(q) || textOf(t).includes(q));
  const R = recentSnap || (recentSnap = { ...recentMap() }), byRecent = catFilter === NEWEST ? (a, b) => (b.added || 0) - (a.added || 0) : (a, b) => (R[b.id] || 0) - (R[a.id] || 0); // Recently added: newest first
  const mine = tracks.filter(t => isOwn(t) && ok(t)).sort(byRecent), shared = tracks.filter(t => !isOwn(t) && ok(t)).sort(byRecent);
  const when = ms => { const d = new Date(ms), now = new Date(), day = 864e5, d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (ms >= d0) return `${pad(d.getHours())}:${pad(d.getMinutes())}`; if (ms >= d0 - day) return 'Yesterday';
    if (ms >= d0 - 6 * day) return d.toLocaleDateString(undefined, { weekday: 'long' }); return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
  const txIcon = '<svg class="txi" viewBox="0 0 28 28" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M5 6h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 4v-4H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><path d="M10 11.5h2.5v2.5c0 1.4-.8 2.3-2 2.6M15.5 11.5H18v2.5c0 1.4-.8 2.3-2 2.6" stroke-width="1.8"/></svg>';
  const section = (title, list) => {
    if (!list.length) return; if (title) { const h = document.createElement('h4'); h.textContent = title; L.appendChild(h); }
    list.forEach(t => {
      const d = document.createElement('div'); d._t = t; d.className = 'item vm' + (t === cur ? ' on' : '') + (t === cur && !audio.paused ? ' playing' : '');
      const tags = [t.category ? `<span class="cat">${esc(t.category)}</span>` : '', isOwn(t) && t.is_public ? '<span class="sh">public</span>' : '', offline.has(t.id) ? '<span class="sh">offline</span>' : '', txing === t ? '<span class="sh">transcribing…</span>' : txQueue.includes(t) ? '<span class="sh">waiting</span>' : ''].join('');
      d.innerHTML = `<div class="vmain"><div class="nm">${esc(t.title)}</div><div class="mt"><span>${when(t.added)}</span>${playsOf(t) ? `<span class="plays" title="Times played">▶ ${playsOf(t)}</span>` : ''}${t.words.length ? txIcon : ''}${tags}</div></div><button type="button" class="vlove${isLoved(t) ? ' on' : ''}" aria-label="${isLoved(t) ? 'Remove from Loved' : 'Love this memo'}" title="${isLoved(t) ? 'Remove from Loved' : 'Love this memo'}">${isLoved(t) ? IC.heartOn : IC.heart}</button><div class="vdur">${short(t.duration)}</div>`;
      d.querySelector('.vlove').onclick = e => { e.stopPropagation(); toggleLove(t); };
      // with a mouse: hover over another memo to drop it down (nothing stops playing)
      if (canHover) {
        d.addEventListener('mouseenter', () => { clearTimeout(peekT); if (t !== cur && peek !== t) { peek = t; libFold = true; renderLib(); } });
        d.addEventListener('mouseleave', () => { clearTimeout(peekT); peekT = setTimeout(() => { if (peek === t) { peek = null; renderLib(); } }, 350); });
      }
      d.onclick = e => {
        if (canHover && t !== cur && peek === t && !audio.paused) return; // already dropped down by hovering
        // like iPhone Voice Memos: tap opens the memo (press play yourself); tap the open one to fold it
        if (t === cur) { libFold = !libFold; peek = null; renderLib(); return; }
        // something is playing: don't stop it, just drop down this memo with a Play button
        if (!audio.paused) { peek = peek === t ? null : t; if (peek) libFold = true; renderLib(); return; }
        peek = null; stopPlaylist(); libFold = false; select(t); renderLib();
      };
      const acts = document.createElement('div'); acts.className = 'vacts';
      { const a = document.createElement('button'); a.className = 'idel iadd'; a.title = 'Add to a playlist'; a.setAttribute('aria-label', 'Add ' + t.title + ' to a playlist'); a.textContent = '+'; a.onclick = e => { e.stopPropagation(); openAddPl({ m: t.id, label: t.title }); }; acts.appendChild(a); }
      if (isOwn(t)) { const x = document.createElement('button'); x.className = 'idel'; x.title = 'Delete'; x.setAttribute('aria-label', 'Delete ' + t.title); x.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>'; x.onclick = e => { e.stopPropagation(); deleteTrack(t); }; acts.appendChild(x); }
      d.appendChild(acts);
      if (t === cur && !libFold) { d.appendChild(libMoreBtn(t, d)); d.appendChild(libRowPlayer(t)); }
      else if (t === cur) { const th = document.createElement('div'); th.className = 'vthin'; th.innerHTML = '<i></i>'; d.appendChild(th); }
      if (t === peek && t !== cur) d.appendChild(peekBox(t));
      L.appendChild(d);
    });
  };
  section('', mine);
  section('Shared with you', shared);
  if (catFilter !== PLS) renderFavs(L, q);
  renderPlaylists(L, q);
  if (catFilter === PLS && !playlists.length) { L.insertAdjacentHTML('beforeend', '<div class="none">No playlists yet. Tap <b>＋ New playlist</b> above, name it, then upload several files straight into it.</div>'); return; }
  if (!mine.length && !shared.length && !L.querySelector('.pl, .fav')) L.innerHTML = `<div class="none">${catFilter === LOVED && !q ? 'No loved memos yet. Tap the ♡ next to a memo to add it here.' : tracks.length ? 'Nothing matches.' : 'No memos yet. Add your first one above.'}</div>`;
}
function showEmpty() { cur = null; $('emptycard').style.display = 'flex'; setSrc(null); $('clist').innerHTML = ''; drawOverview(); }
function setSrc(u) { if (srcUrl && srcUrl.startsWith('blob:')) URL.revokeObjectURL(srcUrl); srcUrl = u; if (u) audio.src = u; else audio.removeAttribute('src'); }

async function select(t) {
  if (cur === t) return; savePos(true); recentSnap = { ...recentMap() }; cur = t; playCounted = null; playSecs = 0; audio.pause(); setSrc(null); stopRep();
  const own = isOwn(t);
  document.body.classList.toggle('readonly', !own);
  $('ttl').contentEditable = own ? 'true' : 'false';
  $('emptycard').style.display = 'none'; $('ttl').textContent = t.title;
  const d = new Date(t.added); $('sub').textContent = `${d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}   ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  // the screen updates must never stop the audio from loading
  try {
    renderMeta();
    search.q = ''; $('q').value = ''; $('sbar').classList.remove('has'); $('sbar').classList.add('mini'); $('qc').textContent = '';
    status(t._txMsg || ''); prog(null); renderLib(); renderChapters(); renderTranscript(); drawOverview(); updateMain();
  } catch (err) { reportErr(err); }
  try { await loadAudio(t); } catch (err) { console.error(err); if (cur === t) status('Could not load this audio (' + (err && err.message || err) + '). Close MemoPad and open it again.', true); }
  if (!t.peaks) setTimeout(() => { if (cur === t) fillPeaks(t); }, 1500); // let the audio start first
  // transcripts only start when you choose ⋯ → Transcribe (running them by themselves slowed everything down)
}
// cached copy first (works offline), otherwise a signed URL from the private bucket
async function loadAudio(t) {
  if (t._readyUrl) { const u = t._readyUrl; t._readyUrl = null; signedAt = t._readyAt || Date.now(); setSrc(u); audio.playbackRate = rateFor(t); resumeAt(t); return; }
  const blob = t.blob || await audioGet(t.id);
  if (cur !== t) return;
  if (blob) { t.blob = blob; setSrc(URL.createObjectURL(blob)); audio.playbackRate = rateFor(t); resumeAt(t); return; }
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(t.audio_path, SIGN_SECS);
  if (cur !== t) return;
  if (error) { status('Could not load this audio. Check your connection.', true); return; }
  signedAt = Date.now(); setSrc(data.signedUrl); audio.playbackRate = rateFor(t); resumeAt(t);
  // the audio streams; the whole file is only downloaded when you choose Save for offline (saves data and keeps it quick)
}
// resume where you left off: each memo remembers its spot
let skipResume = false;
function resumeAt(t) {
  if (skipResume) { skipResume = false; return; }
  if (pl) return;
  const p = +localStorage.getItem('mp.pos.' + t.id) || 0; if (p < 5 || p > (t.duration || 1e9) - 10) return;
  const go = () => { if (cur === t && pendingSeek == null && audio.currentTime < 1) { audio.currentTime = p; toast('Carrying on from ' + short(p) + '.', false, 2500); } };
  audio.readyState >= 1 ? go() : audio.addEventListener('loadedmetadata', go, { once: true });
}
let posSaved = 0;
function savePos(force) {
  if (!cur || !audio.src || !audio.duration) return; const now = performance.now(); if (!force && now - posSaved < 4000) return; posSaved = now;
  const t = audio.currentTime; if (t > audio.duration - 10) localStorage.removeItem('mp.pos.' + cur.id); else localStorage.setItem('mp.pos.' + cur.id, t.toFixed(1));
}
audio.addEventListener('timeupdate', () => savePos(false));
audio.addEventListener('pause', () => savePos(true));
audio.addEventListener('ended', () => {
  if (cur) localStorage.removeItem('mp.pos.' + cur.id);
  if (pl) { nextInPlaylist(); return; }
  if (sleep.chapter) return; // the sleep timer said stop here
  // carry on with the next memo down your list
  const order = [...document.querySelectorAll('#lib .item.vm')].map(el => el._t).filter(Boolean), i = order.indexOf(cur), n = order[i + 1];
  if (n) { toast('Up next: ' + n.title, false, 2500); select(n).then(() => audio.play().catch(() => {})); }
});
addEventListener('pagehide', () => savePos(true));

// sleep timer: fades out gently, then pauses
const sleep = { end: 0, chapter: false, timer: 0 };
// voice volume (the slider in Voice, beat and speed); iPhones ignore it, so the slider is hidden there
let vVol = Math.min(1, Math.max(0, +(localStorage.getItem('mp.vVol') ?? 1)));
{ const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  $('vVolRow').hidden = ios; $('vVol').value = Math.round(vVol * 100); audio.volume = ios ? 1 : vVol; if (ios) vVol = 1;
  $('vVol').oninput = e => { vVol = +e.target.value / 100; localStorage.setItem('mp.vVol', vVol); if (!sleep.end || Date.now() < sleep.end - 8000) audio.volume = vVol; }; }
function setSleep(v) {
  clearInterval(sleep.timer); sleep.end = 0; sleep.chapter = v === 'ch'; audio.volume = vVol;
  if (v !== 'off' && v !== 'ch') sleep.end = Date.now() + +v * 60000;
  if (v !== 'off') sleep.timer = setInterval(sleepTick, 500);
  $('sleep').value = v;
  sleepLabel(); if (v !== 'off') toast(v === 'ch' ? 'Stopping at the end of this chapter.' : `Stopping in ${v} minutes.`, false, 2500);
}
function sleepLabel() {
  const el = $('sleepLeft'); if (!el) return;
  el.textContent = sleep.end ? short(Math.max(0, (sleep.end - Date.now()) / 1000)) + ' left' : sleep.chapter ? 'end of chapter' : '';
}
function sleepTick() {
  sleepLabel();
  let left = Infinity;
  if (sleep.end) left = (sleep.end - Date.now()) / 1000;
  else if (sleep.chapter && cur) { const k = chapterAt(audio.currentTime), end = cur.chapters[k + 1]?.t ?? cur.duration; left = (end - audio.currentTime) / (audio.playbackRate || 1); }
  if (audio.paused && sleep.end) return;
  audio.volume = vVol * (left < 8 ? Math.max(0, left / 8) : 1);
  if (left <= 0.15) { audio.pause(); audio.volume = vVol; setSleep('off'); toast('Sleep timer: paused. Sleep well.', false, 3000); }
}
$('sleep').onchange = e => setSleep(e.target.value);

async function getBlob(t) {
  if (t.blob) return t.blob;
  const c = await audioGet(t.id); if (c) return t.blob = c;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(t.audio_path, 600);
  if (error) throw error;
  const b = await (await fetch(data.signedUrl)).blob(); t.blob = b; keepOffline(t, b); return b;
}
function renderMeta() {
  const t = cur; if (!t) return; const own = isOwn(t);
  $('catBtn').textContent = t.category || (own ? 'Add category' : 'No category');
  $('catBtn').disabled = !own; $('catBtn').hidden = !own && !t.category;
  $('shareWrap').hidden = !own; $('shareTog').checked = !!t.is_shared;
  $('roTag').hidden = own;
  renderLove();
}
$('ttl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
$('ttl').addEventListener('blur', () => { if (!cur || !isOwn(cur)) return; const v = $('ttl').textContent.trim(); if (!v) { $('ttl').textContent = cur.title; return; } if (v !== cur.title) { cur.title = v; save(); renderLib(); } });
// share: a link that opens this memo, a chapter, or the current moment
const linkFor = (t, sec) => `${location.origin}/${t.is_public ? 'listen.html?id' : '?m'}=${t.id}${sec > 0 ? '&t=' + (Math.round(sec * 10) / 10) : ''}`;
$('shareBtn').onclick = () => {
  if (!cur) return; const k = chapterAt(audio.currentTime), c = cur.chapters[k];
  $('pubRow').hidden = !isOwn(cur); $('pubTog').checked = !!cur.is_public; shareLeadText();
  $('shChap').hidden = !(c && cur.chapters.length > 1); if (c) $('shChap').textContent = `This chapter: ${c.title}`;
  $('shHere').textContent = `From right now (${short(audio.currentTime)})`;
  $('shDlg').classList.add('open');
};
function shareLeadText() {
  $('shLead').textContent = cur.is_public ? 'Public: anyone with the link can listen and read along, no sign-up needed.' : isOwn(cur) && !cur.is_shared ? 'Turn on "Share to MemoPad" first, or only you can open the link. People need to be signed in to MemoPad to listen.' : 'People need to be signed in to MemoPad to listen.';
}
$('pubTog').onchange = async () => {
  const t = cur, on = $('pubTog').checked; if (!t || !isOwn(t)) return;
  const { error } = await supabase.from(TABLE).update({ is_public: on }).eq('id', t.id);
  if (error) { $('pubTog').checked = !on; toast(/is_public/.test(error.message) ? 'Public links need the one-time Supabase setup first.' : 'Could not change it: ' + error.message, true, 6000); return; }
  t.is_public = on; cachePut(t); shareLeadText(); renderLib(); toast(on ? 'Public link on. Anyone with the link can listen.' : 'Public link off. Old public links stop working.');
};
async function shareLink(url, title) {
  $('shDlg').classList.remove('open');
  if (navigator.share) { try { await navigator.share({ title, text: `${title} on MemoPad`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Link copied. Paste it anywhere to share.'); } catch { prompt('Copy this link:', url); }
}
$('shMemo').onclick = () => shareLink(linkFor(cur, 0), cur.title);
$('shChap').onclick = () => { const c = cur.chapters[chapterAt(audio.currentTime)]; shareLink(linkFor(cur, c.t), `${cur.title} · ${c.title}`); };
$('shHere').onclick = () => shareLink(linkFor(cur, audio.currentTime), cur.title);
$('shClose').onclick = () => $('shDlg').classList.remove('open');
$('shDlg').addEventListener('click', e => { if (e.target.id === 'shDlg') $('shDlg').classList.remove('open'); });
// opening a shared link: remember it through sign in, then jump there
// a link from a Progress Pad trigger (?tr=<trigger id>, with or without ?m=): the next finished listen ticks that trigger
(() => { const q = new URLSearchParams(location.search); if (q.get('tr')) { sessionStorage.setItem('mp.deepTrig', JSON.stringify({ tr: q.get('tr'), m: q.get('m') || null })); if (!q.get('m')) history.replaceState(null, '', '/'); } })();
const deep = (() => { const q = new URLSearchParams(location.search); if (q.get('m')) { sessionStorage.setItem('mp.deep', JSON.stringify({ m: q.get('m'), t: +q.get('t') || 0 })); history.replaceState(null, '', '/'); } try { return JSON.parse(sessionStorage.getItem('mp.deep')); } catch { return null; } })();
function openDeep() {
  const d = deep && JSON.parse(sessionStorage.getItem('mp.deep') || 'null'); if (!d) return false;
  const t = tracks.find(x => x.id === d.m); if (!t) return false;
  sessionStorage.removeItem('mp.deep'); pl = null; cur = null; skipResume = true; select(t);
  const go = () => { if (cur === t) audio.currentTime = d.t; };
  setTimeout(() => audio.readyState >= 1 ? go() : audio.addEventListener('loadedmetadata', go, { once: true }), 0);
  return true;
}
$('shareTog').onchange = () => {
  if (!cur || !isOwn(cur)) return; cur.is_shared = $('shareTog').checked; save(cur, true).then(() => toast(cur.is_shared ? 'Shared to MemoPad. Signed-in Progress Today users can play it, but not edit it.' : 'Now private. Only you can play it.'), () => { cur.is_shared = !cur.is_shared; $('shareTog').checked = cur.is_shared; });
  renderLib();
};
// category picker
$('loveBtn').onclick = () => toggleLove(cur);
$('catBtn').onclick = () => { if (!cur || !isOwn(cur)) return; renderCatPick(); $('catDlg').classList.add('open'); };
function renderCatPick() {
  const P = $('catPick'); P.innerHTML = '';
  [...allCats(), ''].forEach(c => { const b = document.createElement('button'); b.textContent = c || 'None'; b.className = (cur.category || '') === c ? 'on' : ''; b.onclick = () => setCat(c); P.appendChild(b); });
}
function setCat(c) { cur.category = c || null; save(cur, true).catch(() => {}); renderMeta(); renderCats(); renderLib(); $('catDlg').classList.remove('open'); }
$('newCatGo').onclick = () => {
  const v = $('newCat').value.trim().replace(/\s+/g, ' '); if (!v) return;
  const custom = JSON.parse(localStorage.getItem('mp.cats') || '[]'); if (!allCats().includes(v)) { custom.push(v); localStorage.setItem('mp.cats', JSON.stringify(custom)); }
  $('newCat').value = ''; setCat(v);
};
$('newCat').addEventListener('keydown', e => { if (e.key === 'Enter') $('newCatGo').click(); });
$('catClose').onclick = () => $('catDlg').classList.remove('open');
$('catDlg').onclick = e => { if (e.target.id === 'catDlg') $('catDlg').classList.remove('open'); };
// delete
// delete with a 10 second Undo: the memo disappears at once, and is only removed for good afterwards
const pendingDel = new Map();
function deleteTrack(t) {
  if (!t || !isOwn(t) || pendingDel.has(t.id)) return; $('pop').classList.remove('open');
  const at = tracks.indexOf(t), wasCur = cur === t;
  tracks = tracks.filter(x => x !== t);
  if (wasCur) { audio.pause(); cur = null; tracks[0] ? select(tracks[0]) : showEmpty(); }
  renderCats(); renderLib();
  const timer = setTimeout(() => finishDelete(t), 10000);
  pendingDel.set(t.id, timer);
  toast(`Deleted "${t.title}".`, false, 10000, { label: 'UNDO', run: () => {
    clearTimeout(timer); pendingDel.delete(t.id);
    tracks.splice(Math.min(at, tracks.length), 0, t); renderCats(); renderLib(); if (wasCur) { cur = null; select(t); }
  } });
}
async function finishDelete(t) {
  pendingDel.delete(t.id);
  const st = await supabase.storage.from(BUCKET).remove([t.audio_path]);
  const del = await supabase.from(TABLE).delete().eq('id', t.id);
  if (del.error || st.error) { tracks.push(t); renderCats(); renderLib(); toast('Could not delete: ' + (del.error || st.error).message, true); return; }
  cacheDel(t.id); localStorage.removeItem('mp.pos.' + t.id); refreshStorage();
}
// leaving the page before the 10 seconds are up keeps the memo (nothing is lost by accident)
$('delBtn').onclick = () => deleteTrack(cur);

// library drawer on phones and tablets
function openLib() { document.body.classList.add('libopen'); }
function closeLib() { document.body.classList.remove('libopen'); }
$('moreBtn').onclick = () => { if (innerWidth <= 1180) openLib(); else $('file').click(); };
// Pad open: the small track name above the player stands in for the menu button and big title (Kheron, 22 Dec)
$('padNow').onclick = e => { e.stopPropagation(); if (innerWidth <= 1180) openLib(); };
{ const t = $('ttl'), n = $('padNowT'), sync = () => { n.textContent = t.textContent.trim() || 'Untitled'; document.querySelectorAll('.ptplayt').forEach(x => x.textContent = n.textContent); }; sync(); new MutationObserver(sync).observe(t, { childList: true, characterData: true, subtree: true }); }
$('closeSide').onclick = $('scrim').onclick = closeLib;

// ---------- transport ----------
function togglePlay() { if (!cur || !audio.src) return; if (each.inGap()) { each.cancel(); audio.dispatchEvent(new Event('pause')); return; } if (audio.paused) audio.play().catch(err => status('Tap play again to start (' + err.message + ').', true)); else audio.pause(); }
$('play').onclick = togglePlay;
audio.onplay = () => { markRecent(cur); $('playIcon').setAttribute('d', 'M16 10 h10 v44 h-10 Z M38 10 h10 v44 h-10 Z'); $('play').classList.add('on'); renderLib(); };
['play', 'pause'].forEach(ev => audio.addEventListener(ev, () => document.querySelectorAll('.ptplay .pp').forEach(b => { b.classList.toggle('on', !audio.paused); b.innerHTML = audio.paused ? PP_PLAY : PP_PAUSE; })));
audio.onpause = () => { if (audio._gap) return; $('playIcon').setAttribute('d', 'M18 10 L54 32 L18 54 Z'); $('play').classList.remove('on'); renderLib(); };
// if the audio link has run out (e.g. the tab was left open for a long time), get a fresh one and carry on from the same spot
let relinking = false;
async function relink(play) {
  const t = cur; if (!t || relinking || !srcUrl || (srcUrl.startsWith('blob:') && !t.audio_path)) return false;
  if (srcUrl.startsWith('blob:')) t.blob = null; // the copy saved on this device won't play: use the online one
  relinking = true; const at = audio.currentTime || +localStorage.getItem('mp.pos.' + t.id) || 0;
  try {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(t.audio_path, SIGN_SECS);
    if (error || cur !== t) return false;
    signedAt = Date.now(); skipResume = true; setSrc(data.signedUrl); audio.playbackRate = rateFor(t); seekTo(at);
    if (play) audio.play().catch(() => {});
    return true;
  } finally { relinking = false; }
}
audio.onerror = () => {
  if (!cur || !audio.src) return;
  if (srcUrl && !audio._relinked && navigator.onLine) { audio._relinked = true; relink(Date.now() - playReqAt < 8000).then(ok => { if (!ok) status('This audio could not play. Check your connection and try again.', true); }); return; }
  status('This audio could not play. Check your connection and try again.', true);
};
let playReqAt = 0;
audio.addEventListener('playing', () => { audio._relinked = false; });
// before playing, swap in a fresh link if the current one is old
audio.addEventListener('play', () => { playReqAt = Date.now(); if (srcUrl && !srcUrl.startsWith('blob:') && Date.now() - signedAt > (SIGN_SECS - 600) * 1000) relink(true); });
const jump = d => { if (cur) audio.currentTime = clamp(audio.currentTime + d, 0, audio.duration || cur.duration); };
$('back').onclick = () => jump(-15); $('fwd').onclick = () => jump(15);
// skip through chapters like songs
function prevChapter() { if (!cur) return; const t = audio.currentTime, k = chapterAt(t); if (k < 0) return; const c = cur.chapters[k]; playFrom((t - c.t > 3 || k === 0) ? c.t : cur.chapters[k - 1].t); }
function nextChapter() { if (!cur) return; const k = chapterAt(audio.currentTime); const n = cur.chapters[k + 1]; if (n) playFrom(n.t); }
// one press = next/previous affirmation; two quick presses = next/previous chapter
function prevAff() { const t = audio.currentTime, [j] = sentenceAt(Math.max(0, activeWord(t))); const [pj] = t - sentStart(j) > 1.5 ? [j] : sentenceAt(Math.max(0, j - 1)); audio.currentTime = sentStart(pj); }
function nextAff() { const [, e] = sentenceAt(Math.max(0, activeWord(audio.currentTime))); if (e + 1 < cur.words.length) audio.currentTime = sentStart(sentenceAt(e + 1)[0]); }
// presses in a row: 1 = affirmation, 2 = chapter, 3 = memo (hold the button on screen to change memo too)
let skipMem = { at: 0, dir: 0, t: 0, n: 0 };
async function skipMemo(dir) {
  if (pl) { if (dir > 0) nextInPlaylist(); else { pl.i = Math.max(0, pl.i - 1); playItem(); } return; }
  const list = [...tracks.filter(t => isOwn(t)), ...tracks.filter(t => !isOwn(t))]; if (!list.length) return;
  const i = list.indexOf(cur), t = list[(i + dir + list.length) % list.length]; if (!t || t === cur) return;
  await select(t); audio.play().catch(() => {}); toast((dir > 0 ? 'Next memo: ' : 'Previous memo: ') + t.title, false, 1800);
}
function skip(dir) {
  if (!cur) return; const n = Date.now();
  const steps = cur.words.length ? ['aff', 'ch', 'memo'] : (cur.chapters.length > 1 ? ['ch', 'memo'] : ['memo']);
  const chain = n - skipMem.at < 550 && skipMem.dir === dir ? skipMem.n + 1 : 0;
  if (chain === 0) skipMem.t = audio.currentTime;
  skipMem.at = n; skipMem.dir = dir; skipMem.n = chain;
  const step = steps[Math.min(chain, steps.length - 1)];
  if (chain && step === steps[chain - 1]) return; // already at the last level
  if (step === 'memo') { skipMem.at = 0; skipMemo(dir); return; }
  if (chain) audio.currentTime = skipMem.t;
  if (step === 'ch') { dir > 0 ? nextChapter() : prevChapter(); if (chain) toast(dir > 0 ? 'Next chapter (press again for next memo)' : 'Previous chapter (press again for previous memo)', false, 1400); }
  else dir > 0 ? nextAff() : prevAff();
}
function holdable(el, dir) {
  let t = 0, held = false;
  el.addEventListener('pointerdown', () => { held = false; t = setTimeout(() => { held = true; skipMemo(dir); }, 600); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(e => el.addEventListener(e, () => clearTimeout(t)));
  el.addEventListener('click', e => { e.stopPropagation(); if (held) { held = false; return; } skip(dir); if (typeof rPoke === 'function' && !$('reader').hidden) rPoke(); });
  el.addEventListener('contextmenu', e => e.preventDefault());
}
holdable($('prevCh'), -1); holdable($('nextCh'), 1);
$('chapnow').onclick = () => { const el = document.querySelector('.chaps'); if (innerWidth <= 820) el.scrollIntoView({ behavior: 'smooth' }); };
// lock screen and headphone controls (iPhone shows the chapter as the track name)
const ms = navigator.mediaSession;
function updateMediaSession() {
  if (!ms || !cur) return;
  const k = chapterAt(audio.currentTime), ch = cur.chapters[k];
  try { ms.metadata = new MediaMetadata({ title: ch && cur.chapters.length > 1 ? ch.title : cur.title, artist: cur.chapters.length > 1 ? cur.title : 'MemoPad', album: 'MemoPad · Progress Today', artwork: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] }); } catch { /* older browsers */ }
}
if (ms) {
  const set = (a, f) => { try { ms.setActionHandler(a, f); } catch { /* unsupported action */ } };
  set('play', () => audio.play()); set('pause', () => audio.pause());
  set('previoustrack', () => skip(-1)); set('nexttrack', () => skip(1));
  set('seekbackward', () => jump(-15)); set('seekforward', () => jump(15));
  set('seekto', e => { if (e.seekTime != null) audio.currentTime = e.seekTime; });
}
addEventListener('keydown', e => {
  if (!user || $('app').hidden) return;
  // typing in any box (PT, Pad, search…) is just typing: no play/pause, jumps or chapters
  const tg = e.target; if (tg.isContentEditable || tg.closest?.('input,textarea,select,[contenteditable]')) { if (e.key === 'Escape') tg.blur(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) { if (e.key === 'f' && !e.altKey) { e.preventDefault(); setMode('tx'); $('q').focus(); } return; }
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowLeft') jump(e.shiftKey ? -5 : -15);
  else if (e.key === 'ArrowRight') jump(e.shiftKey ? 5 : 15);
  else if (e.key === 't' || e.key === 'T') setMode(mode === 'wave' ? 'tx' : 'wave');
  else if (e.key === 'c' || e.key === 'C') addChapter();
  else if (e.key === '/') { e.preventDefault(); setMode('tx'); $('q').focus(); }
});
document.querySelectorAll('#theme button').forEach(b => { b.classList.toggle('on', b.dataset.v === theme); b.onclick = () => { theme = b.dataset.v; localStorage.setItem('vma.theme', theme); document.querySelectorAll('#theme button').forEach(x => x.classList.toggle('on', x === b)); drawOverview(); }; });
document.querySelectorAll('#model button').forEach(b => { b.classList.toggle('on', b.dataset.v === model); b.onclick = () => { model = b.dataset.v; localStorage.setItem('vma.model', model); document.querySelectorAll('#model button').forEach(x => x.classList.toggle('on', x === b)); }; });
// the filter-knobs button opens Voice, beat and speed; "More settings" in there opens the old menu
$('setBtn').onclick = e => { e.stopPropagation(); $('pop').classList.remove('open'); $('beatBtn').click(); };
// the same two buttons sit at the bottom of the beat sheet: transcript closes the sheet and shows the words; the blue knobs close it
$('bdTx').onclick = e => { e.stopPropagation(); $('beatClose').click(); setMode('tx'); };
$('bdSet').onclick = e => { e.stopPropagation(); $('beatClose').click(); };
$('moreSet').onclick = e => { e.stopPropagation(); $('beatDlg').classList.remove('open'); $('pop').classList.add('open'); updateOffBtn(); if (user) refreshStorage(); };
document.addEventListener('click', e => { if (!e.target.closest('#pop,#setBtn,#moreSet')) $('pop').classList.remove('open'); });

// ---------- view switching ----------
function setMode(m) { mode = m; $('waveWrap').style.display = m === 'wave' ? 'flex' : 'none'; $('tx').style.display = m === 'tx' ? 'block' : 'none'; $('txBtn').classList.toggle('on', m === 'tx'); $('sbar').style.display = m === 'tx' ? 'flex' : 'none'; if (m === 'tx') scrollToActive(true); }
$('txBtn').onclick = () => setMode(mode === 'wave' ? 'tx' : 'wave');
setMode('wave');

// ---------- waveform ----------
const wv = $('wave'), wx = wv.getContext('2d'), ru = $('ruler'), rx = ru.getContext('2d');
let drag = null;
function sizeCanvas(c) { const r = c.getBoundingClientRect(), d = devicePixelRatio || 1; if (c.width !== Math.round(r.width * d) || c.height !== Math.round(r.height * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } return d; }
const PX_PER_SEC = () => wv.width / 7.5; // about 7.5 seconds visible, like a voice memo
function rrect(ctx, x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); ctx.fill(); }
// ---------- visualiser styles (driven by the memo's own sound levels, so it works with the screen locked or in the car) ----------
let vizStyle = (v => v === 'black' ? 'time' : ['cap', 'wave', 'bars', 'circle', 'time', 'lofi', 'pad'].includes(v) ? v : 'cap')(localStorage.getItem('mp.viz')), vizEnv = 0, vizHist = new Array(64).fill(0);
function setViz(v) { vizStyle = v; localStorage.setItem('mp.viz', v); try { lofiUi(); lofiTab(); } catch {} try { lofiMark(); } catch {} try { padShow(v === 'pad'); } catch {} $('waveWrap').classList.toggle('viz', v !== 'wave'); $('waveWrap').classList.toggle('cap', v === 'cap'); $('capView').hidden = v !== 'cap'; capShown = null; // the Progress Today logo at the top goes straight to your Pad
$('logoPad').onclick = e => { e.stopPropagation(); try { if (document.body.classList.contains('libopen')) closeLib(); } catch {} const was = vizStyle; setViz('pad'); padFull(true, was === 'pad'); };
document.querySelectorAll('#vizSw button, #vfSw button').forEach(b => b.classList.toggle('on', b.dataset.v === v || (b.dataset.v === 'viz' && VIZ_LOOKS[v]))); try { vizSubUi(); } catch {} if (VIZ_LOOKS[v]) { localStorage.setItem('mp.vizLast', v); const vb = $('vizSw')?.querySelector('[data-v="viz"]'); if (vb) vb.textContent = VIZ_LOOKS[v]; } requestAnimationFrame(() => { const sw = $('vizSw'), b = sw?.querySelector('button.on'); if (b && (b.offsetLeft < sw.scrollLeft || b.offsetLeft + b.offsetWidth > sw.scrollLeft + sw.clientWidth)) sw.scrollLeft = b.offsetLeft - sw.clientWidth / 2 + b.offsetWidth / 2; }); }
// one Visualiser button: tap it again for the next look, like Lofi's scenes
const VIZ_LOOKS = { wave: 'Waves', time: 'Listen Time', cap: 'Captions', bars: 'Bars', circle: 'Circle' };
// The looks under Visualiser, shown as a small row so each one is one tap away
function vizSubUi() { const r = $('vizSub'); if (!r) return; const on = !!VIZ_LOOKS[vizStyle]; r.hidden = !on; if (!on) return; if (!r.childElementCount) { r.innerHTML = Object.entries(VIZ_LOOKS).map(([k, n]) => `<button type="button" data-sv="${k}">${n}</button>`).join(''); r.querySelectorAll('button').forEach(b => b.onclick = e => { e.stopPropagation(); setViz(b.dataset.sv); }); } r.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.sv === vizStyle)); }
function nextViz() { const k = Object.keys(VIZ_LOOKS); if (VIZ_LOOKS[vizStyle]) return k[(k.indexOf(vizStyle) + 1) % k.length]; const last = localStorage.getItem('mp.vizLast'); return VIZ_LOOKS[last] ? last : 'wave'; }
document.querySelectorAll('#vizSw button, #vfSw button').forEach(b => b.onclick = e => { e.stopPropagation(); if (b.dataset.v === 'viz') { setViz(nextViz()); return; } if (b.dataset.v === 'lofi' && vizStyle === 'lofi') nextLofiScene(); const was = vizStyle; setViz(b.dataset.v); padFull(b.dataset.v === 'pad', was === 'pad'); });
// Pad fills the whole screen when tapped; scroll down for play, pause and chapters. Leaving the Pad brings the player back into view.
// Pad fills the screen only down to the play/skip row and Favourite, so those stay in view (Kheron)
function padFit() {
  try {
    const card = $('card'), view = $('view'); if (!card || !view) return;
    // measure what really sits under the Pad (player rows), not the card's empty stretch, so the Pad gets every spare pixel
    const kids = [...card.children].filter(e => { const cs = getComputedStyle(e); return cs.display !== 'none' && cs.position !== 'absolute' && cs.position !== 'fixed' && e.getBoundingClientRect().height > 0; });
    const last = kids[kids.length - 1], vb = view.getBoundingClientRect().bottom;
    const end = last && last !== view ? last.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(last).marginBottom) || 0) + (parseFloat(getComputedStyle(card).paddingBottom) || 0) : card.getBoundingClientRect().bottom;
    const below = Math.max(0, end - vb);
    document.body.style.setProperty('--padBelow', Math.round(Math.min(below, 260)) + 'px');
  } catch {}
}
addEventListener('resize', () => { if (document.body.classList.contains('padmode')) padFit(); });
function padFull(into, wasPad) {
  requestAnimationFrame(() => { try {
    if (into) { padFit(); if (matchMedia('(min-width:821px)').matches) $('card').scrollTo({ top: $('view').offsetTop, behavior: 'smooth' }); else $('view').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    else if (wasPad) { window.scrollTo({ top: 0, behavior: 'smooth' }); $('card').scrollTo({ top: 0, behavior: 'smooth' }); }
  } catch {} });
}
setViz(vizStyle);
requestAnimationFrame(() => { if (vizStyle === 'pad') padFit(); });
// Memos saved without a waveform (natural-voice tracks from the Reader): a stand-in made from the words shows
// straight away, then the real levels are read from the audio once and kept (saved to MemoPad for your own memos).
const pk = t => t ? (t.peaks || t._wp || (t.words?.length ? (t._wp = wordPeaks(t.words, t.duration, BPS)) : null)) : null;
async function fillPeaks(t) {
  if (!t || t.peaks || t._pk || !t.audio_path) return; t._pk = true;
  try {
    let blob = t.blob || await audioGet(t.id);
    if (!blob) {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(t.audio_path, 600); if (error) throw error;
      const r = await fetch(data.signedUrl); if (!r.ok) throw new Error('download ' + r.status); blob = await r.blob();
    }
    const p = await peaksFromMp3(blob, b => decodeAt(b, 8000), BPS);
    if (t.peaks) return;
    t.peaks = p; t._wp = null; cachePut(t);
    if (isOwn(t)) { const { error } = await supabase.from(TABLE).update({ peaks: Array.from(p, v => Math.round(v * 100) / 100) }).eq('id', t.id); if (error) console.warn('Could not save the waveform', error.message); }
    if (cur === t) { dispSt = displayStarts(t.words, t.peaks, BPS); drawOverview(); }
  } catch (err) { console.warn('Could not read the waveform', err); } // stays on the stand-in; tries again next time MemoPad opens
}
function level(t) { const p = pk(cur); if (!p) return 0; i = Math.floor(t * BPS); let m = 0, n = 0; for (let j = i - 1; j <= i + 1; j++) if (p[j] != null) { m += p[j]; n++; } return n ? m / n : 0; }
function drawMiniWave(d, cv, wx, t, cols) {
  const p = pk(cur); if (!p) return; const W = cv.width, H = cv.height, pps = W / 9, bw = pps / BPS, mid = H / 2;
  const i0 = Math.max(0, Math.floor((t - W / 2 / pps) * BPS)), i1 = Math.min(p.length, Math.ceil((t + W / 2 / pps) * BPS) + 1);
  for (let i = i0; i < i1; i++) { const x = W / 2 + (i / BPS - t) * pps, v = p[i], h = Math.max(2 * d, v * H * 0.5), w = Math.max(1.5 * d, bw * 0.42); wx.fillStyle = lerpCol(cols, v * 0.75 + (i / p.length) * 0.25); wx.globalAlpha = i / BPS <= t ? 1 : 0.4; rrect(wx, x - w / 2, mid - h / 2, w, h, w / 2); }
  wx.globalAlpha = 1; wx.fillStyle = '#5AA9FF'; wx.fillRect(W / 2 - d, mid - H * 0.3, 2 * d, H * 0.6);
}
// live sound analysis: a silent twin of the player feeds an analyser, so the main audio
// is never routed through Web Audio (that keeps lock screen and car playback safe)
let an = null;
const vizOn = () => ((vizStyle !== 'wave' && mode === 'wave') || !$('vFull').hidden);
function anEnsure() {
  if (an) return an;
  try {
    const el = new Audio(); el.crossOrigin = 'anonymous'; el.preload = 'auto'; el.playsInline = true; el.setAttribute('playsinline', '');
    const ac = new (window.AudioContext || window.webkitAudioContext)(), src = ac.createMediaElementSource(el), a = ac.createAnalyser(), g = ac.createGain();
    a.fftSize = 512; a.smoothingTimeConstant = 0.72; g.gain.value = 0; src.connect(a); a.connect(g); g.connect(ac.destination);
    an = { el, ac, a, data: new Uint8Array(a.frequencyBinCount), url: '' };
  } catch { an = { dead: true }; }
  return an;
}
function anSync(gesture) {
  if (gesture && vizOn() && cur) { // unlock the twin and the audio context inside a tap, so it can start later by itself
    const A = anEnsure(); if (A.dead) return;
    if (A.ac.state !== 'running') A.ac.resume().catch(() => {});
    const u = audio.currentSrc || audio.src; if (u && A.url !== u) { A.url = u; A.el.src = u; }
    if (!A.started && !A.pending && u) { A.pending = true; A.el.play().then(() => { A.started = true; A.pending = false; if (audio.paused) A.el.pause(); }).catch(() => { A.pending = false; }); }
  }
  if (!vizOn() || !cur || audio.paused || document.hidden) { if (an && an.el && !an.el.paused && !an.pending) an.el.pause(); return; }
  const A = anEnsure(); if (A.dead) return;
  const u = audio.currentSrc || audio.src; if (u && A.url !== u) { A.url = u; A.el.src = u; }
  A.el.playbackRate = audio.playbackRate || 1;
  if (A.el.readyState >= 1 && Math.abs(A.el.currentTime - audio.currentTime) > 0.3) A.el.currentTime = audio.currentTime;
  if (A.el.paused && A.started && !A.pending) { A.pending = true; A.el.play().then(() => { A.pending = false; }).catch(() => { A.pending = false; }); }
}
addEventListener('pointerdown', () => anSync(true), true);
addEventListener('keydown', () => anSync(true), true);
function anLevels() {
  if (!an || an.dead || !an.el || an.el.paused || an.ac.state !== 'running') return null;
  an.a.getByteFrequencyData(an.data); let s = 0; for (let i = 2; i < 120; i++) s += an.data[i];
  return s > 0 ? an.data : null;
}
// 32 bands spread across the voice and music range (roughly 80 Hz to 8 kHz)
const BANDS = Array.from({ length: 33 }, (_, k) => Math.round(2 + Math.pow(k / 32, 1.7) * 92));
// ---------- Listen Time view: all time in a glowing ring, with today / this week / this month on glass ----------
const hm = s => { const m = Math.floor(s / 60), h = Math.floor(m / 60); return h ? `${h}h ${m % 60}m` : `${m}m`; };
const NEON = ['#ff2d95', '#ff7a3d', '#ffd23f', '#25dd5f', '#00e5ff', '#7c4dff', '#ff2d95'];
function listenTotals() {
  const days = (typeof stats === 'object' && stats.days) ? allDays() : {}, now = new Date(), today = dayOf(now), month = today.slice(0, 7);
  const mon = new Date(now); mon.setDate(now.getDate() - ((now.getDay() + 6) % 7)); // weeks start on Monday
  let week = 0; for (let i = 0; i < 7; i++) { const x = new Date(mon); x.setDate(mon.getDate() + i); week += days[dayOf(x)] || 0; }
  let mo = 0, all = 0; for (const [k, v] of Object.entries(days)) { all += v; if (k.startsWith(month)) mo += v; }
  return { today: days[today] || 0, week, month: mo, all };
}
function glow(wx, x, y, r, col, a) { const g = wx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col + Math.round(a * 255).toString(16).padStart(2, '0')); g.addColorStop(1, col + '00'); wx.fillStyle = g; wx.fillRect(x - r, y - r, r * 2, r * 2); }
function drawListenTime(cv, wx, d, band, e, now) {
  const W = cv.width, H = cv.height, M = Math.min(W, H), L = listenTotals(), font = (w, px) => `${w} ${Math.round(px)}px Poppins, system-ui, sans-serif`;
  wx.fillStyle = '#05050a'; wx.fillRect(0, 0, W, H);
  // drifting colour glows that breathe with the sound
  const b = 0.22 + e * 0.35;
  glow(wx, W * (0.2 + 0.08 * Math.sin(now * 0.3)), H * (0.25 + 0.06 * Math.cos(now * 0.4)), M * 0.75, '#ff2d95', b);
  glow(wx, W * (0.82 + 0.06 * Math.cos(now * 0.35)), H * (0.7 + 0.08 * Math.sin(now * 0.27)), M * 0.8, '#00e5ff', b * 0.85);
  glow(wx, W * 0.5, H * (0.95 + 0.04 * Math.sin(now * 0.5)), M * 0.6, '#7c4dff', b * 0.8);
  // the ring
  const cx = W / 2, cy = H * 0.4, r0 = M * 0.2 + e * M * 0.02, N = 90, rot = now * 0.15;
  wx.lineCap = 'round'; wx.lineWidth = Math.max(2.5 * d, (2 * Math.PI * r0 / N) * 0.5);
  wx.shadowBlur = 14 * d;
  for (let k = 0; k < N; k++) {
    const a = k / N * Math.PI * 2 - Math.PI / 2 + rot, kk = k < N / 2 ? k : N - k, len = band(Math.min(31, Math.round(kk / (N / 2) * 31))) * M * 0.14 + 3 * d, col = lerpCol(NEON, k / N);
    wx.strokeStyle = col; wx.shadowColor = col; wx.beginPath();
    wx.moveTo(cx + Math.cos(a) * (r0 + 4 * d), cy + Math.sin(a) * (r0 + 4 * d)); wx.lineTo(cx + Math.cos(a) * (r0 + 4 * d + len), cy + Math.sin(a) * (r0 + 4 * d + len)); wx.stroke();
  }
  wx.shadowBlur = 0;
  // glass disc
  const g = wx.createLinearGradient(cx, cy - r0, cx, cy + r0); g.addColorStop(0, '#ffffff2e'); g.addColorStop(1, '#ffffff08');
  wx.fillStyle = g; wx.beginPath(); wx.arc(cx, cy, r0, 0, 7); wx.fill();
  wx.strokeStyle = '#ffffff40'; wx.lineWidth = 1.2 * d; wx.stroke();
  wx.textAlign = 'center'; wx.textBaseline = 'middle';
  wx.fillStyle = '#ffffffb0'; wx.font = font(600, r0 * 0.15); wx.fillText('ALL TIME', cx, cy - r0 * 0.3);
  wx.fillStyle = '#fff'; wx.shadowColor = '#ff2d95'; wx.shadowBlur = 18 * d; wx.font = font(700, r0 * (hm(L.all).length > 6 ? 0.36 : 0.44)); wx.fillText(hm(L.all), cx, cy + r0 * 0.08); wx.shadowBlur = 0;
  wx.fillStyle = '#ffffff80'; wx.font = font(600, r0 * 0.12); wx.fillText('listening', cx, cy + r0 * 0.42);
  // glass tiles
  const tiles = [[L.today, 'Today', '#ff7a3d'], [L.week, 'This week', '#00e5ff'], [L.month, 'This month', '#b388ff']];
  const pad = W * 0.05, gap = W * 0.03, tw = (W - pad * 2 - gap * 2) / 3, th = Math.min(H * 0.17, tw * 0.62), ty = Math.min(H - th - H * 0.05, cy + r0 + M * 0.2);
  tiles.forEach(([v, lab, col], i) => {
    const x = pad + i * (tw + gap), rad = Math.min(16 * d, th * 0.25);
    const tg = wx.createLinearGradient(x, ty, x, ty + th); tg.addColorStop(0, '#ffffff22'); tg.addColorStop(1, '#ffffff0a');
    wx.fillStyle = tg; rrect(wx, x, ty, tw, th, rad);
    wx.strokeStyle = '#ffffff33'; wx.lineWidth = 1 * d; wx.beginPath(); wx.roundRect ? wx.roundRect(x, ty, tw, th, rad) : wx.rect(x, ty, tw, th); wx.stroke();
    wx.fillStyle = col; rrect(wx, x + tw * 0.3, ty + 2 * d, tw * 0.4, 2.5 * d, 2 * d); // a little neon edge
    wx.fillStyle = '#fff'; wx.shadowColor = col; wx.shadowBlur = 12 * d; wx.font = font(700, Math.min(th * 0.32, tw * 0.2)); wx.fillText(hm(v), x + tw / 2, ty + th * 0.45); wx.shadowBlur = 0;
    wx.fillStyle = '#ffffffa0'; wx.font = font(600, Math.min(th * 0.15, tw * 0.1)); wx.fillText(lab, x + tw / 2, ty + th * 0.76);
  });
  wx.textBaseline = 'alphabetic';
}
// ---------- Lofi view: four calm rain scenes in the Progress Today colours, all drawn in code (nothing to download) ----------
const LOFI_SCENES = { glass: { name: 'Rain on glass', e: '🌧' }, neon: { name: 'Neon message', e: '🌃' }, path: { name: 'The forward path', e: '🌄' }, boat: { name: 'Paper boat', e: '⛵' }, breathe: { name: 'Breathe', e: '🫧' }, anime: { name: 'Anime night', e: '🌙' }, water: { name: 'Watercolour', e: '🎨' }, minimal: { name: 'Calm gradient', e: '🌌' }, paper: { name: 'Paper city', e: '🏙' }, candle: { name: 'Candle', e: '🕯' } };
// the Lofi tab wears the scene's emoji; pressing it again moves to the next scene, so the emoji changes each press
function lofiTab() { const e = LOFI_SCENES[lofiScene].e; document.querySelectorAll('#vizSw [data-v="lofi"], #vfSw [data-v="lofi"]').forEach(b => { if (b.dataset.e === e) return; const first = !b.dataset.e; b.dataset.e = e; b.textContent = e + ' Lofi'; b.title = vizStyle === 'lofi' ? 'Next scene' : LOFI_SCENES[lofiScene].name; if (!first) { b.classList.remove('lofipop'); void b.offsetWidth; b.classList.add('lofipop'); } }); }
let lofiScene = LOFI_SCENES[localStorage.getItem('mp.lofi')] ? localStorage.getItem('mp.lofi') : 'glass';
function nextLofiScene() { const k = Object.keys(LOFI_SCENES); setLofiScene(k[(k.indexOf(lofiScene) + 1) % k.length]); }
function setLofiScene(k) { lofiScene = k; localStorage.setItem('mp.lofi', k); lofiMark(); lofiUi(); lofiTab(); }
lofiTab();
// Lofi is easy to find: scene names show along the bottom while it is on, and a calm one-line nudge
// appears (at most once a day, never again once tried or after 3 "not now"s) when you have listened a while.
function lofiUi() {
  const on = vizStyle === 'lofi', sc = $('lofiSc'); if (!sc) return; sc.hidden = !on;
  if (on) { localStorage.setItem('mp.lofiTried', '1'); $('lofiNudge').hidden = true; sc.innerHTML = Object.entries(LOFI_SCENES).map(([k, x]) => `<button type="button" data-k="${k}" class="${k === lofiScene ? 'on' : ''}">${x.name}</button>`).join(''); }
}
$('lofiSc').addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('button[data-k]'); if (b) setLofiScene(b.dataset.k); });
['pointerdown', 'pointerup'].forEach(t => { $('lofiSc').addEventListener(t, e => e.stopPropagation()); $('lofiNudge').addEventListener(t, e => e.stopPropagation()); });
let lofiNudged = false;
lofiUi();
setInterval(() => {
  if (lofiNudged || audio.paused || audio.currentTime < 30 || ['lofi', 'pad'].includes(vizStyle) || localStorage.getItem('mp.lofiTried')) return;
  const no = +localStorage.getItem('mp.lofiNo') || 0, day = new Date().toDateString();
  if (no >= 3 || localStorage.getItem('mp.lofiDay') === day) return;
  lofiNudged = true; localStorage.setItem('mp.lofiDay', day); $('lofiNudge').hidden = false;
  setTimeout(() => ($('lofiNudge').hidden = true), 15000);
}, 5000);
$('lnTry').onclick = e => { e.stopPropagation(); setViz('lofi'); };
$('lnNo').onclick = e => { e.stopPropagation(); $('lofiNudge').hidden = true; localStorage.setItem('mp.lofiNo', (+localStorage.getItem('mp.lofiNo') || 0) + 1); };
function lofiMark() { const v = $('vFull'); if (!v) return; Object.keys(LOFI_SCENES).forEach(k => v.classList.toggle('lofi-' + k, vizStyle === 'lofi' && lofiScene === k)); v.classList.toggle('lofi', vizStyle === 'lofi'); }
lofiMark();
function drawLofi(cv, wx, d, band, e, now) {
  const W = cv.width, H = cv.height, M = Math.min(W, H);
  wx.save(); (LOFI_DRAW[lofiScene] || LOFI_DRAW.glass)(wx, W, H, M, e, now); wx.restore();
  if (lofiScene === 'breathe' && cv.id !== 'vfCanvas') lofiCaption(wx, W, H, M);
}
// Breathe keeps the captions going: the line being said sits inside the circle, the word now in white
function lofiCaption(x, W, H, M) {
  if (!cur) return;
  let words, a = -1;
  if (cur.words?.length) { a = Math.max(0, activeWord(audio.currentTime || 0)); const [j, k] = sentenceAt(a); words = cur.words.slice(j, k + 1).map((w, n) => ({ t: w.text, s: j + n < a ? 1 : j + n === a ? 2 : 0 })); }
  else words = (cur.title || '').split(/\s+/).filter(Boolean).map(t => ({ t, s: 1 }));
  if (!words.length) return;
  const fs = Math.round(M * (words.length > 14 ? 0.042 : 0.05)), maxW = Math.min(W * 0.84, M * 0.9), lh = fs * 1.3;
  x.save(); x.font = `700 ${fs}px Poppins, system-ui, sans-serif`; x.textBaseline = 'middle';
  const sp = x.measureText(' ').width, lines = [[]]; let lw = 0;
  words.forEach(w => { const ww = x.measureText(w.t).width; if (lw && lw + sp + ww > maxW) { lines.push([]); lw = 0; } lines.at(-1).push({ ...w, ww }); lw += (lw ? sp : 0) + ww; });
  const y0 = H * 0.46 - (lines.length - 1) * lh / 2;
  x.shadowColor = '#000c'; x.shadowBlur = fs * 0.6;
  lines.forEach((ln, r) => { const tw = ln.reduce((s, w) => s + w.ww, 0) + sp * (ln.length - 1); let px = W / 2 - tw / 2;
    ln.forEach(w => { x.fillStyle = w.s === 2 ? '#ffffff' : w.s === 1 ? '#ffffffcc' : '#ffffff70'; x.fillText(w.t, px, y0 + r * lh); px += w.ww + sp; }); });
  x.restore();
}
function drawViz(d, cv = wv, wx = cv.getContext('2d'), style = vizStyle) {
  anSync(false); const F = anLevels();
  const W = cv.width, H = cv.height, t = audio.currentTime || 0, cols = THEMES[theme], now = performance.now() / 1000;
  let live = null;
  if (F) { live = []; let tot = 0; for (let k = 0; k < 32; k++) { let m = 0; for (let i = BANDS[k]; i < Math.max(BANDS[k] + 1, BANDS[k + 1]); i++) m = Math.max(m, F[i]); const v = Math.pow(m / 255, 1.6) * (1 + k / 40); live.push(v); tot += v; } live.avg = tot / 32; }
  const playing = cur && !audio.paused, target = live ? Math.min(1, live.avg * 1.6) : playing ? Math.min(1, level(t) * 1.25) : 0.06 + 0.03 * Math.sin(now * 1.6);
  vizEnv += (target - vizEnv) * (target > vizEnv ? 0.45 : 0.12);
  vizHist.unshift(vizEnv); vizHist.length = 64;
  wx.clearRect(0, 0, W, H); wx.fillStyle = '#0b0b0d'; wx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2, M = Math.min(W, H), e = vizEnv;
  const band = live ? (k => Math.max(0.03, Math.min(1, live[k % 32] * 1.15))) : k => { const N = 32, f = k / N; return Math.max(0.03, e * (0.5 + 0.5 * Math.sin(k * 0.9 + now * 4.2 + vizHist[k % 64] * 7)) * (1 - f * 0.55) + vizHist[Math.min(63, k)] * 0.25); };
  if (style === 'pad') { drawPadWave(cv, wx, d, band); return; } // Progress Pad: a thin wave on top, the pad below
  if (style === 'lofi') { drawLofi(cv, wx, d, band, e, now); return; } // a calm co-working scene
  if (style === 'time') { drawListenTime(cv, wx, d, band, e, now); return; } // your listening totals, moving with the sound
  if (style === 'bars') {
    const N = 32, gap = 3 * d, bw = Math.min(18 * d, (W * 0.86 / (N * 2)) - gap), x0 = cx - (N * (bw + gap));
    for (let k = 0; k < N; k++) {
      const h = Math.max(4 * d, band(k) * H * 0.8), col = lerpCol(cols, k / N);
      wx.fillStyle = col;
      rrect(wx, cx + k * (bw + gap) + gap / 2, cy - h / 2, bw, h, bw / 2);
      rrect(wx, cx - (k + 1) * (bw + gap) + gap / 2, cy - h / 2, bw, h, bw / 2);
    }
  } else if (style === 'circle') {
    const N = 72, r0 = M * 0.17 + e * M * 0.04;
    wx.lineCap = 'round'; wx.lineWidth = Math.max(3 * d, (2 * Math.PI * r0 / N) * 0.55);
    for (let k = 0; k < N; k++) {
      const a = k / N * Math.PI * 2 - Math.PI / 2, kk = k < N / 2 ? k : N - k, len = band(Math.min(31, Math.round(kk / (N / 2) * 31))) * M * 0.2 + 3 * d;
      wx.strokeStyle = lerpCol(cols, kk / (N / 2)); wx.beginPath();
      wx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); wx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len)); wx.stroke();
    }
    wx.fillStyle = '#ffffff10'; wx.beginPath(); wx.arc(cx, cy, r0 - 6 * d, 0, 7); wx.fill();
  }
  if (style === 'wave') drawMiniWave(d, cv, wx, t, cols);
  if (cv === wv && cur && cur.chapters.length > 1) { const k = chapterAt(t); if (k >= 0) { wx.font = `600 ${13 * d}px Poppins`; wx.textAlign = 'center'; wx.fillStyle = '#8e8e93'; wx.fillText(cur.chapters[k].title.toUpperCase().slice(0, 40), cx, H - 14 * d); wx.textAlign = 'start'; } }
}
// full screen visualiser with the affirmation you're hearing
const vfc = $('vfCanvas'); let vfShown = -1, vfHideT = 0;
function vfPoke() { $('vFull').classList.add('ctl'); clearTimeout(vfHideT); vfHideT = setTimeout(() => { if (!audio.paused) $('vFull').classList.remove('ctl'); }, 3500); }
function openVizFull() { if (!cur) return; $('vFull').hidden = false; vfShown = -1; vfPoke(); goFull($('vFull')); try { navigator.wakeLock?.request('screen').then(w => { vfWake = w; }).catch(() => {}); } catch {} }
let vfWake = null;
function closeVizFull() { $('vFull').hidden = true; exitFull(); try { vfWake && vfWake.release(); } catch {} vfWake = null; }
function drawVizFull() {
  if ($('vFull').hidden || !cur) return; const d = sizeCanvas(vfc), t = audio.currentTime || 0;
  drawViz(d, vfc, vfc.getContext('2d'), vizStyle === 'pad' || vizStyle === 'cap' ? 'bars' : vizStyle);
  $('vfPlay').classList.toggle('on', !audio.paused);
  if (cur.words.length) { const a = Math.max(0, activeWord(t)), [j, e] = sentenceAt(a); if (j !== vfShown) { vfShown = j; const R = $('vfSent'); R.innerHTML = ''; for (let i = j; i <= e; i++) { const sp = document.createElement('span'); sp.className = 'rw'; sp.dataset.i = i; sp.textContent = cur.words[i].text; R.append(sp, ' '); } } $('vfSent').querySelectorAll('.rw').forEach(sp => { const i = +sp.dataset.i; sp.classList.toggle('past', i < a); sp.classList.toggle('now', i === a); }); }
  else if (vfShown !== -2) { vfShown = -2; $('vfSent').textContent = cur.title; }
}
// Captions view: the line being said, big, with the next one small underneath (like the Reader)
var capShown = null; // var: setViz runs before this line
// caption styles (from Kheron's picker likes F, H, J, N): plain, karaoke sweep, lyric scroll, highlighter; "# Count" adds "affirmation 5 of 50"
const CAP_STYLES = { plain: 'Plain', sweep: 'Sweep', lyric: 'Lyric', marker: 'Highlight' };
let capSt = CAP_STYLES[localStorage.getItem('mp.capst')] ? localStorage.getItem('mp.capst') : 'plain', capCount = localStorage.getItem('mp.capcount') === '1', capAct = -1, capCntKey = '';
function capStUi() {
  $('capSt').innerHTML = Object.entries(CAP_STYLES).map(([k, n]) => `<button type="button" data-k="${k}" class="${k === capSt ? 'on' : ''}">${n}</button>`).join('') + `<button type="button" data-k="count" class="${capCount ? 'on' : ''}" title="Show which affirmation you are on"># Count</button>`;
  const v = $('capView'); Object.keys(CAP_STYLES).forEach(k => v.classList.toggle('cs-' + k, k === capSt)); $('capCnt').hidden = !capCount; capShown = null; capCntKey = '';
}
$('capSt').addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('button[data-k]'); if (!b) return;
  if (b.dataset.k === 'count') { capCount = !capCount; localStorage.setItem('mp.capcount', capCount ? '1' : '0'); } else { capSt = b.dataset.k; localStorage.setItem('mp.capst', capSt); } capStUi(); });
['pointerdown', 'pointerup', 'dblclick'].forEach(t => $('capSt').addEventListener(t, e => e.stopPropagation()));
capStUi();
const capEsc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// which affirmation (sentence) of the chapter is playing: counts sentence starts from the chapter's first word
function capCounter(t, j) {
  const k = chapterAt(t), ch = k >= 0 ? cur.chapters[k] : null, t0 = ch ? ch.t : 0, t1 = k >= 0 && cur.chapters[k + 1] ? cur.chapters[k + 1].t : Infinity;
  const W = cur.words; let n = 0, tot = 0, i = 0;
  while (i < W.length && dispSt[i] < t0 - 0.05) i++;
  while (i < W.length && dispSt[i] < t1 - 0.05) { const [, e] = sentenceAt(i); tot++; if (i <= j) n = tot; i = e + 1; }
  $('capCntT').textContent = tot ? `Affirmation ${Math.max(1, n)} of ${tot}` : ''; $('capCntB').style.width = (tot ? Math.max(1, n) / tot * 100 : 0) + '%';
}
function drawCap() {
  if (!cur) return;
  const t = audio.currentTime || 0, k = chapterAt(t);
  $('capCh').textContent = k >= 0 && cur.chapters.length > 1 ? cur.chapters[k].title : cur.title || '';
  if (!cur.words?.length) { if (capShown !== 'none') { capShown = 'none'; $('capLine').textContent = cur.title || ''; $('capPv').textContent = ''; $('capNx').textContent = 'No captions yet: ⋯ → Transcribe adds them.'; } return; }
  const a = Math.max(0, activeWord(t)), [j, e] = sentenceAt(a), key = cur.id + ':' + j;
  const L = $('capLine');
  if (capShown !== key) {
    capShown = key; capAct = -1;
    if (capSt === 'plain') L.textContent = cur.words.slice(j, e + 1).map(w => w.text).join(' ');
    else L.innerHTML = cur.words.slice(j, e + 1).map((w, n) => `<span data-i="${j + n}">${capEsc(w.text)}</span>`).join(' ');
    L.classList.remove('in'); void L.offsetWidth; L.classList.add('in');
    const [nj, ne] = e + 1 < cur.words.length ? sentenceAt(e + 1) : [0, -1];
    $('capNx').textContent = ne >= nj ? cur.words.slice(nj, ne + 1).map(w => w.text).join(' ') : '';
    const [pj, pe] = j > 0 ? sentenceAt(j - 1) : [0, -1];
    $('capPv').textContent = capSt === 'lyric' && pe >= pj ? cur.words.slice(pj, pe + 1).map(w => w.text).join(' ') : '';
    if (capCount) { const ck = cur.id + ':' + j + ':' + k; if (ck !== capCntKey) { capCntKey = ck; capCounter(t, j); } }
  }
  if (capSt !== 'plain' && a !== capAct) { capAct = a; L.querySelectorAll('span[data-i]').forEach(s => { const i = +s.dataset.i; s.className = i < a ? 'sd' : i === a ? 'on' : ''; }); }
}
function drawWave() {
  drawVizFull(); if (!$('vFull').hidden) return;
  if (mode !== 'wave') return;
  if (vizStyle === 'cap') { drawCap(); return; }
  if (vizStyle !== 'wave') { drawViz(sizeCanvas(wv)); return; }
  const d = sizeCanvas(wv); sizeCanvas(ru); const W = wv.width, H = wv.height, t = audio.currentTime || 0, pps = PX_PER_SEC(), cols = THEMES[theme];
  wx.clearRect(0, 0, W, H); wx.fillStyle = '#36363b'; wx.fillRect(0, 0, W, H);
  const p = pk(cur); if (!p) return;
  const bw = pps / BPS, i0 = Math.max(0, Math.floor((t - W / 2 / pps) * BPS)), i1 = Math.min(p.length, Math.ceil((t + W / 2 / pps) * BPS) + 1), mid = H / 2;
  cur.chapters.forEach((c, k) => {
    const x = W / 2 + (c.t - t) * pps; if (x < -2 || x > W + 2) return; wx.fillStyle = CHAP_COLS[k % CHAP_COLS.length]; wx.globalAlpha = .85; wx.fillRect(x - 1 * d, 0, 2 * d, H); wx.globalAlpha = 1;
    wx.font = `600 ${12 * d}px Poppins`; wx.fillStyle = CHAP_COLS[k % CHAP_COLS.length]; wx.fillText(c.title.slice(0, 26), x + 6 * d, 18 * d);
  });
  for (let i = i0; i < i1; i++) {
    const x = W / 2 + (i / BPS - t) * pps, v = p[i], played = i / BPS <= t;
    const h = Math.max(2 * d, v * H * 0.78);
    wx.fillStyle = lerpCol(cols, (v * 0.75 + ((i / p.length) * 0.25))); wx.globalAlpha = played ? 1 : 0.42;
    const w = Math.max(1.5 * d, bw * 0.42); rrect(wx, x - w / 2, mid - h / 2, w, h, w / 2);
  }
  wx.globalAlpha = 1;
  wx.strokeStyle = '#5AA9FF'; wx.lineWidth = 2 * d; wx.beginPath(); wx.moveTo(W / 2, 8 * d); wx.lineTo(W / 2, H); wx.stroke();
  wx.fillStyle = '#5AA9FF'; wx.beginPath(); wx.arc(W / 2, 8 * d, 6 * d, 0, 7); wx.fill();
  const RW = ru.width, RH = ru.height; rx.clearRect(0, 0, RW, RH); rx.strokeStyle = '#666'; rx.fillStyle = '#8e8e93'; rx.lineWidth = 1 * d; rx.font = `500 ${13 * d}px Poppins`; rx.textAlign = 'center';
  const s0 = Math.floor(t - W / 2 / pps), s1 = Math.ceil(t + W / 2 / pps);
  for (let s = s0 * 4; s <= s1 * 4; s++) { const sec = s / 4; if (sec < 0) continue; const x = W / 2 + (sec - t) * pps; const major = s % 4 === 0; rx.beginPath(); rx.moveTo(x, 0); rx.lineTo(x, (major ? 9 : 5) * d); rx.stroke(); if (major) rx.fillText(short(sec), x, 26 * d); }
  rx.fillStyle = '#5AA9FF'; rx.beginPath(); rx.arc(W / 2, 3 * d, 6 * d, 0, 7); rx.fill();
}
const dur = () => (cur && (cur.duration || audio.duration)) || 0;
wv.addEventListener('pointerdown', e => { if (!cur) return; drag = { x: e.clientX, t: audio.currentTime, was: !audio.paused }; audio.pause(); wv.setPointerCapture(e.pointerId); });
wv.addEventListener('pointermove', e => { if (!drag) return; const d = devicePixelRatio || 1; audio.currentTime = clamp(drag.t - (e.clientX - drag.x) * d / PX_PER_SEC(), 0, dur()); });
const endDrag = e => { if (!drag) return; if (e.type === 'pointerup' && Math.abs(e.clientX - drag.x) < 3) { const r = wv.getBoundingClientRect(); const d = devicePixelRatio || 1; audio.currentTime = clamp(audio.currentTime + ((e.clientX - r.left) * d - wv.width / 2) / PX_PER_SEC(), 0, dur()); } if (drag.was) audio.play().catch(() => {}); drag = null; };
wv.addEventListener('pointerup', endDrag); wv.addEventListener('pointercancel', endDrag);
wv.addEventListener('wheel', e => { if (!cur) return; e.preventDefault(); audio.currentTime = clamp(audio.currentTime + (e.deltaX || e.deltaY) * 0.01, 0, dur()); }, { passive: false });

// overview strip with chapter colours
const ov = $('ov'), ox = ov.getContext('2d');
function drawOverview() {
  const d = sizeCanvas(ov), W = ov.width, H = ov.height; ox.clearRect(0, 0, W, H);
  const p = pk(cur); if (!p) return; const n = Math.floor(W / (3 * d)), cols = THEMES[theme], t = audio.currentTime || 0, du = cur.duration || 1;
  cur.chapters.forEach((c, k) => { const x0 = c.t / du * W, x1 = (cur.chapters[k + 1]?.t ?? du) / du * W; ox.fillStyle = CHAP_COLS[k % CHAP_COLS.length]; ox.globalAlpha = .13; ox.fillRect(x0, 0, x1 - x0, H); ox.globalAlpha = 1; ox.fillRect(x0, 0, 2 * d, H); });
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i / n * p.length), b = Math.max(a + 1, Math.floor((i + 1) / n * p.length)); let m = 0; for (let j = a; j < b; j++) m = Math.max(m, p[j] || 0);
    const x = i * 3 * d, h = Math.max(1.5 * d, m * H * 0.8); ox.fillStyle = lerpCol(cols, i / n); ox.globalAlpha = (i / n * du <= t) ? 1 : 0.4; ox.fillRect(x, (H - h) / 2, 2 * d, h);
  }
  ox.globalAlpha = 1; ox.fillStyle = '#fff'; ox.fillRect(t / du * W - 1 * d, 0, 2 * d, H);
}
$('ovWrap').addEventListener('pointerdown', e => { if (!cur) return; const r = ov.getBoundingClientRect(); audio.currentTime = clamp((e.clientX - r.left) / r.width, 0, 1) * dur(); });

// ---------- chapters ----------
// tapping a chapter jumps there and plays
// works from silence too: starts playback straight away (iPhone needs that inside the tap), then lands on the spot once the audio is ready
let pendingSeek = null;
function seekTo(t) {
  if (!cur) return; pendingSeek = t;
  try { audio.currentTime = t; } catch { /* not loaded yet */ }
  if (audio.readyState >= 1 && Math.abs(audio.currentTime - t) < 0.5) { pendingSeek = null; return; }
  const land = () => { if (pendingSeek == null) return; const want = pendingSeek; pendingSeek = null; audio.currentTime = want; };
  audio.addEventListener('loadedmetadata', land, { once: true }); audio.addEventListener('canplay', land, { once: true });
}
function playFrom(t) {
  if (!cur || !audio.src) return;
  seekTo(t);
  if (audio.paused) audio.play().catch(err => status('Tap play again to start (' + err.message + ').', true));
}
function chapterAt(t) { if (!cur) return -1; let k = -1; cur.chapters.forEach((c, i) => { if (c.t <= t + 0.01) k = i; }); return k; }
function renderChapters() {
  const L = $('clist'); L.innerHTML = ''; if (!cur) return; const own = isOwn(cur);
  cur.chapters.sort((a, b) => a.t - b.t);
  cur.chapters.forEach((c, k) => {
    const d = document.createElement('div'); d.className = 'chap'; d.style.setProperty('--c', CHAP_COLS[k % CHAP_COLS.length]); d.dataset.k = k;
    d.innerHTML = `<div class="n">${k + 1}</div><div style="flex:1;min-width:0"><div class="t"></div><div class="tm">${short(c.t)}</div></div><button class="cfav${chFavIdx(cur.id, c.t) >= 0 ? ' on' : ''}" type="button" title="Favourite this chapter" aria-label="Favourite this chapter" aria-pressed="${chFavIdx(cur.id, c.t) >= 0}">${chFavIdx(cur.id, c.t) >= 0 ? '★' : '☆'}</button><button class="del add" title="Add to a playlist">+</button>${own ? '<button class="del" title="Delete">✕</button>' : ''}`;
    const tt = d.querySelector('.t'); tt.textContent = c.title;
    d.querySelector('.cfav').onclick = e => { e.stopPropagation(); const nx = cur.chapters[k + 1]; toggleChFav({ m: cur.id, t0: c.t, t1: nx ? nx.t : null, title: c.title }); };
    d.querySelector('.add').onclick = e => { e.stopPropagation(); const nx = cur.chapters[k + 1]; openAddPl({ m: cur.id, t0: c.t, t1: nx ? nx.t : null, label: `${cur.title} · ${c.title}` }); };
    d.onclick = () => { if (tt.isContentEditable) return; playFrom(c.t); };
    if (own) {
      tt.ondblclick = e => { e && e.stopPropagation && e.stopPropagation(); tt.contentEditable = 'true'; tt.focus(); document.getSelection().selectAllChildren(tt); };
      tt.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); tt.blur(); } };
      tt.onblur = () => { tt.contentEditable = 'false'; c.title = tt.textContent.trim() || c.title; save(); renderTranscript(); renderLib(); };
      d.querySelector('.del:not(.add)').onclick = e => { e.stopPropagation(); cur.chapters.splice(k, 1); if (!cur.chapters.length) cur.chapters.push({ t: 0, title: 'Start' }); save(); renderChapters(); renderTranscript(); drawOverview(); renderLib(); };
    }
    L.appendChild(d);
  });
  lastChap = -2;
}
function addChapter() {
  if (!cur || !isOwn(cur)) return; const t = audio.currentTime; if (cur.chapters.some(c => Math.abs(c.t - t) < 1)) return;
  const w = cur.words.find(w => w.start >= t - 0.3); const title = w ? cur.words.slice(cur.words.indexOf(w), cur.words.indexOf(w) + 5).map(x => x.text).join(' ').replace(/[,.;:!?]+$/, '') : 'Chapter at ' + short(t);
  cur.chapters.push({ t, title }); save(); renderChapters(); renderTranscript(); drawOverview(); renderLib();
  const k = cur.chapters.findIndex(c => c.t === t); const el = $('clist').querySelector(`[data-k="${k}"] .t`); if (el && el.ondblclick) el.ondblclick(new Event('dblclick'));
}
$('addch').onclick = addChapter;
// ---------- transcript ----------
let wordEls = [];
function renderTranscript() {
  const T = $('tx'); T.innerHTML = ''; wordEls = [];
  if (!cur) return;
  dispSt = [];
  if (!cur.words.length) {
    T.innerHTML = (txing === cur || txQueue.includes(cur))
      ? `<div class="empty">Transcribing in the background…<br>The words will appear here and light up as it plays.</div>`
      : isOwn(cur)
      ? `<div class="empty">No transcript yet.<br>Tap <b>⋯</b> on the memo in your list and choose <b>Transcribe</b> to turn the audio into text that lights up as it plays.<br><br><span style="font-size:15px">Runs privately on your device. The first time it downloads a speech model.${lowPower && cur.duration > 600 ? '<br>Long tracks transcribe best on a computer. Or paste your written script in Settings.' : ''}</span></div>`
      : `<div class="empty">No transcript for this memo yet.</div>`;
    return;
  }
  const chStarts = cur.chapters.map(c => c.t); let ci = 0, p = null; const hasLines = cur.words.some(w => w.p);
  const frag = document.createDocumentFragment();
  cur.words.forEach((w, i) => {
    const prev = cur.words[i - 1];
    while (ci < chStarts.length && chStarts[ci] <= w.start + 0.25) { const h = document.createElement('div'); h.className = 'ch'; const c = cur.chapters[ci]; h.textContent = `${ci + 1}. ${c.title}`; h.onclick = () => playFrom(c.t); frag.appendChild(h); p = null; ci++; }
    if (!p || (hasLines ? w.p : (prev && w.start - prev.end > 1.1 && /[.!?]$/.test(prev.text)))) { p = document.createElement('p'); frag.appendChild(p); }
    const s = document.createElement('span'); s.className = 'w'; s.textContent = w.text; s.onclick = () => { audio.currentTime = Math.max(0, w.start - 0.05); showRepBar(i); };
    p.appendChild(s); p.appendChild(document.createTextNode(' ')); wordEls.push(s);
  });
  T.appendChild(frag);
  dispSt = displayStarts(cur.words, cur.peaks, BPS); markFavs();
  lastW = -2; applySearch(false);
}
let lastW = -2, lastChap = -2, dispSt = [];
// a word lights up just as it is heard (the small lead covers the screen's own delay)
function activeWord(t) { const W = dispSt; t += 0.06; let lo = 0, hi = W.length - 1, a = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (W[m] <= t) { a = m; lo = m + 1; } else hi = m - 1; } return a; }
function updateTranscript() {
  if (!cur || !cur.words.length || mode !== 'tx') return; const t = audio.currentTime; const a = activeWord(t);
  if (a === lastW) return;
  const lo = Math.min(a, lastW), hi = Math.max(a, lastW);
  if (lastW < -1 || Math.abs(a - lastW) > 60) { wordEls.forEach((el, i) => { el.classList.toggle('past', i < a); el.classList.toggle('now', i === a); }); }
  else for (let i = Math.max(0, lo); i <= hi; i++) { const el = wordEls[i]; if (!el) continue; el.classList.toggle('past', i < a); el.classList.toggle('now', i === a); }
  lastW = a; scrollToActive(false);
}
let userScrollUntil = 0;
$('tx').addEventListener('wheel', () => userScrollUntil = performance.now() + 3500, { passive: true });
$('tx').addEventListener('touchmove', () => userScrollUntil = performance.now() + 3500, { passive: true });
function scrollToActive(force) {
  if (mode !== 'tx' || lastW < 0) return; if (!force && performance.now() < userScrollUntil) return; const el = wordEls[lastW]; if (!el) return; const T = $('tx');
  const y = el.offsetTop - T.clientHeight * 0.3; if (force || Math.abs(T.scrollTop - y) > T.clientHeight * 0.12) T.scrollTo({ top: y, behavior: force ? 'auto' : 'smooth' });
}

// ---------- search in the transcript ----------
const search = { q: '', hits: [], i: -1 };
$('q').addEventListener('input', () => { search.q = $('q').value.trim(); $('sbar').classList.toggle('has', !!search.q); applySearch(true); });
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') closeSearch(); });
$('qn').onclick = () => step(1); $('qp').onclick = () => step(-1);
// the search bar stays a small icon until you need it
function closeSearch() { $('q').value = ''; search.q = ''; $('sbar').classList.remove('has'); $('sbar').classList.add('mini'); applySearch(false); $('q').blur(); }
$('sOpen').onclick = () => { $('sbar').classList.remove('mini'); $('q').focus(); };
$('sClose').onclick = closeSearch;
$('q').addEventListener('blur', () => setTimeout(() => { if (!$('q').value.trim() && document.activeElement !== $('q')) $('sbar').classList.add('mini'); }, 150));
function applySearch(jumpFirst) {
  wordEls.forEach(el => el.classList.remove('hit', 'cur')); search.hits = []; search.i = -1;
  if (!search.q || !cur) { $('qc').textContent = ''; return; }
  if (!cur.words.length) { $('qc').textContent = 'no text'; return; }
  const qs = norm(search.q).split(/\s+/).filter(Boolean), W = cur.words.map(w => norm(w.text));
  for (let i = 0; i < W.length; i++) {
    let ok = true; for (let k = 0; k < qs.length; k++) { const w = W[i + k]; if (w === undefined) { ok = false; break; } if (k === qs.length - 1 ? !w.startsWith(qs[k]) : w !== qs[k]) { ok = false; break; } }
    if (ok) { search.hits.push(i); for (let k = 0; k < qs.length; k++) wordEls[i + k]?.classList.add('hit'); }
  }
  $('qc').textContent = search.hits.length ? `${search.hits.length}` : '0';
  if (jumpFirst && search.hits.length) { if (mode !== 'tx') setMode('tx'); const t = audio.currentTime; const k = search.hits.findIndex(i => cur.words[i].start >= t - 0.5); go(k < 0 ? 0 : k, false); }
}
function step(d) { if (!search.hits.length) return; if (mode !== 'tx') setMode('tx'); go((search.i + d + search.hits.length) % search.hits.length, true); }
function go(k, seek) {
  wordEls.forEach(el => el.classList.remove('cur')); search.i = k; const i = search.hits[k]; const n = norm(search.q).split(/\s+/).filter(Boolean).length;
  for (let j = 0; j < n; j++) wordEls[i + j]?.classList.add('cur'); $('qc').textContent = `${k + 1}/${search.hits.length}`;
  const el = wordEls[i]; const T = $('tx'); T.scrollTop = el.offsetTop - T.clientHeight * 0.3; userScrollUntil = performance.now() + 2500; if (seek) audio.currentTime = Math.max(0, cur.words[i].start - 0.3);
}

// ---------- transcription (Whisper, runs in the browser) ----------
const workerSrc = `
import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';
let asr=null, cur='', dev='wasm';
async function load(m,d){ asr=await pipeline('automatic-speech-recognition', m, { device:d, progress_callback:p=>self.postMessage({type:'progress',p}) }); cur=m; dev=d; }
self.onmessage=async e=>{
  const { audio, model } = e.data;
  try{
    let d='wasm'; try{ if(navigator.gpu && await navigator.gpu.requestAdapter()) d='webgpu'; }catch(_){}
    if(!asr||cur!==model){ try{ await load(model,d); }catch(err){ if(d!=='wasm') await load(model,'wasm'); else throw err; } }
    self.postMessage({type:'status',text:'Listening...'});
    const o={chunk_length_s:30,stride_length_s:5}; let out, mode='word';
    try{ out=await asr(audio,{...o,return_timestamps:'word'}); }catch(err){ mode='segment'; out=await asr(audio,{...o,return_timestamps:true}); }
    self.postMessage({type:'done',mode,chunks:out.chunks||[]});
  }catch(err){ self.postMessage({type:'error',message:String(err&&err.message||err)}); }
};`;
let worker = null, txing = null; // the memo being transcribed right now
const txQueue = [];
const busyFor = t => !!t && txing === t;
function updateMain() {
  // the big button is always ☆ FAVOURITE: the line you're hearing, or (no transcript yet) the chapter you're in
  const b = $('mainBtn'); b.disabled = !cur; b.classList.add('fav');
  if (!cur) { b.textContent = '☆ FAVOURITE'; return; }
  let on = false;
  if (cur.words.length) { const sn = justHeard(); on = !!sn && favIndex(sn[0], sn[1]) >= 0; }
  else { const mo = curMoment(); on = !!mo && favIndex(mo.j, mo.k) >= 0; }
  b.textContent = on ? '★ FAVOURITED' : '☆ FAVOURITE';
}
// no transcript: favourite the chapter you're in, or the half minute around now
function curMoment() {
  if (!cur) return null; const t = audio.currentTime || 0;
  if (cur.chapters.length > 1) { const k = Math.max(0, chapterAt(t)), c = cur.chapters[k], n = cur.chapters[k + 1]; return { j: 'ch', k, t0: c.t, t1: n ? n.t : (cur.duration || c.t + 60), text: c.title }; }
  const t0 = Math.max(0, Math.floor((t - 5) / 30) * 30); return { j: 'at', k: t0, t0, t1: t0 + 30, text: `${cur.title} at ${short(t0)}` };
}
function toggleMoment() {
  const mo = curMoment(); if (!mo) return; const x = favIndex(mo.j, mo.k);
  if (x >= 0) { favs.splice(x, 1); toast('Removed from favourites.', false, 2000); }
  else { favs.unshift({ m: cur.id, ...mo }); toast('Saved to favourites ★', false, 5000, { label: 'See all', run: openFavs }); }
  localStorage.setItem(favKey(), JSON.stringify(favs)); renderLib(); if ($('favDlg').classList.contains('open')) renderFavDlg(); updateMain();
}
$('mainBtn').onclick = () => { if (!cur) return; if (cur.words.length) { const sn = justHeard(); if (sn) toggleFav(sn[0], sn[1]); updateMain(); return; } toggleMoment(); };
function prog(p) { $('prog').style.display = p == null ? 'none' : 'block'; $('prog').firstChild.style.width = (p || 0) + '%'; }
// automatic transcription, like Voice Memos: every new memo joins a queue and is transcribed in the background
// phones and small tablets: transcribing a long track by itself can freeze the app, so only short ones run automatically
const lowPower = matchMedia('(pointer:coarse)').matches || (navigator.deviceMemory && navigator.deviceMemory <= 4);
function enqueueTranscribe(t, auto, force) {
  if (!t || !isOwn(t) || (t.words.length && !force) || txing === t || txQueue.includes(t)) return;
  if (auto && (t._txFailed || (lowPower && t.duration > 600))) return;
  txQueue.push(t); renderLib(); updateMain(); pumpTx(auto);
}
async function pumpTx(auto) {
  if (txing || !txQueue.length) return;
  const t = txQueue.shift(); txing = t; renderLib(); updateMain(); if (cur === t) renderTranscript();
  try { await transcribe(t, auto); } catch { /* reported in transcribe */ }
  txing = null; renderLib(); updateMain(); pumpTx(true);
}
function transcribe(t, auto) {
  return new Promise(async resolve => {
    const here = () => cur === t; // only show progress for the memo on screen
    const st = (m, err) => { t._txMsg = m; if (here()) status(m, err); };
    const pg = p => { if (here()) prog(p); };
    let fake = null;
    const finish = () => { clearInterval(fake); t._txMsg = ''; pg(null); resolve(); };
    const fail = msg => { t._txFailed = true; finish(); if (here()) status('Transcription failed (' + msg + '). To try again, tap ⋯ on the memo in your list and choose Transcribe. The first run needs internet to download the speech model.', true); else toast(`Could not transcribe "${t.title}": ${msg}`, true); };
    try {
      st('Preparing audio for the transcript…'); pg(3);
      // decode straight to 16 kHz mono: a fraction of the memory of full quality, so phones cope better
      const ab = await new OfflineAudioContext(1, 16000, 16000).decodeAudioData(await (await getBlob(t)).arrayBuffer());
      let pcm = ab.getChannelData(0);
      if (ab.numberOfChannels > 1) { const r = ab.getChannelData(1), m = new Float32Array(pcm.length); for (let i = 0; i < m.length; i++) m[i] = (pcm[i] + r[i]) / 2; pcm = m; } else pcm = pcm.slice();
      if (!worker) worker = new Worker(URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' })), { type: 'module' });
      const files = {};
      worker.onmessage = e => {
        const m = e.data;
        if (m.type === 'progress' && m.p.status === 'progress' && m.p.total) { files[m.p.file] = [m.p.loaded, m.p.total]; const L = Object.values(files).reduce((a, b) => a + b[0], 0), T = Object.values(files).reduce((a, b) => a + b[1], 0); pg(5 + 60 * L / T); st(`Downloading the speech model, first time only: ${(L / 1e6).toFixed(0)} of ${(T / 1e6).toFixed(0)} MB`); }
        if (m.type === 'status') {
          const mins = Math.max(1, Math.round(ab.duration / 60 / 3));
          st(`Transcribing… about ${mins} minute${mins === 1 ? '' : 's'}. You can keep listening.`); let p = 66; fake = setInterval(() => { p = Math.min(96, p + 0.4); pg(p); }, 500);
        }
        if (m.type === 'done') {
          let list = []; if (m.mode === 'word') list = m.chunks.map(c => ({ text: c.text.trim(), start: c.timestamp[0], end: c.timestamp[1] ?? c.timestamp[0] + 0.3 }));
          else m.chunks.forEach(c => list.push(...spread(c.text, c.timestamp[0], c.timestamp[1] ?? c.timestamp[0] + 3)));
          setWords(t, list.filter(w => w.text && !/^[\[(].*[\])]$/.test(w.text)), true);
          finish();
          const msg = t.words.length ? `Transcript ready: ${t.words.length} words in ${t.chapters.length} chapters ✓` : 'No speech found in this track.';
          if (here()) { status(msg); setTimeout(() => { if (!t._txMsg) status(''); }, 4000); if (!auto) setMode('tx'); }
          else if (t.words.length) toast(`"${t.title}" is transcribed ✓`);
        }
        if (m.type === 'error') fail(m.message);
      };
      worker.onerror = e => fail(e.message || 'could not start');
      st('Loading the speech model…'); worker.postMessage({ audio: pcm, model }, [pcm.buffer]);
    } catch (err) { fail(err.message || String(err)); }
  });
}
// fromAsr: words came from speech recognition. If the memo has a written script, use the script's words, timed to these.
function setWords(t, list, fromAsr) {
  if (!isOwn(t)) return;
  let words = list.map(w => ({ text: w.text, start: +w.start, end: +w.end, ...(w.p ? { p: 1 } : {}) })).sort((a, b) => a.start - b.start);
  let chapters = null;
  if (fromAsr && t.description) {
    const sc = parseScript(t.description);
    if (sc.words.length) { words = alignToAsr(sc.words, words).map(w => ({ text: w.text, start: w.start, end: w.end, ...(w.p ? { p: 1 } : {}) })); chapters = scriptChapters(words, sc.headings); }
  }
  t.words = words; t._text = null; t.chapters = chapters || transcriptChapters(t.words); save(t, true).catch(() => {}); renderLib();
  if (cur === t) { renderChapters(); renderTranscript(); drawOverview(); updateMain(); }
}
// paste the written script: exact words, timed to the voice; heading lines become chapters
function applyScript(t, text) {
  const sc = parseScript(text); if (!sc.words.length) return;
  t.description = text.trim();
  let timed, how;
  if (t.words.length) { timed = alignToAsr(sc.words, t.words); how = 'matched to the voice'; }
  else { timed = spreadOverVoice(sc.words, t.peaks, t.duration, BPS); how = 'placed roughly for now. They will be matched to the voice when the transcript finishes'; }
  t.words = timed.map(w => ({ text: w.text, start: w.start, end: w.end, ...(w.p ? { p: 1 } : {}) })); t._text = null;
  t.chapters = scriptChapters(t.words, sc.headings) || transcriptChapters(t.words);
  save(t, true).catch(() => {}); renderLib();
  if (cur === t) { renderChapters(); renderTranscript(); drawOverview(); updateMain(); setMode('tx'); }
  toast(`Script added: ${t.words.length} words in ${t.chapters.length} chapters, ${how}.`, false, 6000);
  if (!sc.words.length || how.startsWith('placed')) enqueueTranscribe(t, true, true); // get real timings from the voice
}
function spread(text, a, b) { const ws = text.trim().split(/\s+/).filter(Boolean), wt = ws.map(w => w.length + 2), tot = wt.reduce((x, y) => x + y, 0) || 1; let t = a; return ws.map((w, i) => { const d = (b - a) * wt[i] / tot; const o = { text: w, start: t, end: t + d * 0.9 }; t += d; return o; }); }

// paste your own script (spread over speech, using the waveform to skip pauses)
$('pasteBtn').onclick = () => {
  if (!cur || !isOwn(cur)) return; $('pop').classList.remove('open');
  $('scriptTxt').value = cur.description || ''; $('scriptDlg').classList.add('open'); setTimeout(() => $('scriptTxt').focus(), 50);
};
$('scriptGo').onclick = () => { const v = $('scriptTxt').value; if (!v.trim()) { $('scriptTxt').focus(); return; } $('scriptDlg').classList.remove('open'); applyScript(cur, v); };
$('scriptClose').onclick = () => $('scriptDlg').classList.remove('open');
$('scriptDlg').onclick = e => { if (e.target.id === 'scriptDlg') $('scriptDlg').classList.remove('open'); };
const tsec = s => { const m = s.trim().replace(',', '.').split(':').map(Number); return m.length === 3 ? m[0] * 3600 + m[1] * 60 + m[2] : m[0] * 60 + m[1]; };
function importSRT(txt) {
  if (!cur) return alert('Add the audio first, then the transcript.'); if (!isOwn(cur)) return alert('This memo is shared with you, so it is play only.');
  const list = []; const re = /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})[^\n]*\n([\s\S]*?)(?=\n\s*\n|$)/g; let m;
  while ((m = re.exec(txt.replace(/\r/g, '')))) list.push(...spread(m[3].replace(/<[^>]+>/g, '').replace(/\n/g, ' '), tsec(m[1]), tsec(m[2])));
  if (list.length) { setWords(cur, list); setMode('tx'); } else alert('No captions found in that file.');
}
$('rechapBtn').onclick = () => {
  if (!cur || !isOwn(cur)) return; $('pop').classList.remove('open');
  if (!cur.words.length) { toast('Transcribe this memo first, then chapters can be rebuilt from the words.'); return; }
  if (!confirm(`Replace the ${cur.chapters.length} chapters on "${cur.title}" with new ones made from the transcript? Renamed chapters will be lost.`)) return;
  cur.chapters = transcriptChapters(cur.words); save(cur, true).catch(() => {}); renderChapters(); renderTranscript(); drawOverview(); renderLib();
  toast(`Rebuilt into ${cur.chapters.length} chapters ✓`);
};
$('srtBtn').onclick = () => $('srtFile').click(); $('srtFile').onchange = e => { e.target.files[0] && e.target.files[0].text().then(importSRT); e.target.value = ''; };
function dl(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
const dlText = (text, name) => dl(new Blob([text], { type: 'text/plain' }), name);
$('expTxt').onclick = () => { if (!cur || !cur.words.length) return; const out = []; let ci = 0, line = []; cur.words.forEach(w => { while (ci < cur.chapters.length && cur.chapters[ci].t <= w.start + 0.25) { if (line.length) { out.push(line.join(' ')); line = []; } out.push(`\n[${short(cur.chapters[ci].t)}] ${cur.chapters[ci].title}\n`); ci++; } line.push(w.text); }); out.push(line.join(' ')); dlText(`${cur.title}\n${out.join('\n')}\n`, cur.title + '.txt'); };
$('expSrt').onclick = () => {
  if (!cur || !cur.words.length) return; const f = s => { const ms = Math.round(s * 1000); return `${pad(Math.floor(ms / 3.6e6))}:${pad(Math.floor(ms / 6e4) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`; };
  const g = []; let c = null; cur.words.forEach(w => { if (!c || c.w.length >= 7 || w.start - c.e > 0.8) { c = { s: w.start, e: w.end, w: [] }; g.push(c); } c.w.push(w.text); c.e = w.end; });
  dlText(g.map((c, i) => `${i + 1}\n${f(c.s)} --> ${f(c.e)}\n${c.w.join(' ')}\n`).join('\n'), cur.title + '.srt');
};

// ---------- main loop ----------
let favTick = 0, ovTick = 0, looping = false;
// if something goes wrong, say what it was (so it can be fixed) and keep the player running
const seenErr = new Set();
function reportErr(err) {
  const m = String((err && (err.message || err.reason && err.reason.message)) || err || 'unknown');
  console.error(err); if (seenErr.has(m)) return; seenErr.add(m);
  status('Something went wrong: ' + m.slice(0, 140) + '. Tell PT what this says.', true);
}
addEventListener('error', e => reportErr(e.error || e.message));
addEventListener('unhandledrejection', e => reportErr(e.reason));
function loop() {
  requestAnimationFrame(loop); // keep going even if one frame fails
  try { frame(); } catch (err) { reportErr(err); }
}
function frame() {
  if (cur) {
    const t = audio.currentTime; $('clock').textContent = clockFmt(t);
    const k = chapterAt(t); if (k !== lastChap) { lastChap = k; $('chapnow').textContent = k >= 0 && cur.chapters.length > 1 ? `Chapter ${k + 1} · ${cur.chapters[k].title}` : ''; $('clist').querySelectorAll('.chap').forEach(el => el.classList.toggle('on', +el.dataset.k === k)); updateMediaSession(); }
    if (repeatMode === 'ch' && !pl && !rep && !audio.paused && k >= 0) { const end = cur.chapters[k + 1]?.t ?? cur.duration; if (t >= end - 0.05) audio.currentTime = cur.chapters[k].t; }
    if (++favTick % 15 === 0) updateMain();
    tickStats(t); tickPlaylist(t); tickRep(t); if (!$('reader').hidden) tickReader(t);
    updateTranscript(); if (++ovTick % 6 === 0) drawOverview();
  }
  drawWave(); updateLibRow();
}
addEventListener('resize', drawOverview);
audio.addEventListener('seeked', () => { userScrollUntil = 0; lastW = -2; updateTranscript(); scrollToActive(true); drawOverview(); });

// ---------- converter + compressor ----------
const PRESETS = { voice: { ch: 1, sr: 22050, kbps: 64 }, standard: { ch: 1, sr: 44100, kbps: 96 }, music: { ch: 2, sr: 44100, kbps: 128 }, high: { ch: 2, sr: 44100, kbps: 192 } };
const KBPS = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const cvs = { file: null, dur: 0, preset: 'standard', fmt: 'mp3', ab: null };
// settings for a preset, lowered if needed to fit under fitMB
function settingsFor(preset, duration, fitMB) {
  const p = { ...PRESETS[preset] };
  if (fitMB && duration) {
    const k = fitMB * MB * 0.96 * 8 / duration / 1000;
    const pick = [...KBPS].reverse().find(x => x <= k) || 32; if (pick < p.kbps) p.kbps = pick; if (p.kbps <= 64) p.ch = 1; if (p.kbps <= 48) p.sr = 22050; if (p.kbps <= 32) p.sr = 16000;
  }
  return p;
}
function openConverter(f) {
  $('cv').classList.add('open'); $('cvMsg').textContent = ''; $('cvBar').style.display = 'none';
  $('cvLead').textContent = 'Shrink big recordings, or turn any audio or video file into MP3 or WAV. Everything happens on this device. New memos are compressed with Standard automatically.';
  if (f) cvLoad(f); else { cvs.file = null; cvs.ab = null; cvs.dur = 0; $('cvInfo').textContent = ''; $('cvGo').disabled = $('cvAdd').disabled = true; cvEstimate(); }
}
$('cv').onclick = e => { if (e.target.id === 'cv') $('cv').classList.remove('open'); };
$('cvCancel').onclick = () => $('cv').classList.remove('open');
async function cvLoad(f) {
  cvs.file = f; cvs.ab = null; $('cvInfo').textContent = `${f.name} · ${mb(f.size)} · reading...`; $('cvGo').disabled = $('cvAdd').disabled = true;
  try {
    cvs.ab = await decode(f); cvs.dur = cvs.ab.duration;
    $('cvInfo').textContent = `${f.name} · ${mb(f.size)} · ${short(cvs.dur)} long`; $('cvGo').disabled = $('cvAdd').disabled = false; cvEstimate();
  } catch (err) { $('cvInfo').textContent = `${f.name}: this file's audio could not be read (${err.message || 'unsupported format'}).`; }
}
const cvSettings = () => settingsFor(cvs.preset, cvs.dur, $('cvFitOn').checked && cvs.fmt === 'mp3' ? +$('cvFit').value : 0);
function cvEstimate() {
  if (!cvs.dur) { $('cvEst').textContent = '-'; return; } const p = cvSettings();
  const bytes = cvs.fmt === 'mp3' ? p.kbps * 1000 / 8 * cvs.dur : p.sr * p.ch * 2 * cvs.dur + 44;
  const saved = cvs.file ? Math.round((1 - bytes / cvs.file.size) * 100) : 0;
  $('cvEst').textContent = mb(bytes); $('cvEstL').textContent = cvs.fmt === 'mp3' ? `Estimated size (${p.ch === 1 ? 'mono' : 'stereo'}, ${p.kbps} kbps)${saved > 0 ? ` · ${saved}% smaller` : ''}` : `Estimated size (WAV, ${p.ch === 1 ? 'mono' : 'stereo'})`;
  if ($('cvFitOn').checked && cvs.fmt === 'mp3' && bytes > +$('cvFit').value * MB) $('cvEstL').textContent += ' · too long to fit, this is the smallest';
  if (bytes > MAX_FILE) $('cvEstL').textContent += ' · over the 50 MB upload limit';
}
$('convBtn').onclick = () => { $('pop').classList.remove('open'); openConverter(null); };
$('cvPick').onclick = () => $('cvFile').click();
$('cvFile').onchange = e => { if (e.target.files[0]) cvLoad(e.target.files[0]); e.target.value = ''; };
$('cvPick').addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); dragN = 0; document.body.classList.remove('dragging'); const f = e.dataTransfer.files[0]; if (f) cvLoad(f); });
document.querySelectorAll('#cvPresets .pre').forEach(b => b.onclick = () => { cvs.preset = b.dataset.p; document.querySelectorAll('#cvPresets .pre').forEach(x => x.classList.toggle('on', x === b)); cvEstimate(); });
document.querySelectorAll('#cvFmt button').forEach(b => b.onclick = () => { cvs.fmt = b.dataset.v; document.querySelectorAll('#cvFmt button').forEach(x => x.classList.toggle('on', x === b)); cvEstimate(); });
['cvFitOn', 'cvFit'].forEach(id => $(id).addEventListener('input', cvEstimate));
$('cvGo').onclick = () => cvRun(false); $('cvAdd').onclick = () => cvRun(true);

function wavBlob(chs, sr) {
  const n = chs[0].length, c = chs.length, buf = new ArrayBuffer(44 + n * c * 2), v = new DataView(buf); const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * c * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true); v.setUint32(24, sr, true); v.setUint32(28, sr * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * c * 2, true);
  let o = 44; for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) { const s = Math.max(-1, Math.min(1, chs[k][i])); v.setInt16(o, s < 0 ? s * 32768 : s * 32767, true); o += 2; }
  return new Blob([buf], { type: 'audio/wav' });
}
// resample, optionally trim silence and even out volume, then encode (MP3 in a Web Worker, or WAV)
async function compress(ab, p, { trim, norm: normalize, fmt }, onP = () => {}) {
  const ch = Math.min(p.ch, ab.numberOfChannels), off = new OfflineAudioContext(ch, Math.ceil(ab.duration * p.sr), p.sr);
  const s = off.createBufferSource(); s.buffer = ab; s.connect(off.destination); s.start(); const r = await off.startRendering();
  let chs = [...Array(ch)].map((_, k) => r.getChannelData(k));
  if (trim) {
    const th = 0.012, padS = Math.floor(0.3 * p.sr), L = chs[0]; let a = 0, b = L.length - 1; while (a < b && Math.abs(L[a]) < th && (!chs[1] || Math.abs(chs[1][a]) < th)) a++; while (b > a && Math.abs(L[b]) < th && (!chs[1] || Math.abs(chs[1][b]) < th)) b--;
    a = Math.max(0, a - padS); b = Math.min(L.length, b + padS); if (b - a > p.sr) chs = chs.map(c => c.subarray(a, b));
  }
  if (normalize) { let pk = 0; chs.forEach(c => { for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > pk) pk = v; } }); if (pk > 0.01) { const g = 0.89 / pk; chs = chs.map(c => { const o = new Float32Array(c.length); for (let i = 0; i < c.length; i++) o[i] = c[i] * g; return o; }); } else chs = chs.map(c => new Float32Array(c)); }
  else chs = chs.map(c => new Float32Array(c));
  onP(0.1);
  if (fmt === 'wav') return wavBlob(chs, p.sr);
  return new Promise((res, rej) => {
    const wk = new Worker('/mp3-worker.js');
    wk.onmessage = e => { if (e.data.type === 'p') onP(0.1 + 0.9 * e.data.p); else { wk.terminate(); onP(1); res(new Blob(e.data.out, { type: 'audio/mpeg' })); } };
    wk.onerror = e => { wk.terminate(); rej(new Error(e.message || 'encoder failed')); };
    wk.postMessage({ chs, sr: p.sr, kbps: p.kbps }, chs.map(c => c.buffer));
  });
}
async function cvRun(addToLib) {
  if (!cvs.ab) return; const p = cvSettings(), bar = $('cvBar'), msg = $('cvMsg'); bar.style.display = 'block'; bar.firstChild.style.width = '5%'; $('cvGo').disabled = $('cvAdd').disabled = true; msg.textContent = 'Preparing...';
  try {
    const blob = await compress(cvs.ab, p, { trim: $('cvTrim').checked, norm: $('cvNorm').checked, fmt: cvs.fmt }, x => { bar.firstChild.style.width = (5 + 95 * x) + '%'; msg.textContent = `Compressing... ${Math.round(x * 100)}%`; });
    const ext = cvs.fmt === 'wav' ? 'wav' : 'mp3';
    const name = cvs.file.name.replace(/\.[^.]+$/, '') + (cvs.fmt === 'mp3' ? `_${p.kbps}k` : '') + '.' + ext;
    const out = new File([blob], name, { type: blob.type });
    msg.textContent = `Done: ${mb(cvs.file.size)} → ${mb(out.size)} (${Math.max(0, Math.round((1 - out.size / cvs.file.size) * 100))}% smaller).`;
    if (addToLib) {
      if (out.size > MAX_FILE) { msg.textContent += ' That is still over the 50 MB limit, so it cannot be added. Try a smaller preset.'; }
      else { $('cv').classList.remove('open'); const before = cvs.file.size; queue = queue.then(() => addFile(out, true)).then(() => {}); toast(`Compressed ${mb(before)} → ${mb(out.size)}. Adding…`); }
    } else dl(out, name);
  } catch (err) { msg.textContent = 'Could not convert: ' + (err.message || err); }
  $('cvGo').disabled = $('cvAdd').disabled = false; setTimeout(() => bar.style.display = 'none', 1500);
}

// ---------- boot ----------
(async () => {
  if (!configured) { showAuth('MemoPad is not set up yet: the Supabase settings are missing.'); $('authGo').disabled = $('authGoogle').disabled = true; return; }
  const { data: { session } } = await supabase.auth.getSession();
  if (session) start(session.user);
  else {
    // a shared link opened by someone not signed in: if that memo is public, go straight to the no-sign-up player
    const d = (() => { try { return JSON.parse(sessionStorage.getItem('mp.deep')); } catch { return null; } })();
    if (d && d.m) { const { data } = await supabase.from(TABLE).select('id').eq('id', d.m).eq('is_public', true).maybeSingle(); if (data) { location.replace(`/listen.html?id=${d.m}${d.t ? '&t=' + d.t : ''}`); return; } }
    showAuth(d && d.m ? 'Sign in to listen to this memo. (Its owner has not made it public.)' : undefined);
  }
  supabase.auth.onAuthStateChange((ev, s) => {
    setTimeout(() => { // never await Supabase inside this callback
      if (ev === 'SIGNED_OUT') { user = null; tracks = []; cur = null; audio.pause(); showAuth(); }
      else if (s && s.user && (!user || user.id !== s.user.id)) start(s.user);
    }, 0);
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
})();


// ---------- repeat: off, the whole track, or the current chapter ----------
const repeatMode = 'off'; // repeat options were removed at Kheron's request (2026-11-05)
localStorage.removeItem('mp.repeat');

// ---------- offline: memos whose audio is saved on this device ----------
let offline = new Set();
function keepOffline(t, b) { audioPut(t.id, b).then(() => { if (!offline.has(t.id)) { offline.add(t.id); renderLib(); updateOffBtn(); } }); }
function updateOffBtn() { const b = $('offBtn'); if (!cur) return; b.textContent = offline.has(cur.id) ? 'Saved for offline ✓  (tap to remove)' : 'Save for offline listening'; }
$('offBtn').onclick = async () => {
  const t = cur; if (!t) return;
  if (offline.has(t.id)) { await audioDel(t.id); offline.delete(t.id); toast('Removed from this device. It still plays online.'); }
  else {
    if (!navigator.onLine && !t.blob) { toast('Connect to the internet to save this memo.', true); return; }
    toast('Saving for offline…', false, 20000);
    try { const b = await getBlob(t); await audioPut(t.id, b); offline.add(t.id); navigator.storage?.persist?.(); toast('Saved. This memo now plays without signal.'); }
    catch (e) { toast('Could not save: ' + e.message, true); }
  }
  updateOffBtn(); renderLib();
};

// ---------- playlists (kept on this device) ----------
let playlists = [], pl = null, addItem = null, editPl = null;
const plKey = () => 'mp.playlists.' + (user ? user.id : 'x');
function loadPlaylists() { try { playlists = JSON.parse(localStorage.getItem(plKey())) || []; } catch { playlists = []; } }
function savePlaylists() { localStorage.setItem(plKey(), JSON.stringify(playlists)); renderLib(); }
const itemLen = it => { const t = tracks.find(x => x.id === it.m); if (!t) return 0; return (it.t1 ?? t.duration) - (it.t0 || 0); };
let plTag = '';
const plTags = () => [...new Set(playlists.flatMap(p => p.tags || []))].sort((a, b) => a.localeCompare(b));
function renderPlaylists(L, q) {
  const tags = plTags(); if (plTag && !tags.includes(plTag)) plTag = '';
  const list = playlists.filter(p => (!q || norm(p.name + ' ' + (p.tags || []).join(' ')).includes(q)) && (!plTag || (p.tags || []).includes(plTag))); if (!list.length && q) return;
  const h = document.createElement('h4'); h.className = 'plh'; h.innerHTML = 'Playlists <button type="button" class="plnew">＋ New playlist</button>'; L.appendChild(h);
  h.querySelector('.plnew').onclick = e => { e.stopPropagation(); openAddPl(null); };
  if (tags.length && catFilter === PLS) {
    const r = document.createElement('div'); r.className = 'pltagrow';
    ['', ...tags].forEach(t => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t ? '#' + t : 'All tags'; if (t === plTag) b.className = 'on'; b.onclick = e => { e.stopPropagation(); plTag = t; renderLib(); }; r.appendChild(b); });
    L.appendChild(r);
  }
  list.forEach(p => {
    const d = document.createElement('div'); d.className = 'item pl' + (pl && pl.p === p ? ' playing' : '');
    const len = p.items.reduce((a, it) => a + itemLen(it), 0);
    d.innerHTML = `<span class="dot"></span><div style="min-width:0;flex:1"><div class="nm">${esc(p.name)}</div><div class="mt"><span>${p.items.length} item${p.items.length === 1 ? '' : 's'}</span><span>· ${short(len)}</span>${(p.tags || []).map(t => `<span class="pltag">#${esc(t)}</span>`).join('')}</div></div><div class="placts"><button class="idel iup" title="Upload files into it" aria-label="Upload files into ${esc(p.name)}">⬆</button><button class="idel iplay" title="Play" aria-label="Play ${esc(p.name)}">▶</button></div>`;
    d.onclick = () => openEditPl(p);
    d.querySelector('.iplay').onclick = e => { e.stopPropagation(); startPlaylist(p, 0); closeLib(); };
    d.querySelector('.iup').onclick = e => { e.stopPropagation(); editPl = p; $('plFile').click(); };
    L.appendChild(d);
  });
}
// item null = just make a new playlist, then open it so files can go straight in
function openAddPl(item) {
  addItem = item; $('plHead').textContent = item ? 'Add to a playlist' : 'New playlist'; const L = $('plList'); L.innerHTML = '';
  if (!item) { L.innerHTML = '<div class="none">Name it, then upload files straight into it.</div>'; $('plNew').value = ''; $('plDlg').classList.add('open'); setTimeout(() => $('plNew').focus(), 50); return; }
  if (!playlists.length) L.innerHTML = '<div class="none">No playlists yet. Name one below.</div>';
  playlists.forEach(p => { const b = document.createElement('button'); b.type = 'button'; b.className = 'plpick'; b.textContent = `${p.name}  ·  ${p.items.length}`; b.onclick = () => addTo(p); L.appendChild(b); });
  $('plNew').value = ''; $('plDlg').classList.add('open');
}
function addTo(p) { $('plDlg').classList.remove('open'); if (!addItem) { savePlaylists(); openLib(); return openEditPl(p); } p.items.push({ ...addItem }); savePlaylists(); toast(`Added to "${p.name}".`); }
$('plNewGo').onclick = () => { const n = $('plNew').value.trim(); if (!n) { $('plNew').focus(); return; } const p = { id: crypto.randomUUID(), name: n, tags: plTag ? [plTag] : [], items: [] }; playlists.push(p); addTo(p); };
$('plNew').addEventListener('keydown', e => { if (e.key === 'Enter') $('plNewGo').click(); });
$('plClose').onclick = () => $('plDlg').classList.remove('open');
function openEditPl(p) {
  editPl = p; $('peName').value = p.name; renderPeTags(); const L = $('peList'); L.innerHTML = '';
  picking = false; $('pePick').textContent = '＋ Add my memos'; $('peUp').hidden = false;
  if (!p.items.length) L.innerHTML = '<div class="none">Empty. Upload several files straight into it, or add memos you already have.</div>';
  p.items.forEach((it, i) => {
    const r = document.createElement('div'); r.className = 'perow';
    r.innerHTML = `<span class="pn">${i + 1}</span><span class="pt"></span><span class="pm">${short(itemLen(it))}</span><button type="button" title="Move up" ${i ? '' : 'disabled'}>↑</button><button type="button" title="Remove">✕</button>`;
    r.querySelector('.pt').textContent = it.label;
    const [up, rm] = r.querySelectorAll('button');
    up.onclick = () => { [p.items[i - 1], p.items[i]] = [p.items[i], p.items[i - 1]]; savePlaylists(); openEditPl(p); };
    rm.onclick = () => { p.items.splice(i, 1); savePlaylists(); openEditPl(p); };
    L.appendChild(r);
  });
  $('plEdit').classList.add('open');
}
// rename: saved as you leave the box (or press Enter); an empty name keeps the old one
$('peName').addEventListener('change', () => { const n = $('peName').value.trim().slice(0, 40); if (!editPl) return; if (!n) { $('peName').value = editPl.name; return; } if (n !== editPl.name) { editPl.name = n; savePlaylists(); updatePlNow(); toast('Renamed ✓'); } });
$('peName').addEventListener('keydown', e => { if (e.key === 'Enter') $('peName').blur(); });
// tags: small labels like "morning" or "sleep"; the Playlists chip can filter by them
function renderPeTags() {
  const p = editPl, W = $('peTags'); if (!p) return; p.tags = p.tags || [];
  W.innerHTML = p.tags.map((t, i) => `<span class="pltag">#${esc(t)}<button type="button" data-i="${i}" aria-label="Remove tag ${esc(t)}">✕</button></span>`).join('') + '<input id="peTag" list="peTagList" placeholder="＋ tag" maxlength="20" aria-label="Add a tag"><datalist id="peTagList">' + plTags().filter(t => !p.tags.includes(t)).map(t => `<option value="${esc(t)}">`).join('') + '</datalist>';
  W.querySelectorAll('button').forEach(b => b.onclick = () => { p.tags.splice(+b.dataset.i, 1); savePlaylists(); renderPeTags(); });
  const inp = $('peTag'), add = () => { const t = inp.value.trim().replace(/^#+/, '').toLowerCase().slice(0, 20); if (!t) return; if (!p.tags.includes(t)) { p.tags.push(t); savePlaylists(); } renderPeTags(); $('peTag').focus(); };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } });
  inp.addEventListener('change', add);
}
$('peUp').onclick = () => $('plFile').click();
$('plFile').onchange = e => { const files = [...e.target.files]; e.target.value = ''; if (!files.length || !editPl) return; $('peName').dispatchEvent(new Event('change')); $('plEdit').classList.remove('open'); toast(`Uploading ${files.length} file${files.length === 1 ? '' : 's'} into "${editPl.name}"…`); queueFiles(files, editPl.id); };
// tick several memos you already have and add them in one go
let picking = false;
$('pePick').onclick = () => {
  const p = editPl, L = $('peList');
  if (picking) { const ids = [...L.querySelectorAll('input:checked')].map(x => x.value); ids.forEach(id => { const t = tracks.find(x => x.id === id); if (t) p.items.push({ m: t.id, label: t.title }); }); savePlaylists(); openEditPl(p); if (ids.length) toast(`Added ${ids.length} to "${p.name}".`); return; }
  picking = true; $('peUp').hidden = true; $('pePick').textContent = 'Add the ticked ones';
  const have = new Set(p.items.map(it => it.m)), mine = tracks.filter(isOwn);
  L.innerHTML = mine.length ? '' : '<div class="none">No memos yet. Upload files instead.</div>';
  mine.forEach(t => { const r = document.createElement('label'); r.className = 'perow pick'; r.innerHTML = `<input type="checkbox" value="${t.id}"><span class="pt"></span><span class="pm">${have.has(t.id) ? 'in it' : short(t.duration)}</span>`; r.querySelector('.pt').textContent = t.title; L.appendChild(r); });
};
$('pePlay').onclick = () => { $('plEdit').classList.remove('open'); if (editPl.items.length) { startPlaylist(editPl, 0); closeLib(); } };
$('peDel').onclick = () => { if (!confirm(`Delete the playlist "${editPl.name}"? Your memos stay.`)) return; if (pl && pl.p === editPl) stopPlaylist(); playlists = playlists.filter(p => p !== editPl); savePlaylists(); $('plEdit').classList.remove('open'); };
$('peClose').onclick = () => { $('peName').dispatchEvent(new Event('change')); $('plEdit').classList.remove('open'); };
['plDlg', 'plEdit'].forEach(id => $(id).addEventListener('click', e => { if (e.target.id === id) $(id).classList.remove('open'); }));
async function startPlaylist(p, i) { pl = { p, i }; audio.loop = false; await playItem(); }
function stopPlaylist() { if (!pl) return; pl = null; audio.loop = localStorage.getItem('mp.loop') === '1'; updatePlNow(); renderLib(); }
async function playItem() {
  const { p, i } = pl, it = p.items[i]; const t = tracks.find(x => x.id === it.m);
  updatePlNow(); renderLib();
  if (!t) { nextInPlaylist(); return; }
  plJump = Infinity; // loading the next memo seeks too; that isn't you
  if (cur !== t) await select(t);
  plJump = Date.now();
  if (!pl || pl.p !== p || pl.i !== i) return;
  const go = () => { plJump = Date.now(); audio.currentTime = it.t0 || 0; audio.play().catch(() => {}); };
  audio.readyState >= 1 ? go() : audio.addEventListener('loadedmetadata', go, { once: true });
}
function nextInPlaylist() {
  if (!pl) return; pl.i++;
  if (pl.i >= pl.p.items.length) { if (repeatMode !== 'off' || pl.p.loop) pl.i = 0; else { const n = pl.p.name; stopPlaylist(); audio.pause(); toast(`"${n}" finished.`); logListen(`Listened to the "${n}" playlist on MemoPad`, 'pl:' + n); return; } }
  playItem();
}
// You jumped somewhere else in this memo (a chapter, a line, the scrub bar) while a playlist clip was playing:
// that's you taking over, so leave the playlist and stay here. Before, jumping past the clip's end skipped to the next memo.
let plJump = 0;
audio.addEventListener('seeking', () => {
  if (!pl || Date.now() - plJump < 1500) return; const it = pl.p.items[pl.i], t = audio.currentTime;
  if (!it || !cur || cur.id !== it.m || it.t1 == null) return;
  if (t >= it.t1 - 0.05 || t < (it.t0 || 0) - 1) { const n = pl.p.name; stopPlaylist(); toast(`Left "${n}" to play from here.`, false, 2500); }
});
function tickPlaylist(t) { if (!pl || audio.paused) return; const it = pl.p.items[pl.i]; if (it && it.t1 != null && cur && cur.id === it.m && t >= it.t1 - 0.05) nextInPlaylist(); }
function updatePlNow() {
  const el = $('plnow'); if (!pl) { el.hidden = true; return; }
  el.hidden = false; el.innerHTML = `Playlist · ${esc(pl.p.name)} · ${pl.i + 1} of ${pl.p.items.length} <button type="button" id="plSkip" title="Next in playlist">›</button><button type="button" id="plStop" title="Stop playlist">✕</button>`;
  $('plSkip').onclick = nextInPlaylist; $('plStop').onclick = stopPlaylist;
}

// ---------- sentences (one affirmation) in the transcript ----------
const isEnd = x => /[.!?…]["'”’)]*$/.test(x) && !/^\d+[.)]$/.test(x);
const isNum = x => /^\d+[.)]?$/.test(x);
function sentenceAt(i) {
  const W = cur.words; i = clamp(i, 0, W.length - 1); let j = i, k = i;
  while (j > 0 && !isEnd(W[j - 1].text)) j--;
  while (k < W.length - 1 && !isEnd(W[k].text)) k++;
  while (j < k && isNum(W[j].text)) j++; // skip the spoken number, e.g. "12."
  if (k - j < 24) return [j, k];
  // a long run without full stops: break it into short phrases at pauses and commas
  let a = j;
  for (let q = j; q <= k; q++) {
    const n = q - a + 1, gap = q < k ? W[q + 1].start - W[q].end : 9;
    if (q === k || n >= 16 || (n >= 5 && (gap > 0.45 || /[,;:—–]$/.test(W[q].text)))) { if (i <= q) return [a, q]; a = q + 1; }
  }
  return [j, k];
}
const sentStart = j => Math.max(0, (dispSt[j] ?? cur.words[j].start) - 0.05);
const nowSentence = () => cur && cur.words.length ? sentenceAt(Math.max(0, activeWord(audio.currentTime))) : null; // the affirmation playing now
// for ☆ FAVOURITE: just the short phrase you heard. Long sentences are cut at pauses and commas, and if
// the next phrase has only just begun, it takes the one that just finished
function phrasesOf(j, k) { // a sentence cut into short phrases: at pauses and commas, then long pieces split evenly
  const W = cur.words, cuts = []; let a = j;
  for (let q = j; q <= k; q++) { const gap = q < k ? W[q + 1].start - W[q].end : 9; if (q === k || (q - a + 1 >= 3 && (gap > 0.35 || /[,;:—–]$/.test(W[q].text)))) { cuts.push([a, q]); a = q + 1; } }
  const out = [];
  cuts.forEach(([x, y]) => { const n = y - x + 1, m = Math.ceil(n / 12), size = Math.ceil(n / m); for (let z = x; z <= y; z += size) out.push([z, Math.min(y, z + size - 1)]); });
  return out;
}
function justHeard() {
  if (!cur || !cur.words.length) return null;
  const t = audio.currentTime, i = Math.max(0, activeWord(t)), [j, k] = sentenceAt(i), parts = phrasesOf(j, k);
  let x = parts.findIndex(([, q]) => i <= q); if (x < 0) x = parts.length - 1;
  if (t - sentStart(parts[x][0]) < 1.2) { // the next phrase has barely started: you mean the one that just finished
    if (x > 0) return parts[x - 1];
    if (j > 0) { const [pj, pk] = sentenceAt(j - 1), pp = phrasesOf(pj, pk); return pp[pp.length - 1]; }
  }
  return parts[x];
}

// ---------- speed, say each line, pause and loop (the ⚙ chip and the beat chip open one pop-up) ----------
// A cappella tracks play at 0.9× unless you pick another speed (remembered on this device).
const isAcap = t => t?.category === 'A cappella';
let otherRate = 1;
function rateFor(t) { const v = isAcap(t) ? +(localStorage.getItem('mp.acRate') || 0.9) : otherRate; setTimeout(showOpts, 0); return v; }
function setRate(v) { audio.playbackRate = v; if (isAcap(cur)) localStorage.setItem('mp.acRate', v); else otherRate = v; showOpts(); }
const segOn = (id, v) => { const s = $(id); if (![...s.options].some(o => +o.value === +v)) s.add(new Option(String(+(+v).toFixed(2)), v)); s.value = [...s.options].find(o => +o.value === +v).value; };
const each = lineRepeater(audio, () => cur?.words, () => !!rep || !!pl);
each.set(localStorage.getItem('mp.each') || 1); each.gap(localStorage.getItem('mp.gap') || 0);
audio.loop = localStorage.getItem('mp.loop') === '1';
function showOpts() {
  const v = audio.playbackRate || 1; segOn('speed', v); segOn('eachSeg', each.n); segOn('gapSeg', each.g);
  $('lineOpts').hidden = !cur?.words?.length; $('loopTrack').checked = audio.loop;
  const extra = cur?.words?.length ? [each.n > 1 ? `${each.n}×` : '', each.g ? 'pauses' : ''].filter(Boolean) : [];
  $('setBtn').classList.toggle('on', v !== (isAcap(cur) ? 0.9 : 1) || extra.length > 0 || audio.loop); $('setBtn').title = ['Speed ' + +v.toFixed(2) + '×', ...extra].join(' · ') + (audio.loop ? ' · loop' : '');
}
const segClick = (id, f) => $(id).addEventListener('change', e => { f(+e.target.value); showOpts(); });
segClick('speed', setRate);
segClick('eachSeg', v => { each.set(v); localStorage.setItem('mp.each', v); });
segClick('gapSeg', v => { each.gap(v); localStorage.setItem('mp.gap', v); });
$('loopTrack').onchange = () => { audio.loop = $('loopTrack').checked; localStorage.setItem('mp.loop', audio.loop ? '1' : '0'); showOpts(); };

// ---------- repeat one affirmation 3, 5 or 10 times ----------
let rep = null, repHide = 0;
function showRepBar(i) {
  if (!cur || !cur.words.length) return; const [j, k] = sentenceAt(i); if (rep) stopRep();
  const b = $('repbar'); b.hidden = false; b.dataset.j = j; b.dataset.k = k;
  const fv = favIndex(j, k) >= 0;
  b.innerHTML = `<button type="button" class="star${fv ? ' on' : ''}">${fv ? '★ Saved to favourites' : '☆ Save to favourites'}</button>${fv ? `<button type="button" class="cp" title="Copy" aria-label="Copy this line">${COPY_ICON}</button>` : ''}<button type="button" class="x" aria-label="Close">✕</button>`;
  b.querySelector('.x').onclick = stopRep;
  b.querySelector('.cp')?.addEventListener('click', () => { copyText(cur.words.slice(j, k + 1).map(w => w.text).join(' ')); clearTimeout(repHide); repHide = setTimeout(() => { if (!rep) b.hidden = true; }, 4000); });
  b.querySelector('.star').onclick = () => { toggleFav(j, k); showRepBar(i); };
  clearTimeout(repHide); repHide = setTimeout(() => { if (!rep) b.hidden = true; }, 6000);
}
function startRep(j, k, n) { clearTimeout(repHide); rep = { j, k, n, done: 0 }; audio.currentTime = sentStart(j); audio.play().catch(() => {}); repLabel(); }
function repLabel() { const b = $('repbar'); b.hidden = false; b.innerHTML = `<span>Repeating ${rep.done + 1} of ${rep.n}</span><button type="button" class="x" aria-label="Stop repeating">STOP</button>`; b.querySelector('.x').onclick = stopRep; }
function stopRep() { rep = null; clearTimeout(repHide); $('repbar').hidden = true; }
function tickRep(t) {
  if (!rep || audio.paused || !cur) return; const s0 = sentStart(rep.j), end = cur.words[rep.k].end + 0.35;
  if (t < s0 - 2 || t > end + 2) { stopRep(); return; } // you moved somewhere else
  if (t >= end) { rep.done++; if (rep.done >= rep.n) { stopRep(); return; } audio.currentTime = s0; repLabel(); }
}

// ---------- read-along: full screen, one affirmation at a time ----------
let shownSent = -1, wake = null;
async function openReader() {
  if (!cur) return; $('pop').classList.remove('open'); $('reader').hidden = false; shownSent = -1; tickReader(audio.currentTime); rPoke();
  try { wake = await navigator.wakeLock?.request('screen'); } catch { wake = null; }
}
function closeReader() { setImm(false); $('reader').hidden = true; try { wake && wake.release(); } catch {} wake = null; }
$('readBtn').onclick = openReader; $('readIc').onclick = openReader; $('rClose').onclick = closeReader;
document.addEventListener('visibilitychange', async () => { if (!$('reader').hidden && document.visibilityState === 'visible') { try { wake = await navigator.wakeLock?.request('screen'); } catch {} } });
function tickReader(t) {
  $('rPlay').classList.toggle('on', !audio.paused);
  const k = chapterAt(t); $('rCh').textContent = k >= 0 && cur.chapters.length > 1 ? cur.chapters[k].title : cur.title;
  if (!cur.words.length) { if (shownSent !== -2) { $('rText').innerHTML = '<span class="rw now">No transcript yet.</span>'; shownSent = -2; } return; }
  const a = Math.max(0, activeWord(t)); const [j, e] = sentenceAt(a);
  if (j !== shownSent) {
    shownSent = j; const R = $('rText'); R.innerHTML = ''; R.classList.remove('in'); void R.offsetWidth; R.classList.add('in');
    for (let i = j; i <= e; i++) { const s = document.createElement('span'); s.className = 'rw'; s.dataset.i = i; s.textContent = cur.words[i].text; R.append(s, ' '); }
  }
  $('rText').querySelectorAll('.rw').forEach(s => { const i = +s.dataset.i; s.classList.toggle('past', i < a); s.classList.toggle('now', i === a); });
}
$('rPlay').onclick = togglePlay;
holdable($('rPrev'), -1); holdable($('rNext'), 1);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('reader').hidden) closeReader(); });


// ---------- favourite lines (kept on this device) ----------
// the "saved" pop-up shows the line you just saved
function favToast(f, msg) {
  toast(msg, false, 5000, [{ label: 'See all', run: openFavs }, { label: 'Copy', run: () => copyText(f.text) }]);
  const q = document.createElement('div'); q.className = 'tq'; q.textContent = `“${f.text}”`; $('toast').prepend(q);
}
const COPY_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg>';
function copyQuiet(t) { try { navigator.clipboard.writeText(t).catch(() => {}); } catch {} } // copy without a message (the favourite toast already shows it)
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); }
  catch { const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); } catch {} a.remove(); }
  toast('Copied ✓', false, 1500);
}
function playFav(f) { const t = tracks.find(x => x.id === f.m); if (!t) return; stopPlaylist(); closeLib(); $('favDlg').classList.remove('open'); const go = () => { audio.currentTime = f.t0; audio.play().catch(() => {}); }; if (cur === t) go(); else { select(t); audio.addEventListener('loadedmetadata', go, { once: true }); } }
const favList = () => favs.filter(f => tracks.some(t => t.id === f.m));
// Favourites show a short title above the line (Kheron): your own title if you renamed it, else the chapter it
// sits in (e.g. "Clarity"), else a few key words from the line itself
const FAV_STOP = new Set('i im i\'m am a an the and or but to of in on at for with my me myself is are be being been it its this that so as by from into than then when while every each all more most very just now today daily always can will do does let let\'s you your we our who what how through about there their going keep feel make know take get come start give become choose have has move want need'.split(' '));
function favTitle(f, t) {
  if (f.title) return f.title;
  const ch = (t?.chapters || []).filter(c => c.t <= (f.t0 || 0) + 0.5).at(-1);
  const ct = ch?.title?.replace(/[\s.,:]*[([]?\d+\s*(?:[–-]|to)\s*\d+[)\]]?\s*$/i, '').trim();
  if (ct && !/^(chapter|part|section)\s*\d+$/i.test(ct) && !/^\d+[:.]\d+/.test(ct) && ct.length <= 48) return ct;
  const w = (f.text || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(x => x.length > 2 && !FAV_STOP.has(x));
  const top = new Set([...w].sort((a, b) => b.length - a.length).slice(0, 3)); w.splice(0, w.length, ...w.filter((x, i) => top.has(x) && w.indexOf(x) === i));
  return w.length ? w.map(x => x[0].toUpperCase() + x.slice(1)).join(' · ') : (t?.title || 'Favourite');
}
// Favourites (Kheron's picks): a pink ring, a "My favourites" playlist card (Shuffle, Loop, Sleep), Chapters / Lines tabs,
// and tapping a row opens a sheet: just this chapter, the full track from here or from the start, or open the track there.
let favTab = localStorage.getItem('mp.favtab') === 'ln' ? 'ln' : 'ch', favSel = null;
const PLAY_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
const favOn = k => localStorage.getItem('mp.fav' + k) === '1';
function favItems() {
  const ch = favTab === 'ch', list = ch ? chFavList() : favList();
  return list.map(f => ({ m: f.m, t0: f.t0, t1: f.t1 ?? tracks.find(x => x.id === f.m)?.duration ?? null, label: ch ? f.title : f.text }));
}
function renderFavDlg() {
  const ch = chFavList(), ln = favList(), n = ch.length + ln.length;
  if (!ch.length && ln.length && favTab === 'ch') favTab = 'ln';
  $('favN').textContent = n; $('favNw').textContent = n === 1 ? 'favourite' : 'favourites';
  const its = favItems(), mins = Math.round(its.reduce((a, it) => a + Math.max(0, itemLen(it)), 0) / 60);
  $('favPlMeta').textContent = its.length ? `${its.length} ${favTab === 'ch' ? 'chapter' : 'line'}${its.length === 1 ? '' : 's'} · ${mins < 1 ? 'under a minute' : mins + ' min'} · updates itself` : 'Empty for now';
  $('favPlay').disabled = !its.length;
  $('favShuf').classList.toggle('on', favOn('shuf')); $('favLoop').classList.toggle('on', favOn('loop'));
  $('favSleep').classList.toggle('on', !!(sleep.end || sleep.chapter)); $('favSleep').textContent = sleep.end ? '☾ ' + short(Math.max(0, (sleep.end - Date.now()) / 1000)) : '☾ Sleep';
  $('favCopyAll').hidden = favTab !== 'ln' || !ln.length;
  const [b1, b2] = document.querySelectorAll('#favDlg .fvseg button');
  b1.textContent = `Chapters · ${ch.length}`; b2.textContent = `Lines · ${ln.length}`;
  b1.classList.toggle('on', favTab === 'ch'); b2.classList.toggle('on', favTab === 'ln');
  const list = favTab === 'ch' ? ch : ln, L = $('favList'); L.innerHTML = '';
  $('favEmpty').hidden = !!list.length;
  $('favEmpty').textContent = favTab === 'ch' ? 'No favourite chapters yet. Tap ☆ on any chapter to add it.' : 'No favourite lines yet. While a memo plays, press ☆ FAVOURITE to save the line you hear.';
  list.forEach(f => {
    const t = tracks.find(x => x.id === f.m), d = document.createElement('div'); d.className = 'fvr';
    d.innerHTML = `<button type="button" class="fvst" aria-label="Remove from favourites">★</button><button type="button" class="fvmain"><span class="fvname"></span><span class="fvsub">${esc(t.title)} · ${short(f.t0)}</span></button><button type="button" class="fvplay" aria-label="Play">${PLAY_SVG}</button>`;
    d.querySelector('.fvname').textContent = favTab === 'ch' ? f.title : f.text;
    d.querySelector('.fvst').onclick = () => favRemove(f);
    d.querySelector('.fvmain').onclick = () => favSheet(f);
    d.querySelector('.fvplay').onclick = () => favPlayOne(f);
    L.appendChild(d);
  });
}
function favRemove(f) {
  if (favTab === 'ch') { toggleChFav(f); return; }
  const i = favs.indexOf(f); if (i < 0) return; favs.splice(i, 1); localStorage.setItem(favKey(), JSON.stringify(favs)); markFavs(); renderLib(); renderFavDlg();
  toast(f.pp ? 'Removed from favourites. It stays in your Progress Pad Quotes.' : 'Removed from favourites.', false, 4000, { label: 'Undo', run: () => { favs.splice(i, 0, f); localStorage.setItem(favKey(), JSON.stringify(favs)); markFavs(); renderLib(); renderFavDlg(); } });
}
const favClose = () => { $('favDlg').classList.remove('open'); $('favSheet').hidden = true; favSel = null; };
// just this chapter or line: a one-item playlist, so it stops at the end
function favPlayOne(f) { const t = tracks.find(x => x.id === f.m); if (!t) return; favClose(); const t1 = f.t1 ?? t.duration ?? null; startPlaylist({ name: favTab === 'ch' ? f.title : 'Favourite line', items: [{ m: f.m, t0: f.t0, t1, label: f.title || f.text }] }, 0); closeLib(); }
function favOpenAt(f, play, from0) { const t = tracks.find(x => x.id === f.m); if (!t) return; favClose(); stopPlaylist(); closeLib();
  const go = () => { audio.currentTime = from0 ? 0 : f.t0; if (play) audio.play().catch(() => {}); }; if (cur === t) go(); else { select(t); audio.addEventListener('loadedmetadata', go, { once: true }); } }
function favSheet(f) {
  favSel = f; const t = tracks.find(x => x.id === f.m), ch = favTab === 'ch';
  $('fsTitle').textContent = ch ? f.title : favTitle(f, t); $('fsSub').textContent = `${t.title} · starts ${short(f.t0)}`;
  const acts = [['one', '▶', ch ? 'Play just this chapter' : 'Play just this line', ch ? 'Stops at the end of the chapter' : 'Stops at the end of the line'],
    ['here', '⤴', 'Play the full track from here', 'Carries on into the rest of the track'],
    ['start', '⏮', 'Play the full track from the start', `${t.title} from 0:00`],
    ['open', '☰', ch ? 'Open the track at this chapter' : 'Open the track at this line', 'Ready to play, nothing starts']];
  $('fsActs').innerHTML = acts.map(([k, e, a, b], i) => `<button type="button" class="fvsa${i ? '' : ' hi'}" data-fs="${k}"><span>${e}</span><div><b>${a}</b><small>${esc(b)}</small></div></button>`).join('');
  $('fsMore').innerHTML = `<button type="button" data-fs="pl">＋ Add to a playlist</button><button type="button" data-fs="next">↑ Play next</button>${ch ? '' : '<button type="button" data-fs="copy">Copy</button><button type="button" data-fs="ren">Rename</button>'}<button type="button" data-fs="del">★ Remove</button>`;
  $('favSheet').hidden = false;
}
$('favSheet').addEventListener('click', e => {
  const b = e.target.closest('[data-fs]'); if (!b) return; const k = b.dataset.fs, f = favSel; if (k === 'close' || !f) { $('favSheet').hidden = true; favSel = null; return; }
  const t = tracks.find(x => x.id === f.m), item = { m: f.m, t0: f.t0, t1: f.t1 ?? t?.duration ?? null, label: f.title || f.text };
  if (k === 'one') favPlayOne(f);
  else if (k === 'here') favOpenAt(f, true);
  else if (k === 'start') favOpenAt(f, true, true);
  else if (k === 'open') { favOpenAt(f, false); openChaptersSoon(); }
  else if (k === 'pl') { $('favSheet').hidden = true; openAddPl(item); }
  else if (k === 'next') { $('favSheet').hidden = true; if (pl) { pl.p.items.splice(pl.i + 1, 0, item); toast('Plays next ✓', false, 1800); } else favPlayOne(f); }
  else if (k === 'copy') { copyText(f.text); }
  else if (k === 'ren') { const v = prompt('Title for this favourite', favTitle(f, t)); if (v != null) { f.title = v.trim().slice(0, 60) || undefined; localStorage.setItem(favKey(), JSON.stringify(favs)); $('favSheet').hidden = true; renderFavDlg(); } }
  else if (k === 'del') { $('favSheet').hidden = true; favRemove(f); }
});
function openChaptersSoon() { setTimeout(() => document.querySelector('aside.chaps')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 700); }
document.querySelectorAll('#favDlg .fvseg button').forEach(b => b.onclick = () => { favTab = b.dataset.ft; localStorage.setItem('mp.favtab', favTab); $('favSheet').hidden = true; favSel = null; renderFavDlg(); });
$('favPlay').onclick = () => { let its = favItems(); if (!its.length) return; if (favOn('shuf')) its = its.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  favClose(); startPlaylist({ name: 'My favourites', items: its, loop: favOn('loop') }, 0); closeLib(); };
$('favShuf').onclick = () => { localStorage.setItem('mp.favshuf', favOn('shuf') ? '0' : '1'); renderFavDlg(); };
$('favLoop').onclick = () => { localStorage.setItem('mp.favloop', favOn('loop') ? '0' : '1'); if (pl && pl.p.name === 'My favourites') pl.p.loop = favOn('loop'); renderFavDlg(); };
$('favSleep').onclick = () => { const order = ['off', '15', '30', '60'], now = sleep.end ? String(Math.round((sleep.end - Date.now()) / 60000)) : 'off', at = sleep.end ? order.findIndex(x => x !== 'off' && +x >= +now) : 0; setSleep(order[(at + 1) % order.length]); renderFavDlg(); };
// Favourite chapters (Kheron): a star on each chapter row; they show at the top of Your favourites
var chFavs = [];
const chFavKey = () => 'mp.favch.' + (user ? user.id : 'x');
function loadChFavs() { try { chFavs = JSON.parse(localStorage.getItem(chFavKey())) || []; } catch { chFavs = []; } }
function chFavIdx(m, t0) { return (chFavs || []).findIndex(f => f.m === m && Math.abs(f.t0 - t0) < 0.5); }
function toggleChFav(f) {
  const x = chFavIdx(f.m, f.t0);
  if (x >= 0) { chFavs.splice(x, 1); toast('Chapter removed from favourites.', false, 2000); }
  else { chFavs.unshift({ ...f, at: Date.now() }); navigator.vibrate?.(10); toast('Chapter saved to favourites ★', false, 4000, { label: 'See all', run: openFavs }); }
  localStorage.setItem(chFavKey(), JSON.stringify(chFavs)); renderChapters(); if ($('favDlg').classList.contains('open')) renderFavDlg();
}
const chFavList = () => chFavs.filter(f => tracks.some(t => t.id === f.m));
function openFavs() { renderFavDlg(); $('favDlg').classList.add('open'); }
$('favBtn').onclick = openFavs;
// easy way back to your favourites (Kheron): a link under the big ☆ FAVOURITE button, a ★ chip in the library, and /?fav=1 from Reader and Play
$('favGo').onclick = openFavs;
function favGoCount() { const n = (favs?.length || 0) + (chFavs?.length || 0); $('favGoN').textContent = n ? `· ${n}` : ''; }
setInterval(favGoCount, 2000);
if (new URLSearchParams(location.search).get('fav')) { history.replaceState(null, '', '/'); const t = setInterval(() => { if (user && !$('app').hidden) { clearInterval(t); setTimeout(openFavs, 400); } }, 300); setTimeout(() => clearInterval(t), 20000); }
$('favClose').onclick = favClose;
$('favDlg').addEventListener('click', e => { if (e.target.id === 'favDlg') favClose(); });
$('favCopyAll').onclick = () => copyText(favList().map(f => `“${f.text}”`).join('\n\n'));
let favs = [];
const favKey = () => 'mp.favs.' + (user ? user.id : 'x');
function loadFavs() { try { favs = JSON.parse(localStorage.getItem(favKey())) || []; } catch { favs = []; } }
const favIndex = (j, k) => cur ? favs.findIndex(f => f.m === cur.id && f.j === j && f.k === k) : -1;
function toggleFav(j, k) {
  const x = favIndex(j, k);
  if (x >= 0) { const f = favs.splice(x, 1)[0]; toast(f.pp ? 'Removed from favourites. It stays in your Progress Pad Quotes.' : 'Removed from favourites.', false, 2500); }
  else {
    const W = cur.words, f = { m: cur.id, j, k, t0: sentStart(j), t1: W[k].end + 0.35, text: W.slice(j, k + 1).map(w => w.text).join(' ') };
    favs.unshift(f); copyQuiet(f.text); favToast(f, 'Saved to favourites and copied ★'); quoteToPad(f, cur.title);
  }
  localStorage.setItem(favKey(), JSON.stringify(favs)); markFavs(); renderLib(); if ($('favDlg').classList.contains('open')) renderFavDlg();
}
function markFavs() {
  wordEls.forEach(el => el.classList.remove('fav')); if (!cur) return;
  favs.filter(f => f.m === cur.id && typeof f.j === 'number').forEach(f => { for (let i = f.j; i <= f.k; i++) wordEls[i]?.classList.add('fav'); });
}
function renderFavs(L, q) {
  const list = favs.filter(f => tracks.some(t => t.id === f.m) && (!q || norm(f.text).includes(q))); if (!list.length) return;
  const h = document.createElement('h4'); h.className = 'favh'; h.innerHTML = 'Favourite lines <span><button type="button" class="favplay favall">See all</button> <button type="button" class="favplay">▶ Play all</button></span>'; L.appendChild(h);
  h.querySelector('.favall').onclick = e => { e.stopPropagation(); openFavs(); };
  h.querySelector('.favplay:not(.favall)').onclick = () => { startPlaylist({ name: 'Favourite lines', items: list.map(f => ({ m: f.m, t0: f.t0, t1: f.t1, label: f.text })) }, 0); closeLib(); };
  list.forEach(f => {
    const t = tracks.find(x => x.id === f.m), d = document.createElement('div'); d.className = 'item fav';
    d.innerHTML = `<span class="favstar">★</span><div style="min-width:0;flex:1"><div class="ftx"></div><div class="mt"><span>${esc(t.title)}</span><span>· ${short(f.t0)}</span></div></div><button class="idel icopy" title="Copy" aria-label="Copy this line">${COPY_ICON}</button><button class="idel" title="Remove" aria-label="Remove from favourites">✕</button>`;
    d.querySelector('.ftx').textContent = f.text;
    d.querySelector('.icopy').onclick = e => { e.stopPropagation(); copyText(f.text); };
    d.onclick = () => { stopPlaylist(); closeLib(); const go = () => { audio.currentTime = f.t0; audio.play().catch(() => {}); }; if (cur === t) go(); else { select(t); audio.addEventListener('loadedmetadata', go, { once: true }); } };
    d.querySelector('.idel:not(.icopy)').onclick = e => { e.stopPropagation(); favs.splice(favs.indexOf(f), 1); localStorage.setItem(favKey(), JSON.stringify(favs)); markFavs(); renderLib(); };
    L.appendChild(d);
  });
}


// ---------- listening stats and streaks (this device) ----------
const dayOf = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(d);
let stats = { days: {}, tracks: {} }, statSaved = 0, lastTick = 0, lastPos = -1, heard = {};
const statKey = () => 'mp.stats.' + (user ? user.id : 'x');
// listening time from your other devices (memopad_listen_time); this device's own count stays in stats.days
let others = {}, othersAt = 0, pushedAt = 0;
const dayTotal = k => (stats.days[k] || 0) + (others[k] || 0);
function allDays() { const o = { ...stats.days }; for (const [k, v] of Object.entries(others)) o[k] = (o[k] || 0) + v; return o; }
async function syncTime(all) {
  if (!user) return; const u = user.id;
  await pushDays(u, 'app', all ? stats.days : { [dayOf()]: stats.days[dayOf()] || 0 });
  const o = await otherDays(u, 'app'); othersAt = Date.now();
  if (o && user && user.id === u) { others = o; statLine(); if ($('dash').classList.contains('open')) openDash(); }
}
function pushToday() { if (user) { pushedAt = performance.now(); pushDays(user.id, 'app', { [dayOf()]: stats.days[dayOf()] || 0 }); } }
addEventListener('pagehide', pushToday);
document.addEventListener('visibilitychange', () => { if (document.hidden) pushToday(); else if (user && Date.now() - othersAt > 60000) syncTime(false); });
function loadStats() { others = {}; try { stats = JSON.parse(localStorage.getItem(statKey())) || stats; } catch {} stats.days ||= {}; stats.tracks ||= {}; stats.plays ||= {}; stats.loved ||= {}; statLine(); }
let playCounted = null, playSecs = 0;
// ---------- play counts and ❤️ Loved (kept in step across your devices once the memopad_listens table exists) ----------
const LOVED = '\u0001loved', PLS = '\u0001playlists', NEWEST = '\u0001newest', LISTENS = 'memopad_listens';
const isLoved = t => !!(t && stats.loved && stats.loved[t.id]);
const playsOf = t => (t && stats.plays && stats.plays[t.id]) || 0;
let listenSync = true;
const listenRow = id => ({ user_id: user.id, memo_id: id, plays: stats.plays[id] || 0, loved: !!stats.loved[id], updated_at: new Date().toISOString() });
function pushListen(id) {
  if (!listenSync || !user || !navigator.onLine) return;
  supabase.from(LISTENS).upsert(listenRow(id)).then(({ error }) => { if (error) listenSync = false; });
}
async function syncListens() {
  if (!user) return;
  const { data, error } = await supabase.from(LISTENS).select('memo_id,plays,loved');
  if (error || !Array.isArray(data)) { listenSync = false; return; }
  listenSync = true; const seen = new Set(), push = [];
  data.forEach(r => {
    seen.add(r.memo_id); const lp = stats.plays[r.memo_id] || 0;
    if (r.plays > lp) stats.plays[r.memo_id] = r.plays; else if (lp > r.plays) push.push(r.memo_id);
    if (r.loved) stats.loved[r.memo_id] = 1; else delete stats.loved[r.memo_id];
  });
  // first time on this device: send up what it already knows
  new Set([...Object.keys(stats.plays), ...Object.keys(stats.loved)]).forEach(id => { if (!seen.has(id) && tracks.some(t => t.id === id)) push.push(id); });
  localStorage.setItem(statKey(), JSON.stringify(stats));
  if (push.length) supabase.from(LISTENS).upsert(push.map(listenRow)).then(() => {});
  renderLib(); renderLove();
}
function toggleLove(t) {
  if (!t) return;
  if (stats.loved[t.id]) delete stats.loved[t.id]; else stats.loved[t.id] = 1;
  localStorage.setItem(statKey(), JSON.stringify(stats)); pushListen(t.id);
  renderLib(); renderLove(); toast(isLoved(t) ? 'Added to Loved ♥' : 'Removed from Loved', false, 1500);
}
function renderLove() {
  const b = $('loveBtn'), p = $('playsTag'); if (!b || !cur) return; const on = isLoved(cur), n = playsOf(cur);
  b.classList.toggle('on', on); b.innerHTML = `${on ? IC.heartOn : IC.heart}<span>${on ? 'Loved' : 'Love'}</span>`;
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  p.hidden = !n; p.textContent = n === 1 ? 'Played once' : `Played ${n} times`;
}
function tickStats(t) {
  const now = performance.now(), dt = (now - lastTick) / 1000; lastTick = now;
  if (!cur || audio.paused || dt <= 0 || dt > 2) { lastPos = t; return; }
  const day = dayOf(); stats.days[day] = (stats.days[day] || 0) + dt; stats.tracks[cur.id] = (stats.tracks[cur.id] || 0) + dt;
  // a "play" counts once you've listened 30 seconds since opening the memo
  if (playCounted !== cur.id) { playSecs += dt; if (playSecs >= Math.min(30, (cur.duration || 60) * 0.5)) { playCounted = cur.id; stats.plays[cur.id] = (stats.plays[cur.id] || 0) + 1; localStorage.setItem(statKey(), JSON.stringify(stats)); pushListen(cur.id); renderLib(); renderLove(); } }
  // a "finished listen": you heard most of the track (skips and seeks don't count)
  const d = t - lastPos; lastPos = t;
  if (d > 0 && d < 2) { heard[cur.id] = (heard[cur.id] || 0) + d; if (cur.duration && heard[cur.id] >= cur.duration * 0.85) { heard[cur.id] = -1e9; finishedTrack(cur); } }
  if (now - statSaved > 10000) { statSaved = now; localStorage.setItem(statKey(), JSON.stringify(stats)); statLine(); }
  if (now - pushedAt > 30000) pushToday();
}
function streaks() {
  const T = allDays(), has = d => (T[d] || 0) >= 60; let cur = 0, best = 0, run = 0;
  const d = new Date(); if (!has(dayOf(d))) d.setDate(d.getDate() - 1); // today still counts until midnight
  while (has(dayOf(d))) { cur++; d.setDate(d.getDate() - 1); }
  Object.keys(T).sort().forEach((k, i, a) => { if (!has(k)) { run = 0; return; } const p = a[i - 1]; const prev = new Date(k + 'T12:00:00'); prev.setDate(prev.getDate() - 1); run = p && has(p) && dayOf(prev) === p ? run + 1 : 1; best = Math.max(best, run); });
  return { cur, best: Math.max(best, cur) };
}
const mins = s => s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
const GOAL = 20 * 60; // daily listening goal shown in the ring
function statLine() {
  const s = streaks(), today = dayTotal(dayOf()), f = Math.min(1, today / GOAL), C = 2 * Math.PI * 26;
  $('ringArc').setAttribute('stroke-dasharray', `${(f * C).toFixed(1)} ${C.toFixed(1)}`); $('ringTxt').textContent = Math.round(today / 60);
  $('statTxt').textContent = `${Math.round(today / 60)} of ${GOAL / 60} min today`;
  $('statSub').textContent = s.cur ? `${s.cur}-day streak · best ${s.best}` : 'Listen a minute to start a streak';
  const days = []; const d = new Date(); d.setDate(d.getDate() - 6); for (let i = 0; i < 7; i++) { days.push(dayTotal(dayOf(d))); d.setDate(d.getDate() + 1); }
  const mx = Math.max(GOAL, ...days);
  $('miniBars').innerHTML = days.map((v, i) => `<i class="${i === 6 ? 'now' : ''}" style="height:${Math.max(v ? 8 : 4, v / mx * 100)}%"></i>`).join('');
}
function openDash() {
  localStorage.setItem(statKey(), JSON.stringify(stats));
  const s = streaks(), today = dayTotal(dayOf()), all = Object.values(allDays()).reduce((a, b) => a + b, 0);
  let week = 0; const d = new Date(); for (let i = 0; i < 7; i++) { week += dayTotal(dayOf(d)); d.setDate(d.getDate() - 1); }
  const tile = (v, l) => `<div class="dtile"><b>${v}</b><span>${l}</span></div>`;
  $('dGrid').innerHTML = tile(mins(today), 'today') + tile(mins(week), 'last 7 days') + tile(`${s.cur} day${s.cur === 1 ? '' : 's'}`, 'current streak') + tile(`${s.best} day${s.best === 1 ? '' : 's'}`, 'best streak') + tile(mins(all), 'all time');
  const days = []; const e = new Date(); e.setDate(e.getDate() - 13); for (let i = 0; i < 14; i++) { days.push(dayOf(e)); e.setDate(e.getDate() + 1); }
  const mx = Math.max(60, ...days.map(k => dayTotal(k)));
  $('dBars').innerHTML = days.map((k, i) => { const v = dayTotal(k); return `<div class="db${i === 13 ? ' now' : ''}" title="${k}: ${mins(v)}"><i style="height:${Math.max(v ? 4 : 0, v / mx * 100)}%"></i><span>${new Date(k + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</span></div>`; }).join('');
  const top = Object.entries(stats.tracks).map(([id, v]) => [tracks.find(t => t.id === id), v]).filter(x => x[0]).sort((a, b) => b[1] - a[1]).slice(0, 5);
  $('dTop').innerHTML = top.length ? top.map(([t, v]) => `<div class="dt"><span>${esc(t.title)}</span><b>${mins(v)}</b></div>`).join('') : '<div class="dt"><span>Nothing yet. Press play to start your streak.</span></div>';
  $('dash').classList.add('open');
}
$('statRow').onclick = () => { closeLib(); openDash(); };
$('dClose').onclick = () => $('dash').classList.remove('open');
$('dash').addEventListener('click', e => { if (e.target.id === 'dash') $('dash').classList.remove('open'); });
$('signOut2').onclick = () => $('signOut').click();

// ---------- Progress Pad: finished listens go on the Done list, and can count toward a trigger ----------
const ppPref = () => { try { return JSON.parse(localStorage.getItem('mp.pp.' + user.id)) || { log: true, trig: '' }; } catch { return { log: true, trig: '' }; } };
const ppSave = p => localStorage.setItem('mp.pp.' + user.id, JSON.stringify(p));
async function loadPP() {
  const p = ppPref(); $('ppLog').checked = p.log;
  const { data } = await supabase.from('triggers').select('id,name,emoji').eq('user_id', user.id).is('deleted_at', null).order('name');
  const sel = $('ppTrig'); sel.innerHTML = '<option value="">None</option>' + (data || []).map(t => `<option value="${t.id}">${esc((t.emoji ? t.emoji + ' ' : '') + t.name)}</option>`).join('');
  sel.value = (data || []).some(t => t.id === p.trig) ? p.trig : '';
}
$('ppLog').onchange = () => { const p = ppPref(); p.log = $('ppLog').checked; ppSave(p); };
$('ppTrig').onchange = () => { const p = ppPref(); p.trig = $('ppTrig').value; ppSave(p); if (p.trig) toast('Each finished listen will count toward that trigger.'); };
function finishedTrack(t) {
  let trig = ''; try { const d = JSON.parse(sessionStorage.getItem('mp.deepTrig') || 'null'); if (d && (!d.m || d.m === t.id)) { trig = d.tr; sessionStorage.removeItem('mp.deepTrig'); } } catch {}
  logListen(`Listened to "${t.title}" on MemoPad`, t.id, trig);
}
async function logListen(title, key, trigOverride) {
  const p = { ...ppPref() }; if (trigOverride) p.trig = trigOverride; if (!p.log && !p.trig) return; if (!navigator.onLine) return;
  const day = dayOf(), once = `mp.logged.${user.id}.${day}.${key}`; if (localStorage.getItem(once)) return; localStorage.setItem(once, '1');
  try {
    if (p.log) { const r = await supabase.from('writing_entries').insert({ user_id: user.id, on_date: day, kind: 'done', title, notes: 'MemoPad' }); if (r.error) throw r.error; }
    if (p.trig) {
      const ex = await supabase.from('date_trigger_states').select('status,times_done').eq('user_id', user.id).eq('on_date', day).eq('trigger_id', p.trig).maybeSingle();
      if (ex.error) throw ex.error;
      const r = ex.data
        ? await supabase.from('date_trigger_states').update({ status: 'achieved', times_done: ex.data.status === 'achieved' ? Math.min(999, ex.data.times_done + 1) : 1, updated_at: new Date().toISOString() }).eq('user_id', user.id).eq('on_date', day).eq('trigger_id', p.trig)
        : await supabase.from('date_trigger_states').insert({ user_id: user.id, on_date: day, trigger_id: p.trig, status: 'achieved', times_done: 1 });
      if (r.error) throw r.error;
      // make sure the trigger shows on today's list in the pad
      const a = await supabase.from('date_assignments').select('position,trigger_id').eq('user_id', user.id).eq('on_date', day);
      if (!a.error && !(a.data || []).some(x => x.trigger_id === p.trig)) await supabase.from('date_assignments').insert({ user_id: user.id, on_date: day, kind: 'trigger', trigger_id: p.trig, position: (a.data || []).reduce((m, x) => Math.max(m, x.position), -1) + 1 });
    }
    toast('Nice work. Logged in your Progress Pad ✓', false, 3500);
  } catch (e) { localStorage.removeItem(once); toast('Could not log to Progress Pad: ' + e.message, true); }
}

// ---------- open a memo from a Progress Pad trigger: the trigger keeps a link straight to it ----------
let trigFor = null, trigRows = [];
const STAPLE = 'listen to affirmations';
const trigLink = (t, id) => `${location.origin}/?m=${t.id}&tr=${id}`;
async function openTrigPick(t) {
  trigFor = t; $('trgQ').value = ''; $('trgNew').value = ''; $('trgList').innerHTML = '<div class="none">Loading your triggers…</div>'; $('trgDlg').classList.add('open');
  let r = await supabase.from('triggers').select('id,name,emoji,link').eq('user_id', user.id).is('deleted_at', null).order('name');
  if (r.error && /link/.test(r.error.message || '')) { $('trgList').innerHTML = '<div class="none">One setup step is still needed in Supabase before triggers can hold a link.</div>'; return; }
  if (r.error) { $('trgList').innerHTML = `<div class="none">${esc('Could not load your triggers: ' + r.error.message)}</div>`; return; }
  trigRows = (r.data || []).sort((a, b) => (b.name.trim().toLowerCase() === STAPLE) - (a.name.trim().toLowerCase() === STAPLE));
  renderTrigPick();
}
function renderTrigPick() {
  const q = $('trgQ').value.trim().toLowerCase(), L = $('trgList'); L.innerHTML = '';
  const rows = trigRows.filter(x => !q || x.name.toLowerCase().includes(q));
  if (!rows.length) L.innerHTML = '<div class="none">No triggers match. Name a new one below.</div>';
  rows.forEach(x => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'plpick';
    const here = x.link && trigFor && x.link.includes('m=' + trigFor.id);
    b.innerHTML = `${esc((x.emoji ? x.emoji + ' ' : '') + x.name)}${here ? '<span class="on">✓</span>' : ''}`;
    b.onclick = () => linkTrig(x); L.appendChild(b);
  });
}
async function linkTrig(x) {
  const t = trigFor; if (!t) return;
  const { error } = await supabase.from('triggers').update({ link: trigLink(t, x.id), updated_at: new Date().toISOString() }).eq('id', x.id).eq('user_id', user.id);
  if (error) { toast('Could not save that trigger: ' + error.message, true); return; }
  $('trgDlg').classList.remove('open'); toast(`Done. Tap 🎧 on "${x.name}" in your Progress Pad to come straight here.`, false, 5000);
}
$('trgQ').addEventListener('input', renderTrigPick);
$('trgNewGo').onclick = async () => {
  const n = $('trgNew').value.trim(); if (!n) { $('trgNew').focus(); return; } const t = trigFor; if (!t) return;
  const ins = await supabase.from('triggers').insert({ user_id: user.id, name: n, emoji: '🎧' }).select('id,name').single();
  if (ins.error) { toast('Could not create that trigger: ' + ins.error.message, true); return; }
  await linkTrig(ins.data);
};
$('trgNew').addEventListener('keydown', e => { if (e.key === 'Enter') $('trgNewGo').click(); });
$('trgClose').onclick = () => $('trgDlg').classList.remove('open');
$('trgDlg').addEventListener('click', e => { if (e.target.id === 'trgDlg') $('trgDlg').classList.remove('open'); });

// ---------- share a playlist by link ----------
const b64e = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64d = s => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))));
$('peShare').onclick = () => {
  const p = editPl; if (!p || !p.items.length) return; $('plEdit').classList.remove('open');
  const code = b64e({ n: p.name, i: p.items.map(it => [it.m, it.t0 ?? null, it.t1 ?? null, it.label]) });
  const priv = p.items.some(it => { const t = tracks.find(x => x.id === it.m); return t && isOwn(t) && !t.is_shared; });
  if (priv) toast('Some memos in this playlist are not shared yet, so others will not hear them.', true, 6000);
  shareLink(`${location.origin}/?pl=${code}`, p.name);
};
(() => { const q = new URLSearchParams(location.search); if (q.get('pl')) { sessionStorage.setItem('mp.plshare', q.get('pl')); history.replaceState(null, '', '/'); } })();
function importSharedPlaylist() {
  const code = sessionStorage.getItem('mp.plshare'); if (!code) return; sessionStorage.removeItem('mp.plshare');
  let o; try { o = b64d(code); } catch { toast('That playlist link is not complete.', true); return; }
  const items = (o.i || []).map(([m, t0, t1, label]) => ({ m, t0, t1, label })).filter(it => tracks.some(t => t.id === it.m));
  if (!items.length) { toast('None of the memos in that playlist are shared with you.', true); return; }
  let p = playlists.find(x => x.name === o.n && JSON.stringify(x.items) === JSON.stringify(items));
  if (!p) { p = { id: crypto.randomUUID(), name: o.n || 'Shared playlist', items }; playlists.push(p); savePlaylists(); }
  const miss = (o.i || []).length - items.length;
  toast(`Playlist "${p.name}" added${miss ? ` (${miss} item${miss === 1 ? '' : 's'} not shared with you)` : ''}. Tap ▶ in your library to play.`, false, 6000);
}

// each favourite line also goes into the Quotes section of today's Progress Pad
async function quoteToPad(f, title) {
  if (!navigator.onLine) { toast('Saved here. It will not reach Progress Pad Quotes while you are offline.', true); return; }
  const { data, error } = await supabase.from('writing_entries').insert({ user_id: user.id, on_date: dayOf(), kind: 'quotes', title: f.text.slice(0, 500), notes: `From "${title}" on MemoPad` }).select('id').single();
  if (error) { toast('Saved here, but it could not reach Progress Pad: ' + error.message, true); return; }
  f.pp = data.id; localStorage.setItem(favKey(), JSON.stringify(favs));
  if (padData) { padData.quotes.unshift({ id: data.id, title: f.text.slice(0, 500), notes: `From "${title}" on MemoPad` }); padNewQ = data.id; if (vizStyle === 'pad') { padSec = 'quotes'; padRender(); } } favToast(f, 'Saved to favourites and your Progress Pad Quotes, and copied ★');
}


// ---------- Progress Pad inside the display: Today, Mind Sweep, Done, Quotes, Pillars ----------
// Only loads when you open Pad. Same login and database as the Progress Pad website.
const PAD_SECS = [['pt', 'PT ✦'], ['today', 'Today'], ['sweep', 'Mind Sweep'], ['done', 'Done'], ['gratitude', 'Gratitude'], ['journal', 'Journal'], ['reflections', 'Reflect'], ['quotes', 'Quotes'], ['notes', 'Notes'], ['sprints', 'Sprints'], ['pillars', 'Pillars'], ['write', 'Journal']];
// Pad tabs swipe in pages of four (Kheron): PT · Today · Mind Sweep · Done, then Journal · Reflect · Six Pillars · Gratitude, then Quotes
// Kheron (21 Dec): Journal, Reflect, Gratitude and Quotes live together in one tab, 'write' (labelled Journal), as toggles called practices
const PAD_PAGES = [['pt', 'today', 'sweep', 'done'], ['write', 'sprints', 'notes']];
const WK = ['gratitude', 'quotes', 'journal', 'reflections'], WK_N = { gratitude: 'Gratitude', quotes: 'Quotes', journal: 'Journal', reflections: 'Reflect' };
const WK_C = { gratitude: '#25DD5F', quotes: '#E10195', journal: '#FFB000', reflections: '#5AA9FF' };
let padWK = 'journal';
// practices: the four built in + your own (name, colour), kept on this device. Entries for your own practice are journal entries with #name.
const PR_KEY = 'mp.practices', PR_COLS = ['#F97316', '#2DD4BF', '#F43F5E', '#A78BFA', '#EAB308', '#38BDF8'];
const prMine = () => { try { const a = JSON.parse(localStorage.getItem(PR_KEY) || '[]'); return Array.isArray(a) ? a.filter(x => x && x.name && (x.every || x.day === dayOf())) : []; } catch { return []; } };
const prTag = n => '#' + String(n).toLowerCase().replace(/[^a-z0-9]+/g, '');
const jOff = (() => { try { return new Set(JSON.parse(localStorage.getItem('mp.joff') || '[]')); } catch { return new Set(); } })();
const jOn = { has: k => !jOff.has(k), add: k => { jOff.delete(k); jSaveOn(); }, delete: k => { jOff.add(k); jSaveOn(); } };
function jSaveOn() { localStorage.setItem('mp.joff', JSON.stringify([...jOff])); }
let jView = localStorage.getItem('mp.jview') === 'on' ? 'on' : 'all', jFold = new Set(), jAdd = null;
const PAD_TAB = { pillars: 'Six Pillars', sweep: 'To-do list', done: 'Done list' };
const PAD_WRITE = { done: 'On your Done list', gratitude: 'Added to your Gratitude', reflections: 'Added to your Reflections', quotes: 'Added to your Quotes', journal: 'Saved in your Journal' };
const PILLARS = ['mentally', 'emotionally', 'professionally', 'physically', 'socially', 'romantically'];
let padSec = (k => WK.includes(k) ? 'write' : PAD_SECS.some(x => x[0] === k) ? k : 'today')(localStorage.getItem('mp.padsec')), padData = null, padAt = 0, padBusy = false, padNewQ = '', padMulti = null, padSelJust = false;
let padFocus = false;
let padAddK = localStorage.getItem('mp.addk') === 'sweep' ? 'sweep' : 'trig'; // Today's one add box: adds a trigger or a Mind Sweep item
let padNoteQ = ''; // notes search text
const padDone = {}; // mind sweep id -> the Done entry we added, so an untick can take it back off
function drawPadWave(cv, wx, d, band) {
  const W = cv.width, y = 62 * d, h = 26 * d, n = Math.floor(W / (6 * d));
  for (let i = 0; i < n; i++) { const v = band(i % 32), bh = Math.max(2 * d, v * h); wx.fillStyle = i < n / 2 ? '#ffffff' : '#ffffff55'; wx.fillRect(i * 6 * d + d, y - bh / 2, 3 * d, bh); }
}
function padShow(on) {
  const v = $('padView'); if (!v) return; if (on && v.hidden) ptBottom = true; v.hidden = !on; $('waveWrap').classList.toggle('pad', on); document.body.classList.toggle('padmode', on); if (!on) { document.body.classList.remove('ptfull', 'listfull'); ptFit(); }
  if (on) { padRender(); if (!padData || Date.now() - padAt > 30000) padLoad(); }
  tutPaint(padSec);
  if (!on) nudgePaint({});
}
// the Progress Pad introduction: pick triggers, say what you want to hear (prompts → Notes), tutorial mode on/off
function padIntro() {
  if (!user) return;
  openPadIntro({ supabase, uid: user.id, day: dayOf(), libNames: (padData?.lib || []).map(t => t.name), toast, onDone: () => { padAt = 0; padSec = 'today'; localStorage.setItem('mp.padsec', 'today'); if (vizStyle === 'pad') padLoad(); } });
}
let padIntroAsked = false;
// the triggers planned on a day: ones planned on their own, plus the ones inside any planned routine
async function trigList(rows) {
  const ids = []; rows.filter(a => a.kind === 'trigger' && a.trigger_id).forEach(a => ids.push(a.trigger_id));
  const sc = rows.filter(a => a.scenario_id).map(a => a.scenario_id);
  if (sc.length) { const r = await supabase.from('scenario_triggers').select('scenario_id,trigger_id,position').in('scenario_id', sc).order('position'); (r.data || []).forEach(x => { if (!ids.includes(x.trigger_id)) ids.push(x.trigger_id); }); }
  if (!ids.length) return [];
  const r = await supabase.from('triggers').select('id,name').in('id', ids); const by = Object.fromEntries((r.data || []).map(t => [t.id, t]));
  return ids.map(id => by[id]).filter(Boolean);
}
// yesterday's unfinished triggers, offered to carry over to today (Kheron)
async function carryLoad(u, y) {
  if (localStorage.getItem('mp.carry.' + y)) return null;
  const [as, st] = await Promise.all([
    supabase.from('date_assignments').select('kind,trigger_id,scenario_id,position').eq('user_id', u).eq('on_date', y),
    supabase.from('date_trigger_states').select('trigger_id,status').eq('user_id', u).eq('on_date', y),
  ]);
  if (as.error || st.error) return null;
  const got = new Set((st.data || []).filter(x => x.status === 'achieved').map(x => x.trigger_id));
  return { day: y, trig: (await trigList(as.data || [])).filter(t => !got.has(t.id)) };
}
const weekOf = d => { const w = (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7, m = dayShift(d, -w); return [0, 1, 2, 3, 4, 5, 6].map(i => dayShift(m, i)); };
async function padLoad() {
  if (!user || padBusy) return; if (!navigator.onLine) { padRender('You are offline. Your pad will show when you are back online.'); return; }
  padBusy = true; const day = padSel || dayOf(), u = user.id;
  try {
    const [as, st, ms, wr, qu, pi, jn, no, ck] = await Promise.all([
      supabase.from('date_assignments').select('kind,trigger_id,scenario_id,position').eq('user_id', u).eq('on_date', day).order('position'),
      supabase.from('date_trigger_states').select('trigger_id,status,times_done,updated_at').eq('user_id', u).eq('on_date', day),
      supabase.from('mind_sweep_items').select('id,title,status,on_date,sort_order,priority,updated_at').eq('user_id', u).or(`status.eq.todo,and(status.eq.achieved,updated_at.gte."${day}T00:00:00Z")`).order('on_date', { ascending: false }).limit(200),
      supabase.from('writing_entries').select('id,title,kind,notes,created_at').eq('user_id', u).eq('on_date', day).in('kind', ['done', 'gratitude', 'reflections']).order('created_at', { ascending: false }),
      supabase.from('writing_entries').select('id,title,notes,on_date,created_at').eq('user_id', u).eq('kind', 'quotes').order('created_at', { ascending: false }).limit(30),
      supabase.from('pillar_entries').select('pillar_id,rating,notes,updated_at').eq('user_id', u).eq('on_date', day),
      supabase.from('writing_entries').select('id,title,notes,on_date,created_at').eq('user_id', u).eq('kind', 'journal').order('created_at', { ascending: false }).limit(15),
      notesLoad(u),
      supabase.from('memopad_pillar_checkins').select('id,at,ratings').eq('user_id', u).eq('on_date', day).order('at'),
    ]);
    const err = [as, st, ms, wr, qu, pi, jn].find(r => r.error); if (err) throw err.error;
    const trig = await trigList(as.data || []);
    const wk = weekOf(day), y = dayShift(day, -1), isTodayView = day === dayOf();
    const [lib, ws, wd, pw, yc, ptl, swn] = await Promise.all([
      supabase.from('triggers').select('id,name').eq('user_id', u).is('deleted_at', null).order('name'),
      supabase.from('date_trigger_states').select('on_date').eq('user_id', u).eq('status', 'achieved').gte('on_date', wk[0]).lte('on_date', wk[6]),
      supabase.from('writing_entries').select('on_date').eq('user_id', u).gte('on_date', wk[0]).lte('on_date', wk[6]),
      supabase.from('pillar_entries').select('on_date,pillar_id,rating').eq('user_id', u).gte('on_date', dayShift(day, -6)).lte('on_date', day),
      isTodayView ? carryLoad(u, y) : Promise.resolve(null),
      // for My day (the day as a thread): what you said to PT that day, and to-dos you added that day
      supabase.from('memopad_pt_log').select('id,said,reply,items,created_at').eq('user_id', u).eq('day', day).order('created_at').limit(200),
      supabase.from('mind_sweep_items').select('id,title,created_at').eq('user_id', u).gte('created_at', dayShift(day, -1) + 'T12:00:00Z').lte('created_at', dayShift(day, 1) + 'T12:00:00Z').limit(300),
    ]);
    const busy = {}; [...(ws.data || []), ...(wd.data || [])].forEach(r => { busy[r.on_date] = (busy[r.on_date] || 0) + 1; });
    const sm = Object.fromEntries((st.data || []).map(x => [x.trigger_id, x]));
    padData = {
      day, asg: as.data || [], lib: lib.data || [], busy, pweek: pw.data || [], carry: yc, trig: trig.map(t => ({ id: t.id, name: t.name, at: sm[t.id]?.updated_at || '', done: sm[t.id]?.status === 'achieved', times: sm[t.id]?.status === 'achieved' ? sm[t.id].times_done || 1 : 0 })),
      sweep: (ms.data || []).sort((a, b) => (a.status === b.status ? 0 : a.status === 'todo' ? -1 : 1) || ((a.sort_order ?? 1e9) - (b.sort_order ?? 1e9)) || (a.on_date < b.on_date ? 1 : -1)),
      done: (wr.data || []).filter(x => x.kind === 'done'), gratitude: (wr.data || []).filter(x => x.kind === 'gratitude'), reflections: (wr.data || []).filter(x => x.kind === 'reflections'), quotes: qu.data || [], journal: jn.data || [], checkins: ck.error ? null : ck.data || [], notes: no.error ? null : no.data || [], notesErr: no.error?.message || '', pillars: Object.fromEntries((pi.data || []).map(p => [p.pillar_id, p.rating])), pnotes: Object.fromEntries((pi.data || []).map(p => [p.pillar_id, p.notes || ''])),
      pAt: (pi.data || []).reduce((m, p) => (p.updated_at && p.updated_at > m ? p.updated_at : m), ''), ptlog: ptl.error ? [] : ptl.data || [], swNew: (swn.data || []).filter(x => dayOf(new Date(x.created_at)) === day),
    };
    padData.trig = rrSorted('trig.' + day, padData.trig, false);
    ['done', 'gratitude', 'reflections'].forEach(k => { padData[k] = rrSorted(k + '.' + day, padData[k], true); }); padData.quotes = rrSorted('quotes', padData.quotes, true);
    padAt = Date.now(); padRender(); sideNotesPaint();
    if (!padIntroAsked && isTodayView && !introDone(u)) { padIntroAsked = true; setTimeout(padIntro, 400); }
  } catch (e) { padRender('Could not load your Progress Pad: ' + (e.message || e)); if (!padData && $('sideNoteList')) $('sideNoteList').innerHTML = `<div class="pempty">Could not load your notes: ${esc(e.message || String(e))}</div>`; }
  padBusy = false;
}
const PAD_PEN = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>';
let padEdit = null; // { k, id } of the line being edited
const padEditBox = (k, id, text) => `<form class="padedit" data-k="${k}" data-id="${id}"><input type="text" maxlength="500" value="${esc(text)}" enterkeyhint="done" autocomplete="off" aria-label="Edit"><button type="submit">Save</button><button type="button" class="pcancel">Cancel</button></form>`;
const padPenBtn = (k, id) => `<button type="button" class="pedit" data-k="${k}" data-id="${id}" aria-label="Edit">${PAD_PEN}</button>`;
// ---------- Pomodoro triggers get a start timer beside them (Kheron) ----------
// Tap ▶ to start, tap the running time to stop. It keeps going across reloads (mp.pomo) and ticks the trigger when it ends.
const isPomo = t => /pomodoro/i.test(t || '');
const pomoMins = t => { const m = /(\d+)\s*-?\s*min/i.exec(t || ''); return m ? Math.min(120, +m[1]) : /break/i.test(t) ? 5 : 25; };
let pomo = (() => { try { const x = JSON.parse(localStorage.getItem('mp.pomo') || 'null'); return x && x.end > Date.now() - 36e5 ? x : null; } catch { return null; } })(), pomoTm = 0;
const pomoFmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const pomoBtn = (id, text) => { const on = pomo && pomo.id === id; return `<button type="button" class="ppomo${on ? ' on' : ''}" data-id="${id}" aria-label="${on ? 'Stop the timer' : 'Start the timer'}" title="${on ? 'Tap to stop' : 'Start timer'}">${on ? pomoFmt(pomo.end - Date.now()) : '▶ ' + pomoMins(text) + ':00'}</button>`; };
function pomoBeep() {
  try { navigator.vibrate?.([200, 100, 200]); } catch {}
  try { const c = new (window.AudioContext || window.webkitAudioContext)(); [0, .35, .7].forEach(d => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(.0001, c.currentTime + d); g.gain.exponentialRampToValueAtTime(.25, c.currentTime + d + .02); g.gain.exponentialRampToValueAtTime(.0001, c.currentTime + d + .3); o.connect(g).connect(c.destination); o.start(c.currentTime + d); o.stop(c.currentTime + d + .32); }); setTimeout(() => c.close(), 1500); } catch {}
}
function pomoLoop() {
  clearInterval(pomoTm); if (!pomo) return;
  pomoTm = setInterval(async () => {
    if (!pomo) { clearInterval(pomoTm); return; }
    const left = pomo.end - Date.now();
    document.querySelectorAll(`.ppomo[data-id="${pomo.id}"]`).forEach(b => { b.textContent = pomoFmt(left); });
    if (left > 0) return;
    const { id, name, day } = pomo; pomo = null; localStorage.removeItem('mp.pomo'); clearInterval(pomoTm);
    pomoBeep(); toast(`⏰ Time's up · ${name}`, false, 8000);
    try {
      const t = padData && padData.day === day && padData.trig.find(x => x.id === id);
      if (t) { if (t.done) await padSetTimes(id, Math.min(999, (t.times || 1) + 1)); else await padTick('trig', id, false); }
    } catch (err) { toast('Could not tick it: ' + (err.message || err), true); }
    padRender();
  }, 1000);
}
function pomoToggle(id) {
  if (pomo && pomo.id === id) { pomo = null; localStorage.removeItem('mp.pomo'); clearInterval(pomoTm); toast('Timer stopped', false, 1500); padRender(); return; }
  const t = padData?.trig.find(x => x.id === id); if (!t) return;
  if (pomo) toast('Switched the timer to this one', false, 1800);
  pomo = { id, name: t.name, day: padData.day, end: Date.now() + pomoMins(t.name) * 6e4 };
  localStorage.setItem('mp.pomo', JSON.stringify(pomo)); padRender(); pomoLoop();
}
if (pomo) setTimeout(pomoLoop, 0);
// Reminders-style rows (Kheron, 19 Dec): only the circle ticks; tap the words to edit them; Enter adds a new row below;
// Backspace on an empty row deletes it; hold a row about half a second and drag to move it (hold and let go = select several)
const padRow = (kind, id, text, done, extra = '') => `<div class="prw">${(kind === 'trig' || kind === 'sweep') && id !== 'new' ? '<button type="button" class="pswdel" aria-label="Delete">Delete</button>' : ''}<div class="prow rr${done ? ' done' : ''}" data-k="${kind}" data-rk="${kind}" data-id="${id}"><button type="button" class="ptk rrtk" aria-label="${done ? 'Untick' : 'Tick'}"${id === 'new' ? ' disabled' : ''}></button>${rrIn(kind, id, text)}${extra}</div><!--cal-->${kind === 'trig' && id !== 'new' && isPomo(text) ? pomoBtn(id, text) : ''}${kind === 'trig' && id !== 'new' ? `<button type="button" class="ptdel" data-id="${id}" aria-label="Delete" title="Delete">×</button>` : ''}</div>`;
const padText = (kind, x, sub = '') => `<div class="pq rr${kind === 'done' ? ' pdone' : ''}${x.id === padNewQ ? ' new' : ''}" data-rk="${kind}" data-id="${x.id}"><div class="pqt">${rrIn(kind, x.id, x.title)}${sub}</div></div>`;
const RR_PH = { trig: 'New trigger', sweep: 'New to-do', done: 'Another win', gratitude: 'I’m also grateful for…', reflections: 'Another thought…', quotes: 'Another quote…', journal: 'Write…' };
const rrIn = (rk, id, text, ml) => `<textarea class="rin${ml ? ' rml pjt' : ''}" rows="1" data-rk="${rk}" data-id="${id}" maxlength="${ml ? 20000 : 500}" enterkeyhint="${ml ? 'enter' : 'next'}" autocomplete="off" aria-label="Edit"${id === 'new' ? ` placeholder="${RR_PH[rk] || 'Another note…'}"` : ''}>${esc(text || '')}</textarea>`;
// the empty row that appears under the one you pressed Enter on
const rrDraftHtml = rk => rk === 'trig' || rk === 'sweep' ? padRow(rk, 'new', '', false) : rk.startsWith('pil:') ? `<li class="rr" data-rk="${rk}" data-id="new">${rrIn(rk, 'new', '')}</li>` : padText(rk, { id: 'new', title: '' });
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const PAD_MIC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const padAdd = (kind, ph) => `<form class="padadd" data-k="${kind}"><input type="text" maxlength="500" placeholder="${ph}" enterkeyhint="done" autocomplete="off">${SpeechRec ? `<button type="button" class="pmic" aria-label="Talk instead of typing">${PAD_MIC}</button>` : ''}<button type="submit" aria-label="Add">Add</button></form>`;
const padH = t => `<div class="ph">${t}</div>`;
// tap to expand (Kheron): a squished box opens full width so it reads properly, tap its title again to shrink it back
const padBig = {};
const bigH = (key, t, big) => `<button type="button" class="ph bigh" data-big="${key}" aria-expanded="${big}">${t}<span class="bigi" aria-hidden="true">${big ? '⤡' : '⤢'}</span></button>`;
document.addEventListener('click', e => { const b = e.target.closest('#padList [data-big]'); if (!b) return; e.preventDefault(); e.stopPropagation();
  const [g, v] = b.dataset.big.split(':'); padBig[g] = padBig[g] === v ? '' : v; padRender();
  if (padBig[g] && !document.body.classList.contains('listfull')) requestAnimationFrame(() => $('padList').querySelector(`[data-big="${g}:${v}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); }, true);
// full-screen lists (Kheron): a list you open fills the screen, the other lists sit as tabs along the top.
// Tap a tab, or swipe left/right on the list, to go to the next one. Tap ⤡ (or Esc) to go back.
const BIG_ORDER = { today: ['trig', 'sweep'], eis: ['do', 'schedule', 'delegate', 'drop'] };
const bigGroup = () => Object.keys(BIG_ORDER).find(g => padBig[g] && $('padList')?.querySelector(`.hasbig [data-big="${g}:${padBig[g]}"]`));
document.addEventListener('keydown', e => { if (e.key !== 'Escape' || !document.body.classList.contains('listfull')) return; const g = bigGroup(); if (g) { padBig[g] = ''; padRender(); } });
let bigSw = null;
document.addEventListener('touchstart', e => { const c = e.target.closest('#padList .hasbig > .big'); bigSw = c && e.touches.length === 1 && !e.target.closest('.rin, input, textarea, .egrip, .rrtk') ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
document.addEventListener('touchend', e => { if (!bigSw || padDragging) return; const t = e.changedTouches[0], dx = t.clientX - bigSw.x, dy = t.clientY - bigSw.y; bigSw = null;
  if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6) return; const g = bigGroup(); if (!g) return;
  const o = BIG_ORDER[g], i = o.indexOf(padBig[g]), n = o[(i + (dx < 0 ? 1 : -1) + o.length) % o.length]; padBig[g] = n; padRender(); }, { passive: true });
// Journal: a bigger box for longer writing. The first line becomes the title on the pad, the whole text goes in its notes.
const padJournalBox = () => `<form class="padadd pjbox" data-k="journal"><textarea rows="5" maxlength="20000" placeholder="What’s on your mind today?" aria-label="Journal entry"></textarea><div class="pjbar">${SpeechRec ? `<button type="button" class="pmic" aria-label="Talk instead of typing">${PAD_MIC}</button>` : ''}<button type="submit">Save to Journal</button></div></form>`;
const jBody = x => (x.notes && x.notes.trim().startsWith((x.title || '').replace(/…$/, '').trim()) ? x.notes : [x.title, x.notes].filter(Boolean).join('\n\n')).trim();
const padJournal = x => { const body = jBody(x);
  return `<div class="pj rr${x.id === padNewQ ? ' new' : ''}" data-rk="journal" data-id="${x.id}"><span class="pjd">${x.on_date === padData.day ? new Date(x.created_at || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : padDay(x.on_date)}</span>${rrIn('journal', x.id, body.trim(), true)}</div>`; };
// Mind Sweep: a small date icon on each item moves it to another day (like Progress Pad). Later items wait under "Later".
const PAD_CAL = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
const padDay = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const isLater = x => (x.on_date || '').slice(0, 10) > padData.day;
// the date chip on a Mind Sweep item (Kheron: change the day on any item, sorted or not, earlier or later)
const sweepCal = x => {
  const d = (x.on_date || padData.day).slice(0, 10), later = d > padData.day, past = d < padData.day;
  const lbl = d === padData.day ? 'Today' : padDay(d);
  return `<label class="pdate${later ? ' set' : past ? ' past' : ''}" title="${past ? 'From ' + padDay(d) + '. Tap to move it to another day' : 'Tap to move it to another day'}" aria-label="${lbl}. Move to another day">${PAD_CAL}<span>${lbl}</span><input type="date" class="pdi" data-id="${x.id}" value="${d}"></label>`;
};
const sweepRow = (x, done) => padRow('sweep', x.id, x.title, done).replace('<!--cal-->', done ? '' : sweepCal(x));
// living cards: every tab opens with a line from PT and a small hold-to-talk mic beside it, then the tab in a card
function padGreet(k) {
  const P = padData, n = a => a.length, td = P.trig.filter(t => t.done).length, open = P.sweep.filter(x => x.status === 'todo' && !isLater(x)).length;
  const h = new Date().getHours(), part = h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
  if (k === 'today') return P.trig.length ? `${part}! ${td} of ${P.trig.length} triggers done${open ? `, ${open} thing${open === 1 ? '' : 's'} open` : ''}.` : `${part}! Nothing planned yet. Tell me how today is going.`;
  if (k === 'sweep') return open ? `${open} open loop${open === 1 ? '' : 's'}. Say anything else on your mind and I’ll add it.` : 'Your mind is clear. Say anything new and I’ll sweep it in.';
  if (k === 'done') return n(P.done) ? `${n(P.done)} win${n(P.done) === 1 ? '' : 's'} today. Tell me the next one.` : 'No wins logged yet. What have you done today?';
  if (k === 'gratitude') return n(P.gratitude) >= 3 ? `${n(P.gratitude)} gratitudes today. Lovely.` : `${n(P.gratitude)} of 3 today. What are you grateful for?`;
  if (k === 'journal') return 'What felt heavy today, and what lifted it? Talk it out.';
  if (k === 'reflections') return 'What went well today? What would you change?';
  if (k === 'quotes') return 'Say a line worth keeping, or press ☆ FAVOURITE while you listen.';
  if (k === 'pillars') return 'How are you today? Slide each pillar, or just tell me.';
  if (k === 'write') { const left = WK.filter(x => !wkFilled(x)); return !left.length ? 'All four today. Your ring is closed. Talk to me any time and I’ll keep filing.' : `Talk or type about your day and I’ll file it into your practices. ${WK_N[left[0]]} is next.`; }
  if (k === 'sprints') return 'Tell me what you’re working towards and I’ll turn it into sprint steps, or add to one you’ve got.';
  if (k === 'notes') return 'Ideas, plans, anything to think through. Talk it out with me and I’ll keep the good bits in Notes.';
  return '';
}
// Which day the Pad shows (Kheron: go back and finish yesterday). null = today; resets to today when the app is reopened.
let padSel = null;
const dayShift = (d, n) => new Date(new Date(d + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const dayWord = () => { const d = padData?.day, t = dayOf(); return !d || d === t ? 'today' : d === dayShift(t, -1) ? 'yesterday' : d === dayShift(t, 1) ? 'tomorrow' : 'on ' + padDay(d); };
const dayTitle = () => { const w = dayWord(); return w.startsWith('on ') ? padDay(padData.day) : w[0].toUpperCase() + w.slice(1); };
const PAD_DAYS = new Set(['today', 'done', 'gratitude', 'journal', 'reflections', 'pillars', 'write']);
const PAD_PLAN_DAYS = 7;
function dayBar() {
  const t = dayOf(), d = padData.day, isT = d === t, wk = weekOf(d), busy = padData.busy || {};
  const cell = x => { const n = Math.min(3, Math.ceil((busy[x] || 0) / 2)), on = x === d;
    return `<button type="button" class="pwd${on ? ' on' : ''}${x === t ? ' now' : ''}" data-go="${x}" aria-label="${padDay(x)}"><small>${new Date(x + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</small><b>${+x.slice(8)}</b><span class="pwdots">${'<i></i>'.repeat(n)}</span></button>`; };
  return `<div class="pweek"><button type="button" class="pwn" data-go="${dayShift(wk[0], -7)}" aria-label="Last week">‹</button>${wk.map(cell).join('')}<button type="button" class="pwn" data-go="${dayShift(wk[0], 7)}" aria-label="Next week">›</button></div>`
    + `<div class="pdaybar${isT ? '' : ' away'}"><button type="button" class="pdl" data-cal="open" aria-label="Open the calendar"><span>${dayTitle()}${isT || dayWord().startsWith('on ') ? '' : ' · ' + padDay(d)}</span> <span class="pdcal">▾ Month</span></button>`
    + (isT ? '' : `<button type="button" class="pdtoday" data-go="${t}">Back to today</button>`) + `</div>` + calSheet();
}
// The calendar (Kheron's picks): opens as F, a pink ring for every day that fills as the day gets done, with C on top,
// one big glowing Wins ring for the day you pick. ⤢ opens E, its own page. It's a command centre: look back at any day,
// plan ahead (scenario cards, Plan with PT, copy a day, move a to-do onto a day) and see insights, with PT on the page.
let padCal = null; // { m: 'YYYY-MM', sel, full, list, todo, trig, wins, winList, other, kinds, pil, plan, due, streak, ins, loading }
const CAL_FULL = 8; // triggers done + wins that make a full ring
// a ticked trigger already puts a win on the Done list, so count it once (Kheron saw a bigger number here than on the Done tab)
const calDone = d => (padCal?.wins?.[d] || 0) + Math.max(0, (padCal?.trig?.[d] || 0) - (padCal?.autoTrig?.[d] || 0));
const calPlanN = d => (padCal?.plan?.[d] || 0) + (padCal?.due?.[d] || 0);
const wkLong = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long' });
async function calLoad(m) {
  padCal = { ...(padCal || {}), m, loading: true }; padRender();
  const a = m + '-01', z = dayShift(dayShift(a, 32).slice(0, 7) + '-01', -1), u = user.id, t = dayOf();
  const pa = a < t ? a : t, pz = z > dayShift(t, 8) ? z : dayShift(t, 8), s0 = dayShift(t, -90);
  const [st, we, pe, da, sw, sk1, sk2] = await Promise.all([
    supabase.from('date_trigger_states').select('on_date').eq('user_id', u).eq('status', 'achieved').gte('on_date', a).lte('on_date', z),
    supabase.from('writing_entries').select('on_date,kind,title,notes').eq('user_id', u).gte('on_date', a).lte('on_date', z).order('created_at', { ascending: false }),
    supabase.from('pillar_entries').select('on_date,rating').eq('user_id', u).gte('on_date', a).lte('on_date', z),
    supabase.from('date_assignments').select('on_date').eq('user_id', u).gte('on_date', pa).lte('on_date', pz),
    supabase.from('mind_sweep_items').select('on_date').eq('user_id', u).eq('status', 'todo').gte('on_date', pa).lte('on_date', pz + 'T23:59:59'),
    padCal.streak == null ? supabase.from('date_trigger_states').select('on_date').eq('user_id', u).eq('status', 'achieved').gte('on_date', s0).lte('on_date', t) : Promise.resolve(null),
    padCal.streak == null ? supabase.from('writing_entries').select('on_date').eq('user_id', u).eq('kind', 'done').gte('on_date', s0).lte('on_date', t) : Promise.resolve(null),
  ]);
  if (!padCal) return; const trig = {}, wins = {}, other = {}, winList = {}, kinds = {}, pil = {}, ps = {}, plan = {}, due = {}, autoTrig = {};
  (st.data || []).forEach(r => { trig[r.on_date] = (trig[r.on_date] || 0) + 1; });
  (we.data || []).forEach(r => { const d = r.on_date; (kinds[d] = kinds[d] || {})[r.kind] = (kinds[d][r.kind] || 0) + 1;
    if (r.kind === 'done') { wins[d] = (wins[d] || 0) + 1; if (/^Trigger · MemoPad/.test(r.notes || '')) autoTrig[d] = (autoTrig[d] || 0) + 1; (winList[d] = winList[d] || []).push(r.title || ''); } else if (r.kind !== 'quotes') other[d] = (other[d] || 0) + 1; });
  (pe.data || []).forEach(r => { (ps[r.on_date] = ps[r.on_date] || []).push(r.rating); });
  Object.entries(ps).forEach(([d, v]) => { pil[d] = v.reduce((x, y) => x + y, 0) / v.length; });
  (da.data || []).forEach(r => { plan[r.on_date] = (plan[r.on_date] || 0) + 1; });
  (sw.data || []).forEach(r => { const d = (r.on_date || '').slice(0, 10); due[d] = (due[d] || 0) + 1; });
  let streak = padCal.streak;
  if (streak == null) { // days in a row with at least one trigger or win, counting back from today (or yesterday, if today is still empty)
    const on = new Set([...(sk1?.data || []), ...(sk2?.data || [])].map(r => r.on_date)); let d = on.has(t) ? t : dayShift(t, -1); streak = 0;
    while (on.has(d) && streak < 90) { streak++; d = dayShift(d, -1); }
  }
  padCal = { ...padCal, loading: false, trig, wins, other, winList, kinds, pil, plan, due, streak, autoTrig }; padRender();
}
// month numbers for the insights line and for PT
function calStats() {
  const C = padCal, t = dayOf(), days = Object.keys({ ...C.trig, ...C.wins }).filter(d => d.startsWith(C.m) && d <= t);
  const wins = days.reduce((n, d) => n + (C.wins[d] || 0), 0), trig = days.reduce((n, d) => n + (C.trig[d] || 0), 0);
  const best = days.sort((x, y) => calDone(y) - calDone(x))[0] || null;
  const pv = Object.entries(C.pil || {}).filter(([d]) => d.startsWith(C.m)), low = pv.length ? pv.sort((x, y) => x[1] - y[1])[0] : null;
  return { wins, trig, best, bestN: best ? calDone(best) : 0, active: days.length, low };
}
const pilCol = v => v == null ? '' : v >= 7 ? '#25DD5F' : v >= 5 ? '#FFB000' : '#ff5a6e';
// PT's line at the top: a nudge on an empty future day, otherwise one thing worth noticing
function calPtLine(sel) {
  const C = padCal, t = dayOf(); if (C.loading) return 'Looking at your month…';
  if (sel > t) return calPlanN(sel) ? `${wkLong(sel)} has ${calPlanN(sel)} planned. Want to add a scenario or a to-do?` : `Nothing planned for ${wkLong(sel)} yet. Want me to set it up?`;
  const S = calStats();
  if (sel === t && C.streak > 1) return `${C.streak} days in a row with a win. Keep the flame going.`;
  if (S.best && S.bestN > 1 && sel !== S.best) return `${wkLong(S.best)} ${+S.best.slice(8)} was your best day this month: ${S.bestN} done.`;
  if (calDone(sel)) return `${calDone(sel)} done on ${sel === t ? 'today' : padDay(sel)}. Tap the ring to see every win.`;
  return sel === t ? 'Nothing logged yet today. What’s the first win?' : `${padDay(sel)} was quiet. That’s allowed.`;
}
function calSheet() {
  const C = padCal; if (!C) return '';
  const first = C.m + '-01', lead = (new Date(first + 'T12:00:00Z').getUTCDay() + 6) % 7, last = +dayShift(dayShift(first, 32).slice(0, 7) + '-01', -1).slice(8), t = dayOf();
  const sel = C.sel || padData.day, fut = sel > t, S = C.loading ? null : calStats();
  const cells = Array.from({ length: lead }, () => '<span></span>').join('') + Array.from({ length: last }, (_, i) => {
    const d = C.m + '-' + String(i + 1).padStart(2, '0'), tr = C.trig?.[d] || 0, w = C.wins?.[d] || 0, fu = d > t, f = fu ? Math.min(1, calPlanN(d) / CAL_FULL) : Math.min(1, calDone(d) / CAL_FULL), pc = pilCol(C.pil?.[d]);
    return `<button type="button" class="pcd pcr${d === sel ? ' on' : ''}${d === t ? ' now' : ''}${fu ? ' fut' : ''}${f >= 1 ? ' full' : ''}${S && d === S.best && S.bestN > 1 ? ' best' : ''}" style="--p:${Math.round(f * 360)}deg" data-cal="sel" data-d="${d}" aria-label="${padDay(d)}: ${fu ? calPlanN(d) + ' planned' : `${tr} triggers, ${w} wins`}"><span>${i + 1}</span>${pc ? `<em class="pcpil" style="background:${pc}"></em>` : ''}</button>`; }).join('');
  const mName = new Date(first + 'T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), prevM = dayShift(first, -1).slice(0, 7), nextM = dayShift(first, 32).slice(0, 7);
  const head = `<div class="row pcalh"><b>${mName}</b><span><button type="button" data-cal="m" data-m="${prevM}" aria-label="Previous month">‹</button><button type="button" data-cal="m" data-m="${nextM}" aria-label="Next month">›</button><button type="button" class="pcalfs" data-cal="full" aria-label="${C.full ? 'Back to the small calendar' : 'Open the calendar as its own page'}">${C.full ? '⤡' : '⤢'}</button></span></div>`;
  const pt = `<button type="button" class="calpt" data-cal="ask">✦ <span>${esc(calPtLine(sel))}</span></button>`;
  // the big ring (C): the day you picked, swipe it or use ‹ › to move a day
  const n = fut ? calPlanN(sel) : calDone(sel), f = Math.min(1, n / CAL_FULL);
  const ringLbl = fut ? 'planned' : (C.wins?.[sel] || 0) === n ? (n === 1 ? 'win' : 'wins') : 'done';
  const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const sub = fut ? [pl(C.plan?.[sel] || 0, 'trigger'), pl(C.due?.[sel] || 0, 'to-do')].join(' · ') : [pl(C.wins?.[sel] || 0, 'win'), pl(C.trig?.[sel] || 0, 'trigger'), C.pil?.[sel] != null ? `pillars ${C.pil[sel].toFixed(1)}` : ''].filter(Boolean).join(' · ');
  const ring = `<div class="calring"><button type="button" class="calarr" data-cal="day" data-n="-1" aria-label="Day before">‹</button>
    <button type="button" class="calbig${fut ? ' plan' : ''}${f >= 1 ? ' full' : ''}" data-cal="ring" style="--p:${Math.round(f * 360)}deg" aria-label="${padDay(sel)}: ${n} ${ringLbl}. Tap for the list">
      <span><small>${sel === t ? 'Today' : padDay(sel)}</small><b>${C.loading ? '…' : n}</b><i>${ringLbl}</i>${sel === t && C.streak > 1 ? `<em class="calfl">🔥 ${C.streak}</em>` : ''}</span></button>
    <button type="button" class="calarr" data-cal="day" data-n="1" aria-label="Day after">›</button></div><div class="calsub">${C.loading ? 'Loading…' : sub}</div>`;
  const month = S ? `<div class="calmon"><b>${S.wins}</b> wins · <b>${S.trig}</b> triggers in ${new Date(first + 'T12:00:00').toLocaleDateString(undefined, { month: 'long' })}${S.best && S.bestN > 1 ? ` · best day <button type="button" data-cal="sel" data-d="${S.best}">${padDay(S.best)} ★</button>` : ''}${C.streak > 1 ? ` · ${C.streak}-day streak` : ''}</div>` : '';
  const grid = `<div class="pcalw">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => `<span>${x}</span>`).join('')}</div><div class="pcalg">${cells}</div>`;
  // what you can do on the day you picked
  let day = '';
  if (fut) {
    const open = (padData.sweep || []).filter(x => x.status === 'todo' && (x.on_date || '').slice(0, 10) !== sel).slice(0, 12), src = dayShift(sel, -7);
    day = `<div class="calacts"><button type="button" data-cal="trig">＋ Trigger</button><button type="button" data-cal="plan">✦ Plan with PT</button><button type="button" data-cal="copy" data-src="${src}">Copy last ${wkLong(src)}</button><button type="button" data-cal="todo">${C.todo ? '− To-dos' : '＋ A to-do'}</button></div>`
      + (C.todo ? `<div class="caltodo"><small>Tap a to-do to move it to ${padDay(sel)}</small>${open.length ? open.map(x => `<button type="button" data-cal="mv" data-id="${x.id}">${esc(x.title)}</button>`).join('') : '<p class="pcalnone">No open to-dos.</p>'}</div>` : '');
  } else if (C.full || C.list) {
    const wl = (C.winList?.[sel] || []).filter(Boolean), k = C.kinds?.[sel] || {};
    const more = [k.gratitude && `${k.gratitude} gratitude`, k.journal && `${k.journal} journal`, k.reflections && `${k.reflections} reflection${k.reflections > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
    day = `<div class="pcalcard pcalwins"><div class="pcalwh"><b>Wins · ${padDay(sel)}</b>${more ? `<span>Also: ${more}</span>` : ''}</div>${C.loading ? '<p class="pcalnone">Loading…</p>' : wl.length ? wl.map(x => `<div class="pcalwin">${esc(x)}</div>`).join('') : '<p class="pcalnone">No wins logged that day.</p>'}</div>`;
  }
  // insights: PT reads the month; 🔊 Tell me says it out loud
  const I = C.ins;
  const ins = `<div class="calins">${I?.text ? `<p>${esc(I.text)}</p>${(I.patterns || []).map(x => `<div class="calpat">✦ ${esc(x)}</div>`).join('')}` : I?.busy ? '<p class="pcalnone">PT is reading your month…</p>' : ''}
    <div class="calacts"><button type="button" data-cal="ins">${I?.text ? '↻ Read it again' : '✦ What does my month say?'}</button><button type="button" data-cal="tell"${I?.speaking ? ' class="on"' : ''}>${I?.speaking ? '■ Stop' : '🔊 Tell me'}</button></div></div>`;
  // week ahead: next seven days as small plan rings (always on the full page; on Sunday and Monday in the sheet)
  const wd = new Date(t + 'T12:00:00').getDay(), wa = Array.from({ length: 7 }, (_, i) => dayShift(t, i + 1));
  const week = (C.full || wd === 0 || wd === 1) ? `<div class="calweek"><div class="ph">Week ahead</div><div>${wa.map(d => { const p = calPlanN(d); return `<button type="button" class="calwk${d === sel ? ' on' : ''}" data-cal="sel" data-d="${d}" style="--p:${Math.round(Math.min(1, p / CAL_FULL) * 360)}deg"><span><small>${new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' })}</small><b>${p || '·'}</b></span></button>`; }).join('')}</div></div>` : '';
  const go = `<div class="row pcalb"><button type="button" class="pcalgo" data-cal="thread">View ${sel === t ? 'today' : padDay(sel)} as a thread</button><button type="button" class="pcalx" data-cal="close">${C.full ? 'Back' : 'Close'}</button></div>`;
  if (C.full) return `<div class="pcalpage" role="dialog" aria-label="Calendar"><div class="pcalcard">${head}${pt}${ring}${month}${grid}</div>${day}${week}<div class="pcalcard">${ins}</div>${go}</div>`;
  return `<div class="pcalbg" data-cal="close"></div><div class="pcal" role="dialog" aria-label="Calendar"><div class="pcalgrab"></div>${head}${pt}${ring}${month}${grid}${day}${week}${ins}${go}</div>`;
}
// 🔊 Tell me: PT's month briefing in a calm voice (George, ElevenLabs), or the phone's own voice if that isn't available
let calVoice = null;
function calStopVoice() { try { calVoice?.pause(); } catch {} try { speechSynthesis.cancel(); } catch {} calVoice = null; if (padCal?.ins) { padCal.ins.speaking = false; padRender(); } }
async function calTell() {
  if (padCal.ins?.speaking) { calStopVoice(); return; }
  if (!padCal.ins?.text) await calInsights(); const I = padCal?.ins; if (!I?.text) return;
  const say = [I.text, ...(I.patterns || [])].join(' ');
  if (!audio.paused) audio.pause(); // so PT isn't talking over your affirmations
  I.speaking = true; padRender();
  try {
    const blob = await speakBlob(say, 'el:JBFqnCBsd6RMkjVDRZzb');
    if (!padCal?.ins?.speaking) return;
    calVoice = new Audio(URL.createObjectURL(blob)); calVoice.onended = calStopVoice; await calVoice.play();
  } catch {
    try { const u = new SpeechSynthesisUtterance(say); u.rate = 0.95; u.onend = calStopVoice; speechSynthesis.speak(u); } catch { calStopVoice(); toast('Could not read it out loud on this device.', true); }
  }
}
async function calInsights() {
  const C = padCal; C.ins = { busy: true }; padRender();
  const t = dayOf(), days = Object.keys({ ...C.trig, ...C.wins, ...C.kinds, ...C.pil }).filter(d => d.startsWith(C.m)).sort()
    .map(d => ({ d, wd: wkLong(d).slice(0, 3), wins: C.wins[d] || 0, triggers: C.trig[d] || 0, pillars: C.pil[d] != null ? +C.pil[d].toFixed(1) : null, kinds: C.kinds[d] || {}, wins_list: (C.winList[d] || []).slice(0, 4) }));
  const ahead = Array.from({ length: 7 }, (_, i) => dayShift(t, i + 1)).map(d => ({ d, planned: calPlanN(d) }));
  try {
    const j = await ptAsk({ mode: 'insights', month: C.m, days, ahead, streak: C.streak || 0 });
    if (padCal === C) { C.ins = { text: j.reply || '', patterns: j.patterns || [] }; padRender(); }
  } catch (err) { if (padCal === C) { C.ins = null; padRender(); } toast(err.message || 'PT could not read your month.', true); }
}
$('padList').addEventListener('click', async e => {
  const b = e.target.closest('[data-cal]'); if (!b || !padData || !user) return; e.stopPropagation(); const a = b.dataset.cal, C = padCal;
  if (a === 'open') { padCal = { sel: padData.day }; calLoad(padData.day.slice(0, 7)); return; }
  if (a === 'close') { if (C?.full) { C.full = false; padRender(); return; } calStopVoice(); padCal = null; padRender(); return; }
  if (!C) return; const sel = C.sel || padData.day;
  if (a === 'full') { C.full = !C.full; padRender(); return; }
  if (a === 'm') { calLoad(b.dataset.m); return; }
  // double tap a day = open that day (Kheron); remembers the last tap for 380 ms
  if (a === 'sel') { const now = Date.now(); if (calTap.d === b.dataset.d && now - calTap.t < 380) { calTap = {}; calStopVoice(); padCal = null; padGoDay(b.dataset.d); return; } calTap = { d: b.dataset.d, t: now }; }
  if (a === 'thread') { // the day thread: its own My day tab, or on the Done list once My day is folded into it
    const d = sel, sec = PAD_PAGES.flat().includes('day') ? 'day' : 'done'; calStopVoice(); padCal = null; padEdit = null; padSec = sec; localStorage.setItem('mp.padsec', sec);
    if (sec === 'done') threadAll = true;
    padGoDay(d); $('padList').scrollTop = 0;
    if (sec === 'done') { let n = 0; const seek = () => { const L = $('padList'), h = L && [...L.querySelectorAll('h4, .phh, .padh, b, summary, div')].find(el => !el.children.length && /as a thread/i.test(el.textContent)); if (h && padData?.day === d) L.scrollTo({ top: L.scrollTop + h.getBoundingClientRect().top - L.getBoundingClientRect().top - 8, behavior: 'smooth' }); else if (++n < 30) setTimeout(seek, 150); }; setTimeout(seek, 200); }
    return; }
  if (a === 'sel' || a === 'day') { const d = a === 'day' ? dayShift(sel, +b.dataset.n) : b.dataset.d; C.sel = d; C.list = false; C.todo = false; if (d.slice(0, 7) !== C.m) calLoad(d.slice(0, 7)); else padRender(); return; }
  if (a === 'ring') { C.list = !C.list; padRender(); return; }
  if (a === 'go') { const d = sel; calStopVoice(); padCal = null; padGoDay(d); return; }
  if (a === 'trig') { calStopVoice(); padCal = null; padGoDay(sel); padGo('today'); pickLoad(sel); return; }
  if (a === 'plan' || (a === 'ask' && sel > dayOf())) { calStopVoice(); padCal = null; padRender(); ptPlan(`Plan ${sel === dayShift(dayOf(), 1) ? 'tomorrow' : wkLong(sel) + ' ' + padDay(sel)} with me`); return; }
  if (a === 'ask' || a === 'ins') { calInsights(); return; }
  if (a === 'tell') { calTell(); return; }
  if (a === 'todo') { C.todo = !C.todo; padRender(); return; }
  if (a === 'mv') {
    b.disabled = true; const r = await supabase.from('mind_sweep_items').update({ on_date: sel, updated_at: new Date().toISOString() }).eq('id', b.dataset.id).eq('user_id', user.id);
    if (r.error) { b.disabled = false; toast('Could not move it: ' + r.error.message, true); return; }
    const x = padData.sweep.find(y => y.id === b.dataset.id), old = x?.on_date; if (x) x.on_date = sel; C.due[sel] = (C.due[sel] || 0) + 1; padRender();
    undoToast(`Moved to ${padDay(sel)}`, async () => { await supabase.from('mind_sweep_items').update({ on_date: old || null }).eq('id', b.dataset.id).eq('user_id', user.id); if (x) x.on_date = old; if (padCal) { padCal.due[sel]--; padRender(); } });
    return;
  }
  if (a === 'copy') {
    const src = b.dataset.src; b.disabled = true;
    const [s, h] = await Promise.all([supabase.from('date_assignments').select('kind,trigger_id,scenario_id,position').eq('user_id', user.id).eq('on_date', src).order('position'),
      supabase.from('date_assignments').select('kind,trigger_id,scenario_id,position').eq('user_id', user.id).eq('on_date', sel)]);
    if (s.error || h.error) { b.disabled = false; toast('Could not copy that day: ' + (s.error || h.error).message, true); return; }
    const have = new Set((h.data || []).map(x => x.kind + ':' + (x.trigger_id || x.scenario_id))), base = (h.data || []).reduce((m, x) => Math.max(m, x.position), -1) + 1;
    const add = (s.data || []).filter(x => !have.has(x.kind + ':' + (x.trigger_id || x.scenario_id))).map((x, i) => ({ user_id: user.id, on_date: sel, kind: x.kind, trigger_id: x.trigger_id, scenario_id: x.scenario_id, position: base + i }));
    if (!add.length) { b.disabled = false; toast((s.data || []).length ? `${padDay(sel)} already has everything from ${padDay(src)}.` : `Nothing was planned on ${padDay(src)}.`, false, 2600); return; }
    const r = await supabase.from('date_assignments').insert(add).select('id'); if (r.error) { b.disabled = false; toast('Could not copy that day: ' + r.error.message, true); return; }
    C.plan[sel] = (C.plan[sel] || 0) + add.length; padRender();
    undoToast(`Copied ${add.length} from ${padDay(src)} ✓`, async () => { await supabase.from('date_assignments').delete().in('id', r.data.map(x => x.id)).eq('user_id', user.id); if (padCal) { padCal.plan[sel] -= add.length; padRender(); } });
  }
});
// swipe the big ring left or right to move a day at a time
{ let sx = null;
  $('padList').addEventListener('pointerdown', e => { if (e.target.closest('.calbig')) sx = e.clientX; });
  $('padList').addEventListener('pointerup', e => { if (sx == null || !padCal) return; const dx = e.clientX - sx; sx = null; if (Math.abs(dx) < 40) return;
    const sel = padCal.sel || padData.day, d = dayShift(sel, dx < 0 ? 1 : -1); padCal.sel = d; padCal.list = false; padCal.swiped = Date.now();
    if (d.slice(0, 7) !== padCal.m) calLoad(d.slice(0, 7)); else padRender(); }, true);
  $('padList').addEventListener('click', e => { if (padCal?.swiped && Date.now() - padCal.swiped < 400 && e.target.closest('.calbig')) { e.stopPropagation(); padCal.swiped = 0; } }, true);
}
let calTap = {};
function padGoDay(d) { padSel = !d || d === dayOf() ? null : d; padEdit = null; padPick = null; doneSeen = -1; padData = padData ? { ...padData, day: padSel || dayOf() } : padData; padAt = 0; padRender('Loading ' + (padSel ? padDay(padSel) : 'today') + '…'); padLoad(); }
// ---------- Journal tab (Kheron's picks O + Q, v4): ring, practice toggles, All / toggled-on view, drop-down groups, PT chat at the bottom ----------
const jToday = x => String(x.on_date || x.created_at || '').slice(0, 10) === padData.day;
function jEntries(k) {
  const P = padData;
  if (WK.includes(k)) return (k === 'quotes' || k === 'journal' ? (P[k] || []).filter(jToday) : P[k] || []);
  const t = prTag(k), re = new RegExp(t.replace('#', '#') + '\\b', 'i');
  return WK.flatMap(w => jEntries(w).map(x => ({ ...x, _k: w }))).filter(x => re.test(x.title || '') || re.test(x.notes || ''));
}
function wkFilled(k) { return !!padData && jEntries(k).length > 0; }
function wkRing() {
  const R = 46, C = 2 * Math.PI * R, seg = C / 4, gap = 7, n = WK.filter(wkFilled).length;
  const arcs = WK.map((k, i) => `<circle cx="60" cy="60" r="${R}" fill="none" stroke="${wkFilled(k) ? WK_C[k] : 'rgba(255,255,255,.1)'}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${seg - gap} ${C - seg + gap}" stroke-dashoffset="${-(seg * i) - gap / 2}" transform="rotate(-90 60 60)" style="${wkFilled(k) ? `filter:drop-shadow(0 0 5px ${WK_C[k]})` : ''}"></circle>`).join('');
  return `<div class="wkring" role="img" aria-label="${n} of 4 practices today"><svg viewBox="0 0 120 120" width="124" height="124" aria-hidden="true">${arcs}</svg><div class="wkmid"><b>${n === 4 ? '✓' : `${n} of 4`}</b><span>${n === 4 ? 'ring closed' : dayWord()}</span></div></div>`;
}
const jTime = x => x.created_at ? new Date(x.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
function jRow(k, x) {
  const kind = x._k || k;
  if (kind === 'journal') return padJournal(x);
  const src = x.notes && /MemoPad/.test(x.notes) && kind === 'quotes' ? ' · ☆ from MemoPad' : '';
  return padText(kind, x, `<small>${jTime(x)}${src}${x._k && x._k !== k ? ' · ' + WK_N[x._k] : ''}</small>`);
}
function jGroup(p) {
  const list = jEntries(p.k), open = !jFold.has(p.k), adding = jAdd === p.k;
  const ph = { gratitude: 'I’m grateful for…', quotes: 'A line worth keeping…', journal: 'What’s on your mind?', reflections: 'What went well? What would you change?' }[p.k] || `Something for ${p.name}…`;
  return `<section class="jgrp${open ? ' open' : ''}" style="--jc:${p.c}">
    <button type="button" class="jgh" data-jfold="${esc(p.k)}" aria-expanded="${open}"><i class="jdot"></i><b>${esc(p.name)}</b><span class="jn">${list.length}</span><span class="jcv" aria-hidden="true">${open ? '▾' : '▸'}</span></button>
    ${open ? `<div class="jgb">${list.map(x => jRow(p.k, x)).join('')}
      ${adding ? `<form class="padadd jaddf" data-k="${WK.includes(p.k) ? p.k : 'journal'}"${WK.includes(p.k) ? '' : ` data-tag="${esc(prTag(p.name))}"`}><input type="text" maxlength="500" placeholder="${esc(ph)}" enterkeyhint="done" autocomplete="off">${SpeechRec ? `<button type="button" class="pmic" aria-label="Talk instead of typing">${PAD_MIC}</button>` : ''}<button type="submit">Add</button></form>`
        : `<button type="button" class="jadd" data-jadd="${esc(p.k)}">＋ Add${list.length ? ' another' : ''}</button>`}</div>` : ''}
  </section>`;
}
function writePart() {
  const P = padData, mine = prMine(), all = WK.map(k => ({ k, name: WK_N[k], c: WK_C[k] })).concat(mine.map(m => ({ k: m.name, name: m.name, c: m.color || PR_COLS[0] })));
  const chips = all.map(p => `<button type="button" class="jchip${jOn.has(p.k) ? ' on' : ''}" data-jon="${esc(p.k)}" aria-pressed="${jOn.has(p.k)}" style="--jc:${p.c}">${wkFilled(p.k) ? '✓ ' : ''}${esc(p.name)}</button>`).join('') + `<button type="button" class="jchip jnew" data-jnew="1">＋ Practice</button>`;
  const shown = jView === 'all' ? all : all.filter(p => jOn.has(p.k)), nOn = shown.reduce((a, p) => a + jEntries(p.k).length, 0), nAll = WK.reduce((a, k) => a + jEntries(k).length, 0);
  // fill all four in a day: one win goes on the Done list
  if (P.day === dayOf() && WK.every(wkFilled) && localStorage.getItem('mp.wkring') !== P.day) { localStorage.setItem('mp.wkring', P.day); setTimeout(() => padSaveText('done', 'Closed my Journal ring: gratitude, a quote, journal and a reflection', true).then(() => { toast('Ring closed. That’s on your Done list ✓', false, 2600); padRender(); }).catch(() => {}), 50); }
  return `<div class="jtop">${wkRing()}<div class="jchips">${chips}</div></div>
    <div class="jview" role="tablist"><button type="button" role="tab" data-jview="on" aria-selected="${jView === 'on'}" class="${jView === 'on' ? 'on' : ''}">Only toggled on${jView === 'on' ? ' · ' + nOn : ''}</button><button type="button" role="tab" data-jview="all" aria-selected="${jView === 'all'}" class="${jView === 'all' ? 'on' : ''}">All · ${nAll}</button></div>
    ${jNewSheet()}
    <div class="jgroups">${shown.map(jGroup).join('') || '<div class="pempty">Toggle a practice on above, or tap All.</div>'}</div>
    <div class="jpt">${ringPart('write', padGreet('write'))}</div>`;
}
let jNew = null;
function jNewSheet() {
  if (!jNew) return '';
  const have = new Set(prMine().map(m => m.name.toLowerCase()).concat(WK.map(k => WK_N[k].toLowerCase())));
  const sug = ['Faith', 'Family', 'Business', 'Health', 'Fitness', 'Wins', 'Ideas'].filter(x => !have.has(x.toLowerCase()));
  return `<form class="jsheet" data-jsheet="1"><b>Add a practice</b><input type="text" name="n" maxlength="24" placeholder="Name it, e.g. Faith" value="${esc(jNew.name || '')}" autocomplete="off" aria-label="Practice name">
    <div class="jsw" role="radiogroup" aria-label="Colour">${PR_COLS.map(c => `<button type="button" class="${c === jNew.color ? 'on' : ''}" data-jcol="${c}" style="background:${c}" aria-label="Colour ${c}" aria-pressed="${c === jNew.color}"></button>`).join('')}</div>
    ${sug.length ? `<div class="jsugs">${sug.map(x => `<button type="button" data-jsug="${x}">${x}</button>`).join('')}</div>` : ''}
    <p class="mu">PT will file anything that fits into this practice too, tagged ${esc(prTag(jNew.name || 'name'))}.</p>
    <div class="jview"><button type="button" data-jevery="0" class="${jNew.every ? '' : 'on'}">Today only</button><button type="button" data-jevery="1" class="${jNew.every ? 'on' : ''}">Every day</button></div>
    <div class="jsbtns"><button type="button" data-jcancel="1">Cancel</button><button type="submit" class="go">Add practice</button></div></form>`;
}
function padPart(k) {
  if (PAD_DAYS.has(k) && !(k === 'today' && padPick)) return dayBar() + padPart0(k);
  return padPart0(k);
}
function padPart0(k) {
  if (k === 'pt') return ptPart();
  if (k === 'today' && padPick) return `<div class="lcards">${pickPart()}</div>`;
  if (k === 'today') return ringPart(k, padGreet(k)) + todayPart();
  if (k === 'done') return ringPart(k, padGreet(k)) + donePart();
  if (k === 'pillars') return pillarsPart();
  if (k === 'write') return writePart();
  if (k === 'notes') return ringPart(k, padGreet(k)) + `<div class="lcards">${notesPart()}</div>`;
  if (k === 'sprints') return sprintsPart(ringPart(k, padGreet(k), true));
  return ringPart(k, padGreet(k)) + `<div class="lcards">${padPart1(k)}</div>`;
}
// Today (Kheron's pick): Triggers beside today's Mind Sweep as two living cards, Six Pillars underneath
// Bars with a ghost (Kheron's pick): a white tick shows where each pillar was at today's first check-in, with an arrow for the change
const pillarSliders = (full) => { const g = padData.checkins?.[0]?.ratings || null; return PILLARS.map(p => { const v = padData.pillars[p], o = g?.[p];
  const tick = o != null ? `<b class="pghost" style="left:calc(${(o - 1) / 9} * (100% - 22px) + 10px)"></b>` : '';
  const chg = o != null && v != null ? (v > o ? `<i class="pchg up">↑${v - o}</i>` : v < o ? `<i class="pchg dn">↓${o - v}</i>` : '<i class="pchg eq">=</i>') : '';
  const row = `<label class="ppil${v == null ? ' unset' : ''}${full ? ' pfull' : ''}"><span>${p[0].toUpperCase() + p.slice(1)}</span><span class="prng"><input type="range" min="1" max="10" step="1" value="${v ?? 5}" data-p="${p}" aria-label="${p} rating">${tick}</span><em>${v ?? '–'}${chg}</em>${full ? `<button type="button" class="pilmic${pilPt.open === p ? ' on' : ''}" data-pm="${p}" aria-label="Talk to PT about ${p}">${SpeechRec ? PAD_MIC : '✦'}</button>` : ''}</label>`;
  const why = pilWhy?.p === p ? pilWhyBox(p) : '';
  if (!full) return row + why;
  const ns = pilNotes(p);
  return `<div class="pilrow">${row}${why}${ns.length ? `<ul class="pilnotes">${ns.map((n, i) => `<li class="rr" data-rk="pil:${p}" data-id="${i}">${rrIn('pil:' + p, i, n)}<button type="button" class="pilx" data-px="${p}" data-i="${i}" aria-label="Remove">×</button></li>`).join('')}</ul>` : ''}${pilPt.open === p ? `<form class="padadd pilpt pilone" data-k="pilpt" data-p="${p}"><input type="text" maxlength="1000" placeholder="${pilPt.busy === p ? 'Sorting…' : `Say or type anything for ${p}`}" enterkeyhint="done" autocomplete="off"${pilPt.busy ? ' disabled' : ''}>${SpeechRec ? `<button type="button" class="pmic" aria-label="Talk">${PAD_MIC}</button>` : ''}<button type="submit" aria-label="Sort with PT">✦</button></form>` : ''}</div>`; }).join('')
  + (g ? `<div class="ckhint">White tick = your first check-in today (${ckTime(padData.checkins[0].at)})</div>` : ''); };
// Six Pillars check-ins (Kheron): every save keeps a timed snapshot, so the day builds a timeline of how you feel
const ckTime = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const ckAvg = r => { const v = PILLARS.map(p => r[p]).filter(x => x != null); return v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : '–'; };
function checkinPart() {
  const C = padData.checkins; if (C == null) return '';
  const rated = PILLARS.some(p => padData.pillars[p] != null);
  const past = padData.day !== dayOf();
  return `<button type="button" class="cksave" data-ck="save"${rated ? '' : ' disabled'}>${past ? `Save to ${padDay(padData.day)}` : `Save how I feel now · ${ckTime(Date.now())}`}</button>`
    + (past ? `<div class="ckhint ckpast">You're looking at ${padDay(padData.day)}, not today. <button type="button" class="pdtoday" data-ck="today">Back to today</button></div>` : '')
    + (C.length ? ckGrid(C.slice(-6)) : `<div class="ckhint">Save a check-in whenever your mood shifts. Each one keeps its time.</div>`);
}
// Your day at a glance: one column per check-in, one row per pillar, brighter green = higher
function ckGrid(C) {
  const cell = v => v == null ? '<td class="ckn">·</td>' : `<td style="background:rgba(37,221,95,${(0.06 + (v - 1) / 9 * 0.5).toFixed(2)})">${v}</td>`;
  return `<div class="ckgrid"><div class="ph">Your day</div><table><thead><tr><th></th>${C.map(c => `<th>${ckTime(c.at)}</th>`).join('')}</tr></thead><tbody>`
    + PILLARS.map(p => `<tr><th>${p[0].toUpperCase() + p.slice(1, 4)}</th>${C.map(c => cell(c.ratings?.[p])).join('')}</tr>`).join('')
    + `<tr class="ckavg"><th>Avg</th>${C.map(c => `<td>${ckAvg(c.ratings)}</td>`).join('')}</tr></tbody></table></div>`;
}
const pillarRows = () => pillarSliders() + checkinPart();
async function checkinSave(b) {
  const ratings = {}; PILLARS.forEach(p => { if (padData.pillars[p] != null) ratings[p] = padData.pillars[p]; });
  b.disabled = true;
  const last = padData.checkins[padData.checkins.length - 1];
  if (last && Date.now() - new Date(last.at).getTime() < 120000) { // a second tap within 2 minutes updates that check-in instead of adding a twin
    const u = await supabase.from('memopad_pillar_checkins').update({ ratings }).eq('id', last.id).eq('user_id', user.id).select('id,at,ratings').single();
    if (u.error) { b.disabled = false; toast('Could not save the check-in: ' + u.error.message, true); return; }
    padData.checkins[padData.checkins.length - 1] = u.data; padRender(); toast(`Check-in updated · ${ckTime(u.data.at)} · ${ckAvg(ratings)}`, false, 1800); return;
  }
  const r = await supabase.from('memopad_pillar_checkins').insert({ user_id: user.id, on_date: padData.day, ratings }).select('id,at,ratings').single();
  if (r.error) { b.disabled = false; toast('Could not save the check-in: ' + r.error.message, true); return; }
  padData.checkins.push(r.data); padRender();
  undoToast(`Check-in saved · ${ckTime(r.data.at)} · ${ckAvg(ratings)}`, async () => { await supabase.from('memopad_pillar_checkins').delete().eq('id', r.data.id).eq('user_id', user.id); padData.checkins = padData.checkins.filter(c => c.id !== r.data.id); padRender(); });
}
$('padList').addEventListener('click', e => { if (!e.target.closest('[data-ck="today"]')) return; e.stopPropagation(); padGoDay(null); }, true);
$('padList').addEventListener('click', e => { const b = e.target.closest('[data-ck="save"]'); if (!b || !padData?.checkins || !user) return; e.stopPropagation(); checkinSave(b); }, true);
function carryPart() {
  const P = padData; if (P.day !== dayOf()) return '';
  const y = dayShift(P.day, -1), planned = new Set(P.trig.map(t => t.id));
  const trig = (P.carry?.trig || []).filter(t => !planned.has(t.id)), sweep = P.sweep.filter(x => x.status === 'todo' && (x.on_date || '').slice(0, 10) === y);
  if (!P.carry || (!trig.length && !sweep.length)) return '';
  const names = [...trig.map(t => t.name), ...sweep.map(x => x.title)];
  return `<div class="lcard pcarry"><b>From yesterday · ${names.length} not done</b><div class="pcarryl">${names.slice(0, 4).map(esc).join(' · ')}${names.length > 4 ? ' …' : ''}</div><div class="row pcarryb"><button type="button" data-carry="move">Move to today</button><button type="button" data-carry="look" class="ghost">Finish yesterday</button><button type="button" data-carry="no" class="ghost">Not now</button></div></div>`;
}
$('padList').addEventListener('click', async e => {
  const b = e.target.closest('[data-carry]'); if (!b || !padData || !user) return; e.stopPropagation();
  const a = b.dataset.carry, y = dayShift(padData.day, -1), u = user.id;
  if (a === 'look') { padGoDay(y); return; }
  localStorage.setItem('mp.carry.' + y, '1');
  if (a === 'no') { padData.carry = null; padRender(); return; }
  b.disabled = true;
  try {
    const planned = new Set(padData.trig.map(t => t.id)), trig = (padData.carry?.trig || []).filter(t => !planned.has(t.id));
    if (trig.length) { const base = padData.trig.length; const r = await supabase.from('date_assignments').insert(trig.map((t, i) => ({ user_id: u, on_date: padData.day, kind: 'trigger', trigger_id: t.id, position: base + i }))); if (r.error) throw r.error; }
    const ids = padData.sweep.filter(x => x.status === 'todo' && (x.on_date || '').slice(0, 10) === y).map(x => x.id);
    if (ids.length) { const r = await supabase.from('mind_sweep_items').update({ on_date: padData.day, updated_at: new Date().toISOString() }).in('id', ids).eq('user_id', u); if (r.error) throw r.error; }
    toast(`Moved ${trig.length + ids.length} to today ✓`, false, 2200); padAt = 0; padLoad();
  } catch (err) { b.disabled = false; toast('Could not move them: ' + (err.message || err), true); }
});
// one small line on Today (Kheron, 21 Dec, replaces the My day tab): entries so far, plus listening and focus time when there is some
function todaySum() {
  const th = dayThread(), S = daySums(th);
  const bits = [`${th.length} ${th.length === 1 ? 'entry' : 'entries'}`];
  if (S.listen) bits.push(`${S.listen}m listening`);
  if (S.focus) bits.push(`${S.focus}m focus`);
  return `<div class="tdsum">${bits.join(' · ')}</div>`;
}
function todayPart() {
  const P = padData, td = P.trig.filter(t => t.done).length;
  // only Mind Sweep items scheduled for today (Kheron): not older ones carried over, not later ones
  const isToday = x => (x.on_date || '').slice(0, 10) === P.day;
  const open = P.sweep.filter(x => x.status === 'todo' && isToday(x)), got = P.sweep.filter(x => x.status !== 'todo' && isToday(x));
  if (!spr && user) sprLoad(); const spd = spr?.list ? spDue(P.day) : [];
  const rated = PILLARS.filter(p => P.pillars[p] != null).length;
  return `<div class="tdhead"><b>${dayTitle()}</b><span>${P.trig.length ? `${td} of ${P.trig.length} triggers` : 'No triggers yet'}</span></div>`
    + todaySum()
    + (P.trig.length ? `<div class="ptbar tdbar"><i style="width:${Math.round(td / P.trig.length * 100)}%"></i></div>` : '')
    + `<div class="tdgrid${padBig.today ? ' hasbig' : ''}"><div class="lcard tdc${padBig.today === 'trig' ? ' big' : padBig.today ? ' shut' : ''}"><div class="phrow">${bigH('today:trig', 'Triggers', padBig.today === 'trig')}<button type="button" class="pkopen" data-pk="open" aria-label="Choose triggers from my list">＋</button></div>`
    + (P.trig.length ? P.trig.map(t => padRow('trig', t.id, t.name, t.done, t.times > 1 ? `<span class="pct">×${t.times}</span>` : '')).join('') : '<div class="pempty">Nothing planned. Add one below, or tap ＋ for your list.</div>')
    + `</div><div class="lcard tdc${padBig.today === 'sweep' ? ' big' : padBig.today ? ' shut' : ''}"><div class="phrow">${bigH('today:sweep', `Mind Sweep · ${open.length + spd.filter(([, y]) => !y.done).length}`, padBig.today === 'sweep')}<button type="button" class="pkopen" data-qadd="sweep" aria-label="Add to Mind Sweep">＋</button></div>`
    + (open.map(x => sweepRow(x, false)).join('') + spd.map(([x, y, i]) => spListRow(x, y, i, true)).join('') + got.map(x => sweepRow(x, true)).join('') || '<div class="pempty">Nothing scheduled for today.</div>')
    + `</div></div><div class="lcard tdadd"><div class="tdsw">${[['trig', 'Trigger'], ['sweep', 'Mind Sweep']].map(([k, n]) => `<button type="button" data-addk="${k}" class="${padAddK === k ? 'on' : ''}">${n}</button>`).join('')}${padAddK === 'trig' ? '<button type="button" class="tdql" data-pk="open">My list ›</button>' : ''}</div>${padAddK === 'trig' ? padAdd('trig', 'Add a trigger…').replace('<input ', '<input list="trigLib" ') : padAdd('sweep', 'Add to Mind Sweep…')}<datalist id="trigLib">${(P.lib || []).map(t => `<option value="${esc(t.name)}">`).join('')}</datalist></div>`
    + `<div class="lcard tdpil">${padH(`Six Pillars · ${rated ? `${rated} of 6 rated` : 'slide to rate 1 to 10'}`)}${pillarRows()}</div>`;
}
// Done: a glowing ring that counts today's wins. Kheron: show 5 wins (Show more for the rest), a chat box ready for PT,
// then "Your day as a thread": everything done that day in the order it happened, with "See the whole day".
let doneSeen = -1, doneAll = false, threadAll = false;
const DONE_SHOW = 5, THREAD_SHOW = 5;
// the day as a thread (Done list, PT, Today's entry count): every entry made that day, in the order it happened. Ticks that also wrote a Done entry show once.
const PL_SHORT = { mentally: 'Mentally', emotionally: 'Emotionally', professionally: 'Professionally', physically: 'Physically', socially: 'Socially', romantically: 'Romantically' };
const pilSum = r => { const v = PILLARS.filter(p => r && r[p] != null); if (!v.length) return ''; const avg = v.reduce((a, p) => a + r[p], 0) / v.length, lo = v.reduce((a, p) => (r[p] < r[a] ? p : a), v[0]);
  return `${v.length} of 6 rated · average ${avg.toFixed(1)}${v.length > 1 ? ` · lowest ${PL_SHORT[lo]} ${r[lo]}` : ''}`; };
const onDay = (iso, day) => !!iso && dayOf(new Date(iso)) === day;
function dayThread() {
  const P = padData, day = P.day, out = [];
  const add = (at, kind, text, go, sub) => { if (at && text) out.push({ at, kind, text, go, sub }); };
  const AUTO = /^(Trigger · MemoPad|Ticked off in MemoPad)/;
  P.trig.filter(t => t.done).forEach(t => add(t.at, 'Trigger', t.name + (t.times > 1 ? ` ×${t.times}` : ''), 'trigger'));
  P.done.filter(x => !AUTO.test(x.notes || '')).forEach(x => add(x.created_at, 'Win', x.title, 'done'));
  P.gratitude.forEach(x => add(x.created_at, 'Gratitude', x.title, 'gratitude'));
  P.reflections.forEach(x => add(x.created_at, 'Reflect', x.title, 'reflections'));
  P.journal.filter(x => x.on_date === day).forEach(x => add(x.created_at, 'Journal', x.title, 'journal'));
  (P.quotes || []).filter(x => onDay(x.created_at, day)).forEach(x => add(x.created_at, 'Quote', x.title, 'quotes'));
  (P.swNew || []).forEach(x => add(x.created_at, 'To-do', 'Added: ' + x.title, 'sweep'));
  P.sweep.filter(x => x.status === 'achieved' && onDay(x.updated_at, day)).forEach(x => add(x.updated_at, 'To-do', 'Ticked off: ' + x.title, 'sweep'));
  (P.notes || []).forEach(x => { if (onDay(x.created_at, day)) add(x.created_at, 'Note', x.title || 'New note', 'notes');
    if (onDay(x.updated_at, day) && Math.abs(new Date(x.updated_at) - new Date(x.created_at)) > 6e4) add(x.updated_at, 'Note', 'Edited: ' + (x.title || 'a note'), 'notes'); });
  (P.checkins || []).forEach(x => add(x.at, 'Pillars', 'Check-in: ' + (pilSum(x.ratings) || 'Six Pillars'), 'pillar'));
  if (!(P.checkins || []).length && P.pAt) add(P.pAt, 'Pillars', 'Rated: ' + (pilSum(P.pillars) || 'Six Pillars'), 'pillar');
  (P.ptlog || []).forEach(x => { const n = Array.isArray(x.items) ? x.items.length : 0;
    add(x.created_at, 'PT', x.said.length > 160 ? x.said.slice(0, 157) + '…' : x.said, 'pt', n ? `PT filed ${n} thing${n === 1 ? '' : 's'}` : ''); });
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
// what the day adds up to: entries per area, listening time, and focus time from finished Pomodoro triggers
function daySums(th) {
  const by = {}; th.forEach(x => { by[x.kind] = (by[x.kind] || 0) + 1; });
  const listen = Math.round(dayTotal(padData.day) / 60);
  const focus = padData.trig.filter(t => t.done && isPomo(t.name) && !/break/i.test(t.name)).reduce((a, t) => a + pomoMins(t.name) * (t.times || 1), 0);
  const first = th[0]?.at, last = th[th.length - 1]?.at;
  return { by, listen, focus, first, last };
}
const hhmm = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
const TH_CLS = { Trigger: 'g', Win: 'm', Gratitude: 'g', Reflect: 'a', Journal: 'a', 'To-do': 'a', Pillars: 'g', Quote: 'm', Note: 'b', PT: 'b' };
function donePart() {
  const n = padData.done.length, bump = doneSeen >= 0 && n > doneSeen; doneSeen = n;
  const wins = doneAll ? padData.done : padData.done.slice(0, DONE_SHOW), more = n - DONE_SHOW;
  const th = dayThread(), shown = threadAll ? th : th.slice(-THREAD_SHOW);
  const view = dnView(), thread = `<div class="lcard dnthread">${padH(`Your day as a thread · ${th.length}`)}`
    + (th.length ? (!threadAll && th.length > THREAD_SHOW ? `<div class="dnthint">${th.length - THREAD_SHOW} earlier</div>` : '')
      + `<div class="dnth">${shown.map(x => `<div class="dnti"><time>${hhmm(x.at)}</time><i></i><div><span class="ptchip ${TH_CLS[x.kind] || 'g'}">${x.kind}</span><p>${esc(x.text)}</p></div></div>`).join('')}</div>`
      + (th.length > THREAD_SHOW ? `<button type="button" class="dnmore" data-dn="day">${threadAll ? 'Show less' : 'See the whole day'}</button>` : '')
      : '<div class="pempty">Tick a trigger or add a win and your day starts here.</div>')
    + '</div>';
  // Wins ring and the 24-hour clock share one spot: tap it to flip between them (Kheron, 21 Dec: no switch buttons)
  const dots = `<div class="dnflip" role="group" aria-label="Done list view">${[['wins', 'Wins'], ['clock', 'Clock']].map(([k, l]) => `<button type="button" data-dnview="${k}" aria-label="${l}" aria-pressed="${view === k}" class="${view === k ? 'on' : ''}"></button>`).join('')}</div>`;
  const top = view === 'clock' ? padClock(th)
    : `<button type="button" class="dnring${bump ? ' bump' : ''}" data-dnflip aria-label="${n} ${n === 1 ? 'win' : 'wins'} ${dayWord()}. Tap for the clock"><b>${n}</b><span>${n === 1 ? 'win' : 'wins'} ${dayWord()}</span></button>`;
  return `<div class="lcards dnglow">${top}${dots}`
    + (wins.map(x => padText('done', x)).join('') || '<div class="pempty">Your first win today will show here.</div>')
    + (more > 0 ? `<button type="button" class="dnmore" data-dn="more">${doneAll ? 'Show fewer' : `Show ${more} more`}</button>` : '')
    + padAdd('done', 'Add a win…') + '</div>'
    + `<form class="dnchat"><input type="text" maxlength="3000" placeholder="Chat with PT about your day…" enterkeyhint="send" autocomplete="off" aria-label="Chat with PT"><button type="submit" aria-label="Send to PT">↑</button></form>`
    + thread;
}
$('padList').addEventListener('click', e => { const b = e.target.closest('[data-dn]'); if (!b) return; e.stopPropagation();
  if (b.dataset.dn === 'more') doneAll = !doneAll; else threadAll = !threadAll; padRender(); });
// 24-hour progress clock on the Done tab (Kheron, 19 Dec): the six Pad parts and when each was finished
function padClock(th) {
  const P = padData, day = P.day, ats = a => a.filter(Boolean);
  const pil = (P.checkins || []).map(x => x.at); if (!pil.length && Object.keys(P.pillars || {}).length) pil.push('-');
  const parts = [
    { label: 'Triggers', go: 'today', at: ats(P.trig.filter(t => t.done).map(t => t.at || '-')) },
    { label: 'Six Pillars', go: 'pillars', at: pil },
    { label: 'Gratitude', go: 'gratitude', at: ats(P.gratitude.map(x => x.created_at)) },
    { label: 'Mind Sweep', go: 'sweep', at: ats(P.sweep.filter(x => x.status === 'achieved' && (x.updated_at || '').slice(0, 10) === day).map(x => x.updated_at)) },
    { label: 'Done list', go: 'done', at: ats(P.done.map(x => x.created_at || '-')) },
    { label: 'Reflection', go: 'reflections', at: ats(P.reflections.map(x => x.created_at || '-')) },
  ];
  return dayClock({ events: th.map(x => x.at), parts, isToday: day === dayOf(), look: clockLook() });
}
// Done list: Wins view (pink glow ring + wins, the normal view) or Clock view (24-hour progress clock). Kheron, 19 Dec.
const dnView = () => localStorage.getItem('mp.dnview') === 'clock' ? 'clock' : 'wins';
const dnFlip = v => { localStorage.setItem('mp.dnview', v || (dnView() === 'clock' ? 'wins' : 'clock')); padRender(); };
$('padList').addEventListener('click', e => { const b = e.target.closest('[data-dnview],[data-dnflip]'); if (!b || e.target.closest('[data-dcgo]')) return; e.stopPropagation(); dnFlip(b.dataset.dnview); });
$('padList').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.dcdial[data-dnflip]')) { e.preventDefault(); dnFlip(); } });
// keep the clock telling the time while it is on screen
setInterval(() => { const el = document.querySelector('#padList .dclock'); if (!el || !padData || document.hidden) return; const th = dayThread(); const t = document.createElement('div'); t.innerHTML = padClock(th); if (t.firstElementChild) el.replaceWith(t.firstElementChild); }, 30000);
$('padList').addEventListener('click', e => { const b = e.target.closest('[data-dcgo]'); if (!b) return; e.stopPropagation();
  padEdit = null; padSec = b.dataset.dcgo; localStorage.setItem('mp.padsec', padSec); $('padList').scrollTop = 0; padRender(); });
$('padList').addEventListener('submit', e => { const f = e.target.closest('.dnchat'); if (!f) return; e.preventDefault(); e.stopImmediatePropagation();
  const v = f.querySelector('input').value.trim(); if (v) ptPlan(v); });
// Six Pillars (Kheron: same look as the Done list): a green glowing ring shows today's balance, filling as the average rises
let ckSeen = -1;
const pilAvg = () => { const v = PILLARS.map(p => padData.pillars[p]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const pilRing = (bump) => { const a = pilAvg(), n = PILLARS.filter(p => padData.pillars[p] != null).length;
  return `<div class="pnring${bump ? ' bump' : ''}" style="--pf:${a == null ? 0 : Math.round(a * 10)}%"><b>${a == null ? '–' : a.toFixed(1)}</b><span>${n === 6 ? 'balance today' : n ? `${n} of 6 rated` : 'slide to rate'}</span></div>`; };
// the last seven days of each pillar, as small bars, with the week's average and the change since the first rated day
function pillarTrend() {
  const P = padData, days = Array.from({ length: 7 }, (_, i) => dayShift(P.day, i - 6)), by = {};
  (P.pweek || []).forEach(r => { (by[r.pillar_id] = by[r.pillar_id] || {})[r.on_date] = r.rating; });
  PILLARS.forEach(p => { if (P.pillars[p] != null) (by[p] = by[p] || {})[P.day] = P.pillars[p]; });
  if (!PILLARS.some(p => by[p] && Object.keys(by[p]).length)) return '';
  return `<div class="lcard ptrend">${padH('This week')}${PILLARS.map(p => { const v = days.map(d => by[p]?.[d] ?? null), got = v.filter(x => x != null), avg = got.length ? got.reduce((a, b) => a + b, 0) / got.length : null, ch = got.length > 1 ? got[got.length - 1] - got[0] : 0;
    return `<div class="ptr"><span class="ptrn">${p[0].toUpperCase() + p.slice(1)}</span><span class="ptrb">${v.map((x, i) => `<i style="height:${x == null ? 2 : 3 + x * 2.2}px" class="${x == null ? 'no' : ''}${i === 6 ? ' last' : ''}"></i>`).join('')}</span><span class="ptra">${avg == null ? '–' : avg.toFixed(1)}</span><span class="ptrc ${ch > 0 ? 'up' : ch < 0 ? 'down' : ''}">${ch > 0 ? '↑' + ch : ch < 0 ? '↓' + -ch : ''}</span></div>`; }).join('')}</div>`;
}
function pillarsPart() {
  const c = padData.checkins?.length ?? 0, bump = ckSeen >= 0 && c > ckSeen; ckSeen = c;
  return `<div class="lcards pnglow">${pilPtBox()}${pilRing(bump)}${pillarSliders(true)}${checkinPart()}${pillarTrend()}</div>`;
}
// PT across the pillars (Kheron): one box to list anything for any pillar, plus a mic on every pillar. PT sorts each thing into
// the right pillar and it's saved as that pillar's notes for the day (pillar_entries.notes, the same notes the website shows).
let pilPt = { busy: '', reply: '', open: '' };
const pLbl = p => p[0].toUpperCase() + p.slice(1);
const pilNotes = p => String(padData.pnotes?.[p] || '').split('\n').map(x => x.trim()).filter(Boolean);
const pilPtBox = () => `<div class="pilpt-card"><div class="pilpt-h"><span class="ptav">PT</span><span>${pilPt.busy === 'all' ? 'Sorting it into your pillars…' : pilPt.reply ? esc(pilPt.reply) : 'List anything for any of your six pillars. Talk or type, and I’ll put each thing where it belongs.'}</span></div>
  <form class="padadd pjbox pilpt" data-k="pilpt"><textarea rows="2" maxlength="3000" placeholder="e.g. gym at 7, call Mum, finish the client proposal, feeling calmer today, physically a 6" aria-label="List things for your pillars"${pilPt.busy ? ' disabled' : ''}></textarea><div class="pjbar">${SpeechRec ? `<button type="button" class="pmic" aria-label="Talk to PT">${PAD_MIC}</button>` : ''}<button type="submit"${pilPt.busy ? ' disabled' : ''}>✦ Sort into pillars</button></div></form></div>`;

// Mind Sweep: drag tasks into the Eisenhower matrix (or tap the grip to pick a box)
const EIS = [['do', 'Do first', 'Urgent and important'], ['schedule', 'Schedule', 'Important, not urgent'], ['delegate', 'Delegate', 'Urgent, not important'], ['drop', 'Drop', 'Neither']];
const PAD_GRIP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
let eisPick = ''; // the item showing its "move to" choices
const gripBtn = id => `<button type="button" class="egrip" data-eg="${id}" aria-label="Drag into a box, or tap to choose">${PAD_GRIP}</button>`;
const eisChoices = x => eisPick === x.id ? `<div class="echoose">${EIS.map(([q, l]) => `<button type="button" data-eq="${q}" data-id="${x.id}" class="eq-${q}${x.priority === q ? ' on' : ''}">${l}</button>`).join('')}${x.priority ? `<button type="button" data-eq="" data-id="${x.id}">Unsort</button>` : ''}</div>` : '';
const eisItem = x => `<div class="eit" data-id="${x.id}">${padRow('sweep', x.id, x.title, false).replace('<!--cal-->', sweepCal(x).replace('class="pdate', 'class="pdate pdmini'))}${gripBtn(x.id)}</div>${eisChoices(x)}`;
function sweepPart() {
  const P = padData, todo = P.sweep.filter(x => x.status === 'todo'), open = todo.filter(x => !isLater(x)), later = todo.filter(isLater).sort((a, b) => a.on_date < b.on_date ? -1 : 1), got = P.sweep.filter(x => x.status !== 'todo');
  const loose = open.filter(x => !x.priority);
  const box = ([q, l, sub]) => { const items = open.filter(x => x.priority === q), big = padBig.eis === q, shut = padBig.eis && !big;
    return `<div class="ebox eq-${q}${big ? ' big' : ''}${shut ? ' shut' : ''}" data-q="${q}"><button type="button" class="eh" data-big="eis:${q}" aria-expanded="${big}"><b>${l}${shut ? ` <i class="ebn">${items.length}</i>` : ''}</b>${shut ? '' : `<small>${sub}</small>`}<span class="bigi" aria-hidden="true">${big ? '⤡' : '⤢'}</span></button>${shut ? '' : items.map(eisItem).join('') || '<div class="edrop">Drop here</div>'}</div>`; };
  return padAdd('sweep', 'Add to Mind Sweep…')
    + spSweepPart()
    + (open.length >= 2 ? `<button type="button" class="swspr" data-spgo="1">✦ Turn these into micro sprints</button>` : '')
    + `<div class="phrow">${padH(`Eisenhower · ${open.length - loose.length} sorted`)}</div><div class="emx${padBig.eis ? ' hasbig' : ''}">${EIS.map(box).join('')}</div>`
    + `<div class="eloose" data-q="">${padH(`To sort · ${loose.length}`)}${loose.map(x => `<div class="erow">${sweepRow(x, false)}${gripBtn(x.id)}</div>${eisChoices(x)}`).join('') || '<div class="pempty">Everything is sorted. Lovely.</div>'}</div>`
    + (later.length ? padH(`Later · ${later.length}`) + later.map(x => sweepRow(x, false)).join('') : '')
    + (got.length ? padH('Done today') + got.map(x => sweepRow(x, true)).join('') : '');
}
async function eisSet(id, q) {
  const x = padData?.sweep.find(y => y.id === id); if (!x || (x.priority || '') === q) { eisPick = ''; padRender(); return; }
  const was = x.priority; x.priority = q || null; eisPick = ''; padRender(); navigator.vibrate?.(8);
  const r = await supabase.from('mind_sweep_items').update({ priority: q || null, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.id);
  if (r.error) { x.priority = was; padRender(); toast('Could not move it: ' + r.error.message, true); return; }
  if (q) toast(`Moved to ${EIS.find(e => e[0] === q)[1]} ✓`, false, 1500);
}
function padPart1(k) {
  const P = padData;
  if (k === 'sweep') return sweepPart();
  if (k === 'done') return padAdd('done', 'Add a win to your Done list…') + padH(`Done ${dayWord()} · ${P.done.length}`) + (P.done.map(x => padText('done', x)).join('') || '<div class="pempty">Nothing yet today. Your first win will show here.</div>');
  if (k === 'gratitude') return padAdd('gratitude', 'I’m grateful for…') + padH(`Gratitude ${dayWord()} · ${P.gratitude.length}`) + (P.gratitude.map(x => padText('gratitude', x)).join('') || '<div class="pempty">What are you grateful for today? Type it, or tap the mic and say it.</div>');
  if (k === 'journal') { const today = P.journal.filter(x => x.on_date === P.day), before = P.journal.filter(x => x.on_date !== P.day);
    return padJournalBox() + padH(`Journal ${dayWord()} · ${today.length}`) + (today.map(padJournal).join('') || '<div class="pempty">Write freely, or tap the mic and talk it out. It saves to Let’s Journal on your Progress Pad.</div>')
      + (before.length ? padH('Earlier') + before.map(padJournal).join('') : ''); }
  if (k === 'reflections') return padAdd('reflections', 'What went well? What would you change?') + padH(`Reflections ${dayWord()} · ${P.reflections.length}`) + (P.reflections.map(x => padText('reflections', x)).join('') || '<div class="pempty">How did today go? Type a line, or tap the mic and talk it out.</div>');
  if (k === 'quotes') return padAdd('quotes', 'Add a quote…') + padH('Quotes') + (P.quotes.map(x => padText('quotes', x, x.notes ? `<small>${esc(x.notes.split('\n')[0])}</small>` : '')).join('') || '<div class="pempty">Press ☆ FAVOURITE and the line lands here.</div>');
  if (k === 'pillars') return padH(`Life Pillars ${dayWord()} · slide to rate 1 to 10`) + pillarRows();
  return '';
}
// ---------- Notes: plain notes to keep and scroll back through (MemoPad's own table, not the journal) ----------
const PAD_PIN = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/></svg>';
const NOTE_BASE = 'id,title,body,pinned,created_at,updated_at';
let NOTE_COLS = NOTE_BASE + ',folder,tags', noteMeta = true; // folders + tags need supabase/09 (falls back without them)
async function notesLoad(u) {
  const q = cols => supabase.from('memopad_notes').select(cols).eq('user_id', u).order('pinned', { ascending: false }).order('updated_at', { ascending: false }).limit(500);
  let r = await q(NOTE_COLS);
  if (r.error && /folder|tags|column/i.test(r.error.message || '')) { noteMeta = false; NOTE_COLS = NOTE_BASE; r = await q(NOTE_COLS); }
  else if (!r.error) { noteMeta = true; }
  return r;
}
const noteWhen = x => { const d = x.updated_at || x.created_at || ''; if (!d) return '';
  const day = d.slice(0, 10); return day === padData.day ? new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : padDay(day); };
// tags: the ones PT (or you) gave the note, plus any #tags typed in the note itself
const tagClean = t => String(t || '').toLowerCase().replace(/^#/, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
const noteTxt = new Map(); // note id + version -> its plain text (worked out once)
const noteTextC = x => { const k = x.id + '|' + x.updated_at + '|' + (x.body || '').length; let t = noteTxt.get(k); if (t == null) { t = noteFull(x); noteTxt.set(k, t); } return t; };
const noteTagsOf = x => [...new Set([...(x.tags || []), ...[...noteTextC(x).matchAll(/(?:^|\s)#([A-Za-z][\w-]{1,23})/g)].map(m => tagClean(m[1]))])].filter(Boolean);
// folders: whatever the notes are in, plus empty ones you've made on this device
const folderKey = () => 'mp.nfolders.' + (user?.id || '');
const noteFolders = () => [...new Set([...(padData?.notes || []).map(x => x.folder).filter(Boolean), ...JSON.parse(localStorage.getItem(folderKey()) || '[]')])].sort((a, b) => a.localeCompare(b));
const folderAdd = f => { const L = JSON.parse(localStorage.getItem(folderKey()) || '[]'); if (!L.includes(f)) localStorage.setItem(folderKey(), JSON.stringify([...L, f])); };
// Apple Notes style: a search box and a compose button, folders and tags, then Pinned and Notes, each note a row (title, date + first words)
const NOTE_NEW = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
let padNoteF = localStorage.getItem('mp.nfolder') || '', padNoteT = '';
const noteHay = new Map(); // note id + version -> { text, hay } for search
const noteIdx = x => { const k = x.id + '|' + x.updated_at + '|' + (x.tags || []).join(',') + '|' + (x.folder || ''); let h = noteHay.get(k);
  if (!h) { const text = noteTextC(x); h = { text, hay: (x.title + '\n' + text + '\n' + noteTagsOf(x).map(t => '#' + t).join(' ') + '\n' + (x.folder || '')).toLowerCase() }; noteHay.set(k, h); } return h; };
// every word typed must be found somewhere in the note (title, text, tags or folder)
const noteHit = (x, words) => { const h = noteIdx(x).hay; return words.every(w => h.includes(w)); };
// while searching, show the line around the first match with the words lit up
function noteSnip(x, words) {
  const t = noteIdx(x).text.replace(/\s+/g, ' '), lo = t.toLowerCase(), i = Math.max(0, ...[lo.indexOf(words[0])]);
  if (lo.indexOf(words[0]) < 0) return '';
  const st = Math.max(0, i - 24), part = (st ? '…' : '') + t.slice(st, st + 110);
  let out = esc(part); words.forEach(w => { if (w.length > 1) out = out.replace(new RegExp(esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`); });
  return out;
}
function noteRow(x, words) {
  const ph = notePaths(x)[0], snip = words?.length ? noteSnip(x, words) : '', pv = snip || esc(notePreview(x) || (ph ? 'Photo' : 'No additional text'));
  const tg = noteTagsOf(x).slice(0, 3);
  return `<button type="button" class="pnrow${ph ? ' ph' : ''}${x.id === padNewQ ? ' new' : ''}" data-open="${x.id}"><span class="pnt">${esc(x.title || 'New note')}</span><span class="pnsub"><span class="pnd">${noteWhen(x)}</span><span class="pnp">${pv}</span></span>${tg.length || (x.folder && !padNoteF) ? `<span class="pnmeta">${x.folder && !padNoteF ? `<i>${esc(x.folder)}</i>` : ''}${tg.map(t => `#${esc(t)}`).join(' ')}</span>` : ''}${ph ? `<img class="pnimg" data-path="${esc(ph)}" alt="">` : ''}</button>`;
}
function notesList() {
  const N = padData.notes, words = padNoteQ.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = N.filter(x => (!padNoteF || x.folder === padNoteF) && (!padNoteT || noteTagsOf(x).includes(padNoteT)) && (!words.length || noteHit(x, words)));
  const pins = shown.filter(x => x.pinned), rest = shown.filter(x => !x.pinned);
  const group = (h, L) => L.length ? `<div class="pngroup"><div class="pnh">${h}</div><div class="pnlist">${L.map(x => noteRow(x, words)).join('')}</div></div>` : '';
  if (!shown.length) return `<div class="pempty">${N.length ? (words.length || padNoteT ? 'No notes match that.' : 'Nothing in this folder yet. Tap ✎ to write one here.') : 'Jot down anything you want to come back to: a how-to, an idea, a list. Tap ✎ to start a note.'}</div>`;
  return (words.length ? `<div class="pnfound">${shown.length} found</div>` : '') + group('Pinned', pins) + group(pins.length ? 'Notes' : `${esc(padNoteF || 'Notes')} · ${shown.length}`, rest);
}
function notesPart() {
  const N = padData.notes;
  if (N?.some(x => notePaths(x).length)) setTimeout(noteThumbs, 0);
  if (N && !noteEd) setTimeout(() => import('./noteeditor.js').then(m => { noteEd = noteEd || m; }, () => {}), 400); // warm up the editor
  if (N && noteMeta) setTimeout(noteAutoTagAll, 1500);
  if (!N) return padH('Notes') + `<div class="pempty">Notes need a one-time setup in Supabase before they can save. ${/relation|does not exist|schema cache|not find/i.test(padData.notesErr) ? '' : esc(padData.notesErr)}</div>`;
  const fs = noteMeta ? noteFolders() : []; if (padNoteF && !fs.includes(padNoteF)) padNoteF = '';
  const tags = [...new Set(N.flatMap(noteTagsOf))].sort(); if (padNoteT && !tags.includes(padNoteT)) padNoteT = '';
  const count = f => N.filter(x => x.folder === f).length;
  return `<div class="pntop"><input type="search" class="pnq" placeholder="Search notes, #tags, folders" value="${esc(padNoteQ)}" autocomplete="off" aria-label="Search notes"><button type="button" class="pnnew" data-open="new" aria-label="New note">${NOTE_NEW}</button></div>`
    + (noteMeta ? `<div class="pnchips"><button type="button" data-nf=""${!padNoteF ? ' class="on"' : ''}>All · ${N.length}</button>${fs.map(f => `<button type="button" data-nf="${esc(f)}"${padNoteF === f ? ' class="on"' : ''}>${esc(f)} · ${count(f)}</button>`).join('')}<button type="button" data-nf="+" aria-label="New folder">＋ Folder</button></div>` : '')
    + (tags.length ? `<div class="pnchips pntags">${tags.map(t => `<button type="button" data-nt="${esc(t)}"${padNoteT === t ? ' class="on"' : ''}>#${esc(t)}</button>`).join('')}</div>` : '')
    + `<div class="pnres">${notesList()}</div>`;
}
// photo thumbnails on note rows (signed links, fetched together)
async function noteThumbs(root = $('padList')) {
  const ims = [...root.querySelectorAll('img.pnimg[data-path]:not([src])')]; if (!ims.length) return;
  const map = await photoUrls(supabase, ims.map(i => i.dataset.path)); ims.forEach(i => { if (map[i.dataset.path]) i.src = map[i.dataset.path]; else i.remove(); });
}
const notesRefresh = () => { const R = $('padList').querySelector('.pnres'); if (R && vizStyle === 'pad' && padSec === 'notes') { R.innerHTML = notesList(); noteThumbs(); } };
// automatic tags: notes with no tags get one to three from PT (in the background, a batch at a time)
let noteTagBusy = false; const noteTagTried = new Set();
async function noteAutoTag(list) {
  list = list.filter(x => x.id && !noteTagTried.has(x.id) && !(x.tags || []).length && !noteTagsOf(x).length && noteFull(x).length > 12).slice(0, 30);
  if (!list.length || noteTagBusy || !noteMeta) return; noteTagBusy = true; list.forEach(x => noteTagTried.add(x.id));
  try {
    const { data } = await supabase.auth.getSession(); const tok = data?.session?.access_token; if (!tok) return;
    const known = [...new Set((padData?.notes || []).flatMap(noteTagsOf))];
    const r = await fetch('/api/notetags', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ known, notes: list.map(x => (x.title + ' — ' + noteFull(x).slice(0, 500))) }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) return;
    for (const t of j.notes || []) { const x = list[t.i]; if (!x || !t.tags?.length) continue;
      const u = await supabase.from('memopad_notes').update({ tags: t.tags }).eq('id', x.id).eq('user_id', user.id);
      if (!u.error && padData?.notes) padData.notes = padData.notes.map(n => n.id === x.id ? { ...n, tags: t.tags } : n); }
    notesRefresh();
  } catch {} finally { noteTagBusy = false; }
}
const noteAutoTagAll = () => { if (padData?.notes && sessionStorage.getItem('mp.ntagged') !== '1') { sessionStorage.setItem('mp.ntagged', '1'); noteAutoTag(padData.notes); } };
// open a note in the full-screen editor (loaded on first use)
let noteEd = null;
async function noteOpenEd(id, side = false) {
  if (!padData?.notes || !user) return;
  if (side) sideTab('notes');
  const x = id === 'new' ? null : padData.notes.find(n => n.id === id); if (id !== 'new' && !x) return;
  try { noteEd = noteEd || await import('./noteeditor.js'); } catch (err) { toast('Could not open the editor: ' + (err.message || err), true); return; }
  noteEd.openNote(x, { supabase, user, toast, cols: NOTE_COLS, docked: side, dock: { el: () => $('sideDock'), on: v => { if (v) sideTab('notes'); } }, meta: noteMeta, folder: padNoteF, folders: noteFolders, addFolder: folderAdd, tagClean, notes: () => padData?.notes || [], tagsOf: noteTagsOf, textOf: noteTextC, openOther: nid => noteOpenEd(nid, noteEd.noteDocked()),
    onSaved: (row, isNew) => { if (!padData?.notes) return; padData.notes = isNew ? [row, ...padData.notes] : padData.notes.map(n => n.id === row.id ? row : n);
      padData.notes.sort((m, n) => (n.pinned - m.pinned) || (m.updated_at < n.updated_at ? 1 : -1)); if (isNew) padNewQ = row.id; },
    onDeleted: nid => { if (padData?.notes) padData.notes = padData.notes.filter(n => n.id !== nid); },
    onClosed: n => { sideNotesPaint(); if (vizStyle === 'pad' && padSec === 'notes') padRender(); if (n?.id) { noteTagTried.delete(n.id); const fresh = padData?.notes?.find(y => y.id === n.id); if (fresh) noteAutoTag([fresh]); } } });
}
// ---------- side panel: Chapters or Notes (Kheron: read a note beside the to-do list instead of full screen) ----------
let sideQ = '';
function sideTab(t) {
  t = t === 'notes' ? 'notes' : t === 'pad' && !EMBED && innerWidth > 820 ? 'pad' : 'ch'; localStorage.setItem('mp.side', t);
  $('sideTabs').querySelectorAll('[data-st]').forEach(b => { const on = b.dataset.st === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  $('sideCh').hidden = t !== 'ch'; $('sideNotes').hidden = t !== 'notes'; $('sidePad').hidden = t !== 'pad';
  if (t === 'ch') requestAnimationFrame(drawOverview); else if (t === 'notes') sideNotesPaint(); else sidePadOpen();
}
// the side window: a second MemoPad showing just the Pad, so any Pad tab (To-do list, Done list, Journal…) opens beside the main view.
// It loads once and stays alive while you switch side tabs; saves in either window refresh the other.
function sidePadOpen(sec) {
  const P = $('sidePad'); let f = P.querySelector('iframe');
  if (!f) { f = document.createElement('iframe'); f.title = 'Pad window'; f.allow = 'microphone; clipboard-write'; f.src = '/?embed=1&sec=' + encodeURIComponent(sec || localStorage.getItem('mp.sidesec') || 'sweep'); P.appendChild(f); }
  else if (sec) { try { f.contentWindow.postMessage({ padGo: sec }, location.origin); } catch {} }
}
// another window saved something: reload this Pad (later, if you're typing in it)
let padOtherWrite = 0;
const padSync = () => { clearTimeout(padOtherWrite); padOtherWrite = setTimeout(() => {
  if (!user || !padData) return;
  const a = document.activeElement; if (a && $('padList')?.contains(a) && /INPUT|TEXTAREA/.test(a.tagName) || a?.isContentEditable) { a.addEventListener('blur', padSync, { once: true }); return; }
  padAt = 0; padLoad();
}, 500); };
onOtherWindowWrite(padSync);
if (EMBED) addEventListener('message', e => { if (e.origin === location.origin && e.data?.padGo) { padSec = e.data.padGo; localStorage.setItem('mp.padsec', padSec); padEdit = null; padRender(); } });
function sideNotesPaint() {
  const L = $('sideNoteList'); if (!L || $('sideNotes').hidden) return;
  if (!user) { L.innerHTML = '<div class="pempty">Sign in to see your notes.</div>'; return; }
  if (!padData) { L.innerHTML = '<div class="pempty">Loading your notes…</div>'; padLoad(); return; }
  const N = padData.notes;
  if (!N) { L.innerHTML = '<div class="pempty">Notes need a one-time setup in Supabase before they can save.</div>'; return; }
  const words = sideQ.trim().toLowerCase().split(/\s+/).filter(Boolean), shown = N.filter(x => !words.length || noteHit(x, words));
  const pins = shown.filter(x => x.pinned), rest = shown.filter(x => !x.pinned);
  const group = (h, G) => G.length ? `<div class="pngroup">${h ? `<div class="pnh">${h}</div>` : ''}<div class="pnlist">${G.map(x => noteRow(x, words)).join('')}</div></div>` : '';
  L.innerHTML = !shown.length ? `<div class="pempty">${N.length ? 'No notes match that.' : 'No notes yet. Tap ✎ to start one here.'}</div>`
    : `<div class="sidehint">Tap a note to open it here, beside your list.</div>` + group(pins.length ? 'Pinned' : '', pins) + group(pins.length ? 'Notes' : '', rest);
  if (shown.some(x => notePaths(x).length)) setTimeout(() => noteThumbs(L), 0);
  if (!noteEd) setTimeout(() => import('./noteeditor.js').then(m => { noteEd = noteEd || m; }, () => {}), 400);
}
$('sideTabs').addEventListener('click', e => { const b = e.target.closest('[data-st]'); if (b) sideTab(b.dataset.st); });
$('sideNoteQ').addEventListener('input', e => { sideQ = e.target.value; sideNotesPaint(); });
$('sideNotes').addEventListener('click', e => {
  const b = e.target.closest('[data-open],[data-sopen]'); if (!b || b.closest('#sideDock')) return;
  e.preventDefault(); noteOpenEd(b.dataset.open || b.dataset.sopen, true);
});
// ---------- Sprints: micro sprints as lines on the T; PT anticipates the steps you'll need ----------
let spr = null; // { list: [{ id, data }], open, busy: {}, msg, err }
const spDone = t => !!t.done, spReal = d => (d.tasks || []).filter(t => !t.draft), spWork = d => spReal(d).filter(t => !t.cp);
// a milestone (cp) heads the tasks after it, up to the next milestone; it fills when they are all done
function msDone(t, i) { let n = 0; for (let j = i + 1; j < t.length && !t[j].cp; j++) { if (t[j].draft) continue; n++; if (!t[j].done) return false; } return n > 0; }
const spIsDone = (t, i) => t[i].cp ? msDone(t, i) : !!t[i].done;
async function sprLoad() {
  spr = { ...(spr || { open: '', busy: {} }), loading: true };
  const r = await supabase.from('micro_sprints').select('id,data,updated_at').eq('user_id', user.id).order('updated_at', { ascending: false });
  spr = { ...spr, loading: false, err: r.error ? r.error.message : '', list: r.data || [] }; padRender(); sprPlanRestore();
}
async function sprSave(x) { const r = await supabase.from('micro_sprints').update({ data: x.data }).eq('user_id', user.id).eq('id', x.id); if (r.error) toast('Could not save the sprint: ' + r.error.message, true); }
function sprLine(d) {
  const t = d.tasks || [], w = spWork(d), all = w.length && w.every(spDone) && !t.some(x => x.draft);
  const dot = (x, i) => x.cp ? `<b class="spms${x.draft ? ' dr' : spIsDone(t, i) ? ' d' : ''}"></b>` : `<b class="spdot${x.draft ? ' dr' : x.done ? ' d' : ''}"></b>`;
  return `<div class="spline">${t.map((x, i) => `${i ? `<i class="spseg${!t[i - 1].draft && spIsDone(t, i - 1) && !x.draft ? ' d' : ''}"></i>` : ''}${dot(x, i)}`).join('')}${t.length ? `<i class="spseg${all ? ' d' : ''}"></i>` : ''}<b class="spend${all || d.status === 'done' ? ' d' : ''}"></b></div>`;
}
function spCount(t, i) { let n = 0, k = 0; for (let j = i + 1; j < t.length && !t[j].cp; j++) { if (t[j].draft) continue; n++; if (t[j].done) k++; } return n ? ` <small>${k}/${n}</small>` : ''; }
// the next step to do on a line: first kept step that is not a milestone and not ticked
const spNext = t => t.findIndex(y => !y.cp && !y.draft && !y.done);
function sprStep(x, y, i, t, flat) {
  if (y.cp) return y.draft
    ? `<button type="button" class="spst spm dr" data-sp="keep" data-id="${x.id}" data-i="${i}"><span class="spk">◆</span><span class="spx">${esc(y.text)}</span><small class="spg">tap to keep</small></button>`
    : `<div class="spst spm spr${msDone(t, i) ? ' done' : ''}" data-id="${x.id}" data-i="${i}"><span class="spk">◆</span>${spIn(x, y, i)}${spCount(t, i)}</div>`;
  return y.draft
    ? `<button type="button" class="spst dr${i && t.slice(0, i).some(z => z.cp) ? ' in' : ''}" data-sp="keep" data-id="${x.id}" data-i="${i}"><span class="spk">✦</span><span class="spx">${esc(y.text)}${y.mins ? ` <small>· ${y.mins} min</small>` : ''}</span><small class="spg">tap to keep</small></button>`
    : `<div class="spst spr${y.done ? ' done' : ''}${!flat && t.slice(0, i).some(z => z.cp) ? ' in' : ''}${!y.done && i === spNext(t) ? ' next' : ''}${spr.rise === x.id + ':' + i ? ' rise' : ''}" data-id="${x.id}" data-i="${i}"><button type="button" class="ptk" data-sp="tick" data-id="${x.id}" data-i="${i}" aria-label="${y.done ? 'Untick' : 'Tick'}"></button>${spIn(x, y, i)}${y.mins ? `<small class="spmn">${y.mins} min</small>` : ''}${spDateChip(x, y, i)}</div>`;
}
// ---------- sprint steps with dates, pins and a list view (Kheron: treat sprint steps like Mind Sweep tasks) ----------
const spDayLbl = d => { const t = dayOf(); return d === t ? 'Today' : d === dayShift(t, 1) ? 'Tomorrow' : d === dayShift(t, -1) ? 'Yesterday' : padDay(d); };
// a little 📅 chip; the real date input sits invisibly on top so a tap opens the phone's date picker
const spDateChip = (x, y, i) => `<label class="spdl${y.date ? ' on' : ''}${y.date && !y.done && y.date < dayOf() ? ' late' : ''}" title="Schedule this step"><span>${y.date ? '📅 ' + esc(spDayLbl(y.date)) : '📅'}</span><input type="date" class="spdate" data-id="${x.id}" data-i="${i}" value="${y.date || ''}" aria-label="Schedule this step"></label>`;
// one plain row for lists (sprint list view, Mind Sweep): tick circle, words, sprint name, date chip
function spListRow(x, y, i, showName) {
  return `<div class="spst splr${y.done ? ' done' : ''}" data-id="${x.id}" data-i="${i}"><button type="button" class="ptk" data-sp="tick" data-id="${x.id}" data-i="${i}" aria-label="${y.done ? 'Untick' : 'Tick'}"></button><span class="spx">${esc(y.text || '')}${showName ? `<small class="spfrom">◆ ${esc(x.data.name || 'Sprint')}</small>` : ''}</span>${spDateChip(x, y, i)}</div>`;
}
// on the T each sprint folds: ▸ shows its step list, ▾ folds it back (Kheron); remembered on this device
const spUnfold = new Set((() => { try { return JSON.parse(localStorage.getItem('mp.sprunfold') || '[]'); } catch { return []; } })());
const spUnfoldSave = () => { try { localStorage.setItem('mp.sprunfold', JSON.stringify([...spUnfold])); } catch {} };
// pinned sprints first, then Kheron's own order (drag ⠿ on a sprint), then newest
const spOrd = d => typeof d.order === 'number' ? d.order : 1e9;
const spActive = () => (spr?.list || []).filter(x => x.data.status !== 'done' && x.data.status !== 'idea').sort((a, b) => ((b.data.pinned ? 1 : 0) - (a.data.pinned ? 1 : 0)) || (spOrd(a.data) - spOrd(b.data)));
const spGrip = x => `<button type="button" class="spogrip" data-gid="${x.id}" aria-label="Drag to reorder sprint">⠿</button>`;
// steps scheduled for a day (and overdue ones when that day is today)
function spDue(day) {
  const today = dayOf(), out = [];
  for (const x of spActive()) (x.data.tasks || []).forEach((y, i) => { if (y.cp || y.draft || !y.date) return; if (y.date === day || (day === today && !y.done && y.date < today)) out.push([x, y, i]); });
  return out;
}
// every sprint as a drop-down: tap a name to open it (several can be open), pin to keep it at the top
function spDropList(where) {
  const L = spActive(); if (!L.length) return '<div class="pempty">No sprints on the go.</div>';
  const op = spr.drops || (spr.drops = new Set());
  return L.map(x => { const d = x.data, t = d.tasks || [], w = spWork(d), n = w.filter(spDone).length, on = op.has(x.id);
    const rows = t.map((y, i) => [y, i]).filter(([y]) => !y.cp && !y.draft);
    const todo = rows.filter(([y]) => !y.done), got = rows.filter(([y]) => y.done);
    return `<div class="spdd${on ? ' on' : ''}${d.pinned ? ' pin' : ''}" data-sid="${x.id}"><div class="spddh">${where === 'sprints' ? spGrip(x) : ''}<button type="button" class="spddn" data-sp="drop" data-id="${x.id}" aria-expanded="${on}"><i aria-hidden="true">${on ? '▾' : '▸'}</i><span>${esc(d.name || 'Untitled sprint')}</span><em>${n} / ${w.length}</em></button><button type="button" class="sppin${d.pinned ? ' on' : ''}" data-sp="pin" data-id="${x.id}" aria-label="${d.pinned ? 'Unpin' : 'Pin'} sprint">📌</button></div>`
      + (on ? `<div class="spsteps">${todo.map(([y, i]) => spListRow(x, y, i)).join('') || '<div class="pempty">No open steps.</div>'}${got.length ? `<div class="spddg">${got.length} done</div>` : ''}${where === 'sprints' ? `<button type="button" class="spmore" data-sp="toline" data-id="${x.id}">Open on the T ›</button>` : ''}</div>` : '')
      + '</div>'; }).join('');
}
// Mind Sweep: sprint steps due that day, then every sprint as a drop-down list
function spSweepPart() {
  if (!user) return '';
  if (!spr) { sprLoad(); return ''; }
  if (!spr.list) return '';
  const due = spDue(padData.day), all = spActive(); if (!all.length) return '';
  return `<div class="spsweep">${due.length ? padH(`From your sprints · ${due.length}`) + due.map(([x, y, i]) => spListRow(x, y, i, true)).join('') : ''}`
    + `<button type="button" class="spswall${spr.swAll ? ' on' : ''}" data-sp="swall" aria-expanded="${!!spr.swAll}"><i aria-hidden="true">${spr.swAll ? '▾' : '▸'}</i> Sprint tasks · ${all.length} sprint${all.length > 1 ? 's' : ''}</button>`
    + (spr.swAll ? `<div class="spswlist">${spDropList('sweep')}</div>` : '') + '</div>';
}
// Reminders-style steps (Kheron): tap the words to edit, Enter makes a new step below, hold a row to drag it
const spIn = (x, y, i) => `<input class="spin" data-id="${x.id}" data-i="${i}" value="${esc(y.text || '')}" maxlength="160" aria-label="Step" enterkeyhint="next" autocomplete="off">`;
// edit a sprint: rename, change any step's words or minutes, drag ⠿ to reorder, × to remove (Kheron)
function sprEditPart(x) {
  const d = x.data, t = d.tasks || [];
  return `<div class="sped" data-id="${x.id}"><input class="spedname" data-f="name" value="${esc(d.name || '')}" maxlength="120" aria-label="Sprint name" enterkeyhint="done">`
    + (t.map((y, i) => `<div class="spedr${y.cp ? ' cp' : ''}${y.done ? ' done' : ''}" data-i="${i}"><span class="spgrip" aria-label="Drag to move">⠿</span>${y.cp ? '<span class="spk">◆</span>' : ''}<input data-f="text" data-i="${i}" value="${esc(y.text || '')}" maxlength="160" aria-label="Step" enterkeyhint="done">`
      + (y.cp ? '' : `<label class="spmin"><input data-f="mins" data-i="${i}" type="number" inputmode="numeric" min="0" max="600" value="${y.mins || ''}" placeholder="–" aria-label="Minutes">min</label>`)
      + `<button type="button" class="spdelx" data-sp="sdel" data-id="${x.id}" data-i="${i}" aria-label="Remove step">×</button></div>`).join('') || '<div class="pempty">No steps yet.</div>')
    + `<div class="spbtns"><button type="button" data-sp="addms" data-id="${x.id}">◆ Add a milestone</button></div></div>`;
}
function sprCard(x) {
  const d = x.data, t = d.tasks || [], w = spWork(d), n = w.filter(spDone).length, open = spr.open === x.id, drafts = t.filter(y => y.draft).length, busy = spr.busy[x.id];
  const ms = spReal(d).filter(y => y.cp).length;
  let h = `<div class="sp${open ? ' open' : ''}${d.pinned ? ' pin' : ''}" data-sid="${x.id}"><div class="sphr">${spGrip(x)}${open ? '' : `<button type="button" class="spfold" data-sp="fold" data-id="${x.id}" aria-expanded="${spUnfold.has(x.id)}" aria-label="${spUnfold.has(x.id) ? 'Fold' : 'Show'} steps">${spUnfold.has(x.id) ? '▾' : '▸'}</button>`}<button type="button" class="sph" data-sp="open" data-id="${x.id}"><span>${esc(d.name || 'Untitled sprint')}</span><em>${n} / ${w.length}</em></button><button type="button" class="sppin${d.pinned ? ' on' : ''}" data-sp="pin" data-id="${x.id}" aria-label="${d.pinned ? 'Unpin' : 'Pin'} sprint">📌</button></div>${sprLine(d)}`;
  if (open) {
    const ed = spr.edit === x.id;
    h += ed ? sprEditPart(x) : `<div class="spsteps">${t.map((y, i) => sprStep(x, y, i, t)).join('') || '<div class="pempty">No steps yet. Let PT lay out the line, or add your own.</div>'}</div>`;
    if (drafts) h += `<div class="spbtns"><button type="button" data-sp="keepall" data-id="${x.id}">Keep all ${drafts}</button><button type="button" data-sp="clear" data-id="${x.id}">Clear</button></div>`;
    h += `<form class="spadd" data-id="${x.id}"><input type="text" maxlength="160" placeholder="Add a step…" enterkeyhint="done" autocomplete="off" aria-label="Add a step"><button type="submit">Add</button></form>`;
    h += `<div class="spbtns spedb"><button type="button" class="${ed ? 'spfin' : ''}" data-sp="edit" data-id="${x.id}">${ed ? 'Done editing ✓' : '✎ Edit steps'}</button><button type="button" class="sppin${d.pinned ? ' on' : ''}" data-sp="pin" data-id="${x.id}">📌 ${d.pinned ? 'Pinned' : 'Pin'}</button></div>`;
    if (ed) return h + '</div>';
    const lbl = !w.length ? '✦ Lay out the line with PT' : !ms ? '✦ Add milestones and missing steps' : '✦ Guess the steps I’ll need';
    h += `<div class="spbtns"><button type="button" class="spguess" data-sp="guess" data-id="${x.id}"${busy ? ' disabled' : ''}>${busy ? 'PT is thinking…' : lbl}</button>${w.length && n === w.length && !drafts ? `<button type="button" class="spfin" data-sp="finish" data-id="${x.id}">Finish sprint ✓</button>` : ''}</div>`;
  } else if (spUnfold.has(x.id)) {
    // sprint sweep: every open step is tickable straight from the list; done steps fold away (Kheron picked 1B)
    const todo = t.map((y, i) => [y, i]).filter(([y]) => !y.cp && !y.draft && !y.done), MAX = 4;
    h += `<div class="spsteps spsw">${todo.slice(0, MAX).map(([y, i]) => sprStep(x, y, i, t, true)).join('')}`;
    const more = [n ? `${n} done` : '', todo.length > MAX ? `${todo.length - MAX} more` : '', drafts ? `✦ ${drafts} PT draft${drafts > 1 ? 's' : ''}` : ''].filter(Boolean);
    if (!w.length && !drafts) more.push('No steps yet · add some');
    else if (w.length && n === w.length && !drafts) more.push('All ticked · finish it');
    if (more.length) h += `<button type="button" class="spmore" data-sp="open" data-id="${x.id}">${more.join(' · ')} · show</button>`;
    h += '</div>';
  }
  return h + '</div>';
}
const spOpenSweep = () => { const used = new Set((spr?.list || []).filter(x => x.data.status !== 'done').flatMap(x => x.data.sweepIds || [])); return (padData?.sweep || []).filter(x => x.status === 'todo' && !used.has(x.id)); };
const sprIdeas = () => (spr?.list || []).filter(x => x.data.status === 'idea');
function sprPlanPart() {
  if (spr.planBusy) return `<div class="spplan"><div class="pempty">PT is reading your Mind Sweep and drawing the lines…</div></div>`;
  const L = sprIdeas(); if (!L.length) return '';
  const title = id => (padData?.sweep || []).find(y => y.id === id)?.title;
  return `<div class="spplan">${padH(`PT’s sprint ideas · ${L.length}`)}${L.length > 1 ? `<div class="spbtns"><button type="button" class="spfin" data-sp="pall">Start all ${L.length}</button></div>` : ''}${L.map(x => { const d = x.data, from = (d.fromTitles && d.fromTitles.length ? d.fromTitles : (d.sweepIds || []).map(title).filter(Boolean));
    return `<div class="spp"><b>${esc(d.name)}</b>${d.askPTNote ? `<small>${esc(d.askPTNote)}</small>` : ''}${sprLine({ tasks: d.tasks || [] })}`
    + `<div class="spsteps">${(d.tasks || []).map((y, i, t) => sprStep(x, y, i, t)).join('')}</div>`
    + `<form class="spadd" data-id="${x.id}"><input type="text" maxlength="160" placeholder="Add a step…" enterkeyhint="done" autocomplete="off" aria-label="Add a step"><button type="submit">Add</button></form>`
    + (from.length ? `<div class="sppfrom">From your sweep: ${from.map(esc).join(' · ')}</div>` : '')
    + `<div class="spbtns"><button type="button" class="spfin" data-sp="pstart" data-id="${x.id}">Start this sprint</button><button type="button" data-sp="pskip" data-id="${x.id}">Not now</button></div></div>`; }).join('')}</div>`;
}
function sprintsPart(chat = '') {
  if (!spr || (!spr.list && !spr.loading)) { if (user) sprLoad(); return chat + '<div class="lcards"><div class="pempty">Loading your sprints…</div></div>'; }
  if (spr.loading && !spr.list) return '<div class="lcards"><div class="pempty">Loading your sprints…</div></div>';
  if (spr.err) return `<div class="lcards">${padH('Sprints')}<div class="pempty">Sprints need a one-time setup in Supabase before they can show. ${/relation|does not exist|schema cache|not find/i.test(spr.err) ? '' : esc(spr.err)}</div></div>`;
  const act = spActive(), list = localStorage.getItem('mp.sprview') === 'list', fin = spr.list.filter(x => x.data.status === 'done'), sw = spOpenSweep().length;
  const msg = spr.msg || 'Think in sprints: one outcome, a few milestones along the line, and short tasks that get you to each one. Name a sprint and I’ll lay out the line.';
  return `<div class="sppt"><button type="button" class="sptalk${ptMiniOn() ? ' on' : ''}" aria-label="Chat with PT">PT</button><div>${esc(msg)}${sw ? `<div class="spbtns"><button type="button" class="spguess" data-sp="plan"${spr.planBusy ? ' disabled' : ''}>${spr.planBusy ? 'PT is thinking…' : `✦ Turn my Mind Sweep into sprints (${sw})`}</button></div>` : ''}</div></div>${chat}`
    + `<div class="lcards">${sprPlanPart()}${padAdd('sprint', 'Start a new sprint…')}<div class="phrow spvw">${padH(list ? `Sprints · ${act.length} active` : `The T · ${act.length} active`)}<div class="spvsw">${[['line', 'The T'], ['list', 'List']].map(([k, l]) => `<button type="button" data-sp="view" data-v="${k}" class="${(list ? 'list' : 'line') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>${list ? spDropList('sprints') : `<div class="spt"></div>${act.map(sprCard).join('') || '<div class="pempty">No sprints on the go.</div>'}`}`
    + (fin.length ? `<details class="spfinished"><summary>${padH(`Finished · ${fin.length}`)}</summary>${fin.map(x => `<div class="spfn">✓ ${esc(x.data.name || '')}<button type="button" data-sp="reopen" data-id="${x.id}">Reopen</button></div>`).join('')}</details>` : '') + '</div>';
}
// merge PT's steps into the line: steps that match an existing one keep it (and its ticks); new ones arrive as drafts
function spMerge(d, steps) {
  const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), real = spReal(d), used = new Set(), out = [];
  for (const z of steps) {
    const j = real.findIndex((r, ix) => !used.has(ix) && !!r.cp === !!z.milestone && norm(r.text) === norm(z.text));
    if (j >= 0) { used.add(j); out.push(real[j]); } else out.push(z.milestone ? { text: z.text, cp: true, draft: true } : { text: z.text, mins: z.mins, draft: true });
  }
  return used.size ? [...out, ...real.filter((r, ix) => !used.has(ix))] : [...real, ...out];
}
async function sprGuess(x) {
  spr.busy[x.id] = true; padRender();
  try {
    const d = x.data, j = await ptAsk({ mode: 'steps', sprint: { name: d.name, note: d.askPTNote || '', steps: spReal(d).map(t => ({ text: t.text, done: !!t.done, milestone: !!t.cp })) }, past: spr.list.filter(y => y.id !== x.id).slice(0, 20).map(y => ({ name: y.data.name, steps: spReal(y.data).map(t => (t.cp ? '◆ ' : '') + t.text) })) });
    d.tasks = spMerge(d, j.steps || []);
    spr.msg = j.reply || 'Here are a few steps you might need.'; await sprSave(x);
  } catch (err) { toast(err.message || 'PT could not guess steps.', true); }
  spr.busy[x.id] = false; padRender();
}
// PT's sprint ideas are kept on this device until you start or skip them (Kheron lost a whole set when the page reloaded)
// PT's sprint ideas are saved as micro_sprints rows with status 'idea' (synced, kept until started or skipped; Kheron lost them twice when they lived on one device)
const sprPlanKey = () => 'mp.sprplan.' + (user?.id || '');
const sprIdeaRow = p => ({ name: p.name, start: dayOf(), status: 'idea', tasks: p.steps.map(z => z.milestone ? { text: z.text, cp: true } : { text: z.text, mins: z.mins }), activity: [], sweepIds: (p.items || []).map(y => y.id), fromTitles: (p.items || []).map(y => y.title), askPTNote: p.why || '' });
async function sprAddIdeas(list) {
  const have = new Set(spr.list.map(x => String(x.data.name || '').toLowerCase().trim())), rows = [];
  for (const p of list) { const k = String(p.name || '').toLowerCase().trim(); if (!k || have.has(k)) continue; have.add(k);
    rows.push({ user_id: user.id, id: (k.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'sprint') + '-' + Date.now().toString(36) + rows.length, data: sprIdeaRow(p) }); }
  if (!rows.length) return 0;
  const r = await supabase.from('micro_sprints').insert(rows).select('id,data,updated_at'); if (r.error) throw r.error;
  spr.list.unshift(...(r.data || [])); return rows.length;
}
async function sprPlanRestore() { // move ideas left on this device from before into the saved list
  let l; try { l = JSON.parse(localStorage.getItem(sprPlanKey()) || 'null'); } catch {} if (!Array.isArray(l) || !l.length) return;
  try { await sprAddIdeas(l); localStorage.removeItem(sprPlanKey()); padRender(); } catch {}
}
async function sprPlan() {
  if (!spr?.list || spr.planBusy) return; const items = spOpenSweep().slice(0, 60); if (!items.length) { toast('Everything on your Mind Sweep is already in a sprint or a sprint idea.', false, 2600); return; }
  spr.planBusy = true; padRender();
  try {
    const j = await ptAsk({ mode: 'plan', sweep: items.map(x => ({ title: x.title, priority: x.priority || '', on_date: (x.on_date || '').slice(0, 10) })), sprints: spr.list.filter(x => x.data.status !== 'done').map(x => x.data.name) });
    const n = await sprAddIdeas((j.sprints || []).map(p => ({ ...p, items: [...new Set(p.from)].map(k => items[k]).filter(Boolean) })));
    spr.msg = j.reply || (n ? 'Here’s how I’d draw your sweep as sprints.' : 'Nothing on your sweep needs a sprint right now.');
  } catch (err) { toast(err.message || 'PT could not plan sprints.', true); }
  spr.planBusy = false; padRender();
}
async function sprStartPlan(id, quiet) {
  const x = spr.list.find(y => y.id === id); if (!x || x.data.status !== 'idea') return;
  x.data.status = 'active'; x.data.start = dayOf(); padRender();
  const r = await supabase.from('micro_sprints').update({ data: x.data }).eq('user_id', user.id).eq('id', id);
  if (r.error) { x.data.status = 'idea'; padRender(); toast('Could not start the sprint: ' + r.error.message, true); return; }
  if (!quiet) { spr.open = id; padRender(); toast(`Sprint started: ${x.data.name} ✓`, false, 2000); }
}
async function sprSkipIdea(id) {
  const i = spr.list.findIndex(y => y.id === id), x = spr.list[i]; if (!x) return;
  spr.list.splice(i, 1); padRender();
  const r = await supabase.from('micro_sprints').delete().eq('user_id', user.id).eq('id', id);
  if (r.error) { spr.list.splice(i, 0, x); padRender(); toast('Could not remove it: ' + r.error.message, true); return; }
  undoToast(`Removed idea: ${x.data.name}`, async () => { const q = await supabase.from('micro_sprints').insert({ user_id: user.id, id: x.id, data: x.data }).select('id,data,updated_at').single(); if (q.error) { toast('Could not bring it back: ' + q.error.message, true); return; } spr.list.splice(Math.min(i, spr.list.length), 0, q.data); padRender(); toast('Back ✓', false, 1400); });
}
$('padList').addEventListener('click', e => { if (!e.target.closest('.sptalk')) return; e.stopPropagation(); ptMiniOpen(); }, true);
$('padList').addEventListener('click', async e => {
  const b = e.target.closest('[data-sp]'); if (!b || !spr?.list || !user) return; e.stopPropagation();
  const a = b.dataset.sp;
  if (a === 'plan') { sprPlan(); return; }
  if (a === 'pstart') { sprStartPlan(b.dataset.id); return; }
  if (a === 'pskip') { sprSkipIdea(b.dataset.id); return; }
  if (a === 'view') { localStorage.setItem('mp.sprview', b.dataset.v); padRender(); return; }
  if (a === 'swall') { spr.swAll = !spr.swAll; padRender(); return; }
  if (a === 'pall') { const L = sprIdeas(); for (const x of L) await sprStartPlan(x.id, true); padRender(); toast(`${L.length} sprints started ✓`, false, 2000); return; }
  const x = spr.list.find(y => y.id === b.dataset.id); if (!x) return; const d = x.data, t = d.tasks || (d.tasks = []), i = +b.dataset.i;
  if (a === 'fold') { if (spUnfold.has(x.id)) spUnfold.delete(x.id); else spUnfold.add(x.id); spUnfoldSave(); padRender(); return; }
  if (a === 'open') { spr.open = spr.open === x.id ? '' : x.id; padRender(); return; }
  if (a === 'drop') { const S = spr.drops || (spr.drops = new Set()); S.has(x.id) ? S.delete(x.id) : S.add(x.id); padRender(); return; }
  if (a === 'toline') { localStorage.setItem('mp.sprview', 'line'); spr.open = x.id; padRender(); return; }
  if (a === 'pin') { d.pinned = !d.pinned; if (!d.pinned) delete d.pinned; padRender(); toast(d.pinned ? `Pinned: ${d.name} 📌` : 'Unpinned', false, 1300); await sprSave(x); return; }
  if (a === 'guess') { sprGuess(x); return; }
  if (a === 'tick') { const st = t[i]; if (!st || st.cp) return; await sprTick(x, st, true); return; }
  if (a === 'edit') { spr.edit = spr.edit === x.id ? '' : x.id; padRender(); return; }
  if (a === 'sdel') { const [gone] = t.splice(i, 1); if (!gone) return; padRender(); await sprSave(x); undoToast(`Removed: ${gone.text}`, async () => { t.splice(Math.min(i, t.length), 0, gone); padRender(); await sprSave(x); toast('Back ✓', false, 1400); }); return; }
  if (a === 'addms') { t.push({ text: 'New milestone', cp: true }); padRender(); const L = $('padList').querySelectorAll(`.sped[data-id="${x.id}"] input[data-f="text"]`); const inp = L[L.length - 1]; if (inp) { inp.focus({ preventScroll: false }); inp.select(); } await sprSave(x); return; }
  if (a === 'keep' && t[i]) delete t[i].draft;
  if (a === 'keepall') t.forEach(y => delete y.draft);
  if (a === 'clear') d.tasks = t.filter(y => !y.draft);
  if (a === 'finish') { d.status = 'done'; d.doneAt = dayOf(); spr.open = ''; toast(`Sprint finished: ${d.name} ✓`, false, 2200); }
  if (a === 'reopen') { d.status = 'active'; delete d.doneAt; spr.open = x.id; }
  padRender(); await sprSave(x);
}, true);
$('padList').addEventListener('click', async e => {
  if (!e.target.closest('[data-spgo]') || !user) return; e.stopPropagation();
  padEdit = null; padSec = 'sprints'; localStorage.setItem('mp.padsec', 'sprints'); $('padList').scrollTop = 0;
  if (!spr?.list) await sprLoad(); else padRender();
  sprPlan();
}, true);
$('padList').addEventListener('change', async e => {
  const inp = e.target.closest('input.spdate'); if (!inp || !spr?.list) return; e.stopPropagation();
  const x = spr.list.find(y => y.id === inp.dataset.id), st = x?.data.tasks?.[+inp.dataset.i]; if (!st) return;
  const was = st.date; if (inp.value) st.date = inp.value; else delete st.date; padRender(); await sprSave(x);
  if (st.date) undoToast(`Scheduled for ${spDayLbl(st.date)} · shows in Mind Sweep`, async () => { if (was) st.date = was; else delete st.date; padRender(); await sprSave(x); });
  else toast('Date removed', false, 1200);
}, true);
$('padList').addEventListener('change', async e => {
  const inp = e.target.closest('.sped input'); if (!inp || !spr?.list) return;
  const x = spr.list.find(y => y.id === inp.closest('.sped').dataset.id); if (!x) return; const d = x.data, t = d.tasks || (d.tasks = []), f = inp.dataset.f, i = +inp.dataset.i, v = inp.value.trim();
  if (f === 'name') { if (!v) { inp.value = d.name || ''; return; } d.name = v.slice(0, 120); }
  else if (f === 'text') { if (!t[i]) return; if (!v) { inp.value = t[i].text; return; } t[i].text = v.slice(0, 160); }
  else if (f === 'mins') { if (!t[i]) return; const m = Math.max(0, Math.min(600, Math.round(+v || 0))); if (m) t[i].mins = m; else delete t[i].mins; inp.value = m || ''; }
  await sprSave(x); toast('Saved ✓', false, 900);
}, true);
$('padList').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('.sped input')) { e.preventDefault(); e.target.blur(); } }, true);
const spFocus = (id, i, end) => requestAnimationFrame(() => { const inp = $('padList').querySelector(`.spin[data-id="${id}"][data-i="${i}"]`); if (inp) { inp.focus(); const n = end ? inp.value.length : 0; try { inp.setSelectionRange(n, n); } catch {} } });
const spOf = inp => { const x = spr?.list?.find(y => y.id === inp.dataset.id); return x ? { x, t: x.data.tasks || (x.data.tasks = []), i: +inp.dataset.i } : null; };
let spBusy = false;
// leaving a step: save its words, or drop it if it was left empty
$('padList').addEventListener('focusout', async e => {
  const inp = e.target.closest?.('.spin'); if (!inp || spBusy) return; const o = spOf(inp); if (!o) return; const st = o.t[o.i]; if (!st) return;
  const v = inp.value.trim();
  if (!v) { o.t.splice(o.i, 1); padRender(); await sprSave(o.x); return; }
  if (v === st.text) return; st.text = v.slice(0, 160); await sprSave(o.x);
}, true);
$('padList').addEventListener('keydown', async e => {
  const inp = e.target.closest?.('.spin'); if (!inp) return; const o = spOf(inp); if (!o) return;
  if (e.key === 'Enter') {
    e.preventDefault(); e.stopPropagation(); const v = inp.value.trim(); if (!v) { inp.blur(); return; } // Enter on an empty step = finished adding (it is dropped on blur)
    spBusy = true; if (o.t[o.i]) o.t[o.i].text = (v || o.t[o.i].text).slice(0, 160);
    o.t.splice(o.i + 1, 0, { text: '' }); inp.blur(); padRender(); spFocus(o.x.id, o.i + 1); spBusy = false; sprSave(o.x);
  } else if (e.key === 'Backspace' && !inp.value && o.i > 0) {
    e.preventDefault(); spBusy = true; o.t.splice(o.i, 1); inp.blur(); padRender(); spFocus(o.x.id, o.i - 1, true); spBusy = false; sprSave(o.x);
  } else if (e.key === 'Escape') inp.blur();
  e.stopPropagation();
}, true);
['pointerup', 'click'].forEach(t => $('padList').addEventListener(t, e => { if (e.target.closest?.('.spin')) e.stopPropagation(); }, true));
// hold a step ~half a second, then drag it up or down (touch: touch events, so iOS doesn't cancel the drag; mouse: pointer)
let spHold = null;
function spHoldStart(row, x0, y0, kind) {
  clearTimeout(spHold?.tm); spHold = { row, x0, y0, kind, on: false };
  spHold.tm = setTimeout(() => { if (!spHold || spHold.row !== row) return; spHold.on = true; document.activeElement?.blur?.(); row.classList.add('drag'); navigator.vibrate?.(15); }, 450);
}
function spHoldMove(x, y, ev) {
  if (!spHold) return; if (!spHold.on) { if (Math.hypot(x - spHold.x0, y - spHold.y0) > 8) { clearTimeout(spHold.tm); spHold = null; } return; }
  ev.preventDefault(); const row = spHold.row, box = row.parentElement, rows = [...box.querySelectorAll(':scope > .spr')];
  for (const r of rows) { if (r === row) continue; const b = r.getBoundingClientRect(), mid = b.top + b.height / 2, below = row.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (below && y > mid && y < b.bottom) { r.after(row); break; } if (!below && y < mid && y > b.top) { r.before(row); break; } }
  const S = padScroller(), lb = S.getBoundingClientRect(); if (y < lb.top + 50) S.scrollTop -= 10; else if (y > lb.bottom - 50) S.scrollTop += 10;
}
async function spHoldEnd(ev) {
  if (!spHold) return; const H = spHold; spHold = null; clearTimeout(H.tm); if (!H.on) return;
  ev?.preventDefault?.(); H.row.classList.remove('drag'); padSwAt = Date.now();
  const x = spr?.list?.find(y => y.id === H.row.dataset.id); if (!x) return; const t = x.data.tasks || [];
  const shown = [...H.row.parentElement.querySelectorAll(':scope > .spr, :scope > .spst')].map(r => r.dataset.i).filter(v => v != null).map(Number);
  if (shown.every((v, k) => v === k)) { padRender(); return; }
  const rest = t.map((_, k) => k).filter(k => !shown.includes(k));
  x.data.tasks = [...shown, ...rest].map(k => t[k]).filter(Boolean); padRender(); await sprSave(x); toast('Moved ✓', false, 900);
}
$('padList').addEventListener('touchstart', e => { const row = e.target.closest('.spsteps:not(.spsw) > .spr'); if (!row || e.touches.length > 1 || e.target.closest('.ptk,.spdl')) return; const p = e.touches[0]; spHoldStart(row, p.clientX, p.clientY, 'touch'); }, { capture: true, passive: true });
window.addEventListener('touchmove', e => { if (spHold) spHoldMove(e.touches[0].clientX, e.touches[0].clientY, e); }, { capture: true, passive: false });
window.addEventListener('touchend', e => { if (spHold) spHoldEnd(e); }, true); window.addEventListener('touchcancel', e => { if (spHold) spHoldEnd(e); }, true);
$('padList').addEventListener('mousedown', e => { const row = e.target.closest('.spsteps:not(.spsw) > .spr'); if (!row || e.button || e.target.closest('.ptk,.spdl')) return; spHoldStart(row, e.clientX, e.clientY, 'mouse'); }, true);
window.addEventListener('mousemove', e => { if (spHold?.kind === 'mouse') spHoldMove(e.clientX, e.clientY, e); }, true);
window.addEventListener('mouseup', e => { if (spHold?.kind === 'mouse') spHoldEnd(e); }, true);
$('padList').addEventListener('contextmenu', e => { if (e.target.closest('.spsteps:not(.spsw) > .spr')) e.preventDefault(); }, true);
// drag ⠿ to reorder (pointer events; touch-action:none on the grip keeps iOS from cancelling them)
let spDrag = null;
$('padList').addEventListener('pointerdown', e => {
  const g = e.target.closest('.spgrip'); if (!g) return; e.preventDefault(); e.stopPropagation();
  const row = g.closest('.spedr'), box = row.closest('.sped'); document.activeElement?.blur?.();
  spDrag = { row, box, id: box.dataset.id, pid: e.pointerId }; row.classList.add('drag'); try { g.setPointerCapture(e.pointerId); } catch {}
}, true);
window.addEventListener('pointermove', e => {
  if (!spDrag || e.pointerId !== spDrag.pid) return; e.preventDefault();
  const rows = [...spDrag.box.querySelectorAll('.spedr')], y = e.clientY;
  for (const r of rows) { if (r === spDrag.row) continue; const b = r.getBoundingClientRect(), mid = b.top + b.height / 2, below = spDrag.row.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (below && y > mid && y < b.bottom) { r.after(spDrag.row); break; } if (!below && y < mid && y > b.top) { r.before(spDrag.row); break; } }
  const L = $('padList'), lb = L.getBoundingClientRect(); if (y < lb.top + 40) L.scrollTop -= 8; else if (y > lb.bottom - 40) L.scrollTop += 8;
}, { capture: true, passive: false });
const spDragEnd = async e => {
  if (!spDrag || e.pointerId !== spDrag.pid) return; const D = spDrag; spDrag = null; D.row.classList.remove('drag');
  const x = spr?.list?.find(y => y.id === D.id); if (!x) return; const t = x.data.tasks || [];
  const order = [...D.box.querySelectorAll('.spedr')].map(r => +r.dataset.i); if (order.every((v, k) => v === k)) return;
  x.data.tasks = order.map(k => t[k]).filter(Boolean); padRender(); await sprSave(x); toast('Moved ✓', false, 900);
};
window.addEventListener('pointerup', spDragEnd, true); window.addEventListener('pointercancel', spDragEnd, true);
// drag a whole sprint by its ⠿ to put the sprints in any order (Kheron); saved as data.order on each sprint
let spoDrag = null;
$('padList').addEventListener('pointerdown', e => {
  const g = e.target.closest('.spogrip'); if (!g) return; e.preventDefault(); e.stopPropagation();
  const row = g.closest('[data-sid]'); if (!row) return; document.activeElement?.blur?.();
  spoDrag = { row, pid: e.pointerId }; row.classList.add('spodrag'); try { g.setPointerCapture(e.pointerId); } catch {}
}, true);
window.addEventListener('pointermove', e => {
  if (!spoDrag || e.pointerId !== spoDrag.pid) return; e.preventDefault();
  const me = spoDrag.row, rows = [...me.parentElement.children].filter(r => r.dataset.sid), y = e.clientY;
  for (const r of rows) { if (r === me) continue; const b = r.getBoundingClientRect(), mid = b.top + b.height / 2, below = me.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (below && y > mid && y < b.bottom) { r.after(me); break; } if (!below && y < mid && y > b.top) { r.before(me); break; } }
  const S = padScroller(), lb = S.getBoundingClientRect(); if (y < lb.top + 50) S.scrollTop -= 10; else if (y > lb.bottom - 50) S.scrollTop += 10;
}, { capture: true, passive: false });
const spoDragEnd = async e => {
  if (!spoDrag || e.pointerId !== spoDrag.pid) return; const me = spoDrag.row; spoDrag = null; me.classList.remove('spodrag'); padSwAt = Date.now();
  const ids = [...me.parentElement.children].map(r => r.dataset.sid).filter(Boolean), was = spActive().map(x => x.id);
  if (ids.join() === was.join()) return;
  // dropped inside the pinned group it gets pinned, dropped below it unpinned, so it stays where it was put
  const P = id => !!spr.list.find(x => x.id === id)?.data.pinned, at = ids.indexOf(me.dataset.sid), moved = spr.list.find(x => x.id === me.dataset.sid), changed = new Set();
  const up = at > 0 ? P(ids[at - 1]) : null, dn = at < ids.length - 1 ? P(ids[at + 1]) : null;
  const pin = up === null ? dn : dn === null ? up : up && dn ? true : !up && !dn ? false : !!moved?.data.pinned;
  if (moved && !!moved.data.pinned !== !!pin) { if (pin) moved.data.pinned = true; else delete moved.data.pinned; changed.add(moved); }
  ids.forEach((id, k) => { const x = spr.list.find(y => y.id === id); if (x && x.data.order !== k) { x.data.order = k; changed.add(x); } });
  padRender(); for (const x of changed) await sprSave(x); toast('Sprint moved ✓', false, 900);
};
window.addEventListener('pointerup', spoDragEnd, true); window.addEventListener('pointercancel', spoDragEnd, true);
async function sprTick(x, st, offerUndo) {
  const d = x.data; st.done = !st.done; st.doneAt = st.done ? dayOf() : undefined; padRender();
  if (st.done && !st.logged && padData) { const w = await supabase.from('writing_entries').insert({ user_id: user.id, on_date: dayOf(), kind: 'done', title: st.text.slice(0, 500), notes: `Micro sprint: ${d.name}` }).select('id,title,created_at').single(); if (!w.error) { st.logged = true; st.doneId = w.data.id; padData.done.unshift(w.data); } }
  if (!st.done && st.doneId) { await supabase.from('writing_entries').delete().eq('id', st.doneId).eq('user_id', user.id); if (padData) padData.done = padData.done.filter(z => z.id !== st.doneId); delete st.doneId; delete st.logged; }
  await sprSave(x);
  if (st.done && offerUndo) { const t = d.tasks || [], k = spNext(t); if (k >= 0) { spr.rise = x.id + ':' + k; padRender(); setTimeout(() => { if (spr.rise === x.id + ':' + k) spr.rise = ''; }, 1600); } }
  if (offerUndo && st.done) impCheck(st.text, 'sp:' + x.id + ':' + (d.tasks || []).indexOf(st));
  if (offerUndo) { const was = st.done, nx = (d.tasks || [])[spNext(d.tasks || [])]; undoToast(was ? (nx ? `Done ✓ · Next: ${nx.text}${nx.mins ? ` · ${nx.mins} min` : ''}` : `Done ✓ ${st.text}`) : `Unticked: ${st.text}`, () => sprTick(x, st, false).then(() => toast(was ? 'Unticked ✓' : 'Ticked again ✓', false, 1500))); }
}
async function sprCreate(name, more) {
  const id = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'sprint') + '-' + Date.now().toString(36);
  const data = { name, start: dayOf(), status: 'active', tasks: [], activity: [], ...(more || {}) };
  const r = await supabase.from('micro_sprints').insert({ user_id: user.id, id, data }).select('id,data,updated_at').single(); if (r.error) throw r.error;
  spr.list.unshift(r.data); spr.open = id; if (!more) sprGuess(spr.list[0]); else padRender();
}
function padKeep(L, html, keep) {
  const tmp = document.createElement('div'); tmp.innerHTML = html; const nf = tmp.querySelector('.ptconvin'); if (!nf) return false;
  const oldPath = [], newPath = [];
  for (let n = keep; n && n !== L; n = n.parentElement) oldPath.push(n);
  for (let n = nf; n && n !== tmp; n = n.parentElement) newPath.push(n);
  if (oldPath.length !== newPath.length) return false;
  // sync the box's small parts (send button, mic, placeholder, text cleared after sending)
  const ot = keep.querySelector('textarea'), nt = nf.querySelector('textarea');
  if (ot && nt) { ot.placeholder = nt.placeholder; if (ot.value !== nt.value) ot.value = nt.value; }
  const os = keep.querySelector('.ptsend'), ns = nf.querySelector('.ptsend'); if (os && ns) { os.disabled = ns.disabled; os.classList.toggle('has', ns.classList.contains('has')); }
  const oc = keep.querySelector('.ptboxcap'), nc = nf.querySelector('.ptboxcap'); if (oc && nc) oc.textContent = nc.textContent;
  const om = keep.querySelector('.ptmini'), nm = nf.querySelector('.ptmini'); if (om && nm) om.className = nm.className;
  // from the top down, swap every sibling around the kept box for the new ones
  for (let i = oldPath.length - 1; i >= 0; i--) {
    const oc = i === oldPath.length - 1 ? L : oldPath[i + 1], nc = i === newPath.length - 1 ? tmp : newPath[i + 1], ok = oldPath[i], nk = newPath[i];
    [...oc.childNodes].forEach(c => { if (c !== ok) c.remove(); });
    const kids = [...nc.childNodes], at = kids.indexOf(nk);
    kids.slice(0, at).forEach(c => oc.insertBefore(c, ok)); kids.slice(at + 1).forEach(c => oc.appendChild(c));
    if (ok !== keep) { [...ok.attributes].forEach(a => { if (!nk.hasAttribute(a.name) && a.name !== 'data-bound') ok.removeAttribute(a.name); }); [...nk.attributes].forEach(a => ok.setAttribute(a.name, a.value)); }
  }
  return true;
}
let padDragging = false, padLastSec = '', padLastDay = '';
// PT chat opens at the newest message and stays at the bottom while you're there, like Claude chat (Kheron)
let ptBottom = true;
const padScroller = () => { const L = $('padList'); if (!L) return null; if (L.scrollHeight > L.clientHeight + 2 && getComputedStyle(L).overflowY !== 'visible') return L; return L.closest('.card') || L; };
const atBottom = S => S.scrollHeight - S.scrollTop - S.clientHeight < 90;
function ptToBottom() { const S = padScroller(); if (!S) return; const go = () => { S.scrollTop = S.scrollHeight; }; go(); requestAnimationFrame(go); setTimeout(go, 250); }
function padRender(msg) {
  if (!$('padView') || $('padView').hidden || padDragging) return;
  // any route to Journal, Reflect, Gratitude or Quotes opens the one Reflect tab on that list
  if (WK.includes(padSec)) { padWK = padSec; padSec = 'write'; localStorage.setItem('mp.padsec', 'write'); jFold.delete(padWK); if (jView === 'on') jOn.add(padWK); }
  padTabs();
  document.body.classList.toggle('ptfull', padSec === 'pt'); ptFit();
  const S0 = padScroller(), stickPt = padSec === 'pt' && (ptBottom || (S0 && atBottom(S0)));
  const L = $('padList'), top = L.scrollTop;
  const html = msg ? `<div class="pempty">${esc(msg)}</div>` : padData ? padPart(padSec) : '<div class="pempty">Loading your Progress Pad…</div>';
  // typing to PT: never rebuild the box you're typing in (that dropped the keyboard and your words). Update everything around it.
  // editing a list row and you switch tab or day: finish that edit first (it saves), then show the new page
  if (document.activeElement?.matches?.('.rin') && L.contains(document.activeElement) && (msg || padSec !== padLastSec || padData?.day !== padLastDay)) document.activeElement.blur();
  const ae = document.activeElement, keep = !msg && ae && L.contains(ae) && ae.matches('.ptconvin textarea') ? ae.closest('form') : null;
  if (!keep && !msg && ae && L.contains(ae) && ae.matches('.pjbox textarea, .pnq, .spin, .rin') && (ae.value || ae.matches('.spin, .rin'))) return;
  if (!keep || !padKeep(L, html, keep)) L.innerHTML = html;
  if (!padNewQ) L.scrollTop = top; padNewQ = '';
  if (padData && !msg) { if (padSec === 'pt') ptMount(); else ringMount(); }
  if (stickPt && !msg) { ptToBottom(); if (padData) ptBottom = false; }
  if (padFocus) { const i = L.querySelector('.padadd input, .padadd textarea'); if (i) i.focus({ preventScroll: true }); padFocus = false; }
  if (!msg) { L.querySelectorAll('.rin').forEach(rrFit); padLastSec = padSec; padLastDay = padData?.day; }
  document.body.classList.toggle('listfull', !msg && !!L.querySelector('.hasbig'));
  if (padMulti) padSelPaint();
  tutPaint(padData && !msg ? padSec : '');
  nudgePaint({ uid: user?.id, day: dayOf(), sec: padData && !msg ? padSec : '', onWrite: g => { sessionStorage.setItem('mp.write', g); location.href = '/reader.html?write=1'; } });
}
// day arrows and date picker on the Pad
$('padList').addEventListener('click', e => { const b = e.target.closest('.pweek [data-go], .pdaybar [data-go]'); if (!b || !padData) return; padGoDay(b.dataset.go); });
// tap something PT filed in the chat: jump to that tab and light the entry up
const GO_SEC = { notes: 'notes', sprint: 'sprints', sweep: 'sweep', journal: 'journal', reflections: 'reflections', gratitude: 'gratitude', done: 'done', quotes: 'quotes', trigger: 'today', tick: 'today', pillar: 'pillars' };
function padGo(kind, text) {
  const sec = GO_SEC[kind]; if (!sec) return;
  padEdit = null; padSec = sec; localStorage.setItem('mp.padsec', sec); padRender();
  const L = $('padList'); if (!L) return; L.scrollTop = 0;
  const want = String(text || '').toLowerCase().replace(/\s+/g, ' ').replace(/ · .*$/, '').replace(/ ×\d+$/, '').trim().slice(0, 40);
  const els = [...L.querySelectorAll('.ptx, .pqt, .pjt, .rin, summary, .pilnotes li, .pilrow b, .tdtxt, button')];
  const hit = want && els.find(el => el.textContent.toLowerCase().replace(/\s+/g, ' ').includes(want));
  if (!hit) return; const box = hit.closest('.prw, .pq, .pj, details, .pilrow, .eit, li') || hit;
  if (box.tagName === 'DETAILS') box.open = true;
  box.scrollIntoView({ block: 'center', behavior: 'smooth' }); box.classList.add('pflash'); setTimeout(() => box.classList.remove('pflash'), 2200);
}
async function padTickSweepByTitle(title) {
  const n = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const x = padData?.sweep.find(y => y.status === 'todo' && n(y.title) === n(title)); if (!x) return false;
  await padTick('sweep', x.id, true); return true;
}
ptInit({ dayThread: () => (padData ? dayThread() : []), toast, getPad: () => padData, rerender: () => padRender(), save: padSaveText, go: padGo, tickSweep: padTickSweepByTitle, reload: () => { padAt = 0; if (spr) spr.list = null; padLoad(); }, back: () => { padEdit = null; padSec = 'today'; localStorage.setItem('mp.padsec', 'today'); $('padList').scrollTop = 0; padRender(); }, openPt: () => { padEdit = null; padSec = 'pt'; localStorage.setItem('mp.padsec', 'pt'); ptBottom = true; padRender(); } });
function padTabs() {
  const box = $('padSec'), name = Object.fromEntries(PAD_SECS);
  if (!box.firstElementChild) {
    box.innerHTML = PAD_PAGES.map((pg, i) => `<div class="padpg" data-pg="${i}">${pg.map(k => `<button type="button" data-s="${k}">${PAD_TAB[k] || name[k]}</button>`).join('')}</div>`).join('');
    const dots = document.createElement('div'); dots.className = 'paddots'; dots.id = 'padDots';
    dots.innerHTML = PAD_PAGES.map((_, i) => `<button type="button" data-pg="${i}" aria-label="Tab page ${i + 1}"></button>`).join('');
    box.after(dots);
    dots.addEventListener('click', e => { const d = e.target.closest('button[data-pg]'); if (!d) return; e.stopPropagation(); padPage(+d.dataset.pg, true); });
    box.addEventListener('scroll', () => padDots(Math.round(box.scrollLeft / Math.max(1, box.clientWidth))), { passive: true });
    requestAnimationFrame(() => padPage(PAD_PAGES.findIndex(pg => pg.includes(padSec)), false));
  }
  box.querySelectorAll('button[data-s]').forEach(b => b.classList.toggle('on', b.dataset.s === padSec));
  if (padTabsSec && padTabsSec !== padSec && $('waveWrap').classList.contains('pad')) padPage(0, true);
  else if (padTabsSec && padTabsSec !== padSec) { const i = PAD_PAGES.findIndex(pg => pg.includes(padSec)), cur = Math.round(box.scrollLeft / Math.max(1, box.clientWidth)); if (i !== cur) padPage(i, true); }
  padTabsSec = padSec;
}
let padTabsSec = '';
function padPage(i, smooth) { const box = $('padSec'); if (i < 0) i = 0;
  // slim header: tabs are one row of words, so bring the chosen tab into view instead of paging
  if ($('waveWrap').classList.contains('pad')) { const a = box.querySelector('button.on') || box.querySelectorAll('.padpg')[i]?.firstElementChild; if (a) { const br = box.getBoundingClientRect(), ar = a.getBoundingClientRect(); if (ar.left < br.left + 4 || ar.right > br.right - 4) box.scrollTo({ left: Math.max(0, box.scrollLeft + ar.left - br.left - 40), behavior: smooth ? 'smooth' : 'auto' }); } return; }
  box.scrollTo({ left: i * box.clientWidth, behavior: smooth ? 'smooth' : 'auto' }); padDots(i); }
function padDots(i) { document.querySelectorAll('#padDots button').forEach((d, j) => d.classList.toggle('on', j === i)); }
rescueInit({ toast, saved: () => { if (vizStyle === 'pad' && padSec === 'notes' && !noteEd?.noteOpen?.()) { padAt = 0; padLoad(); } } });
$('padSec').addEventListener('click', e => { const b = e.target.closest('button[data-s]'); if (!b) return; e.stopPropagation(); padEdit = null; if (b.dataset.s !== 'pt') stopPt(); if (b.dataset.s !== padSec) ptMiniFold(); padSec = b.dataset.s; localStorage.setItem('mp.padsec', padSec); $('padList').scrollTop = 0; if (padSec === 'pt') ptBottom = true; padRender(); });
$('padView').addEventListener('click', e => e.stopPropagation());
$('padList').addEventListener('click', e => {
  if (padSec !== 'write') return; const t = e.target;
  const on = t.closest('[data-jon]'); if (on) { e.preventDefault(); const k = on.dataset.jon; jOn.has(k) ? jOn.delete(k) : jOn.add(k); if (jOn.has(k)) jView = 'on', localStorage.setItem('mp.jview', 'on'); padRender(); return; }
  const v = t.closest('[data-jview]'); if (v) { e.preventDefault(); jView = v.dataset.jview; localStorage.setItem('mp.jview', jView); padRender(); return; }
  const f = t.closest('[data-jfold]'); if (f) { e.preventDefault(); const k = f.dataset.jfold; jFold.has(k) ? jFold.delete(k) : jFold.add(k); padRender(); return; }
  const ad = t.closest('[data-jadd]'); if (ad) { e.preventDefault(); jAdd = ad.dataset.jadd; padRender(); setTimeout(() => $('padList').querySelector('.jaddf input')?.focus(), 30); return; }
  if (t.closest('[data-jnew]')) { e.preventDefault(); const used = prMine().map(m => m.color); jNew = { name: '', color: PR_COLS.find(c => !used.includes(c)) || PR_COLS[0], every: true }; padRender(); setTimeout(() => $('padList').querySelector('.jsheet input')?.focus(), 30); return; }
  if (!jNew) return; const sh = $('padList').querySelector('.jsheet'), nm = () => { jNew.name = sh?.querySelector('input')?.value || jNew.name; };
  const col = t.closest('[data-jcol]'); if (col) { e.preventDefault(); nm(); jNew.color = col.dataset.jcol; padRender(); return; }
  const sg = t.closest('[data-jsug]'); if (sg) { e.preventDefault(); jNew.name = sg.dataset.jsug; padRender(); return; }
  const ev = t.closest('[data-jevery]'); if (ev) { e.preventDefault(); nm(); jNew.every = ev.dataset.jevery === '1'; padRender(); return; }
  if (t.closest('[data-jcancel]')) { e.preventDefault(); jNew = null; padRender(); }
});
$('padList').addEventListener('submit', e => {
  const f = e.target.closest('.jsheet'); if (!f) return; e.preventDefault(); e.stopPropagation();
  const name = (f.querySelector('input').value || '').trim().replace(/\s+/g, ' ').slice(0, 24); if (!name) { toast('Give your practice a name.', true); return; }
  let a = []; try { a = JSON.parse(localStorage.getItem(PR_KEY) || '[]'); } catch {}
  if (a.some(x => x.name.toLowerCase() === name.toLowerCase()) || WK.some(k => WK_N[k].toLowerCase() === name.toLowerCase())) { toast('You already have that practice.', true); return; }
  a.push({ name, color: jNew.color, every: jNew.every, day: dayOf() }); localStorage.setItem(PR_KEY, JSON.stringify(a));
  jOn.add(name); jNew = null; toast(`${name} added. PT will file into it too ✓`, false, 2400); padRender();
}, true);
$('padList').addEventListener('click', e => { const i = e.target.closest('.pdate')?.querySelector('.pdi'); if (i && e.target === i) { try { i.showPicker(); } catch {} } });
$('padList').addEventListener('change', async e => {
  const i = e.target.closest('.pdi'); if (!i || !padData || !i.value) return;
  const x = padData.sweep.find(y => y.id === i.dataset.id); if (!x || x.on_date?.slice(0, 10) === i.value) return;
  const was = x.on_date; x.on_date = i.value; padRender();
  const q = await supabase.from('mind_sweep_items').update({ on_date: i.value, updated_at: new Date().toISOString() }).eq('id', x.id).eq('user_id', user.id);
  if (q.error) { x.on_date = was; padRender(); toast('Could not move it: ' + q.error.message, true); return; }
  const back = async () => { const to = x.on_date; x.on_date = was; padRender(); const z = await supabase.from('mind_sweep_items').update({ on_date: was, updated_at: new Date().toISOString() }).eq('id', x.id).eq('user_id', user.id); if (z.error) { x.on_date = to; padRender(); toast('Could not undo: ' + z.error.message, true); } };
  toast(i.value === padData.day ? 'Moved to today ✓' : `Moved to ${padDay(i.value)} ✓`, false, 6000, { label: 'UNDO', run: back });
});
$('padView').addEventListener('pointerdown', e => e.stopPropagation()); $('padView').addEventListener('pointerup', e => e.stopPropagation());
$('padList').addEventListener('click', async e => {
  const pe = e.target.closest('.pedit'); if (pe) { padEdit = { k: pe.dataset.k, id: pe.dataset.id }; padRender(); const i = $('padList').querySelector('.padedit input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } return; }
  if (e.target.closest('.pcancel')) { padEdit = null; padRender(); return; }
  const tk = e.target.closest('.rrtk'), r = tk?.closest('.prow'); if (!r || !padData || tk.disabled || r.dataset.id === 'new' || Date.now() - padSwAt < 450 || r.closest('.prw.swo')) return;
  // double or triple tap a trigger to do it twice or three times (Kheron): taps are gathered for a moment first
  if (r.dataset.k === 'trig') {
    const id = r.dataset.id; if (padTaps && padTaps.id !== id) { clearTimeout(padTaps.tm); padTaps = null; }
    padTaps = padTaps || { id, n: 0 }; padTaps.n++; clearTimeout(padTaps.tm);
    r.classList.toggle('ptap', padTaps.n > 1); if (padTaps.n > 1) r.dataset.tap = '×' + padTaps.n;
    padTaps.tm = setTimeout(async () => {
      const n = padTaps.n; padTaps = null;
      try { if (n > 1) await padCount(id, n, true); else await padTick('trig', id, true); }
      catch (err) { toast('Could not save to Progress Pad: ' + (err.message || err), true); padRender(); }
    }, 380);
    return;
  }
  tk.disabled = true;
  try { await padTick(r.dataset.k, r.dataset.id, true); }
  catch (err) { toast('Could not save to Progress Pad: ' + (err.message || err), true); tk.disabled = false; }
});
// ---------- swipe left to delete a trigger (from this day) or a to-do (Kheron) ----------
// Swipe a little to show Delete, swipe far to delete at once. Every delete offers UNDO.
let padSw = null, padSwAt = 0;
const swClose = (except) => $('padList').querySelectorAll('.prw.swo').forEach(w => { if (w !== except) { w.classList.remove('swo'); w.style.removeProperty('--sx'); } });
// iPhone Safari/Chrome often cancel pointer events once a finger moves, so touch uses touch events
// (touchmove is not passive, so a sideways swipe can stop the page from taking the gesture).
const swStart = (e, x, y) => {
  if (padMulti) { padSw = null; return; }
  const w = e.target.closest('.prw'); const r = w?.querySelector('.prow[data-k="trig"], .prow[data-k="sweep"]');
  if (!w || !r || e.target.closest('.pedit, .pdate, .egrip, .pswdel, .ptdel, .ppomo, .rrtk, input, select') || padEdit || r.dataset.id === 'new' || e.target === document.activeElement) { if (!e.target.closest('.pswdel')) swClose(); padSw = null; return; }
  swClose(w); const o = w.classList.contains('swo') ? -84 : 0; padSw = { w, k: r.dataset.k, id: r.dataset.id, x, y, dx: o, base: o, on: false };
};
const swMove = (x, y) => {
  const s = padSw; if (!s) return false; const dx = x - s.x, dy = y - s.y;
  if (Math.abs(dx) > 8 || Math.abs(dy) > 8) clearTimeout(s.hold);
  if (!s.on) { if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { padSw = null; return false; } if (Math.abs(dx) < 10) return false; s.on = true; s.w.classList.add('swing'); }
  s.dx = Math.min(0, Math.max(-s.w.clientWidth * 0.9, s.base + dx)); s.w.style.setProperty('--sx', s.dx + 'px'); return true;
};
const swEnd = () => {
  const s = padSw; padSw = null; if (s) clearTimeout(s.hold); if (!s || !s.on) return; padSwAt = Date.now(); s.w.classList.remove('swing');
  if (s.dx < -Math.max(120, s.w.clientWidth * 0.7)) { s.w.style.setProperty('--sx', -s.w.clientWidth + 'px'); setTimeout(() => padDel(s.k, s.id), 160); }
  else if (s.dx < -40) { s.w.classList.add('swo'); s.w.style.setProperty('--sx', '-84px'); }
  else { s.w.classList.remove('swo'); s.w.style.removeProperty('--sx'); }
};
$('padList').addEventListener('pointerdown', e => { if (e.pointerType !== 'touch') swStart(e, e.clientX, e.clientY); });
addEventListener('pointermove', e => { if (e.pointerType !== 'touch') swMove(e.clientX, e.clientY); }, true);
addEventListener('pointerup', e => { if (e.pointerType !== 'touch') swEnd(); }, true); addEventListener('pointercancel', e => { if (e.pointerType !== 'touch') swEnd(); }, true);
$('padList').addEventListener('touchstart', e => { const t = e.touches[0]; if (e.touches.length === 1) swStart(e, t.clientX, t.clientY); else padSw = null; }, { passive: true });
addEventListener('touchmove', e => { const t = e.touches[0]; if (padSw && t && swMove(t.clientX, t.clientY) && e.cancelable) e.preventDefault(); }, { capture: true, passive: false });
addEventListener('touchend', swEnd, true); addEventListener('touchcancel', swEnd, true);
// Select several (Kheron: like the Reminders app). Hold a trigger or to-do, tap others, then delete them together.
function padSelPaint() {
  const L = $('padList'); if (!L) return; L.classList.toggle('selmode', !!padMulti);
  L.querySelectorAll('.prw').forEach(w => { const r = w.querySelector('.prow[data-k="trig"], .prow[data-k="sweep"]'); w.classList.toggle('psel', !!(padMulti && r && padMulti.has(r.dataset.k + ':' + r.dataset.id))); });
  let bar = $('padSelBar');
  if (!padMulti) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'padSelBar'; bar.className = 'pselbar'; document.body.appendChild(bar);
    bar.addEventListener('click', e => { const b = e.target.closest('[data-ps]'); if (!b) return; e.stopPropagation();
      if (b.dataset.ps === 'all') { $('padList').querySelectorAll('.prow[data-k="trig"], .prow[data-k="sweep"]').forEach(r => padMulti.add(r.dataset.k + ':' + r.dataset.id)); padSelPaint(); }
      else if (b.dataset.ps === 'del') { const keys = [...padMulti]; padMulti = null; padSelPaint(); padDelMany(keys); }
      else { padMulti = null; padSelPaint(); } }); }
  const n = padMulti.size;
  bar.innerHTML = `<span class="pseln">${n} selected</span><button type="button" data-ps="all">Select all</button><button type="button" data-ps="del" class="pseldel"${n ? '' : ' disabled'}>Delete${n ? ' ' + n : ''}</button><button type="button" data-ps="x">Cancel</button>`;
}
$('padList').addEventListener('click', e => {
  if (padSelJust) { padSelJust = false; if (e.target.closest('.prw')) { e.preventDefault(); e.stopPropagation(); return; } }
  if (!padMulti) return; const w = e.target.closest('.prw'); const r = w?.querySelector('.prow[data-k="trig"], .prow[data-k="sweep"]'); if (!r) return;
  e.preventDefault(); e.stopPropagation(); const key = r.dataset.k + ':' + r.dataset.id;
  if (padMulti.has(key)) padMulti.delete(key); else padMulti.add(key); padSelPaint(); if (e.target.closest('.rin')) e.target.blur();
}, true);
async function padDelMany(keys) {
  if (!padData || !user || !keys.length) return; const u = user.id, day = padData.day;
  const sIds = keys.filter(k => k.startsWith('sweep:')).map(k => k.slice(6)), tIds = keys.filter(k => k.startsWith('trig:')).map(k => k.slice(5));
  try {
    const sweepBefore = padData.sweep.slice(); let full = [];
    if (sIds.length) {
      full = (await supabase.from('mind_sweep_items').select('*').in('id', sIds).eq('user_id', u)).data || [];
      const q = await supabase.from('mind_sweep_items').delete().in('id', sIds).eq('user_id', u); if (q.error) throw q.error;
      padData.sweep = padData.sweep.filter(y => !sIds.includes(y.id));
    }
    const tUndo = tIds.length ? await padUnplan(tIds) : null;
    padRender(); const n = sIds.length + tIds.length;
    if (!n) return;
    undoToast(`Deleted ${n} item${n === 1 ? '' : 's'}`, async () => {
      if (full.length) { const r = await supabase.from('mind_sweep_items').insert(full); if (r.error) { toast('Could not bring them back: ' + r.error.message, true); return; } }
      if (tUndo) try { await tUndo(); } catch (er) { toast('Could not bring them back: ' + (er.message || er), true); return; }
      padData.sweep = sweepBefore; padRender(); toast('Back ✓', false, 1400);
    });
  } catch (err) { padAt = 0; padLoad(); toast('Could not delete those: ' + (err.message || err), true); }
}
// ---------- Reminders-style editing for every Pad list (Kheron, 19 Dec) ----------
// Triggers, to-dos, Done, Gratitude, Reflections, Quotes, Journal and pillar notes, the same way Sprints work:
// tap the words to edit · Enter = a new row below · Backspace on an empty row deletes it (with Undo) · hold ~half a second, then drag to move.
// Hold a trigger or to-do and let go without moving = select several (as before).
const rrFit = t => { if (!t.isConnected) return; t.style.height = 'auto'; const h = t.scrollHeight; if (h) t.style.height = h + 'px'; else t.style.removeProperty('height'); };
const rrClean = (rk, v) => rk === 'journal' ? String(v || '').replace(/\r/g, '').trim() : String(v || '').replace(/\s*\n\s*/g, ' ').trim();
const rrKey = k => 'mp.ord.' + (k === 'quotes' ? 'quotes' : k + '.' + padData.day);
function rrSorted(key, arr, newFirst) {
  let ord = null; try { ord = JSON.parse(localStorage.getItem('mp.ord.' + key) || 'null'); } catch {}
  if (!Array.isArray(ord) || !ord.length) return arr;
  const at = new Map(ord.map((id, i) => [id, i])), known = arr.filter(x => at.has(x.id)).sort((a, b) => at.get(a.id) - at.get(b.id)), rest = arr.filter(x => !at.has(x.id));
  return newFirst ? [...rest, ...known] : [...known, ...rest];
}
const rrList = rk => rk === 'trig' ? padData.trig : rk === 'sweep' ? padData.sweep : padData[rk];
const rrItem = (rk, id) => rrList(rk)?.find(x => x.id === id);
const rrText = (rk, id) => { const x = rrItem(rk, id); return !x ? '' : rk === 'trig' ? x.name : rk === 'journal' ? jBody(x) : x.title; };
const rrUnit = row => row.closest('.eit, .erow') || row.closest('.prw') || row;
const rrIsUnit = (c, rk) => c.matches(`.rr[data-rk="${rk}"]`) || !!c.querySelector(`.rr[data-rk="${rk}"]`);
const rrSib = (unit, rk, dir) => { let c = unit; while ((c = dir < 0 ? c.previousElementSibling : c.nextElementSibling)) if (rrIsUnit(c, rk)) return c; return null; };
const rrInOf = el => el ? (el.matches('.rin') ? el : el.querySelector('.rin')) : null;
const rrCaret = (t, end) => { const n = end ? t.value.length : 0; try { t.setSelectionRange(n, n); } catch {} };
function rrPlace(arr, id, after) {
  const i = arr.findIndex(x => x.id === id); if (i < 0) return; const [x] = arr.splice(i, 1);
  const j = after ? arr.findIndex(y => y.id === after) : -1; arr.splice(j < 0 ? (after ? arr.length : 0) : j + 1, 0, x);
}
// saves the order: to-dos in mind_sweep_items.sort_order, triggers in this day's plan (plus this device), the writing lists on this device
async function rrSaveOrder(rk) {
  if (rk === 'trig') {
    localStorage.setItem(rrKey('trig'), JSON.stringify(padData.trig.map(t => t.id)));
    const pos = id => padData.trig.findIndex(t => t.id === id);
    await Promise.all((padData.asg || []).filter(a => a.kind === 'trigger' && pos(a.trigger_id) >= 0 && a.position !== pos(a.trigger_id)).map(a => { a.position = pos(a.trigger_id);
      return supabase.from('date_assignments').update({ position: a.position }).eq('user_id', user.id).eq('on_date', padData.day).eq('kind', 'trigger').eq('trigger_id', a.trigger_id); }));
    return;
  }
  if (rk === 'sweep') {
    const ch = [];
    padData.sweep.filter(x => x.status === 'todo').forEach((x, i) => { if (x.sort_order !== i + 1) { x.sort_order = i + 1; ch.push({ id: x.id, user_id: user.id, on_date: String(x.on_date || padData.day).slice(0, 10), title: x.title, status: x.status, priority: x.priority ?? null, sort_order: i + 1 }); } });
    if (ch.length) { const q = await supabase.from('mind_sweep_items').upsert(ch, { onConflict: 'id' }); if (q.error) throw q.error; }
    return;
  }
  localStorage.setItem(rrKey(rk), JSON.stringify(padData[rk].map(x => x.id)));
}
async function rrCreate(rk, v, after) {
  if (rk === 'trig') {
    const name = v.slice(0, 120); await padAddTrig(name);
    const t = padData.trig.find(x => x.name.trim().toLowerCase() === name.toLowerCase()); if (!t) return null;
    rrPlace(padData.trig, t.id, after); await rrSaveOrder('trig'); return t.id;
  }
  if (rk === 'sweep') {
    const a = padData.sweep.find(x => x.id === after);
    const r = await supabase.from('mind_sweep_items').insert({ user_id: user.id, on_date: String(a?.on_date || padData.day).slice(0, 10), title: v.slice(0, 500), status: 'todo', priority: a?.priority || null }).select('id,title,status,on_date,sort_order,priority,updated_at').single();
    if (r.error) throw r.error;
    const i = padData.sweep.findIndex(x => x.id === after); padData.sweep.splice(i < 0 ? 0 : i + 1, 0, r.data); await rrSaveOrder('sweep'); return r.data.id;
  }
  const r = await padSaveText(rk, v, true); if (!r || r.moved) return null; padNewQ = '';
  rrPlace(padData[rk], r.id, after); rrSaveOrder(rk); return r.id;
}
async function rrUpdate(rk, id, v) {
  const x = rrItem(rk, id); if (!x) return; const u = user.id;
  if (rk === 'trig') { const name = v.slice(0, 120), q = await supabase.from('triggers').update({ name, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', u); if (q.error) throw q.error;
    x.name = name; const l = padData.lib?.find(t => t.id === id); if (l) l.name = name; return; }
  if (rk === 'sweep') { const q = await supabase.from('mind_sweep_items').update({ title: v.slice(0, 500), updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', u); if (q.error) throw q.error; x.title = v.slice(0, 500); return; }
  let row = { title: v.slice(0, 500) };
  if (rk === 'journal') { const first = v.split('\n')[0].trim(), title = first.length > 120 ? first.slice(0, 120).replace(/\s+\S*$/, '') + '…' : first; row = { title, notes: v !== title ? v : null }; }
  const q = await supabase.from('writing_entries').update(row).eq('id', id).eq('user_id', u); if (q.error) throw q.error; Object.assign(x, row);
}
async function rrDelete(rk, id) {
  if (rk === 'trig' || rk === 'sweep') return padDel(rk, id);
  const L = rrList(rk), i = L.findIndex(x => x.id === id); if (i < 0) return; const u = user.id;
  const full = await supabase.from('writing_entries').select('*').eq('id', id).eq('user_id', u).single();
  const q = await supabase.from('writing_entries').delete().eq('id', id).eq('user_id', u); if (q.error) throw q.error;
  const [x] = L.splice(i, 1); padRender();
  undoToast(`Deleted: ${x.title}`, async () => {
    const r = await supabase.from('writing_entries').insert(full.data || { id: x.id, user_id: u, on_date: x.on_date || padData.day, kind: rk, title: x.title, notes: x.notes ?? null }).select('id,title,notes,on_date,created_at,kind').single();
    if (r.error) { toast('Could not bring it back: ' + r.error.message, true); return; }
    L.splice(Math.min(i, L.length), 0, r.data); if (rk !== 'journal') rrSaveOrder(rk); padRender(); toast('Back ✓', false, 1400);
  });
}
// pillar notes are one text per pillar: save the lines as they stand on screen
async function rrPilSave(p, ul, undoMsg) {
  const was = pilNotes(p).join('\n'), lines = []; let i = 0;
  [...ul.querySelectorAll(':scope > li.rr')].forEach(li => { const t = li.querySelector('.rin'); if (!t || li.dataset.id === 'new') return; const v = rrClean(p, t.value); if (!v) return; lines.push(v.slice(0, 500)); li.dataset.id = t.dataset.id = String(i); const x = li.querySelector('.pilx'); if (x) x.dataset.i = String(i); i++; });
  await pilSaveNotes({ [p]: lines.join('\n') }, {});
  if (undoMsg) undoToast(undoMsg, async () => { try { await pilSaveNotes({ [p]: was }, {}); padRender(); toast('Back ✓', false, 1400); } catch (er) { toast('Could not bring it back: ' + (er.message || er), true); } });
}
// one save at a time, so a quick "words ⏎ words ⏎" lands in the right order
let rrQp = Promise.resolve();
const rrQ = f => (rrQp = rrQp.then(f).catch(err => { toast('Could not save that: ' + (err.message || err), true); padAt = 0; padLoad(); }));
let rrBusy = false;
const rrAfter = () => { if (!rrH?.on) padRender(); };
async function rrCommit(t, v) {
  const { rk, id } = t.dataset, row = t.closest('.rr');
  if (rk.startsWith('pil:')) { if (id !== 'new' && v === pilNotes(rk.slice(4))[+id]) return; if (id === 'new') row.dataset.id = t.dataset.id = 'p'; const ul = t.closest('ul'); if (ul) await rrPilSave(rk.slice(4), ul); return; }
  if (id !== 'new') { if (v !== rrText(rk, id)) await rrUpdate(rk, id, v); return; }
  row.dataset.id = t.dataset.id = 'saving';
  const prev = rrSib(rrUnit(row), rk, -1), after = rrInOf(prev)?.dataset.id;
  const nid = await rrCreate(rk, v, after && after !== 'new' && after !== 'saving' ? after : '');
  if (!nid) { rrUnit(row).remove(); return; }
  row.dataset.id = t.dataset.id = nid; t.removeAttribute('placeholder'); row.querySelector('.rrtk')?.removeAttribute('disabled');
}
function rrEnter(t) {
  const { rk } = t.dataset, v = rrClean(rk, t.value);
  if (!v) { t.blur(); return; } // Enter on an empty row finishes adding
  if (t.value !== v) t.value = v;
  const unit = rrUnit(t.closest('.rr'));
  unit.insertAdjacentHTML('afterend', rrDraftHtml(rk));
  const nt = rrInOf(unit.nextElementSibling);
  rrBusy = true; nt?.focus(); rrBusy = false; if (nt) rrFit(nt);
  rrQ(() => rrCommit(t, v));
}
function rrBack(t) {
  const { rk, id } = t.dataset, unit = rrUnit(t.closest('.rr')), prev = rrInOf(rrSib(unit, rk, -1)), ul = t.closest('ul');
  rrBusy = true; if (prev) { prev.focus(); rrCaret(prev, true); } else t.blur(); rrBusy = false;
  unit.remove();
  if (rk.startsWith('pil:')) { if (id !== 'new' && ul) rrQ(() => rrPilSave(rk.slice(4), ul, 'Removed from ' + pLbl(rk.slice(4)))); }
  else if (id !== 'new' && id !== 'saving') rrQ(() => rrDelete(rk, id));
  if (!prev) rrAfter();
}
$('padList').addEventListener('keydown', e => {
  const t = e.target.closest?.('.rin'); if (!t) return; e.stopPropagation(); if (e.isComposing) return;
  if (e.key === 'Enter' && !t.classList.contains('rml') && !e.shiftKey) { e.preventDefault(); rrEnter(t); }
  else if (e.key === 'Backspace' && !t.value) { e.preventDefault(); rrBack(t); }
  else if (e.key === 'Escape') t.blur();
}, true);
// some phone keyboards don't send Enter as a key: catch the new line instead
$('padList').addEventListener('input', e => {
  const t = e.target.closest?.('.rin'); if (!t) return;
  if (!t.classList.contains('rml') && t.value.includes('\n')) { if (/insert(LineBreak|Paragraph)/.test(e.inputType || '')) { t.value = t.value.replace(/\n/g, ''); rrEnter(t); return; } t.value = t.value.replace(/\s*\n\s*/g, ' '); }
  rrFit(t);
}, true);
$('padList').addEventListener('focusin', e => { const t = e.target.closest?.('.rin'); if (t) requestAnimationFrame(() => rrFit(t)); });
// leaving a row: save its words, drop it if it was left empty (Undo brings it back)
$('padList').addEventListener('focusout', e => {
  const t = e.target.closest?.('.rin'); if (!t || rrBusy) return; const { rk, id } = t.dataset; if (id === 'saving') return;
  requestAnimationFrame(() => rrFit(t));
  const v = rrClean(rk, t.value), unit = rrUnit(t.closest('.rr')), ul = t.closest('ul');
  if (!v) {
    unit.remove();
    if (rk.startsWith('pil:')) { if (id !== 'new' && ul) rrQ(() => rrPilSave(rk.slice(4), ul, 'Removed from ' + pLbl(rk.slice(4)))).then(rrAfter); else rrAfter(); }
    else if (id !== 'new') rrQ(() => rrDelete(rk, id)).then(rrAfter); else rrAfter();
    return;
  }
  if (id !== 'new' && v === (rk.startsWith('pil:') ? pilNotes(rk.slice(4))[+id] : rrText(rk, id))) { rrAfter(); return; }
  rrQ(() => rrCommit(t, v)).then(rrAfter);
}, true);
['pointerup', 'click'].forEach(ty => $('padList').addEventListener(ty, e => { if (e.target.closest?.('.rin') && !padMulti && !padSelJust) e.stopPropagation(); }, true));
// hold a row ~half a second, then drag it up or down (touch: touch events, so iOS doesn't cancel the drag; mouse: mouse events)
let rrH = null;
function rrHoldStart(e, x, y, kind) {
  if (padMulti || padEdit || rrH) return;
  const row = e.target.closest?.('#padList .rr'); if (!row || row.classList.contains('pj') || row.dataset.id === 'new' || row.dataset.id === 'saving') return;
  if (e.target.closest('button, a, input, select, label')) return;
  const t = row.querySelector('.rin'); if (t && t === document.activeElement) return; // editing: let the finger move the caret
  rrH = { row, unit: rrUnit(row), rk: row.dataset.rk, x0: x, y0: y, kind, on: false, moved: false };
  rrH.tm = setTimeout(() => {
    const H = rrH; if (!H || H.row !== row) return; H.on = true; padDragging = true; padSw = null; swClose();
    const ae = document.activeElement; if (ae?.matches?.('.rin')) ae.blur();
    H.unit.classList.add('drag'); navigator.vibrate?.(15);
  }, 450);
}
function rrHoldMove(x, y, ev) {
  const H = rrH; if (!H) return;
  if (!H.on) { if (Math.hypot(x - H.x0, y - H.y0) > 8) { clearTimeout(H.tm); rrH = null; } return; }
  if (ev.cancelable) ev.preventDefault(); if (Math.hypot(x - H.x0, y - H.y0) > 6) H.moved = true;
  const u = H.unit, box = u.parentElement; if (!box) return;
  for (const r of [...box.children]) {
    if (r === u || !rrIsUnit(r, H.rk)) continue;
    const b = r.getBoundingClientRect(), mid = b.top + b.height / 2, below = u.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (below && y > mid && y < b.bottom) { r.after(u); break; } if (!below && y < mid && y > b.top) { r.before(u); break; }
  }
  const S = padScroller(); if (S) { const lb = S.getBoundingClientRect(); if (y < lb.top + 50) S.scrollTop -= 10; else if (y > lb.bottom - 50) S.scrollTop += 10; }
}
function rrHoldEnd(ev) {
  const H = rrH; if (!H) return; rrH = null; clearTimeout(H.tm); if (!H.on) return;
  padDragging = false; H.unit.classList.remove('drag');
  if (!H.moved) { // hold and let go: select several (triggers and to-dos), like before
    if (H.rk === 'trig' || H.rk === 'sweep') { padSelJust = true; padMulti = new Set([H.rk + ':' + H.row.dataset.id]); padSelPaint(); } else padRender();
    return;
  }
  if (ev?.cancelable) ev.preventDefault(); padSwAt = Date.now();
  const box = H.unit.parentElement, ids = [...box.querySelectorAll(`.rr[data-rk="${H.rk}"]`)].map(r => r.dataset.id).filter(id => id !== 'new' && id !== 'saving');
  rrQ(async () => {
    if (H.rk.startsWith('pil:')) await rrPilSave(H.rk.slice(4), box);
    else { const L = rrList(H.rk), pos = L.map((x, i) => ids.includes(x.id) ? i : -1).filter(i => i >= 0), items = ids.map(id => L.find(x => x.id === id)).filter(Boolean);
      if (items.length === pos.length) pos.forEach((p, k) => { L[p] = items[k]; }); await rrSaveOrder(H.rk); }
    padRender(); toast('Moved ✓', false, 900);
  });
}
$('padList').addEventListener('touchstart', e => { if (e.touches.length > 1) { if (rrH) { clearTimeout(rrH.tm); if (!rrH.on) rrH = null; } return; } const p = e.touches[0]; rrHoldStart(e, p.clientX, p.clientY, 'touch'); }, { capture: true, passive: true });
window.addEventListener('touchmove', e => { if (rrH && e.touches[0]) rrHoldMove(e.touches[0].clientX, e.touches[0].clientY, e); }, { capture: true, passive: false });
window.addEventListener('touchend', e => { if (rrH) rrHoldEnd(e); }, true); window.addEventListener('touchcancel', e => { if (rrH) rrHoldEnd(e); }, true);
$('padList').addEventListener('mousedown', e => { if (e.button) return; rrHoldStart(e, e.clientX, e.clientY, 'mouse'); }, true);
window.addEventListener('mousemove', e => { if (rrH?.kind === 'mouse') rrHoldMove(e.clientX, e.clientY, e); }, true);
window.addEventListener('mouseup', e => { if (rrH?.kind === 'mouse') rrHoldEnd(e); }, true);
$('padList').addEventListener('contextmenu', e => { if (e.target.closest('.rr') && !e.target.matches(':focus')) e.preventDefault(); }, true);
// the click that follows a swipe must not tick the row or open/fold a card
document.addEventListener('click', e => { if (Date.now() - padSwAt < 450 && !e.target.closest('.pswdel')) { e.preventDefault(); e.stopPropagation(); } }, true);
// one-tap delete on trigger rows (Kheron: no need to slide; works for scenario triggers too, that day only, with Undo)
$('padList').addEventListener('click', e => { const b = e.target.closest('.ppomo'); if (!b || padMulti) return; e.preventDefault(); e.stopPropagation(); pomoToggle(b.dataset.id); }, true);
$('padList').addEventListener('click', e => { const b = e.target.closest('.ptdel'); if (!b || padMulti) return; e.preventDefault(); e.stopPropagation(); padDel('trig', b.dataset.id); }, true);
$('padList').addEventListener('click', e => { const b = e.target.closest('.pswdel'); if (!b) return; e.preventDefault(); e.stopPropagation(); const r = b.closest('.prw')?.querySelector('.prow'); if (r) padDel(r.dataset.k, r.dataset.id); }, true);
// Take triggers off the shown day. A trigger that came with a scenario: the scenario is swapped for its other
// triggers one by one on that day only (the saved scenario itself is untouched). Returns an undo.
async function padUnplan(ids) {
  const u = user.id, day = padData.day, asg = padData.asg || [];
  const scen = [...new Set(asg.filter(a => a.kind === 'scenario').map(a => a.scenario_id))];
  const st = scen.length ? ((await supabase.from('scenario_triggers').select('scenario_id,trigger_id,position').eq('user_id', u).in('scenario_id', scen).order('position')).data || []) : [];
  const hit = scen.filter(sid => st.some(x => x.scenario_id === sid && ids.includes(x.trigger_id)));
  const direct = asg.filter(a => a.kind === 'trigger' && ids.includes(a.trigger_id));
  const scRows = asg.filter(a => a.kind === 'scenario' && hit.includes(a.scenario_id));
  const keepScen = scen.filter(sid => !hit.includes(sid)), have = new Set(asg.filter(a => a.kind === 'trigger').map(a => a.trigger_id));
  st.filter(x => keepScen.includes(x.scenario_id)).forEach(x => have.add(x.trigger_id));
  let pos = asg.reduce((m, a) => Math.max(m, a.position || 0), 0); const add = [];
  for (const sc of scRows) for (const x of st.filter(y => y.scenario_id === sc.scenario_id)) if (!ids.includes(x.trigger_id) && !have.has(x.trigger_id)) { have.add(x.trigger_id); add.push({ user_id: u, on_date: day, kind: 'trigger', trigger_id: x.trigger_id, position: ++pos }); }
  let added = [];
  if (add.length) { const r = await supabase.from('date_assignments').insert(add).select('kind,trigger_id,scenario_id,position'); if (r.error) throw r.error; added = r.data || []; }
  if (direct.length) { const q = await supabase.from('date_assignments').delete().eq('user_id', u).eq('on_date', day).eq('kind', 'trigger').in('trigger_id', direct.map(a => a.trigger_id)); if (q.error) throw q.error; }
  if (scRows.length) { const q = await supabase.from('date_assignments').delete().eq('user_id', u).eq('on_date', day).eq('kind', 'scenario').in('scenario_id', scRows.map(a => a.scenario_id)); if (q.error) throw q.error; }
  padData.asg = asg.filter(a => !direct.includes(a) && !scRows.includes(a)).concat(added);
  const before = padData.trig.slice(); padData.trig = padData.trig.filter(t => !ids.includes(t.id));
  return async () => {
    if (added.length) await supabase.from('date_assignments').delete().eq('user_id', u).eq('on_date', day).eq('kind', 'trigger').in('trigger_id', added.map(a => a.trigger_id));
    const back = direct.concat(scRows).map(a => ({ user_id: u, on_date: day, kind: a.kind, trigger_id: a.trigger_id || null, scenario_id: a.scenario_id || null, position: a.position }));
    if (back.length) { const r = await supabase.from('date_assignments').insert(back); if (r.error) throw r.error; }
    padData.asg = asg; padData.trig = before;
  };
}
async function padDel(k, id, quiet) {
  if (!padData || !user) return; const u = user.id, day = padData.day;
  try {
    if (k === 'sweep') {
      const i = padData.sweep.findIndex(y => y.id === id), x = padData.sweep[i]; if (!x) return;
      const full = await supabase.from('mind_sweep_items').select('*').eq('id', id).eq('user_id', u).single();
      const q = await supabase.from('mind_sweep_items').delete().eq('id', id).eq('user_id', u); if (q.error) throw q.error;
      padData.sweep.splice(i, 1); padRender();
      undoToast(`Deleted: ${x.title}`, async () => { const row = full.data || { id: x.id, user_id: u, on_date: x.on_date, title: x.title, status: x.status, sort_order: x.sort_order, priority: x.priority };
        const r = await supabase.from('mind_sweep_items').insert(row).select('id,title,status,on_date,sort_order,priority,updated_at').single(); if (r.error) { toast('Could not bring it back: ' + r.error.message, true); return; }
        padData.sweep.splice(Math.min(i, padData.sweep.length), 0, r.data); padRender(); toast('Back ✓', false, 1400); });
    } else {
      const t = padData.trig.find(y => y.id === id); if (!t) return;
      const undo = await padUnplan([id]); padRender();
      undoToast(`Removed from ${day === dayOf() ? 'today' : 'this day'}: ${t.name}`, async () => { try { await undo(); padRender(); toast('Back ✓', false, 1400); } catch (er) { toast('Could not bring it back: ' + (er.message || er), true); } });
    }
  } catch (err) { padRender(); toast('Could not delete that: ' + (err.message || err), true); }
}
// tick or untick a trigger / Mind Sweep item. Every change offers UNDO for a few seconds (Kheron: grace for accidental ticks)
// ---------- PT notices what else you've done (Kheron): when you tick something or write a win, PT checks your open
// to-dos, today's triggers and sprint steps for ones that this suggests are finished too, and asks before ticking them ----------
const IMP_KINDS = new Set(['done', 'journal', 'reflections', 'gratitude']);
const impNo = new Set(); let impBusy = 0, impTimer = 0, impQueue = [];
function impOpen(skip) {
  if (!padData) return [];
  const out = [], today = dayOf();
  for (const x of padData.sweep || []) if (x.status === 'todo' && (x.on_date || '').slice(0, 10) <= dayShift(today, 7)) out.push({ ref: 'sweep:' + x.id, text: x.title });
  if (padData.day === today) for (const t of padData.trig || []) if (!t.done) out.push({ ref: 'trig:' + t.id, text: t.name });
  for (const x of (spr?.list || []).filter(y => y.data.status !== 'done' && y.data.status !== 'idea')) (x.data.tasks || []).forEach((y, i) => { if (!y.cp && !y.draft && !y.done) out.push({ ref: `sp:${x.id}:${i}`, text: `${y.text} (sprint: ${x.data.name})` }); });
  return out.filter(o => o.ref !== skip && !impNo.has(o.ref) && !impShown().some(m => m.ref === o.ref)).slice(0, 80);
}
function impCheck(text, skip) {
  if (!user || !padData || !text) return;
  impQueue.push({ text: String(text).slice(0, 600), skip }); clearTimeout(impTimer); impTimer = setTimeout(impRun, 1800); // a few ticks in a row go in one ask
}
async function impRun() {
  const q = impQueue.splice(0); if (!q.length) return;
  const open = impOpen(q.map(x => x.skip)); const skips = new Set(q.map(x => x.skip)); const cand = open.filter(o => !skips.has(o.ref)); if (!cand.length) return;
  const my = ++impBusy;
  try {
    const j = await ptAsk({ mode: 'implied', done: q.map(x => x.text), open: cand.map((o, i) => ({ i, text: o.text })) });
    if (my !== impBusy) return;
    const m = (j.matches || []).map(x => ({ ...cand[x.i], why: x.why })).filter(x => x.ref);
    if (m.length) impShow(m, q.map(x => x.text));
  } catch { /* quiet: this is a nice-to-have */ }
}
const impShown = () => [...document.querySelectorAll('#impSheet [data-ref]')].map(el => ({ ref: el.dataset.ref }));
function impShow(list, from) {
  let el = $('impSheet'); if (!el) { el = document.createElement('div'); el.id = 'impSheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'PT noticed'); document.body.appendChild(el); el.addEventListener('click', impClick); }
  const have = new Set(impShown().map(x => x.ref)), rows = list.filter(x => !have.has(x.ref));
  if (!el.innerHTML) el.innerHTML = `<div class="imph"><b>✦ PT noticed</b><button type="button" class="impx" data-imp="close" aria-label="Close">×</button></div><p class="impsub"></p><div class="impl"></div>`;
  el.querySelector('.impsub').textContent = `After “${from[from.length - 1].slice(0, 80)}”, these might be done too:`;
  el.querySelector('.impl').insertAdjacentHTML('beforeend', rows.map(x => `<div class="impr" data-ref="${esc(x.ref)}"><div><span>${esc(x.text.replace(/ \(sprint: .*\)$/, ''))}</span>${x.why ? `<small>${esc(x.why)}</small>` : ''}</div><button type="button" class="impy" data-imp="yes">✓ Done</button><button type="button" class="impn" data-imp="no">Not yet</button></div>`).join(''));
  el.classList.add('on');
}
async function impClick(e) {
  const b = e.target.closest('[data-imp]'); if (!b) return; const el = $('impSheet');
  if (b.dataset.imp === 'close') { el.querySelectorAll('[data-ref]').forEach(r => impNo.add(r.dataset.ref)); el.classList.remove('on'); el.innerHTML = ''; return; }
  const row = b.closest('[data-ref]'), ref = row.dataset.ref; row.remove();
  if (b.dataset.imp === 'no') impNo.add(ref);
  else {
    const [k, id, i] = ref.split(':');
    try {
      if (k === 'sweep' || k === 'trig') await padTick(k, id, false);
      else { const x = spr?.list?.find(y => y.id === id), st = x?.data.tasks?.[+i]; if (st && !st.done) await sprTick(x, st, false); }
      toast('Ticked off ✓ · on your Done list', false, 1800);
    } catch (err) { toast('Could not tick it: ' + (err.message || err), true); }
  }
  if (!el.querySelector('[data-ref]')) { el.classList.remove('on'); el.innerHTML = ''; }
}
async function padTick(k, id, offerUndo) {
  const day = padData.day, u = user.id; let name = '', now = false;
  if (k === 'trig') {
    const t = padData.trig.find(x => x.id === id); if (!t) return;
    const next = !t.done, row = { user_id: u, on_date: day, trigger_id: id, status: next ? 'achieved' : 'todo', times_done: 1, updated_at: new Date().toISOString() };
    const q = await supabase.from('date_trigger_states').upsert(row, { onConflict: 'user_id,on_date,trigger_id' }); if (q.error) throw q.error;
    t.done = next; t.times = next ? 1 : 0; name = t.name; now = next;
    // Kheron: whatever you actually do goes on the Done list too (untick takes it off again)
    const dk = 't:' + id;
    if (now && !padData.done.some(d => d.title === t.name)) { const w = await supabase.from('writing_entries').insert({ user_id: u, on_date: day, kind: 'done', title: t.name.slice(0, 500), notes: 'Trigger · MemoPad' }).select('id,title,created_at').single(); if (!w.error) { padDone[dk] = w.data.id; padData.done.unshift(w.data); } }
    else if (!now && padDone[dk]) { await supabase.from('writing_entries').delete().eq('id', padDone[dk]).eq('user_id', u); padData.done = padData.done.filter(d => d.id !== padDone[dk]); delete padDone[dk]; }
  } else {
    const x = padData.sweep.find(y => y.id === id); if (!x) return;
    const next = x.status === 'todo' ? 'achieved' : 'todo';
    const q = await supabase.from('mind_sweep_items').update({ status: next, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', u); if (q.error) throw q.error;
    x.status = next; name = x.title; now = next === 'achieved';
    if (now) { const w = await supabase.from('writing_entries').insert({ user_id: u, on_date: day, kind: 'done', title: x.title.slice(0, 500), notes: 'Ticked off in MemoPad' }).select('id,title,created_at').single(); if (!w.error) { padDone[id] = w.data.id; padData.done.unshift(w.data); } }
    else if (padDone[id]) { await supabase.from('writing_entries').delete().eq('id', padDone[id]).eq('user_id', u); padData.done = padData.done.filter(d => d.id !== padDone[id]); delete padDone[id]; }
  }
  padRender();
  if (offerUndo && now) impCheck(name, k + ':' + id);
  if (offerUndo) undoToast(now ? `Done ✓ ${name}` : `Unticked: ${name}`, () => padTick(k, id, false).then(() => toast(now ? 'Unticked ✓' : 'Ticked again ✓', false, 1500)).catch(err => toast('Could not undo: ' + (err.message || err), true)));
}
// several taps on a trigger: not done yet → done ×n; already done → n-1 more times (a single tap still unticks)
let padTaps = null;
async function padCount(id, n, offerUndo) {
  const t = padData.trig.find(x => x.id === id); if (!t) return;
  const was = { done: t.done, times: t.times };
  if (!t.done) await padTick('trig', id, false);
  const to = Math.min(999, (was.done ? was.times : 0) + (was.done ? n - 1 : n));
  await padSetTimes(id, to);
  if (offerUndo) undoToast(`Done ✓ ${t.name} ×${to}`, async () => {
    try { if (was.done) await padSetTimes(id, was.times); else await padTick('trig', id, false); toast('Put back ✓', false, 1500); }
    catch (err) { toast('Could not undo: ' + (err.message || err), true); }
  });
}
async function padSetTimes(id, times) {
  const t = padData.trig.find(x => x.id === id); if (!t) return;
  const q = await supabase.from('date_trigger_states').update({ status: 'achieved', times_done: times, updated_at: new Date().toISOString() }).eq('user_id', user.id).eq('on_date', padData.day).eq('trigger_id', id);
  if (q.error) throw q.error;
  t.done = true; t.times = times; padRender();
}
const undoToast = (msg, run) => toast(msg.length > 60 ? msg.slice(0, 58) + '…' : msg, false, 6000, { label: 'UNDO', run });
// ---------- choose triggers: your whole trigger list and scenarios, planned for today or tomorrow ----------
let padPick = null; // { day, lib, scen, mine:Set(trigger ids planned on their own), scOn:Set(scenario ids planned), busy }
const nextDay = d => new Date(new Date(d + 'T12:00:00Z').getTime() + 864e5).toISOString().slice(0, 10);
async function pickLoad(day) {
  const u = user.id; padPick = { ...(padPick || {}), day, loading: true }; padRender();
  const [lib, sc, st, as] = await Promise.all([
    supabase.from('triggers').select('id,name').eq('user_id', u).is('deleted_at', null).order('name'),
    supabase.from('scenarios').select('id,name,emoji').eq('user_id', u).is('deleted_at', null).order('name'),
    supabase.from('scenario_triggers').select('scenario_id,trigger_id,position').eq('user_id', u).order('position'),
    supabase.from('date_assignments').select('id,kind,trigger_id,scenario_id,position').eq('user_id', u).eq('on_date', day),
  ]);
  const err = [lib, sc, st, as].find(r => r.error); if (err) { toast('Could not load your triggers: ' + err.error.message, true); padPick = null; padRender(); return; }
  const inSc = {}; (st.data || []).forEach(x => (inSc[x.scenario_id] = inSc[x.scenario_id] || []).push(x.trigger_id));
  padPick = { day, lib: lib.data || [], scen: (sc.data || []).map(x => ({ ...x, ids: inSc[x.id] || [] })), rows: as.data || [], q: padPick?.q || '' };
  padRender();
}
// your other triggers, grouped by the scenario they belong to (Kheron: categorised), the rest under "Other"
function pickGroups(rest) {
  const g = new Map(), left = new Set(rest.map(t => t.id)), byId = Object.fromEntries(rest.map(t => [t.id, t]));
  padPick.scen.forEach(x => { const ts = x.ids.filter(id => left.has(id)).map(id => byId[id]); ts.forEach(t => left.delete(t.id)); if (ts.length) g.set(`${esc(x.emoji || '⭐')} ${esc(x.name)}`, ts); });
  if (left.size) g.set('Other', rest.filter(t => left.has(t.id)));
  return [...g];
}
function pickPart() {
  const P = padPick, today = dayOf(), tmw = nextDay(today), dayName = P.day === today ? 'today' : P.day === tmw ? 'tomorrow' : padDay(P.day);
  if (P.loading || !P.lib) return padH('Plan your day') + '<div class="pempty">Loading your triggers…</div>';
  const mine = new Set(P.rows.filter(r => r.kind === 'trigger').map(r => r.trigger_id)), scOn = new Set(P.rows.filter(r => r.kind === 'scenario').map(r => r.scenario_id));
  const viaSc = {}; P.scen.filter(x => scOn.has(x.id)).forEach(x => x.ids.forEach(id => { viaSc[id] = viaSc[id] || x.name; }));
  const byId = Object.fromEntries(P.lib.map(t => [t.id, t]));
  const planned = [...new Set([...Object.keys(viaSc), ...mine])].filter(id => byId[id]);
  const rest = P.lib.filter(t => !mine.has(t.id) && !viaSc[t.id]);
  return `<div class="phrow">${padH('Plan your day')}<button type="button" class="pkopen on" data-pk="close">Done</button></div>
    <div class="pkday pkweek">${Array.from({ length: PAD_PLAN_DAYS }, (_, i) => dayShift(dayOf(), i)).map((d, i) => `<button type="button" data-pk="day" data-d="${d}" class="${P.day === d ? 'on' : ''}">${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</button>`).join('')}</div>
    <button type="button" class="pkpt" data-pk="pt">✦ Plan ${dayName} with PT<small>PT asks you three quick questions and sets it all up</small></button>
    ${P.scen.length ? `<div class="ph">Pick a scenario</div><div class="pkcards">${P.scen.map(x => { const on = scOn.has(x.id); return `<button type="button" data-pk="sc" data-id="${x.id}" class="pkcard${on ? ' on' : ''}"><span class="pke">${esc(x.emoji || '⭐')}</span><b>${esc(x.name)}</b><small>${x.ids.length} trigger${x.ids.length === 1 ? '' : 's'}${on ? ' · planned ✓' : ''}</small></button>`; }).join('')}</div>` : ''}
    <button type="button" class="pkmore" data-pk="more">${P.more ? '− Hide your other triggers' : '＋ Add another trigger'}</button>
    ${P.more ? `<input type="search" class="pkq" placeholder="Search your triggers…" value="${esc(P.q)}" autocomplete="off"><div class="pkselh"><span>Tap as many as you like, then add them together.</span>${rest.length ? `<button type="button" data-pk="selall">${P.sel?.size && rest.every(t => P.sel.has(t.id)) ? 'Clear' : 'Select all'}</button>` : ''}</div><div class="pklist">${pickGroups(rest).map(([g, ts]) => `<div class="pkgrp"><div class="pkgh"><span>${g}</span><button type="button" data-pk="selgrp" data-ids="${ts.map(t => t.id).join(',')}">${ts.every(t => P.sel?.has(t.id)) ? 'Clear' : 'All'}</button></div>${ts.map(t => { const on = P.sel?.has(t.id); return `<button type="button" class="prow pkrow pksel${on ? ' on' : ''}" data-pk="sel" data-id="${t.id}" data-n="${esc(t.name.toLowerCase())}" aria-pressed="${on ? 'true' : 'false'}"><span class="ptk"></span><span class="ptx">${esc(t.name)}</span></button>`; }).join('')}</div>`).join('') || '<div class="pempty">Every trigger is already planned.</div>'}</div>${P.sel?.size ? `<button type="button" class="pkaddsel" data-pk="addsel">Add ${P.sel.size} trigger${P.sel.size === 1 ? '' : 's'} to ${esc(dayName)}</button>` : ''}` : ''}
    <div class="ph">Planned for ${esc(dayName)} · ${planned.length}</div>
    ${planned.map(id => { const via = !mine.has(id) && viaSc[id]; return `<button type="button" class="prow pkrow done${via ? ' via' : ''}" data-pk="${via ? 'via' : 't'}" data-id="${id}"><span class="ptk"></span><span class="ptx">${esc(byId[id].name)}</span>${via ? `<span class="pct">in ${esc(via)}</span>` : '<span class="pct">tap to remove</span>'}</button>`; }).join('') || '<div class="pempty">Nothing planned yet. Pick a scenario above, or add triggers below.</div>'}`;
}
$('padList').addEventListener('input', e => { const q = e.target.closest('.pkq'); if (!q || !padPick) return; padPick.q = q.value; const v = q.value.trim().toLowerCase(); $('padList').querySelectorAll('.pkrow').forEach(r => r.hidden = !!v && !r.dataset.n.includes(v)); $('padList').querySelectorAll('.pkgrp').forEach(g => g.hidden = !g.querySelector('.pkrow:not([hidden])')); });
$('padList').addEventListener('click', async e => {
  const b = e.target.closest('[data-pk]'); if (!b || !user) return; e.stopPropagation(); const a = b.dataset.pk;
  if (a === 'open') { pickLoad(padData?.day || dayOf()); return; }
  if (a === 'close') { padPick = null; padAt = 0; padLoad(); return; }
  if (a === 'day') { pickLoad(b.dataset.d); return; }
  if (a === 'via') { toast('That one comes with the scenario. Tap the scenario card to take the whole set off.', false, 2600); return; }
  if (a === 'more') { padPick.more = !padPick.more; padRender(); if (padPick.more) $('padList').querySelector('.pkq')?.focus({ preventScroll: true }); return; }
  if (a === 'pt') { const d = padPick.day, t = d === (padData?.day || dayOf()) ? 'today' : 'tomorrow'; padPick = null; ptPlan(`Plan ${t} with me`); return; }
  // Pick several triggers, then add them all at once (Kheron: "select multiple triggers")
  if (a === 'sel' || a === 'selall' || a === 'selgrp') {
    const P = padPick; if (!P) return; P.sel = P.sel || new Set();
    if (a === 'sel') { const id = b.dataset.id; P.sel.has(id) ? P.sel.delete(id) : P.sel.add(id); navigator.vibrate?.(5); }
    else if (a === 'selgrp') { const ids = b.dataset.ids.split(','), all = ids.every(id => P.sel.has(id)); ids.forEach(id => all ? P.sel.delete(id) : P.sel.add(id)); navigator.vibrate?.(5); }
    else { const shown = [...$('padList').querySelectorAll('.pksel')].filter(r => !r.hidden).map(r => r.dataset.id); const all = shown.length && shown.every(id => P.sel.has(id)); shown.forEach(id => all ? P.sel.delete(id) : P.sel.add(id)); }
    const y = window.scrollY, l = $('padList').querySelector('.pklist'), ls = l?.scrollTop || 0; padRender();
    const l2 = $('padList').querySelector('.pklist'); if (l2) l2.scrollTop = ls; window.scrollTo(0, y);
    const q = $('padList').querySelector('.pkq'); if (q && P.q) q.dispatchEvent(new Event('input', { bubbles: true })); return;
  }
  if (a === 'addsel') {
    const P = padPick; if (!P?.sel?.size || P.busy) return; P.busy = true; b.disabled = true;
    const ids = [...P.sel].filter(id => !P.rows.some(r => r.kind === 'trigger' && r.trigger_id === id)); let pos = P.rows.reduce((m, x) => Math.max(m, x.position), -1);
    try {
      const r = await supabase.from('date_assignments').insert(ids.map(id => ({ user_id: user.id, on_date: P.day, kind: 'trigger', trigger_id: id, position: ++pos }))).select('id,kind,trigger_id,scenario_id,position');
      if (r.error) throw r.error; P.rows.push(...(r.data || [])); P.sel = new Set(); P.q = ''; navigator.vibrate?.(10);
      toast(`${ids.length} trigger${ids.length === 1 ? '' : 's'} added ✓`, false, 1800);
    } catch (err) { toast('Could not add those: ' + (err.message || err), true); }
    P.busy = false; padRender(); return;
  }
  const P = padPick; if (!P || P.busy) return; P.busy = true; b.disabled = true; const u = user.id, id = b.dataset.id;
  try {
    const kind = a === 'sc' ? 'scenario' : 'trigger', col = a === 'sc' ? 'scenario_id' : 'trigger_id', ex = P.rows.find(r => r.kind === kind && r[col] === id);
    if (ex) { const r = await supabase.from('date_assignments').delete().eq('id', ex.id).eq('user_id', u); if (r.error) throw r.error; P.rows = P.rows.filter(x => x !== ex); }
    else { const pos = P.rows.reduce((m, x) => Math.max(m, x.position), -1) + 1; const r = await supabase.from('date_assignments').insert({ user_id: u, on_date: P.day, kind, [col]: id, position: pos }).select('id,kind,trigger_id,scenario_id,position').single(); if (r.error) throw r.error; P.rows.push(r.data); navigator.vibrate?.(8); }
  } catch (err) { toast('Could not change that: ' + (err.message || err), true); }
  P.busy = false; padRender(); const q = $('padList').querySelector('.pkq'); if (q && P.q) q.dispatchEvent(new Event('input', { bubbles: true }));
}, true);
// notes search: every word, as you type (title, text, #tags, folder); folders and tags filter the list; a row opens the note
$('padList').addEventListener('input', e => { if (!e.target.closest('.pnq') || !padData?.notes) return; padNoteQ = e.target.value; notesRefresh(); });
$('padList').addEventListener('click', e => {
  if (!padData?.notes || !user) return;
  const f = e.target.closest('[data-nf]'), t = e.target.closest('[data-nt]'), b = e.target.closest('[data-open]');
  if (!f && !t && !b) return; e.preventDefault(); e.stopPropagation();
  if (f) { let v = f.dataset.nf; if (v === '+') { v = (prompt('New folder name') || '').trim().slice(0, 40); if (!v) return; folderAdd(v); }
    padNoteF = v; localStorage.setItem('mp.nfolder', v); padRender(); return; }
  if (t) { padNoteT = padNoteT === t.dataset.nt ? '' : t.dataset.nt; padRender(); return; }
  noteOpenEd(b.dataset.open);
}, true);
// Eisenhower: hold the grip and drag a task into a box. A tap on the grip shows the four boxes to choose from instead.
let eDrag = null;
$('padList').addEventListener('pointerdown', e => {
  const g = e.target.closest('.egrip'); if (!g || !padData) return; e.preventDefault();
  eDrag = { id: g.dataset.eg, x: e.clientX, y: e.clientY, pid: e.pointerId, moved: false, src: g.closest('.eit, .erow') };
  try { g.setPointerCapture(e.pointerId); } catch {}
});
$('padList').addEventListener('click', e => { if (e.target.closest('.egrip')) { e.preventDefault(); e.stopPropagation(); } }, true);
const eOver = (x, y) => { const t = document.elementFromPoint(x, y); return t && $('padList').contains(t) ? t.closest('[data-q]') : null; };
addEventListener('pointermove', e => {
  const d = eDrag; if (!d || e.pointerId !== d.pid) return;
  if (!d.moved) {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    d.moved = true; padDragging = true; eisPick = '';
    const it = padData.sweep.find(y => y.id === d.id); d.ghost = document.createElement('div'); d.ghost.className = 'eghost'; d.ghost.textContent = it ? it.title : ''; document.body.appendChild(d.ghost);
    d.src?.classList.add('dragging'); $('padList').classList.add('dragmode'); navigator.vibrate?.(8);
  }
  e.preventDefault(); d.ghost.style.transform = `translate(${e.clientX}px,${e.clientY}px) translate(-50%,-130%)`;
  const t = eOver(e.clientX, e.clientY); $('padList').querySelectorAll('.over').forEach(n => n !== t && n.classList.remove('over')); t?.classList.add('over');
  // near the top or bottom of the pad, scroll it so far boxes can be reached
  const L = $('padList'), r = L.getBoundingClientRect(); if (e.clientY < r.top + 50) L.scrollTop -= 12; else if (e.clientY > r.bottom - 50) L.scrollTop += 12;
}, { passive: false });
function eEnd(e) {
  const d = eDrag; if (!d || e.pointerId !== d.pid) return; eDrag = null;
  if (!d.moved) { eisPick = eisPick === d.id ? '' : d.id; padRender(); return; }
  const t = e.type === 'pointerup' ? eOver(e.clientX, e.clientY) : null;
  d.ghost?.remove(); d.src?.classList.remove('dragging'); $('padList').classList.remove('dragmode'); $('padList').querySelectorAll('.over').forEach(n => n.classList.remove('over'));
  padDragging = false; if (t) eisSet(d.id, t.dataset.q); else padRender();
}
addEventListener('pointerup', eEnd, true); addEventListener('pointercancel', eEnd, true);
$('padList').addEventListener('click', e => { const b = e.target.closest('[data-eq]'); if (!b) return; e.stopPropagation(); eisSet(b.dataset.id, b.dataset.eq); });
// talk instead of typing: the phone's own speech-to-text fills the box, then you press Add
let padRec = null;
function padMicStop() { if (padRec) { try { padRec.stop(); } catch { } } }
$('padList').addEventListener('click', e => {
  const b = e.target.closest('.pmic'); if (!b || !SpeechRec) return; e.preventDefault();
  if (padRec) { padMicStop(); return; }
  const f = b.closest('.padadd'), inp = f.querySelector('input, textarea'), start = inp.value.trim();
  const rec = new SpeechRec(); rec.lang = navigator.language || 'en-GB'; rec.interimResults = true; rec.continuous = true;
  rec.onresult = ev => { let t = ''; for (let i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript; inp.value = ((start ? start + ' ' : '') + t.trim()).slice(0, inp.maxLength > 0 ? inp.maxLength : 500); };
  rec.onerror = ev => { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') toast('Allow the microphone to talk your entry in.', true); };
  const aS = navigator.audioSession, was = aS?.type; try { if (aS) aS.type = 'play-and-record'; } catch {} // 'playback' (set for beats) blocks the iPhone mic
  rec.onend = () => { try { if (aS) aS.type = was && was !== 'play-and-record' ? was : 'auto'; } catch {} padRec = null; b.classList.remove('on'); f.classList.remove('listening'); if (f.classList.contains('pilpt') && inp.value.trim() && f.isConnected) { f.requestSubmit(); return; } if (inp.value.trim()) inp.focus({ preventScroll: true }); };
  try { rec.start(); padRec = rec; b.classList.add('on'); f.classList.add('listening'); inp.placeholder = 'Listening… tap the mic again to stop'; } catch { toast('Could not start the microphone.', true); }
});
// reward: the whole screen goes green with "Done" for a moment whenever something gets done (tap to close early)
// a quiet note, no full-screen flash (Kheron found the green flash too much)
function doneFlash() { toast('Done ✓', false, 1500); }
// save one line into a section (used by hold-to-talk). quiet = no toast (Save all shows its own)
// add one trigger to the day shown: picks it from your library if the name matches, otherwise saves it as a new trigger
async function padAddTrig(text) {
  const u = user.id, day = padData.day, name = text.trim().slice(0, 120), lib = padData.lib || (padData.lib = []);
  let t = lib.find(x => x.name.trim().toLowerCase() === name.toLowerCase());
  if (!t) { const r = await supabase.from('triggers').insert({ user_id: u, name, emoji: null }).select('id,name').single(); if (r.error) throw r.error; t = r.data; lib.push(t); lib.sort((a, b) => a.name.localeCompare(b.name)); }
  if (padData.trig.some(x => x.id === t.id)) { toast(`${t.name} is already on ${dayWord()}`, false, 2000); return; }
  const r = await supabase.from('date_assignments').insert({ user_id: u, on_date: day, kind: 'trigger', trigger_id: t.id, position: padData.trig.length }); if (r.error) throw r.error;
  padData.trig.push({ id: t.id, name: t.name, done: false, times: 0 }); toast(`Added to ${dayWord()} ✓`, false, 1800);
}
// a line typed in Done, Gratitude or Reflect that is wrapped in quote marks (optionally "– who said it") is a quote, so it goes to Quotes
const QUOTE_RE = /^\s*["“”‘’'](.{3,}?)["“”‘’']\s*(?:[-–—~,]\s*[^\n]{1,80})?\s*$/s;
const asQuote = (kind, text) => ['done', 'gratitude', 'reflections'].includes(kind) && QUOTE_RE.test(String(text || ''));
async function padSaveText(kind, text, quiet) {
  if (kind === 'trig') { await padAddTrig(text); return; }
  if (!padData || !user) throw new Error('Sign in first');
  text = String(text || '').trim(); if (!text) return; const day = padData.day, u = user.id;
  if (kind === 'sweep') { const r = await supabase.from('mind_sweep_items').insert({ user_id: u, on_date: day, title: text.slice(0, 500), status: 'todo' }).select('id,title,status,on_date,sort_order,priority,updated_at').single(); if (r.error) throw r.error; padData.sweep.unshift(r.data); if (!quiet) toast('Added to your Mind Sweep ✓', false, 2200); return { t: 'mind_sweep_items', id: r.data.id }; }
  if (!PAD_WRITE[kind]) throw new Error('Unknown section');
  const moved = asQuote(kind, text); if (moved) kind = 'quotes';
  let title = text.slice(0, 500), notes = kind === 'quotes' ? 'Added in MemoPad' : null;
  if (kind === 'journal') { const first = text.split('\n')[0].trim(); title = first.length > 120 ? first.slice(0, 120).replace(/\s+\S*$/, '') + '…' : first; notes = text !== title ? text : null; }
  const r = await supabase.from('writing_entries').insert({ user_id: u, on_date: day, kind, title, notes }).select('id,title,notes,on_date,created_at').single(); if (r.error) throw r.error;
  padData[kind].unshift(r.data); if (IMP_KINDS.has(kind)) impCheck(text); if (kind !== 'done') padNewQ = r.data.id; if (kind === 'done') doneFlash(); if (!quiet && kind !== 'done') toast((kind === 'done' ? 'Nice one. ' : '') + PAD_WRITE[kind] + ' ✓', false, 2200);
  if (moved) toast('That looks like a quote, so it’s in your Quotes ✓', false, 2600);
  return { t: 'writing_entries', id: r.data.id, moved };
}
// PT across the pillars: open a pillar's box (and start listening), remove a note, send to PT and save what it sorted
$('padList').addEventListener('click', e => {
  const m = e.target.closest('[data-pm]');
  if (m) { e.preventDefault(); e.stopPropagation(); const p = m.dataset.pm; padMicStop(); pilPt.open = pilPt.open === p ? '' : p; padRender();
    if (pilPt.open) { const f = $('padList').querySelector(`.pilone[data-p="${p}"]`); const mic = f?.querySelector('.pmic'); if (mic) mic.click(); else f?.querySelector('input')?.focus(); } return; }
  const x = e.target.closest('[data-px]'); if (!x || !padData || !user) return; e.preventDefault(); e.stopPropagation();
  const p = x.dataset.px, ns = pilNotes(p); ns.splice(+x.dataset.i, 1); pilSaveNotes({ [p]: ns.join('\n') }, {}).then(() => padRender()).catch(err => toast('Could not remove that: ' + (err.message || err), true));
}, true);
async function pilSaveNotes(notes, ratings) {
  const now = new Date().toISOString(), ps = [...new Set([...Object.keys(notes), ...Object.keys(ratings)])];
  // rating can't be empty in pillar_entries: an unrated pillar keeps the website's default of 5 until you slide it
  const rows = ps.map(p => ({ user_id: user.id, on_date: padData.day, pillar_id: p, rating: ratings[p] || padData.pillars[p] || 5, notes: (p in notes ? notes[p] : padData.pnotes?.[p] || '') || null, updated_at: now }));
  const q = await supabase.from('pillar_entries').upsert(rows, { onConflict: 'user_id,on_date,pillar_id' }); if (q.error) throw q.error;
  padData.pnotes = padData.pnotes || {}; rows.forEach(r => { padData.pillars[r.pillar_id] = r.rating; padData.pnotes[r.pillar_id] = r.notes || ''; });
}
async function pilAsk(text, focus) {
  pilPt.busy = focus || 'all'; padRender();
  try {
    const cur = Object.fromEntries(PILLARS.map(p => [p, { rating: padData.pillars[p] ?? null, notes: pilNotes(p) }]));
    const j = await ptAsk({ mode: 'pillars', text, focus, pillars: cur, now: new Date().toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'long', hour: '2-digit', minute: '2-digit' }) });
    const notes = {}, ratings = {}, have = p => notes[p] || (notes[p] = pilNotes(p));
    (j.items || []).forEach(it => { if (!PILLARS.includes(it.pillar)) return; if (it.text && !have(it.pillar).some(n => n.toLowerCase() === it.text.toLowerCase())) have(it.pillar).push(it.text); if (it.rating >= 1) ratings[it.pillar] = it.rating; });
    const by = {}; Object.keys(notes).forEach(p => { notes[p] = notes[p].join('\n'); });
    if (Object.keys(notes).length || Object.keys(ratings).length) await pilSaveNotes(notes, ratings);
    // anything that also belongs elsewhere (a journal thought, a win, an idea…) is filed there too
    const AK = { journal: 'journal', reflections: 'reflections', gratitude: 'gratitude', quotes: 'quotes', done: 'done', todo: 'sweep' }, alsoTo = [];
    for (const a of j.also || []) {
      try {
        if (a.kind === 'idea') { const r = await supabase.from('memopad_notes').insert({ user_id: user.id, title: a.text.slice(0, 200), body: a.text.length > 200 ? a.text : null }); if (r.error) throw r.error; alsoTo.push('Notes'); }
        else if (AK[a.kind]) { await padSaveText(AK[a.kind], a.text, true); alsoTo.push(a.kind === 'todo' ? 'To-do list' : ({ journal: 'Journal', reflections: 'Reflections', gratitude: 'Gratitude', quotes: 'Quotes', done: 'Done list' })[a.kind]); }
      } catch {}
    }
    (j.items || []).forEach(it => { by[it.pillar] = (by[it.pillar] || 0) + 1; });
    const where = Object.entries(by).map(([p, n]) => `${pLbl(p)}${n > 1 ? ' ×' + n : ''}`).join(', ');
    pilPt.reply = j.reply || (where ? `Saved to ${where}.` : 'I couldn’t find anything to file there.');
    const also = [...new Set(alsoTo)].join(', ');
    if (where || also) toast(`Saved to ${[where, also && 'also ' + also].filter(Boolean).join(' · ')} ✓`, false, 2600);
    pilPt.busy = ''; pilPt.open = ''; padRender(); return true;
  } catch (err) { pilPt.busy = ''; padRender(); toast('PT couldn’t sort that: ' + (err.message || err), true); return false; }
}
// why did it move? one line (typed or said), saved as "↑ 6→8 · 14:05 · reason" in that pillar's notes
var pilWhy = null;
const pilWhyBox = p => { const w = pilWhy, up = w.to > w.from;
  return `<form class="padadd pilwhy ${up ? 'up' : 'dn'}" data-p="${p}"><span class="pwlab">${up ? '↑' : '↓'} ${w.from}→${w.to} · why?</span><input type="text" maxlength="300" placeholder="${up ? 'What lifted it?' : 'What brought it down?'}" enterkeyhint="done" autocomplete="off">${SpeechRec ? `<button type="button" class="pmic" aria-label="Say why">${PAD_MIC}</button>` : ''}<button type="submit">Save</button><button type="button" class="pwskip" data-pwskip="1" aria-label="Skip">✕</button></form>`; };
$('padList').addEventListener('click', e => { if (!e.target.closest('[data-pwskip]')) return; e.preventDefault(); e.stopPropagation(); padMicStop(); pilWhy = null; padRender(); }, true);
$('padList').addEventListener('submit', async e => {
  const f = e.target.closest('.pilwhy'); if (!f) return;
  e.preventDefault(); e.stopImmediatePropagation(); padMicStop();
  const inp = f.querySelector('input'), text = inp.value.trim(), w = pilWhy; if (!text || !w || !padData || !user) return; inp.disabled = true;
  const line = `${w.to > w.from ? '↑' : '↓'} ${w.from}→${w.to} · ${ckTime(Date.now())} · ${text.slice(0, 300)}`;
  try { await pilSaveNotes({ [w.p]: [...pilNotes(w.p), line].join('\n') }, {}); pilWhy = null; padRender(); toast(`Saved to ${pLbl(w.p)} ✓`, false, 1600); }
  catch (err) { inp.disabled = false; toast('Could not save that: ' + (err.message || err), true); }
});
$('padList').addEventListener('submit', async e => {
  const f = e.target.closest('.pilpt'); if (!f) return;
  e.preventDefault(); e.stopImmediatePropagation(); padMicStop();
  if (!padData || !user || pilPt.busy) return;
  const inp = f.querySelector('input, textarea'), text = inp.value.trim(); if (!text) return;
  const ok = await pilAsk(text.slice(0, 3000), f.dataset.p || '');
  if (!ok) { const again = $('padList').querySelector(f.dataset.p ? `.pilone[data-p="${f.dataset.p}"] input` : '.pilpt textarea'); if (again) again.value = text; }
});
// add to Mind Sweep, Done, Gratitude, Reflections or Quotes, straight into the Progress Pad
$('padList').addEventListener('submit', async e => {
  e.preventDefault(); e.stopPropagation();
  const sa = e.target.closest('.spadd');
  if (sa && spr?.list) { const inp = sa.querySelector('input'), text = inp.value.trim(); const x = spr.list.find(y => y.id === sa.dataset.id); if (!text || !x) return; const t = x.data.tasks || (x.data.tasks = []); const at = t.findIndex(y => y.draft); t.splice(at < 0 ? t.length : at, 0, { text: text.slice(0, 160) }); inp.value = ''; padRender(); $('padList').querySelector(`.spadd[data-id="${x.id}"] input`)?.focus({ preventScroll: true }); await sprSave(x); return; }
  const sf = e.target.closest('.padadd[data-k="sprint"]');
  if (sf && spr?.list) { const inp = sf.querySelector('input'), text = inp.value.trim(); if (!text) return; inp.disabled = true; try { await sprCreate(text.slice(0, 120)); inp.value = ''; } catch (err) { toast('Could not start the sprint: ' + (err.message || err), true); } inp.disabled = false; return; }
  const ed = e.target.closest('.padedit');
  if (ed && padData && user) {
    const inp = ed.querySelector('input'), text = inp.value.trim().slice(0, 500), k = ed.dataset.k, id = ed.dataset.id; if (!text) return; inp.disabled = true;
    const q = k === 'sweep' ? await supabase.from('mind_sweep_items').update({ title: text, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.id) : await supabase.from('writing_entries').update({ title: text }).eq('id', id).eq('user_id', user.id);
    if (q.error) { toast('Could not save that change: ' + q.error.message, true); inp.disabled = false; return; }
    const list = k === 'sweep' ? padData.sweep : padData[k] || [], it = list.find(x => x.id === id); if (it) it.title = text;
    padEdit = null; padRender(); toast('Saved ✓', false, 1500); return;
  }
  padMicStop();
  const f = e.target.closest('.padadd'); if (!f || !padData || !user) return;
  const inp = f.querySelector('input, textarea'); let text = inp.value.trim(); if (!text) return;
  if (f.dataset.tag && !text.toLowerCase().includes(f.dataset.tag)) text += ' ' + f.dataset.tag; // your own practice: a journal entry with its #tag
  let kind = f.dataset.k; const day = padData.day, u = user.id, moved = asQuote(kind, text); if (moved) kind = 'quotes'; inp.disabled = true;
  try {
    if (kind === 'trig') { await padAddTrig(text); inp.value = ''; inp.disabled = false; padFocus = true; padRender(); return; }
    if (kind === 'sweep') { const r = await supabase.from('mind_sweep_items').insert({ user_id: u, on_date: day, title: text.slice(0, 500), status: 'todo' }).select('id,title,status,on_date,sort_order,priority,updated_at').single(); if (r.error) throw r.error; padData.sweep.unshift(r.data); toast('Added to your Mind Sweep ✓', false, 2200); }
    else { let title = text.slice(0, 500), notes = kind === 'quotes' ? 'Added in MemoPad' : null;
      if (kind === 'journal') { const first = text.split('\n')[0].trim(); title = first.length > 120 ? first.slice(0, 120).replace(/\s+\S*$/, '') + '…' : first; notes = text !== title ? text : null; }
      const r = await supabase.from('writing_entries').insert({ user_id: u, on_date: day, kind, title, notes }).select('id,title,notes,on_date,created_at').single(); if (r.error) throw r.error; padData[kind].unshift(r.data); if (IMP_KINDS.has(kind)) impCheck(text); if (kind !== 'done') padNewQ = r.data.id; if (kind === 'done') doneFlash(); else toast(moved ? 'That looks like a quote, so it’s in your Quotes ✓' : PAD_WRITE[kind] + ' ✓', false, 2600); }
    inp.value = ''; padFocus = true; padRender();
  } catch (err) { toast('Could not save to Progress Pad: ' + (err.message || err), true); inp.disabled = false; }
});
// rate the six Life Pillars: saves when you let go of the slider
$('padList').addEventListener('input', e => { const r = e.target.closest('input[type=range][data-p]'); if (!r) return; const l = r.closest('.ppil'); l.classList.remove('unset'); const o = padData?.checkins?.[0]?.ratings?.[r.dataset.p], v = +r.value; l.querySelector('em').innerHTML = v + (o != null ? (v > o ? `<i class="pchg up">↑${v - o}</i>` : v < o ? `<i class="pchg dn">↓${o - v}</i>` : '<i class="pchg eq">=</i>') : '');
  const ring = $('padList').querySelector('.pnring'); if (ring && padData) { const keep = padData.pillars[r.dataset.p]; padData.pillars[r.dataset.p] = v; ring.outerHTML = pilRing(false); padData.pillars[r.dataset.p] = keep; } });
// saves as soon as you let go (change), with a short-pause fallback while sliding and on finger lift,
// because iPhone doesn't always fire 'change' on a slider. The whole Pad then refreshes (ring, week trend, other tabs).
const pilSaved = {}, pilTimer = {}, pilStart = {}; let pilDirty = false;
async function pilCommit(r, quiet) {
  if (!r || !padData || !user) return; const p = r.dataset.p, v = +r.value;
  clearTimeout(pilTimer[p]);
  if (pilSaved[p] === v && padData.pillars[p] === v) { if (!quiet && (pilDirty || p in pilStart)) { const had = p in pilStart && pilStart[p] !== v; pilFinish(p, v, !had); } return; }
  const was = padData.pillars[p]; if (!(p in pilStart)) pilStart[p] = was ?? null; padData.pillars[p] = v; pilSaved[p] = v;
  const q = await supabase.from('pillar_entries').upsert({ user_id: user.id, on_date: padData.day, pillar_id: p, rating: v, updated_at: new Date().toISOString() }, { onConflict: 'user_id,on_date,pillar_id' });
  if (q.error) { padData.pillars[p] = was; delete pilSaved[p]; toast('Could not save that rating: ' + q.error.message, true); padRender(); return; }
  const pw = padData.pweek || (padData.pweek = []), row = pw.find(x => x.on_date === padData.day && x.pillar_id === p); if (row) row.rating = v; else pw.push({ on_date: padData.day, pillar_id: p, rating: v });
  if (quiet) { pilDirty = true; return; }
  pilFinish(p, v);
}
function pilFinish(p, v, quietToast) {
  // the rating before this slide began, so a pause mid-slide doesn't count as a second move
  const was = p in pilStart ? pilStart[p] : null; delete pilStart[p];
  // moved it again today: ask why it went up or down (Kheron), saved into that pillar's notes
  if (was != null && was !== v) pilWhy = { p, from: was, to: v };
  { pilDirty = false; padRender(); if (pilWhy?.p === p) $('padList').querySelector('.pilwhy input')?.focus({ preventScroll: true }); }
  if (quietToast) return;
  if (was != null && was - v >= 3) toast(`${p[0].toUpperCase() + p.slice(1)} dropped ${was - v} points. Be gentle with yourself today.`, false, 4000);
  else toast(`${p[0].toUpperCase() + p.slice(1)}: ${v} saved ✓`, false, 1800);
}
$('padList').addEventListener('change', e => { const r = e.target.closest('input[type=range][data-p]'); if (r) pilCommit(r); });
$('padList').addEventListener('input', e => { const r = e.target.closest('input[type=range][data-p]'); if (!r) return; if (!(r.dataset.p in pilStart)) pilStart[r.dataset.p] = padData?.pillars[r.dataset.p] ?? null; clearTimeout(pilTimer[r.dataset.p]); pilTimer[r.dataset.p] = setTimeout(() => pilCommit(r, true), 700); });
['pointerup', 'touchend', 'pointercancel'].forEach(t => $('padList').addEventListener(t, e => { const r = e.target.closest?.('input[type=range][data-p]'); if (r) setTimeout(() => pilCommit(r), 60); }));
padShow(vizStyle === 'pad');
let padHidAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { padHidAt = Date.now(); return; }
  // left on another day (e.g. finishing yesterday) and away 10+ minutes: open on today again, so new entries don't land on the wrong day
  if (padSel && padHidAt && Date.now() - padHidAt > 600000) { padGoDay(null); toast('Back on today', false, 1500); return; }
  if (vizStyle === 'pad' && Date.now() - padAt > 30000) padLoad();
});

// ---------- true full screen and blackout ----------
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
async function goFull(el) { try { await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.()); } catch {} }
function exitFull() { if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document); }
// read-along full screen: buttons fade while playing, one tap brings them back, double tap toggles full screen.
// iPhone Safari can't make a page truly full screen, so there we hide everything but the words.
const canFull = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen) && !/iPhone|iPod/.test(navigator.userAgent);
let rHideT = 0, rTapAt = 0, rTapT = 0;
function rPoke() { const R = $('reader'); R.classList.add('ctl'); clearTimeout(rHideT); rHideT = setTimeout(() => { if (!audio.paused) R.classList.remove('ctl'); }, 3500); }
function setImm(on) { $('reader').classList.toggle('imm', on); $('rFull').textContent = on ? 'Exit full screen' : 'Full screen'; if (on) { if (canFull) goFull($('reader')); $('reader').classList.remove('ctl'); } else exitFull(); }
$('rFull').onclick = e => { e.stopPropagation(); const on = !$('reader').classList.contains('imm'); setImm(on); if (on && !canFull) toast('Tap once for the buttons. Double tap to leave full screen.', false, 3000); };
document.addEventListener('fullscreenchange', () => { if (!fsEl() && $('reader').classList.contains('imm')) setImm(false); });
$('reader').addEventListener('click', e => {
  if (e.target.closest('button')) { rPoke(); return; }
  const n = Date.now();
  if (n - rTapAt < 350) { clearTimeout(rTapT); rTapAt = 0; setImm(!$('reader').classList.contains('imm')); return; }
  rTapAt = n; rTapT = setTimeout(() => { const R = $('reader'); if (R.classList.contains('ctl') && !audio.paused) { clearTimeout(rHideT); R.classList.remove('ctl'); } else rPoke(); }, 300);
});
audio.addEventListener('pause', () => { if (!$('reader').hidden) rPoke(); });
let blackWake = null, hintT = 0;
async function openBlackout() {
  $('pop').classList.remove('open'); const B = $('blackout'); B.hidden = false; showHint();
  goFull(B); try { blackWake = await navigator.wakeLock?.request('screen'); } catch { blackWake = null; }
}
function closeBlackout() { $('blackout').hidden = true; exitFull(); try { blackWake && blackWake.release(); } catch {} blackWake = null; }
function showHint() { const h = $('bHint'); h.classList.add('show'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove('show'), 2500); }
let lastTap = 0;
$('blackout').addEventListener('click', () => { const n = Date.now(); if (n - lastTap < 400) closeBlackout(); else showHint(); lastTap = n; });
$('blackBtn').onclick = openBlackout; $('rBlack').onclick = openBlackout;
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('blackout').hidden) closeBlackout(); });
document.addEventListener('fullscreenchange', () => { if (!fsEl() && !$('blackout').hidden) { /* leaving full screen keeps the black screen; double tap to close */ } });

// ---------- phone version: install to the home screen ----------
let installEvt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; });
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (isIOS && !standalone()) $('installBtn').hidden = false;
$('installBtn').onclick = async () => {
  if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice; if (r.outcome === 'accepted') $('installBtn').hidden = true; installEvt = null; return; }
  toast('In Safari, tap the Share button, then "Add to Home Screen". MemoPad then opens full screen like an app.', false, 9000);
};


// ---------- Esc backs out of whatever is open ----------
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (!$('blackout').hidden || !$('reader').hidden) return; // those close themselves
  const dlg = [...document.querySelectorAll('.cv.open')].pop();
  if (dlg) { dlg.classList.remove('open'); return; }
  if ($('pop').classList.contains('open')) { $('pop').classList.remove('open'); return; }
  if (!$('repbar').hidden) { stopRep(); return; }
  if (document.body.classList.contains('libopen')) { closeLib(); return; }
  if (!$('libSearch').hidden) { $('libSearchBtn').click(); return; }
  if (mode === 'tx') setMode('wave');
});

// the style switch and full screen button fade away while playing; touch or move over the view to bring them back
let vzT = 0;
function vzPoke() { const w = $('waveWrap'); w.classList.remove('idle'); clearTimeout(vzT); vzT = setTimeout(() => { if (!audio.paused) w.classList.add('idle'); }, 2500); }
['pointermove', 'pointerdown'].forEach(ev => $('view').addEventListener(ev, vzPoke, { passive: true }));
audio.addEventListener('play', vzPoke); audio.addEventListener('pause', () => { clearTimeout(vzT); $('waveWrap').classList.remove('idle'); });

// ---------- full screen visualiser controls ----------
$('vizFs').onclick = e => { e.stopPropagation(); if (vizStyle === 'cap') openReader(); else openVizFull(); };
$('vfClose').onclick = e => { e.stopPropagation(); closeVizFull(); };
$('vfPlay').onclick = e => { e.stopPropagation(); togglePlay(); vfPoke(); };
holdable($('vfPrev'), -1); holdable($('vfNext'), 1);
['vfPrev', 'vfNext'].forEach(id => $(id).addEventListener('click', vfPoke));
// with a mouse: move near the top of the screen to bring up the view options
{ let topT = 0; const vf = $('vFull');
  vf.addEventListener('mousemove', e => {
    if (e.clientY < 140 || e.target.closest('.vftop')) { vf.classList.add('top'); clearTimeout(topT); }
    else if (vf.classList.contains('top')) { clearTimeout(topT); topT = setTimeout(() => vf.classList.remove('top'), 1200); }
  });
  vf.addEventListener('mouseleave', () => { clearTimeout(topT); topT = setTimeout(() => vf.classList.remove('top'), 1200); });
}
// tap the screen (anywhere that isn't a button) to pause or play
// first tap wakes the screen and shows the view buttons; a second tap while they show plays or pauses
$('vFull').addEventListener('click', e => { if (e.target.closest('button')) { vfPoke(); return; } const awake = $('vFull').classList.contains('ctl') || $('vFull').classList.contains('top'); if (awake) togglePlay(); vfPoke(); });
{ let tap = null;
  $('waveWrap').addEventListener('pointerdown', e => { tap = vizStyle !== 'wave' && !e.target.closest('button') ? { x: e.clientX, y: e.clientY, t: performance.now(), idle: $('waveWrap').classList.contains('idle') } : null; });
  $('waveWrap').addEventListener('pointerup', e => { if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 8 && performance.now() - tap.t < 400) { if (tap.idle) vzPoke(); else { togglePlay(); if (!audio.paused) vzPoke(); } } tap = null; }); }
document.addEventListener('fullscreenchange', () => { if (!fsEl() && !$('vFull').hidden) closeVizFull(); });
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('vFull').hidden) { e.preventDefault(); closeVizFull(); } });

// ---------- light mode for read-along / full screen ----------
function setReaderLight(on) { $('reader').classList.toggle('light', on); $('rLight').textContent = on ? 'Dark mode' : 'Light mode'; localStorage.setItem('mp.readerLight', on ? '1' : ''); }
$('rLight').onclick = () => setReaderLight(!$('reader').classList.contains('light'));
setReaderLight(!!localStorage.getItem('mp.readerLight'));

// ---------- drag the panel edges to resize (computer) ----------
(() => {
  const app = document.querySelector('.app'), clampW = v => Math.max(240, Math.min(560, v));
  const load = () => { const w = JSON.parse(localStorage.getItem('mp.widths') || '{}'); if (w.l) app.style.setProperty('--lw', w.l + 'px'); if (w.r) app.style.setProperty('--rw', w.r + 'px'); };
  const save = () => localStorage.setItem('mp.widths', JSON.stringify({ l: parseInt(app.style.getPropertyValue('--lw')) || 0, r: parseInt(app.style.getPropertyValue('--rw')) || 0 }));
  const drag = (el, side) => el.addEventListener('pointerdown', e => {
    e.preventDefault(); el.setPointerCapture(e.pointerId); document.body.classList.add('resizing');
    const panel = el.parentElement, x0 = e.clientX, w0 = panel.getBoundingClientRect().width;
    const move = ev => { const w = clampW(side === 'l' ? w0 + ev.clientX - x0 : w0 - (ev.clientX - x0)); app.style.setProperty(side === 'l' ? '--lw' : '--rw', w + 'px'); drawOverview(); };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); document.body.classList.remove('resizing'); save(); drawOverview(); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  });
  drag($('rzL'), 'l'); drag($('rzR'), 'r'); load();
  $('rzL').ondblclick = $('rzR').ondblclick = () => { app.style.removeProperty('--lw'); app.style.removeProperty('--rw'); localStorage.removeItem('mp.widths'); drawOverview(); };
})();

/* ---------- beat under the voice (see beatlayer.js) ---------- */
initBeatLayer({ audio, getTracks: () => tracks, getCur: () => cur, toast, esc, onSaved: () => refresh(), onDelete: t => deleteTrack(t),
  signedUrl: async t => { const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(t.audio_path, SIGN_SECS); if (error) throw error; return data.signedUrl; } });

// ---------- pop out the Progress Pad Mind Sweep as a small floating window ----------
$('sweepPop').addEventListener('click', () => { popOutSweep(); });
