// Play over music (pilot): an affirmation track on top of a YouTube song or a music file, each with its own volume.
// YouTube plays in its own official player (we only control play, pause and volume); nothing is downloaded or re-recorded.
import './create.css';
import { mountVB } from './vbswitch.js';
import { supabase, BUCKET, TABLE, audioGet } from './cloud.js';
import { parseYt, loadYtApi, beatTiles } from './yt.js';
import { lineRepeater } from './linerep.js';
import { mpTiles, soundTiles } from './beats.js';
import { VOICES, orb } from './voices.js';
import { token, writeAffirmations, makeTrack, parseLines } from './voicemake.js';
import { LOFI_DRAW } from './lofi.js';
const $ = id => document.getElementById(id);
const aud = $('aud'), mus = $('mus'), q = new URLSearchParams(location.search);
const msg = t => ($('msg').textContent = t);
const fmt = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
let mMode = 'mp', yt = null, ytReady = false, playing = false, actx = null, aGain = null, mGain = null;

// Affirmations go through Web Audio so the volume works on iPhone too (iOS ignores audio.volume), and can be boosted to 200%.
let graph = function () {
  if (actx) return; actx = new (window.AudioContext || window.webkitAudioContext)();
  aGain = actx.createGain(); actx.createMediaElementSource(aud).connect(aGain).connect(actx.destination);
  mGain = actx.createGain(); actx.createMediaElementSource(mus).connect(mGain).connect(actx.destination);
  applyVol();
}
function applyVol() {
  const a = +$('aVol').value / 100, m = +$('mVol').value / 100, b = +$('bVol').value / 100;
  // With YouTube and a MemoPad beat together, the beat has its own slider.
  if (aGain) aGain.gain.value = a; if (mGain) mGain.gain.value = both() ? b : m;
  if (yt && ytReady) yt.setVolume(Math.round(m * 100));
}
$('aVol').oninput = applyVol; $('mVol').oninput = applyVol; $('bVol').oninput = applyVol;

function seg(id, attr, sel, on) {
  $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; [...$(id).children].forEach(x => x.classList.toggle('on', x === b)); document.querySelectorAll(`[${sel}]`).forEach(p => (p.hidden = p.getAttribute(sel) !== b.dataset[attr])); on(b.dataset[attr]); });
}
seg('aMode', 'a', 'data-ap', () => {});
seg('mMode', 'm', 'data-mp', m => { mMode = m; $('ytBox').hidden = m !== 'yt' || !yt; if (m !== 'yt' && yt && ytReady) yt.pauseVideo(); musFor(m); drawRecent(); });
// The music player holds whichever is chosen under the open chip: a MemoPad beat or your own file.
function musFor(m) {
  const wasOn = playing && !mus.paused; mus.pause();
  const t = $('mpBeats').querySelector('.on'), f = $('mFile').files[0];
  const src = (m === 'mp' || m === 'yt') && t ? t.dataset.beat : m === 'file' && f ? URL.createObjectURL(f) : '';
  if (src) { if (mus.getAttribute('src') !== src) mus.src = src; if (wasOn || (playing && m === 'yt')) mus.play().catch(() => {}); } else mus.removeAttribute('src');
  showBoth();
}
// A MemoPad beat and a YouTube video can play together: pick a beat, then load YouTube.
const beatOn = () => $('mpBeats').querySelector('.on');
const both = () => mMode === 'yt' && !!beatOn();
function showBoth() {
  const t = beatOn(), on = both();
  $('bothNote').hidden = mMode !== 'yt';
  $('bothNote').innerHTML = t ? `<b>${t.querySelector('b').textContent}</b> plays with YouTube too. <button type="button" class="lnk" id="beatOff">Turn the beat off</button>`
    : 'Want a MemoPad beat under YouTube too? Pick one in MemoPad beats, then come back here.';
  $('bVolRow').hidden = !on; $('mVol').previousElementSibling.textContent = on ? 'YouTube' : 'Music';
  applyVol();
}
$('bothNote').onclick = e => { if (e.target.id !== 'beatOff') return; beatOn()?.classList.remove('on'); mus.pause(); mus.removeAttribute('src'); showBoth(); };

/* ---------- affirmations ---------- */
// speed (0.9× to start, remembered) and "say each line" (needs the memo's read-along words)
let words = [], chapters = [], title = '';
const each = lineRepeater(aud, () => words);
const rate = () => +$('aRate').value;
$('aRate').value = localStorage.getItem('mp.acRate') || '0.9';
$('aRate').onchange = () => { aud.playbackRate = rate(); localStorage.setItem('mp.acRate', rate()); };
$('aEach').value = localStorage.getItem('mp.each') || '1'; each.set($('aEach').value);
$('aEach').onchange = () => { each.set($('aEach').value); localStorage.setItem('mp.each', $('aEach').value); if (+$('aEach').value > 1 && !words.length) msg('Say each line needs a memo with read-along words (tracks from the Reader have them).'); };
$('aGap').value = localStorage.getItem('mp.gap') || '0'; each.gap($('aGap').value);
$('aGap').onchange = () => { each.gap($('aGap').value); localStorage.setItem('mp.gap', $('aGap').value); };
aud.addEventListener('loadedmetadata', () => (aud.playbackRate = rate()));
async function loadMemos() {
  const sel = $('memo');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) { sel.innerHTML = '<option value="">Sign in on MemoPad first, or use a file</option>'; return; }
  const { data, error } = await supabase.from(TABLE).select('id,title,audio_path,user_id').order('created_at', { ascending: false });
  if (error || !data?.length) { sel.innerHTML = '<option value="">No memos yet</option>'; return; }
  sel.innerHTML = '<option value="">Choose a memo</option>' + data.map(r => `<option value="${r.id}" data-path="${r.audio_path.replace(/"/g, '&quot;')}">${r.title.replace(/</g, '&lt;')}${r.user_id === session.user.id ? '' : ' · shared'}</option>`).join('');
  const want = q.get('id'); if (want && data.some(r => r.id === want)) { sel.value = want; pickMemo(); }
}
async function pickMemo() {
  const o = $('memo').selectedOptions[0]; if (!o?.dataset.path) return;
  stopAll(); msg('Loading the memo…');
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(o.dataset.path, 6 * 3600);
  if (error) return msg('That memo could not be loaded.');
  words = []; chapters = []; title = o.textContent.replace(/ · shared$/, ''); each.reset(); aud.src = data.signedUrl; capKey = null;
  const id = o.value; supabase.from(TABLE).select('words,chapters').eq('id', id).maybeSingle().then(({ data: w }) => { if ($('memo').value === id) { words = w?.words || []; chapters = w?.chapters || []; capKey = null; } });
  msg('Ready. Add your music, then press Play both.');
}
$('memo').onchange = pickMemo;
$('aFile').onchange = e => { const f = e.target.files[0]; if (!f) return; stopAll(); words = []; chapters = []; title = f.name.replace(/\.[^.]+$/, ''); capKey = null; aud.src = URL.createObjectURL(f); msg('Ready. Add your music, then press Play both.'); };

/* ---------- music ---------- */
// Recently played YouTube: the last 8 links you loaded here, kept on this device.
const RKEY = 'mp.ytRecent', esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const recent = () => { try { return JSON.parse(localStorage.getItem(RKEY)) || []; } catch { return []; } };
let lastUrl = '';
function remember(url, name) {
  if (!url) return; lastUrl = url; const old = recent().find(r => r.url === url);
  const list = [{ url, name: name || old?.name || '', at: Date.now() }, ...recent().filter(r => r.url !== url)].slice(0, 8);
  localStorage.setItem(RKEY, JSON.stringify(list)); drawRecent();
}
function nameIt() {
  const t = yt?.getVideoData?.()?.title; if (!t || !lastUrl) return;
  const list = recent(), r = list.find(x => x.url === lastUrl); if (!r || r.name === t) return;
  r.name = t; localStorage.setItem(RKEY, JSON.stringify(list)); drawRecent();
}
const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
function drawRecent() {
  const list = recent(); $('ytRec').hidden = !list.length || mMode !== 'yt';
  $('ytRecList').innerHTML = list.map(r => `<button type="button" data-url="${esc(r.url)}"><b>${esc(r.name || r.url.replace(/^https?:\/\/(www\.)?/, ''))}</b><small>${ago(r.at)}</small></button>`).join('');
}
$('ytRecList').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('yt').value = b.dataset.url; $('ytLoad').click(); };
$('ytRecClr').onclick = () => { localStorage.removeItem(RKEY); drawRecent(); };

$('ytLoad').onclick = async () => {
  const v = parseYt($('yt').value); if (!v) return msg('That does not look like a YouTube link.');
  remember($('yt').value.trim(), $('yt').dataset.name || ''); delete $('yt').dataset.name;
  msg('Loading YouTube…'); let YT; try { YT = await loadYtApi(); } catch { return msg('YouTube did not load. Check your connection, or use a music file instead.'); } $('ytBox').hidden = false; ytReady = false;
  const cue = () => { if (v.list) yt.cuePlaylist({ listType: 'playlist', list: v.list, index: 0 }); else yt.cueVideoById(v.id); };
  if (yt) { cue(); setTimeout(nameIt, 1500); ytReady = true; applyVol(); msg('Song loaded. Press Play both.'); return; }
  yt = new YT.Player('ytPlayer', {
    width: '100%', height: '100%', playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
    events: {
      onReady: () => { ytReady = true; cue(); setTimeout(nameIt, 1500); applyVol(); msg('Song loaded. Press Play both.'); },
      onStateChange: e => { nameIt(); if (e.data === YT.PlayerState.ENDED && playing && $('loopM').checked) { if (v.list) yt.playVideoAt(0); else { yt.seekTo(0); yt.playVideo(); } } },
      onError: () => msg('YouTube would not play that one here (some songs are blocked from playing on other sites). Try another link.'),
    },
  });
};
$('presets').innerHTML = beatTiles();
$('presets').onclick = e => { const b = e.target.closest('button'); if (!b) return; [...$('presets').children].forEach(x => x.classList.toggle('on', x === b)); $('yt').value = b.dataset.yt; $('yt').dataset.name = b.querySelector('b')?.textContent || ''; $('ytLoad').click(); };
$('yt').onkeydown = e => { if (e.key === 'Enter') $('ytLoad').click(); };
// MemoPad's own beats: plain looping files, so they keep playing with the screen locked. Picking one never starts it on its own,
// unless both are already playing, then it swaps straight in.
$('mpBeats').innerHTML = mpTiles() + soundTiles();
$('mpBeats').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.classList.contains('on')) { b.classList.remove('on'); mus.pause(); mus.removeAttribute('src'); showBoth(); return msg('Beat off.'); }
  [...$('mpBeats').children].forEach(x => x.classList.toggle('on', x === b));
  mus.src = b.dataset.beat; mus.loop = $('loopM').checked;
  if (playing) mus.play().catch(() => {}); else msg(`${b.querySelector('b').textContent} ready. Press Play both.`);
};
$('mFile').onchange = e => { const f = e.target.files[0]; if (f) { mus.src = URL.createObjectURL(f); msg('Music ready. Press Play both.'); } };
$('loopM').onchange = () => (mus.loop = $('loopM').checked); mus.loop = true;
$('loopA').onchange = () => (aud.loop = $('loopA').checked);

/* ---------- play both ---------- */
function setBtn() { $('play').textContent = playing ? 'PAUSE BOTH' : 'PLAY BOTH'; }
function stopAll() { playing = false; aud.pause(); mus.pause(); if (yt && ytReady) yt.pauseVideo(); setBtn(); }
$('play').onclick = async () => {
  if (each.inGap()) { each.cancel(); return stopAll(); }
  if (playing) return stopAll();
  if (!aud.src) return msg('Choose your affirmations in step 1 first.');
  graph(); await actx.resume(); playing = true; setBtn(); msg('');
  try { await aud.play(); } catch { stopAll(); return msg('The affirmations could not play. Try another memo or file.'); }
  if (mMode === 'yt' && yt && ytReady) { applyVol(); yt.playVideo(); }
  if (mus.getAttribute('src')) mus.play().catch(() => {}); // a MemoPad beat or your file (with YouTube too, if both are chosen)
};
aud.onended = () => { if (rec) return endRec(); if (!aud.loop) { stopAll(); msg('Finished. Did you get the message?'); } };
aud.ontimeupdate = () => { $('tNow').textContent = fmt(aud.currentTime); if (aud.duration) $('seek').value = Math.round(1000 * aud.currentTime / aud.duration); };
aud.onloadedmetadata = () => ($('tDur').textContent = fmt(aud.duration));
$('seek').oninput = () => { if (aud.duration) aud.currentTime = aud.duration * $('seek').value / 1000; };

// Coming from Create: use the track just made on this device.
async function loadLocal() {
  const b = await audioGet('_create_last'); if (!b) return false;
  document.querySelector('[data-a=file]').click(); aud.src = URL.createObjectURL(b);
  $('aFile').insertAdjacentHTML('afterend', '<span class="hint">Using the track you just made.</span>');
  msg('Your new track is ready. Pick a beat, then press Play both.'); return true;
}
(q.get('local') ? loadLocal() : Promise.resolve()).then(loadMemos);

// paste words (or written for you): read aloud here in a natural voice, as one MP3 that plays over the beat
let voice = localStorage.getItem('mp.playVoice') || VOICES[0].id, made = null, wroteFor = '', making = false, stopMake = false, preview = null;
const NAT = VOICES.filter(v => v.id.startsWith('el:'));
if (!NAT.some(v => v.id === voice)) voice = NAT[0].id;
function drawVoices() { $('pVoices').innerHTML = NAT.map(v => `<button type="button" class="vchip${v.id === voice ? ' on' : ''}" data-id="${v.id}"><i class="orb" style="background:${orb(v)}"></i><span><b>${v.name}</b><small>${v.desc}</small></span></button>`).join(''); }
drawVoices();
$('pVoices').onclick = e => {
  const b = e.target.closest('[data-id]'); if (!b) return; voice = b.dataset.id; localStorage.setItem('mp.playVoice', voice); drawVoices();
  const v = NAT.find(x => x.id === voice); preview?.pause(); if (v?.preview && !playing) { preview = new Audio(v.preview); preview.play().catch(() => {}); }
};
const pInfo = t => ($('pasteInfo').textContent = t);
$('pasteText').oninput = () => { made = null; if (!$('pasteText').value.trim()) wroteFor = ''; };
$('pasteRead').onclick = async () => {
  if (making) return; const text = $('pasteText').value.trim(); if (!text) return pInfo('Paste or write your affirmations first.');
  if (made && made.text === text && made.voice === voice) return useMade();
  making = true; stopMake = false; $('pasteRead').disabled = true; $('pasteStop').hidden = false; preview?.pause();
  let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  try {
    const r = await makeTrack(text, voice, { onInfo: pInfo, stop: () => stopMake });
    const first = wroteFor || parseLines(text).find(x => !x.head)?.text || 'Your affirmations';
    made = { ...r, text, voice, title: first.split(/\s+/).slice(0, 6).join(' ').replace(/[.,;:!?]+$/, '') };
    useMade(); pInfo(`Ready ✓ ${r.lines} affirmation${r.lines === 1 ? '' : 's'}, ${fmt(r.duration)} long. Press Play both, or Save as MP3.`);
  } catch (e) { pInfo(e.message === 'stopped' ? 'Stopped.' : 'Could not read it: ' + (e.message || e) + '.'); }
  making = false; $('pasteRead').disabled = false; $('pasteStop').hidden = true; try { await lock?.release(); } catch {}
};
$('pasteStop').onclick = () => { stopMake = true; };
function useMade() {
  stopAll(); words = made.words; chapters = made.chapters; title = made.title; each.reset(); capKey = null;
  if (aud.src.startsWith('blob:')) URL.revokeObjectURL(aud.src); aud.src = URL.createObjectURL(made.blob); aud.playbackRate = rate();
  msg('Your affirmations are ready. Add your music, then press Play both.'); $('rp').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
// the free voices run inside the Reader
$('pasteReader').onclick = () => {
  const text = $('pasteText').value.trim(); if (!text) return pInfo('Paste your affirmations first.');
  sessionStorage.setItem('mp.doc', JSON.stringify({ name: 'Your pasted words', text, save: false })); location.href = '/reader.html?doc';
};
// write for me: written here, then dropped into Paste words so you can pick the voice
['wStyle', 'wMany', 'wIntro'].forEach(id => $(id).onclick = e => { const b = e.target.closest('button'); if (b) [...$(id).children].forEach(x => x.classList.toggle('on', x === b)); });
let writing = false;
$('wGo').onclick = async () => {
  if (writing) return; const info = t => ($('wInfo').textContent = t), goal = $('wGoal').value.trim();
  if (!goal) return info('Write what you want first, e.g. "feel calm and confident at work".');
  const tok = await token(); if (!tok) return (($('wInfo').innerHTML = 'Sign in on the <a href="/">MemoPad home page</a> first, then come back here.'));
  writing = true; $('wGo').disabled = true;
  try {
    const r = await writeAffirmations({ goal, n: +$('wMany').querySelector('.on').dataset.n, intro: $('wIntro').querySelector('.on').dataset.i === '1', introHow: $('wIntroHow')?.value.trim() || '', style: $('wStyle').querySelector('.on').dataset.s, tok, onInfo: info });
    $('pasteText').value = r.text; made = null; wroteFor = goal.charAt(0).toUpperCase() + goal.slice(1); document.querySelector('[data-a=paste]').click();
    pInfo(`Written ✓ ${r.count} affirmations${r.chapters > 1 ? ` in ${r.chapters} chapters` : ''}${r.intro ? ', with an introduction' : ''}. Edit any you like, pick a voice, then tap Read it.`);
    info('Done. Your lines are in Paste words.');
  } catch (e) { info('Could not write them: ' + e.message + '.'); }
  writing = false; $('wGo').disabled = false;
};
$('wGoal').onkeydown = e => { if (e.key === 'Enter') $('wGo').click(); };
if (q.has('write')) { document.querySelector('[data-a=write]').click(); $('wGoal').value = sessionStorage.getItem('mp.write') || ''; }

/* ---------- the Reader-style screen: Captions, Bars or Time ---------- */
const isEnd = x => /[.!?…]["'”’)]*$/.test(x);
let view = 'cap', capKey = null, an = null, anBuf = null;
$('viewSw').onclick = e => { const b = e.target.closest('button'); if (!b) return; view = b.dataset.v; [...$('viewSw').children].forEach(x => x.classList.toggle('on', x === b)); $('rp').classList.toggle('cap', view === 'cap'); $('vCap').hidden = view === 'time'; $('vTime').hidden = view !== 'time'; capKey = null; };
function lineAt(t) {
  if (!words.length) return null; let i = words.findIndex(w => w.end > t); if (i < 0) i = words.length - 1;
  let j = i, k = i; while (j > 0 && !isEnd(words[j - 1].text)) j--; while (k < words.length - 1 && !isEnd(words[k].text)) k++;
  let nk = k + 1, ne = nk; while (ne < words.length - 1 && !isEnd(words[ne].text)) ne++;
  return { j, text: words.slice(j, k + 1).map(w => w.text).join(' '), next: nk < words.length ? words.slice(nk, ne + 1).map(w => w.text).join(' ') : '' };
}
const esc2 = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const BCOLS = ['#25DD5F', '#FFB000', '#EB7100', '#E10195'];
function barCol(t) { t = Math.max(0, Math.min(.999, t)) * (BCOLS.length - 1); const i = Math.floor(t), f = t - i, h = c => [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16)), a = h(BCOLS[i]), b = h(BCOLS[i + 1]); return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * f)).join(',')})`; }
function screen() {
  const t = aud.currentTime || 0;
  let ch = ''; for (const c of chapters) if (c.t <= t) ch = c.title; $('rCh').textContent = chapters.length > 1 ? ch : title;
  $('vClock').textContent = fmt(t); $('vSub').textContent = aud.duration ? 'of ' + fmt(aud.duration) : 'of this track';
  if (view !== 'time') {
    const L = lineAt(t), key = L ? 'l' + L.j : aud.src ? 'none:' + title : 'empty';
    if (key !== capKey) {
      capKey = key; const v = $('vCap');
      v.innerHTML = L ? `<span class="in">${esc2(L.text)}</span>${L.next ? `<span class="nx">${esc2(L.next)}</span>` : ''}` : aud.src ? `<span class="in">${esc2(title || 'Your affirmations')}</span><span class="nx">Captions show for tracks made in the Reader or transcribed on MemoPad.</span>` : '<span class="in">Pick your affirmations below, add a beat, then press Play both.</span>';
    }
  }
  const c = $('vizC'), x = c.getContext('2d'), W = c.width = c.clientWidth * devicePixelRatio, H = c.height = c.clientHeight * devicePixelRatio;
  x.clearRect(0, 0, W, H);
  if (view === 'bars') { // same bars as the Reader: mirrored from the middle, log-spaced, gentle dots when quiet
    if (an) an.getByteFrequencyData(anBuf); else if (anBuf) anBuf.fill(0);
    const d = devicePixelRatio || 1, F = anBuf || [], cx = W / 2, cy = H * 0.44, N = 28, gap = 4 * d, bw = Math.max(1, Math.min(16 * d, W / (N * 2) - gap)), idle = aud.paused ? 0.03 + 0.02 * Math.sin(performance.now() / 600) : 0;
    const band = k => { let m = 0; const a = Math.floor(1 + Math.pow(72, k / 32)), b = Math.max(a, Math.floor(1 + Math.pow(72, (k + 1) / 32))); for (let i = a; i <= b; i++) m = Math.max(m, F[i] || 0); return Math.min(1, Math.pow(m / 255, 1.5) * (1 + k / 18)); };
    for (let k = 0; k < N; k++) { const h = Math.max(3 * d, (band(Math.round(k / (N - 1) * 31)) + idle) * H * 0.5); x.fillStyle = barCol(k / N);
      [cx + k * (bw + gap) + gap / 2, cx - (k + 1) * (bw + gap) + gap / 2].forEach(px => { x.beginPath(); x.roundRect ? x.roundRect(px, cy - h / 2, bw, h, bw / 2) : x.rect(px, cy - h / 2, bw, h); x.fill(); }); }
  }
  requestAnimationFrame(screen);
}
requestAnimationFrame(screen);
const _graph = graph;
graph = function () { const first = !actx; _graph(); if (first && actx) { an = actx.createAnalyser(); an.fftSize = 256; anBuf = new Uint8Array(an.frequencyBinCount); aGain.connect(an); } };

/* ---------- Save as MP3 ---------- */
$('saveMp3').onclick = async () => {
  const mode = document.querySelector('#aMode .on')?.dataset.a, info = t => ($('saveInfo').textContent = t);
  if (mode === 'paste' || mode === 'write') {
    if (!made) return info($('pasteText').value.trim() ? 'Tap "Read it in this voice" first, then save it.' : 'Paste or write your affirmations first.');
    const a = document.createElement('a'); a.href = URL.createObjectURL(made.blob); a.download = made.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + '.mp3';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); return info('Saved to this device ✓');
  }
  if (mode === 'file') return info('That one is already a file on your device.');
  const o = $('memo').selectedOptions[0]; if (!o?.dataset.path) return info('Choose a memo first.');
  const b = $('saveMp3'); b.disabled = true; info('Saving…');
  try {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(o.dataset.path, 600); if (error) throw error;
    const r = await fetch(data.signedUrl); if (!r.ok) throw new Error('download ' + r.status);
    const blob = await r.blob(), ext = (o.dataset.path.split('.').pop() || 'mp3').toLowerCase(), name = (title || 'MemoPad track').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + '.' + (/^(mp3|m4a|wav|aac|ogg|webm)$/.test(ext) ? ext : 'mp3');
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    info('Saved to this device ✓');
  } catch (e) { info('Could not save it: ' + (e.message || e)); }
  b.disabled = false;
};

/* ---------- Save as video: records the captions screen with the voice and beat, ready to upload to YouTube ----------
   It records as it plays (a 10-minute track takes 10 minutes), using the phone's own video recorder, so nothing is uploaded.
   YouTube music can't go in: we can't record it, and it isn't yours to re-post. A MemoPad beat or your own file can. */
let rec = null, recNote = '', recBits = [], recCv = null, recDest = null, recRaf = 0, recLoopA = false;
const vInfo = t => ($('saveInfo').textContent = t);
function recType() {
  const opts = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
  return opts.find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
}
function wrap(x, text, maxW) {
  const out = []; let line = '';
  for (const w of String(text).split(/\s+/)) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t; }
  if (line) out.push(line); return out;
}
// Size: wide 1280x720 for YouTube, or tall 1080x1920 for Shorts, Reels and TikTok.
// Part: the whole track, one chapter, or every chapter as its own video (one after another).
const SIZES = { wide: [1280, 720], tall: [1080, 1920] };
let part = null, queue = [], chKey = '';
function parts() { // each chapter runs from its start to the next chapter's start
  const cs = [...chapters].filter(c => Number.isFinite(+c.t)).sort((a, b) => a.t - b.t);
  return cs.map((c, i) => ({ t0: +c.t, t1: i + 1 < cs.length ? +cs[i + 1].t : (aud.duration || Infinity), name: c.title || `Chapter ${i + 1}` }));
}
function partMenu() {
  const ps = parts(), key = ps.map(p => p.t0 + p.name).join('|') + (aud.duration || 0); if (key === chKey) return; chKey = key;
  const was = $('vidPart').value;
  $('vidPart').innerHTML = '<option value="all">Whole track</option>' + (ps.length > 1 ? ps.map((p, i) => `<option value="${i}">${esc2(`${i + 1}. ${p.name}`).slice(0, 60)}${Number.isFinite(p.t1) ? ` (${fmt(p.t1 - p.t0)})` : ''}</option>`).join('') + '<option value="each">Every chapter, one video each</option>' : '');
  if ([...$('vidPart').options].some(o => o.value === was)) $('vidPart').value = was;
  $('vidPartL').hidden = ps.length < 2;
}
setInterval(partMenu, 1000);
if ($('vidLook')) $('vidLook').value = localStorage.getItem('mp.vidLook2') || 'glass';
// one caption line, with the word being spoken lit up
function capLine(x, line, cx, y, nowT) {
  const sp = x.measureText(' ').width, tot = line.reduce((n, w, i) => n + x.measureText(w.text).width + (i ? sp : 0), 0); let px = cx - tot / 2;
  x.textAlign = 'left';
  line.forEach(w => { const on = w.start != null && nowT >= w.start - 0.05 && nowT < (w.end ?? w.start + 0.4) + 0.05; x.fillStyle = on ? '#25DD5F' : w.start != null && nowT > w.start ? '#ffffff' : '#ffffffb0'; x.fillText(w.text, px, y); px += x.measureText(w.text).width + sp; });
  x.textAlign = 'center';
}
// how loud the voice is right now (0 to 1), and the bars/circle drawn from it
let vfBuf = null;
function vidBands() { if (!an) return null; vfBuf = vfBuf || new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(vfBuf); return vfBuf; }
const vBand = (F, k) => { let m = 0; const a = Math.floor(1 + Math.pow(72, k / 32)), b = Math.max(a, Math.floor(1 + Math.pow(72, (k + 1) / 32))); for (let i = a; i <= b; i++) m = Math.max(m, F[i] || 0); return Math.min(1, Math.pow(m / 255, 1.5) * (1 + k / 18)); };
function vidLevel() { const F = vidBands(); if (!F) return 0; let t = 0; for (let k = 0; k < 32; k++) t += vBand(F, k); return Math.min(1, t / 32 * 1.6); }
function vidViz(x, W, H, look) {
  const F = vidBands() || [], M = Math.min(W, H), tall = H > W;
  if (look === 'bars') { const cy = H * (tall ? 0.74 : 0.8), N = 28, gap = 6, bw = Math.max(2, Math.min(18, W / (N * 2) - gap)), cx = W / 2;
    for (let k = 0; k < N; k++) { const h = Math.max(4, vBand(F, Math.round(k / (N - 1) * 31)) * H * 0.14 + 4); x.fillStyle = barCol(k / N);
      [cx + k * (bw + gap) + gap / 2, cx - (k + 1) * (bw + gap) + gap / 2].forEach(px => { x.beginPath(); x.roundRect ? x.roundRect(px, cy - h / 2, bw, h, bw / 2) : x.rect(px, cy - h / 2, bw, h); x.fill(); }); }
  } else { const cx = W / 2, cy = H * (tall ? 0.46 : 0.5), N = 90, r0 = M * (tall ? 0.4 : 0.3); x.lineCap = 'round'; x.lineWidth = Math.max(3, 2 * Math.PI * r0 / N * 0.45);
    for (let k = 0; k < N; k++) { const a = k / N * Math.PI * 2 - Math.PI / 2, kk = k < N / 2 ? k : N - k, len = vBand(F, Math.min(31, Math.round(kk / (N / 2) * 31))) * M * 0.06 + 4; x.strokeStyle = barCol(kk / (N / 2)); x.beginPath(); x.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); x.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len)); x.stroke(); } }
}
function drawFrame() {
  const [W, H] = SIZES[recCv.dataset.size] || SIZES.wide, tall = H > W, x = recCv.getContext('2d'), t = aud.currentTime || 0, u = W / 1280;
  if (part && t >= part.t1 - 0.05) { endRec(); return; }
  const look = recCv.dataset.look || 'cap', M = Math.min(W, H), now = performance.now() / 1000, e = vidLevel();
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#0b0b10'); g.addColorStop(1, '#1a1024'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (LOFI_DRAW[look]) { x.save(); LOFI_DRAW[look](x, W, H, M, e, now); x.restore(); // a soft shade behind the words so they stay easy to read
    if (look !== 'breathe') { const sg = x.createLinearGradient(0, H * 0.25, 0, H * 0.75); sg.addColorStop(0, '#0000'); sg.addColorStop(0.5, '#0008'); sg.addColorStop(1, '#0000'); x.fillStyle = sg; x.fillRect(0, H * 0.25, W, H * 0.5); } }
  else if (look === 'bars' || look === 'circle') vidViz(x, W, H, look);
  let ch = ''; for (const c of chapters) if (c.t <= t) ch = c.title;
  x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillStyle = '#ffffff90'; x.font = `600 ${tall ? 44 : 28}px Poppins, system-ui, sans-serif`;
  wrap(x, (chapters.length > 1 ? ch : title) || 'MemoPad', W - 160 * u).slice(0, 2).forEach((l, i) => x.fillText(l, W / 2, (tall ? 260 : 80) + i * (tall ? 56 : 36)));
  const L = lineAt(t), fs = tall ? 84 : 54, lh = Math.round(fs * 1.3), maxW = W - (tall ? 140 : 200);
  x.font = `800 ${fs}px Poppins, system-ui, sans-serif`;
  let lines;
  if (L) { // break the spoken sentence into lines, keeping each word's timing
    const ws = words.slice(L.j, L.j + L.text.split(' ').length); lines = [[]]; let lw = 0; const sp = x.measureText(' ').width;
    ws.forEach(w => { const ww = x.measureText(w.text).width; if (lw && lw + sp + ww > maxW) { lines.push([]); lw = 0; } lines.at(-1).push(w); lw += (lw ? sp : 0) + ww; });
  } else lines = wrap(x, title || 'Your affirmations', maxW).map(l => l.split(' ').map(text => ({ text })));
  lines = lines.slice(0, tall ? 7 : 4);
  const y0 = H * (tall ? 0.46 : 0.5) - (lines.length - 1) * lh / 2;
  x.save(); x.shadowColor = '#000c'; x.shadowBlur = 18 * u; lines.forEach((ln, i) => capLine(x, ln, W / 2, y0 + i * lh, t)); x.restore();
  if (L?.next) { x.fillStyle = '#ffffff55'; x.font = `600 ${tall ? 44 : 30}px Poppins, system-ui, sans-serif`; wrap(x, L.next, maxW - 60).slice(0, 2).forEach((l, i) => x.fillText(l, W / 2, y0 + lines.length * lh + (tall ? 50 : 30) + i * (tall ? 58 : 40))); }
  // progress (of this part) and name
  const t0 = part ? part.t0 : 0, t1 = part && Number.isFinite(part.t1) ? part.t1 : (aud.duration || 1), by = H - (tall ? 260 : 70), bx = 120 * u;
  x.fillStyle = '#ffffff22'; x.fillRect(bx, by, W - 2 * bx, tall ? 8 : 6);
  const pg = x.createLinearGradient(bx, 0, W - bx, 0); pg.addColorStop(0, '#E10195'); pg.addColorStop(1, '#EB7100'); x.fillStyle = pg; x.fillRect(bx, by, (W - 2 * bx) * Math.max(0, Math.min(1, (t - t0) / ((t1 - t0) || 1))), tall ? 8 : 6);
  x.fillStyle = '#ffffff70'; x.font = `700 ${tall ? 34 : 22}px Poppins, system-ui, sans-serif`; x.fillText('MemoPad · Did you get the message?', W / 2, by + (tall ? 80 : 42));
  if (rec) { const left = queue.length ? ` (${queue.length} more after this)` : ''; vInfo(`Recording${part ? ` “${part.name}”` : ' your video'}… ${fmt(t - t0)} of ${fmt(t1 - t0)}${left}. It records in real time, to the very end of the track. ${PHONE ? 'Keep this page open and on screen.' : 'You can switch tabs while it records.'} Tap again to stop early.`); }
}
// Frames are drawn from a tiny worker clock, not requestAnimationFrame: that one stops when the tab is hidden,
// which froze the picture and left the video shorter than the track.
let tickW = null;
function tickOn() { tickOff(); try { tickW = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'], { type: 'text/javascript' }))); tickW.onmessage = () => rec && drawFrame(); } catch { const loop = () => { if (rec) { drawFrame(); recRaf = requestAnimationFrame(loop); } }; recRaf = requestAnimationFrame(loop); } }
function tickOff() { tickW?.terminate(); tickW = null; cancelAnimationFrame(recRaf); }
$('saveVid').onclick = async () => {
  if (rec) { queue = []; return endRec(); }
  $('vidOut').innerHTML = ''; $('vidOut').hidden = true;
  if (!aud.src) return vInfo('Choose your affirmations in step 1 first.');
  const type = recType(); if (!type || !HTMLCanvasElement.prototype.captureStream) return vInfo('This browser cannot make videos. Try Chrome or Safari on a computer.');
  partMenu(); const ps = parts(), pick = $('vidPart').value;
  queue = pick === 'each' && ps.length > 1 ? ps.slice() : pick !== 'all' && ps[+pick] ? [ps[+pick]] : [null];
  recNote = mMode === 'yt' && !beatOn() ? ' YouTube music can’t go in a video, so this one is your voice only. Pick a MemoPad beat to have music in it.' : '';
  stopAll(); if (yt && ytReady) yt.pauseVideo(); graph(); await actx.resume();
  if (!recDest) { recDest = actx.createMediaStreamDestination(); aGain.connect(recDest); mGain.connect(recDest); }
  recOne(type);
};
async function recOne(type) {
  part = queue.shift() || null;
  const size = $('vidSize').value === 'tall' ? 'tall' : 'wide', [W, H] = SIZES[size];
  recCv = Object.assign(document.createElement('canvas'), { width: W, height: H }); recCv.dataset.size = size; recCv.dataset.look = $('vidLook').value; localStorage.setItem('mp.vidLook2', $('vidLook').value);
  const want = part ? part.t0 : 0; // jump to the start of this part and wait until the player is really there
  if (Math.abs(aud.currentTime - want) > 0.1) await new Promise(res => { const done = () => { clearTimeout(tm); aud.removeEventListener('seeked', done); res(); }, tm = setTimeout(done, 4000); aud.addEventListener('seeked', done); aud.currentTime = want; });
  if (part && Math.abs(aud.currentTime - want) > 1) { queue = []; part = null; return vInfo('This track cannot jump to a chapter here. Try "Whole track" instead.'); }
  drawFrame();
  const stream = new MediaStream([...recCv.captureStream(30).getVideoTracks(), ...recDest.stream.getAudioTracks()]);
  const bits = []; rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: size === 'tall' ? 4000000 : 2500000, audioBitsPerSecond: 128000 });
  const name = [(title || 'MemoPad affirmations'), part && part.name, size === 'tall' ? 'short' : ''].filter(Boolean).join(' - ');
  rec.ondataavailable = e => { if (e.data.size) bits.push(e.data); };
  rec.onerror = e => { queue = []; vInfo('The video recorder stopped: ' + (e.error?.message || 'unknown error') + '. Try again with the screen kept on.'); };
  rec.onstop = () => {
    const ext = type.includes('mp4') ? 'mp4' : 'webm', blob = new Blob(bits, { type: type.split(';')[0] }), file = name.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 90) + '.' + ext;
    if (!blob.size) { queue = []; return vInfo('The video came out empty. Keep this page open and the screen on while it records, then try again.'); }
    vidReady(blob, file);
    if (queue.length) { vInfo(`Made “${part?.name}” ✓. Starting the next chapter…`); setTimeout(() => recOne(type), 600); return; }
    wakeOff();
    vInfo(`Your video is ready ✓ (${ext.toUpperCase()}, ${Math.max(1, Math.round(blob.size / 1048576))} MB).${PHONE ? ' Tap the green button below, then choose Save Video.' : ' It was saved to your Downloads.'} Upload it in the YouTube app or at studio.youtube.com.${size === 'tall' ? ' YouTube Shorts can be up to 3 minutes; Reels and TikTok take longer ones too.' : ''}${recNote}`);
  };
  recLoopA = aud.loop; aud.loop = false; if (mus.getAttribute('src')) mus.currentTime = 0;
  $('saveVid').textContent = '■ Stop and save the video'; rec.start(); // one piece at the end: sliced MP4s can play only part of the video in some players
  wakeOn();
  playing = true; setBtn();
  try { await aud.play(); } catch { queue = []; endRec(); return vInfo('The affirmations could not play, so no video was made.'); }
  if (mus.getAttribute('src') && mMode !== 'yt' || (mMode === 'yt' && beatOn())) mus.play().catch(() => {});
  tickOn();
}
// Phones (iPhone above all) can't save a video by a download link, and a share needs a fresh tap,
// so finished videos wait as buttons: tap one to Save Video / share it. Computers download straight away.
const PHONE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
const SAFARI = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent));
function vidReady(blob, name) {
  const url = URL.createObjectURL(blob), f = new File([blob], name, { type: blob.type });
  const b = document.createElement('button'); b.type = 'button'; b.className = 'go small vidout'; b.textContent = '⬇ Save “' + name.replace(/\.(mp4|webm)$/, '') + '”';
  b.onclick = async () => {
    if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  };
  $('vidOut').hidden = false; $('vidOut').appendChild(b);
  if (!PHONE) { const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
}
// keep the screen on while recording: if it sleeps, the phone stops drawing and the video freezes
let wake = null;
async function wakeOn() { try { wake = await navigator.wakeLock?.request('screen'); } catch {} }
function wakeOff() { try { wake?.release(); } catch {} wake = null; }
document.addEventListener('visibilitychange', () => { if (rec && !document.hidden) wakeOn(); });
function endRec() {
  if (!rec) return; tickOff(); const r = rec; rec = null;
  stopAll(); aud.loop = recLoopA; $('saveVid').textContent = '🎬 Save as video'; vInfo('Finishing your video…'); if (!queue.length) wakeOff();
  try { r.stop(); } catch {}
}
/* ---------- Voice, beat and speed: the same pop-up as the Reader, from the small sliders icon ----------
   It borrows the Voice, Music and Balance controls from the page while open and puts them back when you close it. */
{
  const body = $('mSheetBody'), steps = [...document.querySelectorAll('section.step')], back = [];
  const voice = [document.querySelector('#pVoices')?.previousElementSibling, $('pVoices')].filter(Boolean);
  const lend = (nodes, title) => { if (!nodes.length) return; const h = document.createElement('h5'); h.className = 'shh'; h.textContent = title; body.appendChild(h); back.push([h, null]);
    nodes.forEach(n => { const mark = document.createComment('sheet'); n.before(mark); back.push([n, mark]); body.appendChild(n); }); };
  function open() {
    lend(voice.slice(1), 'Voice');
    lend([...steps[1].children].filter(n => n.tagName !== 'H2' && n.id !== 'ytBox'), 'Beat'); // the YouTube video stays put: moving it would stop it
    lend([...steps[2].children].filter(n => n.tagName !== 'H2'), 'Speed and balance');
    $('mSheet').hidden = false; document.body.classList.add('sheeton');
  }
  function close() {
    back.splice(0).forEach(([n, mark]) => { if (mark) { mark.replaceWith(n); } else n.remove(); });
    $('mSheet').hidden = true; document.body.classList.remove('sheeton');
  }
  $('mSet').onclick = open; $('mSheetClose').onclick = close;
  $('mSheet').addEventListener('click', e => { if (e.target.id === 'mSheet') close(); });
}
// Voice | Beat switch above the play bar: in Beat mode the same spot drags, skips and pauses the MemoPad beat
mountVB({ before: document.querySelector('.row.prog'), voice: [document.querySelector('.row.prog'), document.querySelector('.savebar')], audio: mus, tiles: () => [...$('mpBeats').children], toggle: () => { if (mus.paused) mus.play().catch(() => {}); else mus.pause(); }, keepLoop: () => $('loopM').checked });
