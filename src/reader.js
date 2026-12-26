// MemoPad Reader (pilot): paste or upload up to 1,000 affirmations, pick a voice, hear them line by line
// (current line highlighted, like ElevenLabs Reader) with a YouTube beat on the same page.
// Lines are spoken just ahead of time and cached on this device, so replays cost no ElevenLabs credits.
import './create.css';
import { VOICES, orb } from './voices.js';
import { speakBlob } from './tts.js';
import { parseYt, loadYtApi, beatTiles } from './yt.js';
import { mpTiles, soundTiles } from './beats.js';
import { LOFI_DRAW } from './lofi.js';
import { readDoc, DOC_ACCEPT, splitLines, structure } from './doctext.js';
import { audioGet, audioPut, supabase } from './cloud.js';
import { dayOf, pushDays, otherDays } from './listentime.js';
import { saveTrack, signedIn } from './mybeats.js';
import { mountVB } from './vbswitch.js';
const $ = id => document.getElementById(id);
const MAX = 1000, AHEAD = 3, LS = 'memopad-reader';
const aud = $('aud'), bAud = $('bAud');
let voice = VOICES[0].id, items = [], spoken = [], cur = 0, playing = false, repLeft = 0, gapTimer = 0, docKey = '';
let docName = '';
let yt = null, ytReady = false, beatOn = false, curV = null, beatSrc = '';

/* ---------- saved state ---------- */
const saved = (() => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } })();
const save = () => { saved.pos = { ...(saved.pos || {}), [docKey]: cur }; localStorage.setItem(LS, JSON.stringify({ text: $('text').value, voice, pos: saved.pos, yt: $('yt').value, aVol: $('aVol').value, mVol: $('mVol').value, rate: $('rate').value, rep: $('rep').value, gap: $('gap').value, beat: beatSrc, view, lofi: typeof lofiScene === 'undefined' ? 'glass' : lofiScene })); };

/* ---------- voice row ---------- */
function renderVoices() {
  $('vRow').innerHTML = VOICES.map(v => `<button class="vchip${v.id === voice ? ' on' : ''}" data-id="${v.id}"><i class="orb" style="background:${orb(v)}"></i><span><b>${v.name}</b><small>${v.desc}</small></span></button>`).join('');
  const v = VOICES.find(x => x.id === voice);
  $('voiceHint').innerHTML = (v.id.startsWith('el:') ? 'Natural ElevenLabs voice. Each line uses credits the first time only.' : 'Free voice on this device. Downloads once, about 60 MB.') + (v.preview ? ' <a href="#" id="sample">Hear a sample</a>' : '');
  const s = $('sample'); if (s) s.onclick = e => { e.preventDefault(); new Audio(v.preview).play(); };
}
$('vRow').onclick = e => { const b = e.target.closest('.vchip'); if (!b) return; voice = b.dataset.id; renderVoices(); prefetch(); save(); if (playing && ac) speakCurrent(); };

/* ---------- text ---------- */
const clean = s => s.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, '').trim();
function parse(text) {
  const out = []; let n = 0;
  for (const x of structure(splitLines(text))) {
    if (x.head) { out.push(x); continue; }
    const c = x.intro ? x.text : clean(x.text); if (!c) continue;
    if (n >= MAX) break; out.push({ ...x, text: c.slice(0, 2500) }); if (!x.intro) n++;
  }
  return out;
}
// the intro is read once, like a book: a short breath between sentences, a longer one between paragraphs
const repFor = k => items[spoken[k]]?.intro ? 1 : +$('rep').value;
const gapAfter = k => { const it = items[spoken[k]], nx = items[spoken[k + 1]]; return it?.intro && nx?.intro ? (it.end ? 0.7 : 0.18) : it?.intro ? 1.2 : +$('gap').value; };
function linesHtml() {
  let h = '';
  for (let i = 0; i < items.length; i++) {
    const x = items[i];
    if (x.head) h += `<h3 data-h="${i}">${esc(x.text)}</h3>`;
    else if (x.intro) { let p = ''; while (i < items.length && items[i].intro && items[i].para === x.para) { p += `<span data-i="${i}">${esc(items[i].text)}</span> `; i++; } i--; h += `<p class="para">${p.trim()}</p>`; }
    else h += `<p data-i="${i}">${esc(x.text)}</p>`;
  }
  return h;
}
function countText() {
  const n = parse($('text').value).filter(x => !x.head && !x.intro).length;
  $('cnt').textContent = n ? `${n}${n >= MAX ? ' (max)' : ''}` : '';
}
function openReader() {
  $('vCap').dataset.i = ''; items = parse($('text').value); spoken = items.map((x, i) => x.head ? -1 : i).filter(i => i >= 0);
  if (!spoken.length) { $('now').textContent = 'Add some affirmations first.'; return; }
  docKey = String(items.length) + ':' + items.slice(0, 3).map(x => x.text).join('|').slice(0, 80);
  cur = Math.min(saved.pos?.[docKey] || 0, spoken.length - 1);
  $('lines').innerHTML = linesHtml(); $('rChap').hidden = !items.some(x => x.head);
  $('editBox').hidden = true; $('readBox').hidden = false; countText(); show(false); save(); placeSettings(true);
}
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
$('text').oninput = countText;
// pasting keeps one affirmation or prayer per line, however the source broke its lines
$('text').addEventListener('paste', e => {
  const t = e.clipboardData?.getData('text/plain'); if (!t) return; e.preventDefault();
  const el = $('text'), a = el.selectionStart, b = el.selectionEnd, ins = splitLines(t).join('\n');
  el.value = el.value.slice(0, a) + ins + el.value.slice(b); el.selectionStart = el.selectionEnd = a + ins.length; countText();
});
$('load').onclick = openReader;
$('edit').onclick = () => { stop(); localStorage.removeItem(LS + '-files'); $('readBox').hidden = true; $('editBox').hidden = false; placeSettings(false); };
$('file').accept = DOC_ACCEPT + ',audio/*';
$('file').onchange = async e => {
  const files = [...e.target.files]; const f = files[0]; if (!f) return;
  const audio = files.filter(x => x.type.startsWith('audio/') || /\.(mp3|m4a|wav|aac|ogg)$/i.test(x.name));
  if (audio.length) { audio.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); openFiles(audio); e.target.value = ''; return; }
  $('upInfo').textContent = 'Reading ' + f.name + '…';
  try { $('text').value = await readDoc(f); docName = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '); $('upInfo').textContent = ''; countText(); openReader(); }
  catch (err) { const m = 'Could not read that file: ' + (err.message || err) + '.'; $('upInfo').textContent = m; $('now').textContent = m; }
  e.target.value = '';
};
function openFiles(files, keep = true) {
  if (keep) { files.forEach((f, i) => audioPut('reader-file-' + i, f)); localStorage.setItem(LS + '-files', JSON.stringify(files.map(f => f.name))); }
  stop(); items = files.map(f => ({ text: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), file: f })); spoken = items.map((_, i) => i);
  docKey = 'files:' + files.map(f => f.name).join('|').slice(0, 80); cur = 0;
  $('rChap').hidden = true; $('lines').innerHTML = items.map((x, i) => `<p data-i="${i}">♪ ${esc(x.text)}</p>`).join('');
  $('editBox').hidden = true; $('readBox').hidden = false; $('cnt').textContent = `${files.length} audio`; show(false); placeSettings(true);
  $('now').textContent = `${files.length} recording${files.length > 1 ? 's' : ''} ready. Pick a beat and press play.`;
}
$('lines').addEventListener('click', e => { const h = e.target.closest('h3[data-h]'); if (h) goChapter(+h.dataset.h); });
$('lines').onclick = e => { const p = e.target.closest('[data-i]'); if (!p) return; cur = spoken.indexOf(+p.dataset.i); play(true); };

/* ---------- playback ---------- */
// Phones ignore an audio player's own volume, so the voice and the MemoPad beat each go through a Web Audio
// volume knob (gain). 'playback' tells iPhones to ignore the silent switch and keep playing in the background.
if (navigator.audioSession) try { navigator.audioSession.type = 'playback'; } catch {}
let ac = null, vG = null, bG = null, an = null;
function mixer() {
  if (!ac) try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    vG = ac.createGain(); bG = ac.createGain();
    ac.createMediaElementSource(aud).connect(vG).connect(ac.destination);
    ac.createMediaElementSource(bAud).connect(bG).connect(ac.destination);
    an = ac.createAnalyser(); an.fftSize = 256; an.smoothingTimeConstant = 0.75; vG.connect(an); bG.connect(an);
  } catch { ac = vG = bG = an = null; }
  if (ac && ac.state !== 'running') ac.resume().catch(() => {});
  vol();
}
document.addEventListener('visibilitychange', () => { if (ac && ac.state !== 'running' && (playing || beatOn)) ac.resume().catch(() => {}); });
function vol() {
  const v = +$('aVol').value / 100, m = +$('mVol').value / 100;
  if (vG) { vG.gain.value = v; bG.gain.value = m; aud.volume = 1; bAud.volume = 1; } else { aud.volume = Math.min(1, v); bAud.volume = Math.min(1, m); }
  if (yt && ytReady) yt.setVolume(+$('mVol').value);
}
// word-by-word glow: each word lights up as the voice reaches it (worked out from the length of the spoken line)
let glowWords = [], lineT = null, glowRaf = 0;
function glow() {
  cancelAnimationFrame(glowRaf); if (!lineT || !ac || !glowWords.length) return;
  const p = (ac.currentTime - lineT.at) / lineT.dur, tot = glowWords.reduce((a, w) => a + w.textContent.length + 1, 0); let c = 0;
  glowWords.forEach(w => { const s = c / tot, e = (c += w.textContent.length + 1) / tot; w.className = 'rw' + (p >= e * .97 ? ' past' : p >= s * .97 ? ' cur' : ''); });
  if (playing && p < 1.05) glowRaf = requestAnimationFrame(glow);
}
function show(scroll = true) {
  const i = spoken[cur]; document.querySelectorAll('#lines .now').forEach(p => p.classList.remove('now'));
  const p = document.querySelector(`#lines [data-i="${i}"]`); if (p) { p.classList.add('now'); if (scroll) { const box = $('lines'); box.scrollTo({ top: p.offsetTop - box.clientHeight / 2 + p.clientHeight / 2, behavior: 'smooth' }); } }
  $('pos').textContent = `${cur + 1} / ${spoken.length}`;
  $('now').textContent = items[i]?.text || '';
  const vc = $('vCap'); if (vc && vc.dataset.i !== String(i)) {
    vc.dataset.i = i; const nx = items[spoken[cur + 1]];
    vc.innerHTML = items[i] ? `<span class="in">${items[i].text.split(/\s+/).filter(Boolean).map(w => `<span class="rw">${esc(w)}</span>`).join(' ')}</span>${nx ? `<span class="nx">${esc(nx.text)}</span>` : ''}` : '';
    vc.classList.toggle('lit', !(ac && vG && playing)); glowWords = [...vc.querySelectorAll('.rw')];
  }
  let h = ''; for (let k = i; k >= 0; k--) if (items[k]?.head) { h = items[k].text; break; } $('rCh').textContent = h;
  $('rPos').textContent = `${cur + 1} / ${spoken.length}`; $('rFill').style.width = (spoken.length ? (cur + 1) / spoken.length * 100 : 0) + '%';
}
// ElevenLabs voices: pace is made by ElevenLabs itself (sounds natural); free voices use the player's speed
const isEl = () => voice.startsWith('el:');
const elSpeed = () => isEl() ? Math.min(1.2, Math.max(0.7, +$('rate').value || 1)) : 1;
const ctxOf = i => { const k = spoken.indexOf(i); return { prev: items[spoken[k - 1]]?.text || '', next: items[spoken[k + 1]]?.text || '' }; };
function prefetch() { for (let k = 1; k <= AHEAD; k++) { const i = spoken[cur + k]; if (i != null && !items[i].file) speakBlob(items[i].text, voice, undefined, elSpeed(), ctxOf(i)).catch(() => {}); } }
let token = 0, lastSrc = '';
/* Smooth playback: each line is decoded once, its silent edges are trimmed, and the next line (or the repeat) is
   scheduled on the audio clock while the current one is still playing, with tiny fades. No gaps from loading,
   no clicks between lines, and it keeps going with the screen locked. (Old browsers fall back to the plain player.) */
const bufs = new Map(); let live = [], timers = [];
function trim(buf) {
  const ch = [...Array(buf.numberOfChannels)].map((_, c) => buf.getChannelData(c)), n = buf.length, th = 0.012, pad = Math.round(buf.sampleRate * 0.04), d = ch[0];
  let a = 0, z = n - 1;
  while (a < n && Math.abs(d[a]) <= th) a++; while (z > a && Math.abs(d[z]) <= th) z--;
  a = Math.max(0, a - pad); z = Math.min(n - 1, z + pad * 2); if (z - a < buf.sampleRate * 0.2) return buf;
  const out = ac.createBuffer(buf.numberOfChannels, z - a + 1, buf.sampleRate);
  ch.forEach((d, c) => out.copyToChannel(d.subarray(a, z + 1), c)); return out;
}
function bufFor(i, onDl) {
  const it = items[i], k = it.file ? 'f' + i + it.file.name : voice + '|' + elSpeed() + '|' + it.text + '|' + (items[spoken[spoken.indexOf(i) + 1]]?.text || '');
  if (bufs.has(k)) return bufs.get(k);
  const pr = (it.file ? Promise.resolve(it.file) : speakBlob(it.text, voice, onDl, elSpeed(), ctxOf(i)))
    .then(b => b.arrayBuffer()).then(x => new Promise((res, rej) => ac.decodeAudioData(x, res, rej))).then(b => (it.file ? b : trim(b)));
  pr.catch(() => bufs.delete(k)); bufs.set(k, pr);
  if (bufs.size > 30) bufs.delete(bufs.keys().next().value);
  return pr;
}
function halt() { live.forEach(n => { try { n.stop(); } catch {} }); live = []; timers.forEach(clearTimeout); timers = []; }
const later = (f, sec) => timers.push(setTimeout(f, Math.max(0, sec) * 1000));
let fails = 0;
function plan(k, rep, at, my) {
  const i = spoken[k];
  // if the voice is slow to arrive, say so (instead of looking frozen)
  const slow = setTimeout(() => { if (my === token && playing) $('now').textContent = 'Getting the next line ready…'; }, Math.max(0, (at - ac.currentTime) * 1000) + 600);
  bufFor(i, p => ($('now').textContent = `Downloading the free voice… ${Math.round(p * 100)}%`)).then(buf => {
    clearTimeout(slow); if (my !== token || !playing) return; fails = 0;
    const now = ac.currentTime; at = Math.max(at, now + 0.03);
    const rate = isEl() || items[i].file ? 1 : +$('rate').value, dur = buf.duration / rate, f = Math.min(0.02, dur / 4);
    const src = ac.createBufferSource(), g = ac.createGain(); src.buffer = buf; src.playbackRate.value = rate;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(1, at + f); g.gain.setValueAtTime(1, at + dur - f); g.gain.linearRampToValueAtTime(0, at + dur);
    src.connect(g).connect(vG); src.start(at); src.stop(at + dur + 0.05); live.push(src); src.onended = () => (live = live.filter(x => x !== src));
    later(() => { if (my === token) { cur = k; repLeft = rep; show(); save(); lineT = { at, dur }; glowWords.forEach(w => w.className = 'rw'); $('vCap').classList.remove('lit'); glow(); } }, at - now);
    let nk = k, nrep = rep - 1;
    if (nrep < 1) { nk = k + 1; nrep = repFor(nk); if (nk >= spoken.length) { if ($('loopAll').checked) nk = 0; else { later(() => { if (my === token) { stop(); $('now').textContent = 'Finished. Did you get the message?'; } }, at + dur - now); return; } } }
    // line up the next one as soon as this one starts, so it is ready (and already scheduled) before this ends
    later(() => { if (my === token) { plan(nk, nrep, at + dur + gapAfter(k), my); for (let x = 1; x <= AHEAD; x++) { const j = spoken[nk + x]; if (j != null) bufFor(j).catch(() => {}); } } }, at - now);
  }).catch(err => {
    clearTimeout(slow); if (my !== token) return;
    // one line the voice can't read shouldn't stop the whole session: skip it and carry on
    if (++fails < 3 && k + 1 < spoken.length) { $('now').textContent = 'Skipped a line the voice could not read.'; plan(k + 1, repFor(k + 1), ac.currentTime + 0.3, my); return; }
    stop(); $('now').textContent = 'The voice could not play: ' + (err.message || err) + '.';
  });
}
async function speakCurrent() {
  const my = ++token; clearTimeout(gapTimer); halt(); show();
  if (ac && vG) { aud.pause(); plan(cur, repLeft || repFor(cur), ac.currentTime, my); return; }
  const line = items[spoken[cur]];
  try {
    const blob = line.file || await speakBlob(line.text, voice, p => ($('now').textContent = `Downloading the free voice… ${Math.round(p * 100)}%`), elSpeed(), ctxOf(spoken[cur]));
    if (my !== token || !playing) return;
    if (lastSrc) URL.revokeObjectURL(lastSrc);
    aud.src = lastSrc = URL.createObjectURL(blob); aud.playbackRate = isEl() ? 1 : +$('rate').value; await aud.play(); show(false); prefetch(); save();
  } catch (err) { if (my === token) { stop(); $('now').textContent = 'The voice could not play: ' + (err.message || err) + '.'; } }
}
aud.onended = () => {
  if (!playing || aud.src === SILENT || (ac && vG)) return;
  gapTimer = setTimeout(() => {
    if (repLeft > 1) { repLeft--; aud.currentTime = 0; aud.play(); return; }
    if (cur < spoken.length - 1) { cur++; repLeft = repFor(cur); speakCurrent(); }
    else if ($('loopAll').checked) { cur = 0; repLeft = repFor(0); speakCurrent(); }
    else { stop(); $('now').textContent = 'Finished. Did you get the message?'; }
  }, gapAfter(cur) * 1000);
};
function setBtn() { document.body.classList.toggle('playing', playing); $('rp').classList.toggle('playing', playing); if (!playing) { $('vCap').classList.add('lit'); lineT = null; } }
// iPhones only let sound start straight from a tap, so we start everything synchronously here
// (a silent clip unlocks the voice player, then later lines can play on their own).
const SILENT = (() => { const n = 800, b = new ArrayBuffer(44 + n * 2), d = new DataView(b), w = (o, t) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 8000, true); d.setUint32(28, 16000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, 'data'); d.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' })); })();
let unlocked = false;
function unlock() {
  mixer();
  if (!unlocked) { unlocked = true; aud.src = SILENT; aud.play().catch(() => {}); }
}
function play(fromHere) {
  if (!spoken.length) openReader(); if (!spoken.length) return;
  unlock(); playing = true; repLeft = repFor(cur); setBtn(); tick();
  if (ac && vG) return speakCurrent();
  if (fromHere || !lastSrc || aud.ended || aud.src === SILENT) speakCurrent(); else aud.play().catch(() => speakCurrent());
}
function stop() { playing = false; token++; clearTimeout(gapTimer); halt(); aud.pause(); setBtn(); }
$('play').onclick = () => (playing ? stop() : play(false));
$('prev').onclick = () => { if (!spoken.length) return; cur = Math.max(0, cur - 1); playing ? (repLeft = repFor(cur), speakCurrent()) : show(); };
$('next').onclick = () => { if (!spoken.length) return; cur = Math.min(spoken.length - 1, cur + 1); playing ? (repLeft = repFor(cur), speakCurrent()) : show(); };
// one settings sheet for voice, beat and speed once your affirmations are loaded, so the page is just the player
function placeSettings(ready) {
  document.body.classList.toggle('ready', ready);
  const body = $('shBody'), main = $('stText');
  if (ready) { [$('stVoice'), $('stBeat')].forEach(x => body.appendChild(x)); body.appendChild($('dset')); $('dset').hidden = false; window.scrollTo(0, 0); }
  else { main.before($('stVoice')); main.after($('stBeat')); $('dock').appendChild($('dset')); $('dset').hidden = true; setSheet(false); }
}
// chapters: tap the chapter name or the list button to jump
function chapters() { return items.map((x, i) => x.head ? i : -1).filter(i => i >= 0); }
function goChapter(h) {
  const k = spoken.findIndex(i => i > h); if (k < 0) return; setChapters(false);
  cur = k; playing ? (repLeft = repFor(cur), speakCurrent()) : show();
}
function setChapters(on) {
  if (on) {
    const hs = chapters(), now = spoken[cur] ?? 0; let mine = -1; hs.forEach(h => { if (h <= now) mine = h; });
    $('chList').innerHTML = hs.map((h, n) => { const end = hs[n + 1] ?? items.length, c = items.slice(h + 1, end).filter(x => !x.head).length;
      return `<button type="button" data-h="${h}" class="${h === mine ? 'on' : ''}"><i>${n + 1}</i><span>${esc(items[h].text)}</span><small>${c}</small></button>`; }).join('');
  }
  $('chSheet').hidden = !on; document.body.classList.toggle('sheeton', on);
}
$('rChap').onclick = () => setChapters(true); $('rCh').onclick = () => chapters().length && setChapters(true);
$('chClose').onclick = () => setChapters(false);
$('chSheet').addEventListener('click', e => { const b = e.target.closest('button[data-h]'); if (b) goChapter(+b.dataset.h); else if (e.target.id === 'chSheet') setChapters(false); });
function setSheet(on) { $('sheet').hidden = !on; document.body.classList.toggle('sheeton', on); }
$('more').onclick = () => document.body.classList.contains('ready') ? setSheet($('sheet').hidden) : ($('dset').hidden = !$('dset').hidden);
$('rSet').onclick = () => setSheet(true); $('shClose').onclick = () => setSheet(false);
$('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') setSheet(false); });

/* ---------- views: words (captions), waves, bars, circle, timer ---------- */
const COLS = ['#25DD5F', '#FFB000', '#EB7100', '#E10195'];
const LOFI = ['glass', 'neon', 'path', 'boat'];
let view = saved.view || 'words', raf = 0, envL = 0, lofiScene = LOFI.includes(saved.lofi) ? saved.lofi : 'glass';
function setView(v) {
  view = v; [...$('viewSw').children].forEach(b => b.classList.toggle('on', b.dataset.v === v));
  const rp = $('rp'); rp.classList.toggle('cap', v === 'words'); rp.classList.toggle('tm', v === 'time'); $('vTime').hidden = v !== 'time';
  LOFI.forEach(k => rp.classList.toggle('lofi-' + k, v === 'lofi' && lofiScene === k));
  save(); draw();
}
// Lofi: press it again for the next rainy scene, like in MemoPad
$('viewSw').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.v === 'lofi' && view === 'lofi') { lofiScene = LOFI[(LOFI.indexOf(lofiScene) + 1) % LOFI.length]; } setView(b.dataset.v); };
$('rPlay').onclick = () => $('play').click(); $('rPrev').onclick = () => $('prev').click(); $('rNext').onclick = () => $('next').click();
$('rBar').onclick = e => { if (!spoken.length) return; const r = $('rBar').getBoundingClientRect(); cur = Math.max(0, Math.min(spoken.length - 1, Math.floor((e.clientX - r.left) / r.width * spoken.length))); playing ? (repLeft = repFor(cur), speakCurrent()) : show(); };
function setFull(on) { if (on && !items.length) { $('now').textContent = 'Add your affirmations first, then the captions open here.'; return; } if (on && document.body.classList.contains('mini')) setMini(false); document.body.classList.toggle('rfull', on); $('mini').classList.toggle('open', on); $('rFull').setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen'); setTimeout(draw, 50); }
$('rFull').onclick = () => setFull(!document.body.classList.contains('rfull'));
addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('rfull')) setFull(false); });
const lerp = (a, b, t) => Math.round(a + (b - a) * t);
function colAt(t) { t = Math.max(0, Math.min(.999, t)) * (COLS.length - 1); const i = Math.floor(t), f = t - i, h = c => [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16)); const [a, b] = [h(COLS[i]), h(COLS[i + 1])]; return `rgb(${lerp(a[0], b[0], f)},${lerp(a[1], b[1], f)},${lerp(a[2], b[2], f)})`; }
const F = new Uint8Array(128), T = new Uint8Array(256);
function draw() {
  cancelAnimationFrame(raf);
  const cv = $('vizC'), mini = document.body.classList.contains('mini');
  if ((view === 'words' && !mini) || document.hidden) return;
  const c = mini ? $('miniC') : cv; if (!c) return;
  const r = c.getBoundingClientRect(), d = devicePixelRatio || 1, W = c.width = Math.round(r.width * d), H = c.height = Math.round(r.height * d), x = c.getContext('2d');
  if (an) { an.getByteFrequencyData(F); an.getByteTimeDomainData(T); } else { F.fill(0); T.fill(128); }
  // 32 bands spread on a log scale (like the ear), with a lift for the higher ones, so every bar moves, not just the middle few
  const band = k => { let m = 0; const a = Math.floor(1 + Math.pow(72, k / 32)), b = Math.max(a, Math.floor(1 + Math.pow(72, (k + 1) / 32))); for (let i = a; i <= b; i++) m = Math.max(m, F[i] || 0); return Math.min(1, Math.pow(m / 255, 1.5) * (1 + k / 18)); };
  let tot = 0; for (let k = 0; k < 32; k++) tot += band(k); const lvl = tot / 32; envL += (lvl - envL) * (lvl > envL ? .4 : .1);
  x.clearRect(0, 0, W, H);
  if (view === 'lofi' && !mini) { x.save(); LOFI_DRAW[lofiScene](x, W, H, Math.min(W, H), envL, performance.now() / 1000); x.restore(); raf = requestAnimationFrame(draw); return; }
  const style = mini ? 'bars' : view, cx = W / 2, cy = mini ? H / 2 : H * .44, M = Math.min(W, H), idle = playing ? 0 : 0.04 + 0.02 * Math.sin(performance.now() / 600);
  if (style === 'bars' || style === 'time') {
    const N = mini ? 12 : 28, gap = (mini ? 2 : 4) * d, bw = Math.max(1, Math.min((mini ? 4 : 16) * d, W / (N * 2) - gap));
    for (let k = 0; k < N; k++) { const h = Math.max(3 * d, (band(Math.round(k / (N - 1) * 31)) + idle) * H * (style === 'time' ? .3 : .5)); x.fillStyle = colAt(k / N); x.globalAlpha = style === 'time' ? .55 : 1;
      [cx + k * (bw + gap) + gap / 2, cx - (k + 1) * (bw + gap) + gap / 2].forEach(px => { x.beginPath(); x.roundRect ? x.roundRect(px, (style === 'time' ? H * .66 : cy) - h / 2, bw, h, bw / 2) : x.rect(px, cy - h / 2, bw, h); x.fill(); }); }
    x.globalAlpha = 1;
  } else if (style === 'circle') {
    const N = 72, r0 = M * .13 + envL * M * .04; x.lineCap = 'round'; x.lineWidth = Math.max(3 * d, 2 * Math.PI * r0 / N * .55);
    for (let k = 0; k < N; k++) { const a = k / N * Math.PI * 2 - Math.PI / 2, kk = k < N / 2 ? k : N - k, len = (band(Math.min(31, Math.round(kk / (N / 2) * 31))) + idle) * M * .15 + 3 * d; x.strokeStyle = colAt(kk / (N / 2)); x.beginPath(); x.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); x.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len)); x.stroke(); }
  } else { // waves: three soft lines that move with the voice and beat
    for (let L = 0; L < 3; L++) { x.beginPath(); x.lineWidth = (3 - L) * 1.5 * d; x.strokeStyle = COLS[[0, 1, 3][L]]; x.globalAlpha = 1 - L * .25;
      for (let i = 0; i <= 64; i++) { const px = i / 64 * W, v = (T[Math.floor(i * 3.9)] - 128) / 128, s = Math.sin(i / 64 * Math.PI); const py = cy + (v * 1.1 + Math.sin(i / 5 + performance.now() / (500 + L * 180)) * (envL + idle) * .9) * H * .38 * s * (1 - L * .2); i ? x.lineTo(px, py) : x.moveTo(px, py); }
      x.stroke(); } x.globalAlpha = 1;
  }
  raf = requestAnimationFrame(draw);
}
// listening time today for the Timer view: this device's count plus your other devices' (when signed in)
const dayKey = () => 'memopad-reader-time-' + dayOf();
let heard = +localStorage.getItem(dayKey()) || 0, tickT = 0, elsewhere = 0, uid = null, pushedAt = 0, heardDay = dayOf();
const shown = () => heard + elsewhere;
async function syncTime() {
  if (!uid) return; await pushDays(uid, 'reader', { [heardDay]: heard });
  const o = await otherDays(uid, 'reader'); if (o) { elsewhere = o[dayOf()] || 0; $('vClock').textContent = mmss(shown()); }
}
const pushNow = () => { if (uid) { pushedAt = Date.now(); localStorage.setItem(dayKey(), heard); pushDays(uid, 'reader', { [heardDay]: heard }); } };
supabase?.auth.getSession().then(({ data }) => { uid = data?.session?.user?.id || null; syncTime(); }).catch(() => {});
addEventListener('pagehide', pushNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) pushNow(); else syncTime(); });
const mmss = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
function tick() {
  clearInterval(tickT);
  tickT = setInterval(() => {
    if (!playing) return; if (dayOf() !== heardDay) { if (uid) pushDays(uid, 'reader', { [heardDay]: heard }); heardDay = dayOf(); heard = +localStorage.getItem(dayKey()) || 0; elsewhere = 0; } heard++; if (heard % 5 === 0) localStorage.setItem(dayKey(), heard); if (Date.now() - pushedAt > 30000) pushNow();
    $('vClock').textContent = mmss(shown()); const left = sleepEnd ? Math.max(0, (sleepEnd - Date.now()) / 1000) : 0;
    $('vSub').textContent = `listened today · line ${cur + 1} of ${spoken.length}` + (sleepEnd ? ` · sleep in ${mmss(left)}` : '');
    if (sleepEnd && Date.now() >= sleepEnd) sleepNow();
  }, 1000);
}
$('vClock').textContent = mmss(shown());
// sleep timer: fades the voice and beat out gently, then stops
let sleepEnd = 0;
$('sleep').onchange = () => { const m = +$('sleep').value; sleepEnd = m ? Date.now() + m * 60000 : 0; $('now').textContent = m ? `Sleep timer: stopping in ${m} minutes.` : 'Sleep timer off.'; };
function sleepNow() {
  sleepEnd = 0; $('sleep').value = '0';
  if (ac && vG) { const t = ac.currentTime; [vG, bG].forEach(g => { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + 8); }); }
  setTimeout(() => { stop(); if (beatOn) beatToggle(); vol(); $('now').textContent = 'Sleep well. Did you get the message?'; }, 8200);
}
// minimise: the whole page folds into a slim banner at the top that keeps playing
function setMini(on) { document.body.classList.toggle('mini', on); setSheet(false); if (!document.body.classList.contains('ready')) $('dset').hidden = true; window.scrollTo(0, 0); draw(); }
// the dropdown button opens the captions player (MemoPad style); the player's own button minimises to a banner
$('mini').onclick = () => setFull(!document.body.classList.contains('rfull'));
$('rMini').onclick = () => { setFull(false); setMini(true); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(); });
addEventListener('resize', draw);
$('aVol').oninput = () => { vol(); save(); }; $('mVol').oninput = () => { vol(); save(); };
$('rate').onchange = () => { aud.playbackRate = isEl() ? 1 : +$('rate').value; prefetch(); save(); if (playing && ac) speakCurrent(); };
['rep', 'gap'].forEach(id => ($(id).onchange = save));
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession; try { ms.metadata = new MediaMetadata({ title: 'My affirmations', artist: 'MemoPad', artwork: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] }); } catch {}
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch {} };
  h('nexttrack', () => $('next').click()); h('previoustrack', () => $('prev').click());
  h('play', () => { if (!playing) play(false); if (beatSrc && beatSrc !== 'none' && !beatOn) beatToggle(); }); h('pause', () => { if (playing) stop(); if (beatOn) beatToggle(); });
}

/* ---------- beat: MemoPad's own beats (plain audio, loops, background) or YouTube ---------- */
// "No beat" comes first, as in the main player: voice only, and the ♪ button won't start a beat by itself
$('mpBeats').innerHTML = `<button data-beat="none" data-art="none"><i class="cv"></i><b>No beat</b><small>voice only</small></button>` + mpTiles() + soundTiles();
$('presets').innerHTML = beatTiles();
const tilesOff = () => document.querySelectorAll('#mpBeats button, #presets button, #ytRes button').forEach(x => x.classList.remove('on'));
$('mpBeats').onclick = e => { const b = e.target.closest('button'); if (!b) return; tilesOff(); b.classList.add('on'); if (b.dataset.beat === 'none') return noBeat(); playFileBeat(b.dataset.beat); };
function noBeat() { bAud.pause(); if (yt && ytReady) yt.pauseVideo(); beatSrc = 'none'; beatUi(false); save(); }
$('presets').onclick = e => { const b = e.target.closest('button'); if (!b) return; tilesOff(); b.classList.add('on'); $('yt').value = b.dataset.yt; useYt(); loadBeat(true); };
$('ytLoad').onclick = () => (useYt(), loadBeat()); $('yt').onkeydown = e => { if (e.key === 'Enter') (useYt(), loadBeat()); };
function beatUi(on) { beatOn = on; document.body.classList.toggle('beat', on); document.querySelectorAll('.beatBtn span').forEach(x => (x.textContent = on ? 'Pause beat' : 'Play beat')); }
function useYt() { beatSrc = 'yt'; bAud.pause(); save(); }
function playFileBeat(url) {
  if (yt && ytReady) yt.pauseVideo();
  beatSrc = url; mixer();
  if (bAud.src !== url) bAud.src = url;
  bAud.play().then(() => beatUi(true)).catch(() => { beatUi(false); $('now').textContent = 'That beat would not play just now. Try another one.'; });
  save();
}
// The beat has its own play button, separate from the voice.
function beatToggle() {
  if (beatOn) { if (beatSrc && beatSrc !== 'yt') bAud.pause(); else if (yt && ytReady) yt.pauseVideo(); beatUi(false); return; }
  if (beatSrc && beatSrc !== 'yt' && beatSrc !== 'none') return playFileBeat(beatSrc);
  if (!beatSrc || beatSrc === 'none') { const first = $('mpBeats').querySelector('button:not([data-beat=none])'); tilesOff(); first.classList.add('on'); return playFileBeat(first.dataset.beat); }
  if (!$('yt').value) { const first = $('presets').querySelector('button'); $('yt').value = first.dataset.yt; }
  if (yt && ytReady && curV && JSON.stringify(curV) === JSON.stringify(parseYt($('yt').value))) { vol(); yt.playVideo(); beatUi(true); }
  else loadBeat(true);
}
document.querySelectorAll('.beatBtn').forEach(b => (b.onclick = beatToggle));
bAud.onerror = () => { if (beatSrc && beatSrc !== 'yt' && beatSrc !== 'none') { beatUi(false); $('now').textContent = 'That beat would not load. Check your connection, or try another.'; } };
async function loadBeat(autoplay) {
  const v = parseYt($('yt').value); if (!v) { $('now').textContent = 'That does not look like a YouTube link.'; return; }
  let YT; try { YT = await loadYtApi(); } catch { $('now').textContent = 'YouTube did not load. Check your connection.'; return; }
  $('ytBox').hidden = false; save();
  curV = v; const cue = () => { const fn = autoplay === true ? 'load' : 'cue'; if (v.list) yt[fn + 'Playlist']({ listType: 'playlist', list: v.list, index: 0 }); else yt[fn + 'VideoById'](v.id); };
  if (yt) { if (ytReady) { cue(); vol(); } return; }
  yt = new YT.Player('ytPlayer', {
    width: '100%', height: '100%', playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
    events: {
      onReady: () => { ytReady = true; cue(); vol(); },
      onStateChange: e => { const S = YT.PlayerState; if (e.data === S.PLAYING) { beatUi(true); if (/YouTube would not play|skipping/.test($('now').textContent)) show(false); } else if (e.data === S.PAUSED) beatUi(false); else if (e.data === S.ENDED) { if (beatOn) { if (curV.list) yt.playVideoAt(0); else { yt.seekTo(0); yt.playVideo(); } } } },
      onError: () => { // a preset that has ended: quietly move to the next preset; anything else: say so
        const tiles = [...$('presets').querySelectorAll('button')], k = tiles.findIndex(t => t.dataset.yt === $('yt').value);
        if (k >= 0 && k < tiles.length - 1 && beatSrc === 'yt') { tilesOff(); tiles[k + 1].classList.add('on'); $('yt').value = tiles[k + 1].dataset.yt; $('now').textContent = 'That YouTube beat has ended, skipping to the next one…'; loadBeat(true); return; }
        beatUi(false); $('now').textContent = 'YouTube would not play that one here. Try another beat or paste a link.';
      },
    },
  });
}

/* ---------- YouTube search (needs YOUTUBE_API_KEY on Vercel; without it, YouTube's own search opens) ---------- */
async function findBeats() {
  const q = $('ytQ').value.trim() || 'lofi hip hop'; $('ytRes').innerHTML = '<p class="hint">Searching…</p>';
  try {
    const r = await fetch('/api/yt-search?q=' + encodeURIComponent(q));
    if (r.status === 503) { $('ytRes').innerHTML = `<p class="hint">Search inside MemoPad isn't switched on yet. <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(q)}" target="_blank" rel="noopener">Search on YouTube</a>, copy the link of a video you like, and paste it below.</p>`; return; }
    if (!r.ok) throw new Error(r.status);
    const { items } = await r.json();
    $('ytRes').innerHTML = items.length ? items.map(x => `<button data-yt="https://www.youtube.com/watch?v=${x.id}"><img src="${esc(x.thumb)}" alt="" loading="lazy"><span><b>${esc(x.title)}</b><small>${esc(x.channel)}${x.live ? ' · live' : ''}</small></span></button>`).join('') : '<p class="hint">Nothing found. Try other words.</p>';
  } catch { $('ytRes').innerHTML = '<p class="hint">Search did not work just now. Paste a YouTube link instead.</p>'; }
}
$('ytFind').onclick = findBeats; $('ytQ').onkeydown = e => { if (e.key === 'Enter') findBeats(); };
$('ytRes').onclick = e => { const b = e.target.closest('button[data-yt]'); if (!b) return; tilesOff(); $('yt').value = b.dataset.yt; useYt(); loadBeat(true); };

/* ---------- start ---------- */
if (saved.voice && VOICES.some(v => v.id === saved.voice)) voice = saved.voice;
['aVol', 'mVol', 'rate', 'rep', 'gap'].forEach(id => { if (saved[id]) $(id).value = saved[id]; });
renderVoices();
const savedFiles = (() => { try { return JSON.parse(localStorage.getItem(LS + '-files')) || []; } catch { return []; } })();
if (savedFiles.length) Promise.all(savedFiles.map((n, i) => audioGet('reader-file-' + i).then(b => b && new File([b], n, { type: b.type })))).then(fs => { fs = fs.filter(Boolean); if (fs.length) openFiles(fs, false); else if (saved.text) { $('text').value = saved.text; openReader(); } });
else if (saved.text) { $('text').value = saved.text; openReader(); } else countText();
// a document uploaded on the main MemoPad page opens here, ready to be read aloud
try { const d = JSON.parse(sessionStorage.getItem('mp.doc') || 'null'); if (d && d.text) { sessionStorage.removeItem('mp.doc'); $('text').value = d.text; docName = d.save ? '' : d.name || ''; if (d.save) { setTimeout(() => $('saveMp3').click(), 0); throw 0; } openReader(); $('now').textContent = `${d.name} is ready. Press ▶ to hear it read aloud.`; $('upInfo').textContent = ''; } } catch {}
if (new URLSearchParams(location.search).has('write')) { const g = sessionStorage.getItem('mp.write'); sessionStorage.removeItem('mp.write'); $('wfm').open = true; if (g) $('goal').value = g; setTimeout(() => { $('wfm').scrollIntoView({ block: 'start' }); (g ? $('write') : $('goal')).focus(); }, 300); }
if (new URLSearchParams(location.search).has('go') && spoken.length) $('now').textContent = 'Ready. Press ▶ to hear your affirmations, and ♪ for a beat.';
if (saved.yt) $('yt').value = saved.yt;
if (saved.beat) { beatSrc = saved.beat; const t = beatSrc === 'yt' ? null : $('mpBeats').querySelector(`[data-beat="${beatSrc}"]`); if (t) t.classList.add('on'); }
setView(['words', 'wave', 'bars', 'circle', 'time', 'lofi'].includes(view) ? view : 'words');

/* ---------- send the whole read-aloud to the main page as one MP3 ---------- */
// Renders every line with the chosen voice, speed, repeats and pauses, straight into an MP3 encoder
// (a piece at a time, so a long document never sits in memory whole), then saves it to the library
// as an "A cappella" track with read-along words and chapters. Over an hour, it splits into parts.
const OUT_SR = 24000, KBPS = 64, PART_S = 60 * 60, PBPS = 20;
let sending = false, sendStop = false;
const sendMsg = h => ($('sendMsg').innerHTML = h);
function defaultName() {
  const h = items.find(x => x.head)?.text, f = items[spoken[0]]?.text;
  return (docName || h || f || 'My read-aloud').replace(/\s+/g, ' ').trim().slice(0, 70);
}
$('sendFull').onclick = async () => {
  if (sending) return;
  if (!spoken.length) return sendMsg('Open a document or add some lines first.');
  if (!(await signedIn())) return sendMsg('Sign in on the <a href="/">MemoPad main page</a> first, then come back here and send.');
  sendAll(defaultName());
};
$('sendCancel').onclick = () => { if (sending) { sendStop = true; sendMsg('Stopping…'); return; } $('sendRow').hidden = true; };
$('sendGo').onclick = () => { if (!sending) sendAll($('sendName').value.trim() || defaultName()); };

function mp3Stream() {
  const wk = new Worker('/mp3-worker.js'); let pend = 0, wake = null, done, fail, dead = null;
  const fin = new Promise((res, rej) => { done = res; fail = rej; }); fin.catch(() => {});
  wk.onmessage = e => { if (e.data.type === 'ack') { pend--; if (wake) { const w = wake; wake = null; w(); } } else if (e.data.type === 'done') { wk.terminate(); done(new Blob(e.data.out, { type: 'audio/mpeg' })); } };
  wk.onerror = e => { dead = new Error(e.message || 'the MP3 maker stopped'); wk.terminate(); fail(dead); pend = 0; if (wake) wake(); };
  wk.postMessage({ start: { sr: OUT_SR, kbps: KBPS } });
  return {
    async push(f) { if (dead) throw dead; pend++; wk.postMessage({ chunk: f }, [f.buffer]); while (pend > 3 && !dead) await new Promise(r => (wake = r)); if (dead) throw dead; },
    end() { wk.postMessage({ end: true }); return fin; },
    kill() { wk.terminate(); },
  };
}
// one line of voice, mixed to mono at OUT_SR and sped up or slowed down, with a soft start and end
function renderLine(buf, rate) {
  const step = buf.sampleRate * rate / OUT_SR, n = Math.max(0, Math.floor((buf.length - 1) / step)), out = new Float32Array(n);
  const ch = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c)), C = ch.length, w = Math.max(1, Math.floor(step)), f = Math.min(Math.floor(OUT_SR * 0.02), n >> 2);
  for (let i = 0; i < n; i++) {
    const x = i * step, j = x | 0; let v = 0;
    if (w > 1) { for (const d of ch) { let s = 0; for (let k = 0; k < w; k++) s += d[j + k] || 0; v += s / w; } }
    else { const t = x - j; for (const d of ch) v += d[j] + ((d[j + 1] ?? d[j]) - d[j]) * t; }
    v /= C; if (i < f) v *= i / f; else if (i > n - f) v *= (n - i) / f; out[i] = v;
  }
  return out;
}
function newPart() { return { enc: mp3Stream(), t: 0, n: 0, words: [], chapters: [], pk: [], acc: 0, cnt: 0, head: null }; }
async function pushSamples(p, f) {
  const W = OUT_SR / PBPS;
  for (let i = 0; i < f.length; i++) { p.acc += f[i] * f[i]; if (++p.cnt >= W) { p.pk.push(Math.sqrt(p.acc / p.cnt)); p.acc = 0; p.cnt = 0; } }
  p.t += f.length / OUT_SR; if (f.length) await p.enc.push(f);
}
const silence = s => new Float32Array(Math.max(0, Math.round(s * OUT_SR)));
function headBefore(i) { for (let k = i; k >= 0; k--) if (items[k]?.head) return items[k].text; return null; }

async function sendAll(title) {
  if (isEl() && !items.some(x => x.file)) return sendEl(title);
  mixer(); if (!ac) return sendMsg('This browser cannot make the MP3. Try Chrome or Safari.');
  sending = true; sendStop = false; $('sendFull').disabled = $('another').disabled = $('sendGo').disabled = $('sendName').disabled = true; $('sendCancel').textContent = 'Stop';
  let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  const t0 = Date.now(), hasHeads = items.some(x => x.head), parts = []; let p = newPart(), fails = 0, said = 0;
  try {
    for (let k = 0; k < spoken.length; k++) {
      if (sendStop) throw new Error('stopped');
      const i = spoken[k], it = items[i];
      for (let x = 1; x <= 4; x++) { const j = spoken[k + x]; if (j != null) bufFor(j).catch(() => {}); } // fetch the next lines while this one is made
      const el = (Date.now() - t0) / 1000, left = k > 3 ? Math.round(el / k * (spoken.length - k) / 60) : null;
      sendMsg(`Making your MP3… line ${k + 1} of ${spoken.length} (${Math.round(k / spoken.length * 100)}%)${left != null ? ` · about ${left < 1 ? 'a minute' : left + ' min'} left` : ''}. Keep this page open.`);
      let buf;
      try { buf = await bufFor(i, x => sendMsg(`Downloading the free voice… ${Math.round(x * 100)}%`)); fails = 0; }
      catch (err) { if (++fails >= 3) throw err; continue; }
      const rate = isEl() || it.file ? 1 : +$('rate').value, voiceS = renderLine(buf, rate), reps = repFor(k);
      if (p.t >= PART_S) { parts.push(await finishPart(p)); p = newPart(); }
      const h = hasHeads ? headBefore(i) : null;
      if (!p.chapters.length) p.chapters.push({ t: 0, title: h || (parts.length ? `Part ${parts.length + 1}` : 'Start') });
      else if (hasHeads && h && h !== p.head) p.chapters.push({ t: p.t, title: h.slice(0, 80) });
      else if (!hasHeads && p.n && p.n % 10 === 0) p.chapters.push({ t: p.t, title: it.text.slice(0, 60) });
      p.head = h; p.n++;
      for (let r = 0; r < reps; r++) {
        const a = p.t; await pushSamples(p, voiceS.slice()); const b = p.t;
        const ws = it.text.split(/\s+/).filter(Boolean), d = (b - a) / (ws.length || 1);
        ws.forEach((x, n) => p.words.push({ text: x, start: a + n * d, end: a + (n + 1) * d, ...(n === ws.length - 1 ? { p: 1 } : {}) }));
        const last = k === spoken.length - 1 && r === reps - 1; if (!last) await pushSamples(p, silence(gapAfter(k)));
      }
      said++;
    }
    if (!said) throw new Error('none of the lines could be read');
    parts.push(await finishPart(p)); p = null;
    const many = parts.length > 1, saved = [];
    for (let n = 0; n < parts.length; n++) {
      sendMsg(`Saving to your MemoPad…${many ? ` part ${n + 1} of ${parts.length}` : ''}`);
      const x = parts[n];
      saved.push(await saveTrack(x.mp3, { title: (many ? `${title} (part ${n + 1})` : title).slice(0, 200), category: 'A cappella', description: 'Read aloud in the MemoPad Reader', duration: x.dur, peaks: x.peaks, words: x.words, chapters: x.chapters }));
    }
    sendMsg(`Sent ✓ ${many ? `${parts.length} parts are` : 'It is'} on your MemoPad main page. <a href="/?m=${saved[0].id}">Open it in MemoPad</a>, or tap ＋ New one to make the next.`);
    $('sendRow').hidden = true; 
  } catch (err) {
    p?.enc.kill();
    sendMsg(err.message === 'stopped' ? 'Stopped. Nothing was sent.' : 'Could not send it: ' + (err.message || err) + '. Nothing was sent, so you can try again.');
  } finally {
    sending = false; $('sendFull').disabled = $('another').disabled = $('sendGo').disabled = $('sendName').disabled = false; $('sendCancel').textContent = 'Cancel';
    try { await lock?.release(); } catch {}
  }
}
async function finishPart(p) {
  sendMsg('Finishing the MP3…'); const mp3 = await p.enc.end();
  if (p.cnt) p.pk.push(Math.sqrt(p.acc / p.cnt));
  let mx = 0; for (const v of p.pk) mx = Math.max(mx, v);
  return { mp3, dur: p.t, words: p.words, chapters: p.chapters, peaks: p.pk.map(v => Math.pow(v / (mx || 1), 0.7)) };
}

/* ---------- Write for me (from Create): MemoPad writes affirmations from your goal ---------- */
const pickOn = id => document.querySelector(`#${id} .on`)?.dataset || {};
['tone', 'wStyle', 'howMany', 'intro'].forEach(id => $(id).onclick = e => { const b = e.target.closest('button'); if (!b) return; $(id).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
let writing = false;
$('write').onclick = async () => {
  if (writing) return; const info = t => ($('writeInfo').textContent = t), goal = $('goal').value.trim();
  if (!goal) return info('Write what you want first, e.g. "feel calm and confident at work".');
  const { data } = supabase ? await supabase.auth.getSession() : { data: null }, tok = data?.session?.access_token;
  if (!tok) return (($('writeInfo').innerHTML = 'Sign in on the <a href="/">MemoPad home page</a> first, then come back here.'));
  writing = true; $('write').disabled = true;
  const n = +pickOn('howMany').n || 25, tone = pickOn('tone').t || 'calm and steady', style = pickOn('wStyle').s || 'mixed', wantIntro = pickOn('intro').i !== '0';
  const PER = 50, nCh = Math.ceil(n / PER), done = []; let got = 0;
  const call = async body => {
    for (let a = 0; ; a++) {
      const r = await fetch('/api/write', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify({ goal, tone, style, total: n, person: 'i', areas: [], include: '', ...body }) });
      if (r.ok) return (await r.json()).lines || [];
      if ((r.status === 429 || r.status >= 500) && a < 2) { await new Promise(w => setTimeout(w, 3000 * (a + 1))); continue; }
      throw new Error(r.status === 401 ? 'please sign in again on the home page' : r.status === 429 ? 'the writer is busy, try again in a minute' : 'the writer is not available right now');
    }
  };
  try {
    info(n > 50 ? 'Planning your chapters…' : 'Writing your affirmations…');
    const titles = await call({ mode: 'titles', count: nCh });
    const intro = wantIntro ? await call({ mode: 'intro', size: String(n), introHow: $('introHow')?.value.trim() || '', title: nCh === 1 ? titles[0] || '' : '' }) : [];
    const name = k => (titles[k] || `Part ${k + 1}`).replace(/^chapter\s*\d*[:.\-\s]*/i, '').trim();
    let next = 0;
    const worker = async () => {
      while (next < nCh) {
        const k = next++, want = Math.min(PER, n - k * PER);
        const lines = await call({ count: want, chapter: name(k), avoid: done.flat().slice(-30) });
        done[k] = lines; got += lines.length; info(`Writing your affirmations… ${got} of ${n}`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, nCh) }, worker));
    const out = [];
    if (intro.length) out.push('# Introduction', ...intro);
    done.forEach((lines, k) => out.push(`# Chapter ${k + 1}: ${name(k)}`, ...lines));
    const keep = $('text').value.trim();
    $('text').value = (keep ? keep + '\n' : '') + out.join('\n'); countText();
    info(`Done: ${got} affirmations in ${nCh} chapter${nCh > 1 ? 's' : ''}${intro.length ? ', with an introduction' : ''}. Edit any you like, then tap "Ready to read ✓".`); $('wfm').open = false;
  } catch (e) { info('Could not write them: ' + e.message + '.'); }
  writing = false; $('write').disabled = false;
};

/* ---------- paste, then one tap: save as MP3, then make another ---------- */
$('saveMp3').onclick = async () => {
  if (sending) return;
  if (!$('text').value.trim()) { $('upInfo').textContent = 'Paste or write your affirmations first.'; return; }
  if (!(await signedIn())) { $('upInfo').innerHTML = 'Sign in on the <a href="/">MemoPad home page</a> first, then come back and tap Save as MP3.'; return; }
  openReader(); if (!spoken.length) return;
  $('sendBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
  sendAll(defaultName());
};
$('another').onclick = () => {
  stop(); $('text').value = ''; docName = ''; countText(); $('sendRow').hidden = true;
  sendMsg('Save puts the whole track on your MemoPad main page. New one clears this so you can paste the next.');
  $('readBox').hidden = true; $('editBox').hidden = false; placeSettings(false); $('text').focus(); scrollTo({ top: $('editBox').getBoundingClientRect().top + scrollY - 80, behavior: 'smooth' });
};

/* ---------- the simple way for natural (ElevenLabs) voices ----------
   No sound engine and no encoder on the phone: the voice service already sends MP3, so we ask it
   for the words in a few big pieces (pauses written in as <break> tags), join the MP3 pieces end to
   end, and upload. That is the part that kept failing on iPhone, so it is gone for these voices. */
const EL_MAX = 2300, EL_KBPS = 128, PART_BYTES = 44 * 1024 * 1024; // ~45 min per track, under the 50 MB limit
function elChunks() {
  const out = []; let cur = null, head = null;
  const close = () => { if (cur && cur.lines.length) out.push(cur); cur = null; };
  spoken.forEach((i, k) => {
    const h = headBefore(i); if (h !== head) { head = h; close(); }
    const it = items[i], reps = repFor(k), gap = Math.min(3, Math.max(0.3, gapAfter(k)));
    const said = Array.from({ length: reps }, () => it.text).join(` <break time="${gap.toFixed(1)}s" /> `);
    const piece = said + (k < spoken.length - 1 ? ` <break time="${gap.toFixed(1)}s" />` : '');
    if (!cur || (cur.text + ' ' + piece).length > EL_MAX) { close(); cur = { text: '', lines: [], head }; }
    cur.text += (cur.text ? ' ' : '') + piece; cur.lines.push({ text: it.text, reps });
  });
  close(); return out;
}
async function elPiece(text, voiceId, prev, next) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice: voiceId, speed: elSpeed(), prev, next }) });
      if (r.ok) return await r.blob();
      const e = await r.json().catch(() => ({}));
      if (r.status === 402 || e.error === 'quota') throw new Error(OUT_OF_CREDITS);
      if (r.status < 500 && r.status !== 429) throw new Error(e.error === 'text' ? 'a section is too long' : 'the voice service said no (' + (e.error || r.status) + ')');
      if (a === 2) throw new Error('the natural voice service is not answering right now (' + (e.status || r.status) + ')');
    } catch (err) { if (a === 2 || /said no|too long|credits/.test(err.message)) throw err; }
    await new Promise(r => setTimeout(r, 1500 * (a + 1)));
  }
  throw new Error('the natural voice service is not answering right now');
}
const OUT_OF_CREDITS = 'the natural voice (ElevenLabs) has run out of credits for this month. Pick a free voice in Voice settings, or top up ElevenLabs';
// how many natural-voice credits are left (null if we cannot tell)
async function elCreditsLeft() {
  try { const r = await fetch('/api/tts', { cache: 'no-store' }); if (!r.ok) return null; const j = await r.json(); return j; } catch { return null; }
}

// Kheron 26 Dec (captions drifting): each piece from the voice service is a whole MP3 with its own ID3 tag and LAME "Info"
// header frame. Joined end to end, those headers sit mid-file; Chrome plays through them but other players skip them,
// about 0.03 s per join, so the voice ran up to 0.6 s ahead of the captions by the end of a track. Strip them so the
// joined file is plain audio frames and every player keeps the same time.
async function cleanMp3(blob) {
  if (!blob) return blob;
  try {
    const b = new Uint8Array(await blob.arrayBuffer()); let i = 0, end = b.length;
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) i = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127)) + (b[5] & 16 ? 10 : 0);
    if (end - i > 128 && b[end - 128] === 0x54 && b[end - 127] === 0x41 && b[end - 126] === 0x47) end -= 128; // ID3v1 "TAG"
    while (i < end - 4 && !(b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0)) i++; // first frame sync
    if (i < end - 4) { // first frame is a Xing/Info header? skip it
      const ver = (b[i + 1] >> 3) & 3, br = (b[i + 2] >> 4) & 15, sr = (b[i + 2] >> 2) & 3, pad = (b[i + 2] >> 1) & 1;
      const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
      const SR = ver === 3 ? [44100, 48000, 32000] : ver === 2 ? [22050, 24000, 16000] : [11025, 12000, 8000];
      const kbps = (ver === 3 ? BR1 : BR2)[br], rate = SR[sr];
      if (kbps && rate) { const len = Math.floor((ver === 3 ? 144 : 72) * kbps * 1000 / rate) + pad, head = String.fromCharCode(...b.subarray(i + 4, Math.min(i + len, end)));
        if (/Xing|Info/.test(head)) i += len; }
    }
    return i || end !== b.length ? new Blob([b.subarray(i, end)], { type: 'audio/mpeg' }) : blob;
  } catch { return blob; }
}

async function sendEl(title) {
  sending = true; sendStop = false; $('sendFull').disabled = $('another').disabled = $('sendGo').disabled = $('sendName').disabled = true; $('sendCancel').textContent = 'Stop';
  let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  const voiceId = voice.slice(3), chunks = elChunks(), t0 = Date.now(), saved = [];
  let part = { blobs: [], bytes: 0, t: 0, words: [], chapters: [] };
  // check the credits first, so a long document does not use them up halfway and save nothing
  sendMsg('Checking the natural voice credits…');
  const need = chunks.reduce((s, c) => s + c.text.replace(/<break[^>]*>/g, '').length, 0), cr = await elCreditsLeft();
  if (cr && cr.left < need) {
    const when = cr.resets ? new Date(cr.resets * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null;
    sendMsg(`Not enough natural voice credits for this one: it needs about ${need.toLocaleString()} and ${cr.left.toLocaleString()} are left${when ? ` (they top up on ${when})` : ''}. Nothing was used. Pick a free voice in Voice settings, make a shorter one, or top up ElevenLabs.`);
    sending = false; $('sendFull').disabled = $('another').disabled = $('sendGo').disabled = $('sendName').disabled = false; $('sendCancel').textContent = 'Cancel';
    try { await lock?.release(); } catch {}
    return;
  }
  const flush = async (n, last) => {
    if (!part.blobs.length) return;
    const many = !last || saved.length > 0;
    sendMsg(`Saving to your MemoPad…${many ? ` part ${saved.length + 1}` : ''}`);
    const mp3 = new Blob(part.blobs, { type: 'audio/mpeg' });
    saved.push(await saveTrack(mp3, { title: (many ? `${title} (part ${saved.length + 1})` : title).slice(0, 200), category: 'A cappella', description: 'Read aloud in the MemoPad Reader', duration: part.t, words: part.words, chapters: part.chapters.length ? part.chapters : [{ t: 0, title: 'Start' }] }));
    part = { blobs: [], bytes: 0, t: 0, words: [], chapters: [] };
  };
  try {
    // fetch two pieces at a time so long documents go faster
    const jobs = new Map(), get = n => { if (n < chunks.length && !jobs.has(n)) jobs.set(n, elPiece(chunks[n].text, voiceId, chunks[n - 1]?.lines.at(-1)?.text || '', chunks[n + 1]?.lines[0]?.text || '')); return jobs.get(n); };
    for (let n = 0; n < chunks.length; n++) {
      if (sendStop) throw new Error('stopped');
      get(n); get(n + 1); get(n + 2);
      const left = n > 1 ? Math.max(1, Math.round((Date.now() - t0) / n * (chunks.length - n) / 60000)) : null;
      sendMsg(`Making your MP3… ${Math.round(n / chunks.length * 100)}%${left ? ` · about ${left} min left` : ''}. Keep this page open.`);
      const blob = await cleanMp3(await get(n)); jobs.delete(n);
      if (!blob) throw new Error('the natural voice service is not answering right now');
      if (part.bytes + blob.size > PART_BYTES) await flush(n, false);
      const c = chunks[n], dur = blob.size * 8 / (EL_KBPS * 1000), a = part.t;
      if (c.head && (!part.chapters.length || part.chapters.at(-1).title !== c.head)) part.chapters.push({ t: a, title: c.head.slice(0, 80) });
      else if (!part.chapters.length) part.chapters.push({ t: 0, title: saved.length ? `Part ${saved.length + 1}` : 'Start' });
      // spread the words over this piece, by length (good enough for read-along)
      const toks = c.lines.flatMap(l => Array.from({ length: l.reps }, () => l.text.split(/\s+/).filter(Boolean).map((w, i, arr) => ({ w, end: i === arr.length - 1 })))).flat();
      const tot = toks.reduce((s, x) => s + x.w.length + 1, 0) * 1.15; let acc = 0;
      toks.forEach(x => { const st = a + acc / tot * dur; acc += x.w.length + 1; part.words.push({ text: x.w, start: st, end: a + acc / tot * dur, ...(x.end ? { p: 1 } : {}) }); });
      part.blobs.push(blob); part.bytes += blob.size; part.t += dur;
    }
    await flush(chunks.length, true);
    sendMsg(`Sent ✓ ${saved.length > 1 ? `${saved.length} parts are` : 'It is'} on your MemoPad main page. <a href="/?m=${saved[0].id}">Open it in MemoPad</a>, or tap ＋ New one to make the next.`);
    $('sendRow').hidden = true; 
  } catch (err) {
    sendMsg(err.message === 'stopped' ? 'Stopped. Nothing was sent.' : 'Could not send it: ' + (err.message || err) + '. Nothing was sent, so you can try again.');
  } finally {
    sending = false; $('sendFull').disabled = $('another').disabled = $('sendGo').disabled = $('sendName').disabled = false; $('sendCancel').textContent = 'Cancel';
    try { await lock?.release(); } catch {}
  }
}
// Voice | Beat switch above the dock's buttons: in Beat mode the same spot drags, skips and pauses the beat
mountVB({ before: $('dock').querySelector('.dctl'), voice: [$('dock').querySelector('.dctl')], audio: bAud, tiles: () => [...$('mpBeats').children], toggle: beatToggle });
