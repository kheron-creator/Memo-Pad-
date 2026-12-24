// Beat under the voice: on the main page, pick any beat (MemoPad's own Play beats, your saved beats,
// or any other track) to loop quietly under the track that is playing. When the track playing is a
// beat, it works the other way round: pick a voice to play over it. The voice keeps its own <audio>; the beat plays in a second one that
// starts, pauses and stops with it. Beat volume goes through Web Audio, because iPhones ignore
// audio.volume. Your pick is remembered per voice track, and the last pick is the default.
import { MP_BEATS, MP_SOUNDS, MP_MIXES, GENRES } from './beats.js';
import { supabase } from './cloud.js';
import { saveBeat, beatTitle } from './mybeats.js';
import { BEATS as YT_BEATS, parseYt, loadYtApi } from './yt.js';
const KEY = 'mp.beat';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const store = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };

// Kheron (24 Dec 2026): the beat sheet holds only MemoPad's own Suno beats. Your beats (Make a beat, ElevenLabs),
// ambient Sounds, YouTube beats and "use another track as the beat" are hidden. Set to false to bring them back.
const SUNO_ONLY = true;
export function initBeatLayer({ audio, getTracks, getCur, signedUrl, toast, esc, onSaved = async () => {}, onDelete = () => {}, onToLibrary = null }) {
  const $ = id => document.getElementById(id);
  let st = { vol: 0.35, last: null, per: {}, mode: 'genre', list: null, pls: [], hidden: [], ...load() };
  let moving = false; // move mode: tapping one of your own beats moves it to your library as a song (it has singing, so it is not a beat)
  let tidying = false; // remove mode: tapping a beat hides a MemoPad beat or deletes one of yours (both with Undo)
  let editing = null; // id of your playlist being edited: tapping beats then adds or removes them
  const el = new Audio(); el.loop = true; // stays true only for "Repeat beat"; otherwise the next beat follows when one ends el.preload = 'auto'; el.crossOrigin = 'anonymous'; el.playsInline = true; el.setAttribute('playsinline', '');
  let ctx = null, gain = null, curBeat = null, loading = null;
  // YouTube beats play in YouTube's own player, in a labelled card under the main player; they follow the voice too
  let yp = null, ypReady = null, ypUrl = '';
  const isYt = t => !!t?.yt;
  function ytBox(on) { const b = $('ybBox'); if (b) b.hidden = !on; } // never move it: moving a YouTube frame restarts it and the player goes dead
  async function ytLoad(url) {
    const p = parseYt(url); if (!p) { toast('That YouTube link did not work. Try another.', true); return false; }
    ytBox(true);
    if (!yp) {
      ypReady = loadYtApi().then(YT => new Promise(res => { yp = new YT.Player('ybPlayer', { width: 320, height: 180, playerVars: { playsinline: 1, controls: 1, loop: 1, rel: 0, ...(p.list ? { listType: 'playlist', list: p.list } : { playlist: p.id }) }, videoId: p.id || undefined, events: { onReady: () => res(yp), onError: () => toast('That YouTube video will not play here. Pick another beat.', true) } }); }));
    }
    try { await ypReady; } catch { toast('YouTube did not load. Check your connection.', true); ytBox(false); return false; }
    if (ypUrl !== url) { ypUrl = url; if (p.list) yp.loadPlaylist({ list: p.list, listType: 'playlist' }); else yp.loadVideoById(p.id); if (audio.paused) setTimeout(() => yp.pauseVideo(), 400); }
    yp.setVolume(Math.round(st.vol * 100)); return true;
  }
  // iPhones let only one plain <audio>/<video> play at a time, so the voice paused the YouTube beat (or the other way round).
  // Reader and Play send the voice through Web Audio, which plays alongside YouTube. Do the same here, but only once a
  // YouTube beat is chosen (and from a tap), so plain listening keeps its lock-screen behaviour.
  let voiceRouted = false;
  function routeVoice() {
    if (voiceRouted) return; graph(); if (!ctx) return;
    try {
      if (audio.crossOrigin !== 'anonymous') {
        const src = audio.currentSrc || audio.src, t = audio.currentTime, wasPlaying = !audio.paused;
        audio.crossOrigin = 'anonymous';
        if (src && !src.startsWith('blob:')) { audio.src = src; audio.addEventListener('loadedmetadata', () => { try { audio.currentTime = t; } catch {} if (wasPlaying) audio.play().catch(() => {}); }, { once: true }); }
      }
      ctx.createMediaElementSource(audio).connect(ctx.destination); voiceRouted = true;
    } catch {}
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  }
  const ytPlay = () => { try { if (yp && isYt(curBeat)) { yp.setVolume(Math.round(st.vol * 100)); yp.playVideo(); } } catch {} };
  const ytPause = () => { try { yp && yp.pauseVideo(); } catch {} };

  function graph() {
    if (ctx) return;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    try {
      const AC = window.AudioContext || window.webkitAudioContext; ctx = new AC();
      gain = ctx.createGain(); gain.gain.value = st.vol; ctx.createMediaElementSource(el).connect(gain); gain.connect(ctx.destination);
      ctx.addEventListener?.('statechange', () => revive());
    } catch { ctx = null; gain = null; }
  }
  const setVol = v => { st.vol = v; store(st); try { yp && yp.setVolume(Math.round(v * 100)); } catch {} if (gain) { if (ctx) gain.gain.cancelScheduledValues(ctx.currentTime); gain.gain.value = v; } else el.volume = v; };
  // soft start and stop: the beat fades in when the voice starts and fades out when it pauses or ends
  const fade = (to, sec) => { if (!gain || !ctx) return; const g = gain.gain, t = ctx.currentTime; try { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(to, t + sec); } catch { g.value = to; } };
  let stopT = 0;
  function stop(sec = 0.6) { if (isYt(curBeat)) { ytPause(); return; } clearTimeout(stopT); if (el.paused) return; fade(0, sec); stopT = setTimeout(() => { if (audio.paused || audio.ended) el.pause(); }, sec * 1000 + 50); }

  // iPhones only let a sound start straight from a tap. The voice starts from your tap, but the beat used to
  // start a moment later (from the voice's "play" event), so the iPhone blocked it. Now every tap also wakes
  // the beat: it starts silently inside the tap and then waits, so it is allowed to play when the voice does.
  let primed = '';
  function unlock(e) {
    if (!curBeat) return;
    if (isYt(curBeat)) { routeVoice(); if (audio.paused && e?.type !== 'keydown' && e?.target?.closest?.('#play')) ytPlay(); return; }
    graph(); if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    if (!el.src || primed === el.src || !el.paused) return;
    const src = el.src; el.muted = true;
    el.play().then(() => { primed = src; el.muted = false; if (audio.paused) el.pause(); else start(); }).catch(() => { el.muted = false; });
  }
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, { capture: true, passive: true }));
  // the phone may pause sound when the screen locks or a call comes in; pick up again when it can
  const revive = () => { if (ctx && ctx.state !== 'running' && !audio.paused && (curBeat || voiceRouted)) ctx.resume().catch(() => {}); if (curBeat && !audio.paused && el.paused) start(); };
  document.addEventListener('visibilitychange', revive);

  // MemoPad's own beats (the ones in Play) are plain files in /beats/, so they act like tracks with a url
  const ALL_BUILT = MP_BEATS.map(b => ({ id: 'mp:' + b.url, title: b.name, url: b.url, sub: b.sub, genre: b.genre, art: b.art }));
  let BUILT = [];
  const unhid = () => { BUILT = ALL_BUILT.filter(b => !st.hidden.includes(b.id)); }; 
  const SOUNDS = MP_SOUNDS.map(b => ({ id: 'mp:' + b.url, title: b.name, url: b.url, sub: b.sub }));
  const isBeat = t => !!t && t.category === 'Beats';
  const beats = () => getTracks().filter(t => isBeat(t) && t !== getCur());
  const voices = () => getTracks().filter(t => !isBeat(t) && t !== getCur());
  const sunoOk = id => !SUNO_ONLY || !id || String(id).startsWith('mp:/beats/');
  const pickFor = t => { const id = (t && st.per[t.id] !== undefined ? st.per[t.id] : isBeat(t) ? null : st.last) || null; return sunoOk(id) ? id : null; };
  const ytFromId = id => { const url = id.slice(3), p = YT_BEATS.find(b => b.url === url); return { id, yt: url, title: p ? p.name : (st.ytNames?.[url] || 'YouTube beat') }; };
  const byId = id => (id && id.startsWith('yt:') ? ytFromId(id) : ALL_BUILT.find(b => b.id === id) || SOUNDS.find(b => b.id === id) || getTracks().find(t => t.id === id) || null);

  async function loadBeat(t) {
    if (!t || !isYt(t)) { ytPause(); ytBox(false); }
    if (!t) { el.pause(); el.removeAttribute('src'); el.load(); curBeat = null; label(); return; }
    if (isYt(t)) { el.pause(); curBeat = t; label(); routeVoice(); if (!(await ytLoad(t.yt))) { curBeat = null; label(); } return; }
    if (curBeat && curBeat.id === t.id && el.src) { curBeat = t; return; }
    curBeat = t; label();
    const job = loading = (async () => { await null; const u = t.url || (t.blob ? URL.createObjectURL(t.blob) : await signedUrl(t)); if (loading !== job) return; el.src = u; })();
    try { await job; } catch { toast('Could not load that beat. Try again.', true); curBeat = null; label(); }
  }
  function label() {
    try { vbPaint(); } catch {}
    const b = $('beatBtn'); if (!b) return;
    b.textContent = curBeat ? `♪ ${curBeat.title}` : isBeat(getCur()) ? '🎙 Add a voice' : '♪ Add a beat';
    b.classList.toggle('on', !!curBeat);
  }
  async function syncToVoice() {
    const t = getCur(); const want = byId(pickFor(t));
    await loadBeat(want && want !== t ? want : null);
    if (curBeat && !audio.paused) start();
  }
  let held = false; // you paused the beat on its own (Beat switch): it stays quiet until you play it again
  function start() {
    if (held) return;
    if (isYt(curBeat)) return ytPlay();
    if (!curBeat || !el.src) return; clearTimeout(stopT); graph(); if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    el.muted = false; const wasPaused = el.paused; if (gain && wasPaused) gain.gain.value = 0;
    el.play().then(() => fade(st.vol, wasPaused ? 1 : 0.2)).catch(() => {});
  }

  audio.addEventListener('play', () => { if (voiceRouted && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); if (curBeat) start(); });
  audio.addEventListener('pause', () => { if (!audio._gap) stop(0.6); });
  audio.addEventListener('ended', () => stop(1.5));
  audio.addEventListener('loadstart', () => { setTimeout(syncToVoice, 0); });

  function choose(id, keepList) {
    held = false; const t = getCur();
    if (!keepList && st.list && !(listIds(st.list) || []).includes(id)) st.list = null; // a beat outside the playlist ends the playlist
    el.loop = loopOne();
    if (!isBeat(t)) st.last = id; if (t) st.per[t.id] = id; store(st);
    loadBeat(id ? byId(id) : null).then(() => { if (!audio.paused) start(); });
    render();
  }
  const len = d => d ? Math.floor(d / 60) + ':' + String(Math.round(d % 60)).padStart(2, '0') : '';
  const art = t => t.art || (t.url ? t.url.split('/').pop().replace(/(-2)?\.mp3$/, '') : t.category === 'Beats' ? 'mine' : 'voice');
  const on = t => !!curBeat && curBeat.id === t.id;
  function row(t) { const inPl = editing && myPl(editing)?.ids.includes(t.id); return `<button type="button" class="${editing ? (inPl ? 'on inpl' : '') : on(t) ? 'on' : ''}" data-beat="${esc(t.id)}" data-art="${esc(art(t))}"><i class="bart"></i><b>${esc(t.title)}</b><small>${inPl ? '✓ in this playlist' : esc(t.sub || len(t.duration))}</small></button>`; }
  const grid = (h, list) => `${h ? `<h6>${h}</h6>` : ''}<div class="moods">${list.join('')}</div>`;
  function render() {
    const overBeat = isBeat(getCur()), B = beats(), V = voices();
    $('beatTitle').textContent = overBeat ? 'Voice over the beat' : 'Beat';
    $('beatLead').textContent = overBeat ? 'Pick a voice track to play over this beat. They start and stop together.' : 'Pick a beat or a playlist. It starts and stops with the voice, and keeps playing when you leave the app.';
    const none = `<button type="button" class="${!curBeat ? 'on' : ''}" data-beat="" data-art="none"><i class="bart"></i><b>${overBeat ? 'No voice' : 'No beat'}</b><small>${overBeat ? 'beat only' : 'voice only'}</small></button>`;
    const sunoBeats = GENRES.map(g => BUILT.filter(b => b.genre === g)).map((L, i) => L.length ? grid(GENRES[i], L.map(row)) : '').join('');
    const beatList = playBar() + grid('', [none]) + (SUNO_ONLY ? sunoBeats : (B.length ? grid(`Your beats${onToLibrary ? ` <button type="button" class="lnkbtn" data-move="1">Is one a song? Move it to my library</button>` : ''}`, B.map(row)) : '') + sunoBeats + grid('Sounds · no beat', SOUNDS.filter(b => !st.hidden.includes(b.id)).map(row)) + makeBox());
    const voiceList = V.length ? grid('', [none, ...V.map(row)]) : '<p class="lead">No voice tracks yet. Make one in the Reader.</p>';
    $('beatList').innerHTML = overBeat ? voiceList + `<details><summary>Or layer another beat</summary>${beatList}</details>` : beatList + (!SUNO_ONLY && V.length ? `<details><summary>Use another track as the beat</summary>${grid('', V.map(row))}</details>` : '');
    $('ybTiles').innerHTML = YT_BEATS.map(b => `<button type="button" class="${curBeat?.yt === b.url ? 'on' : ''}" data-beat="yt:${esc(b.url)}" data-art="${b.art}"><i class="bart"></i><b>${esc(b.name)}</b><small>${esc(b.sub)}</small></button>`).join('');
    document.querySelectorAll('#beatDlg .yth, #ybTiles, #beatDlg .ybrow, #ybRes').forEach(x => { x.hidden = overBeat || SUNO_ONLY; });
    $('beatVolLbl').textContent = overBeat ? 'Voice' : 'Beat';
    $('beatVol').value = Math.round(st.vol * 100); $('beatVolTxt').textContent = Math.round(st.vol * 100) + '%';
  }

  // ---------- playlists and what plays after a beat ends ----------
  // mode: 'one' repeat this beat · 'on' play on (next in order) · 'genre' shuffle this genre · 'all' shuffle everything.
  // With a playlist playing: 'one' repeat beat, 'on' in order, 'genre'/'all' shuffle the playlist.
  const myPl = id => st.pls.find(p => p.id === id);
  const listIds = id => { const m = MP_MIXES.find(x => x.id === id); return m ? m.urls.map(u => 'mp:' + u) : myPl(id)?.ids || null; };
  const plName = id => MP_MIXES.find(x => x.id === id)?.name || myPl(id)?.name || 'Playlist';
  const loopOne = () => st.mode === 'one';
  const allBeats = () => [...(SUNO_ONLY ? [] : getTracks().filter(isBeat).map(t => ({ ...t, genre: 'Your beats' }))), ...BUILT];
  function pool() {
    if (st.list) return (listIds(st.list) || []).filter(id => !st.hidden.includes(id)).map(byId).filter(t => t && !isYt(t));
    const A = allBeats();
    if (st.mode === 'genre') { const g = A.find(b => b.id === curBeat?.id)?.genre; return g ? A.filter(b => b.genre === g) : A; }
    return A;
  }
  function nextBeat() {
    const P = pool(); if (!P.length) return null;
    const i = P.findIndex(b => b.id === curBeat?.id);
    const shuffle = st.mode === 'genre' || st.mode === 'all';
    if (shuffle && P.length > 1) { let j; do j = Math.floor(Math.random() * P.length); while (j === i); return P[j]; }
    return P[(i + 1) % P.length];
  }
  async function advance() {
    if (!curBeat || isYt(curBeat)) return;
    if (loopOne() || SOUNDS.some(x => x.id === curBeat.id)) { el.currentTime = 0; el.play().catch(() => {}); return; } // sounds always loop
    await go(nextBeat());
  }
  // ---------- Voice | Beat switch under the player: the same row of buttons moves the voice or the beat ----------
  const hist = []; // beats you've heard, so "previous" works in shuffle too
  async function go(nx, back) {
    if (!nx) return; const was = curBeat, wasPlaying = !el.paused;
    if (!back && was && !isYt(was)) { hist.push(was.id); if (hist.length > 30) hist.shift(); }
    await loadBeat(nx); if (!audio.paused || wasPlaying) { if (audio.paused) playAlone(); else start(); }
    if ($('beatDlg').classList.contains('open')) render(); vbPaint();
  }
  function prevBeat() {
    if (el.currentTime > 4) return null; // like a music app: first press goes back to the start of this beat
    const id = hist.pop(); if (id) return byId(id);
    const P = pool(), i = P.findIndex(b => b.id === curBeat?.id); return P.length ? P[(i - 1 + P.length) % P.length] : null;
  }
  function playAlone() { held = false; graph(); if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); el.muted = false; if (gain) { if (ctx) gain.gain.cancelScheduledValues(ctx.currentTime); gain.gain.value = st.vol; } el.play().catch(() => {}); }
  let vbOn = 'voice';
  const ICON = { play: '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/>', pause: '<rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/>' };
  const fmt = t => (t = Math.max(0, Math.floor(t || 0)), Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'));
  function vbPaint() {
    const box = $('vbSwitch'); if (!box) return;
    const show = !!curBeat && !isYt(curBeat); box.hidden = !show; if (!show && vbOn === 'beat') vbOn = 'voice';
    document.body.classList.toggle('vbbeat', vbOn === 'beat');
    $('vbVoice').classList.toggle('on', vbOn === 'voice'); $('vbBeat').classList.toggle('on', vbOn === 'beat');
    $('vbBeatName').textContent = curBeat ? curBeat.title : '';
    const playing = !el.paused && !held; $('bcPlayIc').innerHTML = playing ? ICON.pause : ICON.play; $('bcPlay').setAttribute('aria-label', playing ? 'Pause the beat' : 'Play the beat');
    const shuf = st.mode === 'genre' || st.mode === 'all'; $('bcShuf').classList.toggle('on', shuf); $('bcShuf').title = shuf ? 'Shuffle is on' : 'Shuffle is off';
    vbTime();
  }
  function vbTime() {
    if (vbOn !== 'beat') return; const d = el.duration || 0, t = el.currentTime || 0;
    if (!dragging) $('bcSeek').value = d ? Math.round(t / d * 1000) : 0;
    $('bcSeek').style.setProperty('--p', (d ? t / d * 100 : 0) + '%');
    $('bcNow').textContent = fmt(t); $('bcDur').textContent = fmt(d);
  }
  let dragging = false;
  if ($('vbSwitch')) {
    $('vbVoice').onclick = () => { vbOn = 'voice'; vbPaint(); };
    $('vbBeat').onclick = () => { vbOn = 'beat'; vbPaint(); };
    $('bcRestart').onclick = () => { el.currentTime = 0; vbTime(); };
    $('bcPrev').onclick = () => { const p = prevBeat(); if (p) go(p, true); else { el.currentTime = 0; vbTime(); } };
    $('bcNext').onclick = () => go(nextBeat());
    $('bcPlay').onclick = () => { if (el.paused || held) playAlone(); else { held = true; fade(0, 0.4); setTimeout(() => el.pause(), 420); } setTimeout(vbPaint, 450); };
    $('bcShuf').onclick = () => { st.mode = (st.mode === 'genre' || st.mode === 'all') ? 'on' : 'genre'; el.loop = loopOne(); store(st); vbPaint(); toast(st.mode === 'on' ? 'Shuffle off: beats play in order.' : 'Shuffle on: beats from this genre.', false, 1800); };
    $('bcSeek').addEventListener('input', () => { dragging = true; const d = el.duration || 0; if (d) { el.currentTime = $('bcSeek').value / 1000 * d; vbTime(); } });
    $('bcSeek').addEventListener('change', () => { dragging = false; });
    ['timeupdate', 'durationchange', 'play', 'pause', 'loadedmetadata'].forEach(ev => el.addEventListener(ev, ev === 'timeupdate' ? vbTime : vbPaint));
  }
  el.addEventListener('ended', advance);
  function playList(id) {
    const ids = (listIds(id) || []).filter(x => byId(x) && !st.hidden.includes(x)); if (!ids.length) { toast('This playlist is empty. Tap Edit to add beats.'); return; }
    st.list = id; if (st.mode === 'one') st.mode = 'on';
    const first = st.mode === 'on' ? ids[0] : ids[Math.floor(Math.random() * ids.length)];
    choose(first, true);
  }
  const MODES = [['one', '↻ Repeat beat'], ['on', '→ Play on'], ['genre', '⤨ Shuffle genre'], ['all', '⤨ Shuffle all']];
  const LMODES = [['one', '↻ Repeat beat'], ['on', '→ In order'], ['all', '⤨ Shuffle']];
  function playBar() {
    if (moving) return `<div class="bpbar edit"><b>Move a song to your library</b><span>Tap one of Your beats that is really a song. It moves to your MemoPad library under Songs, where the voice plays as the main track and you can add a beat under it.</span><div class="bpacts"><button type="button" class="go" data-move="0">Done</button></div></div>`;
    if (tidying) return `<div class="bpbar edit"><b>Remove beats</b><span>Tap a beat to remove it. MemoPad beats are hidden (you can bring them back), your own beats are deleted. Both have Undo.</span><div class="bpacts">${st.hidden.length ? `<button type="button" data-unhide="1">Bring back hidden (${st.hidden.length})</button>` : ''}<button type="button" class="go" data-tidy="0">Done</button></div></div>`;
    if (editing) { const p = myPl(editing); return `<div class="bpbar edit"><input id="bplName" maxlength="40" value="${esc(p?.name || '')}" aria-label="Playlist name"><span>Tap beats to add or take them out (${p?.ids.length || 0})</span><div class="bpacts"><button type="button" data-pldel="${esc(editing)}">Delete</button><button type="button" class="go" data-pldone="1">Done</button></div></div>`; }
    const modes = (st.list ? LMODES : MODES).map(([m, l]) => `<button type="button" data-mode="${m}" class="${(st.mode === m || (st.list && m === 'all' && st.mode === 'genre')) ? 'on' : ''}">${l}</button>`).join('');
    const tile = (id, name, sub, mine) => `<button type="button" class="${st.list === id ? 'on' : ''}" data-pl="${esc(id)}" data-art="${mine ? 'mypl' : esc(id.slice(4))}"><i class="bart"></i><b>${esc(name)}</b><small>${esc(sub)}</small></button>`;
    const now = st.list ? `<p class="bpnow">Playing <b>${esc(plName(st.list))}</b>${myPl(st.list) ? ` · <button type="button" class="lnkbtn" data-pledit="${esc(st.list)}">Edit</button>` : ''} · <button type="button" class="lnkbtn" data-plx="1">Stop playlist</button></p>` : '';
    return `<h6>When a beat ends</h6><div class="bmodes">${modes}</div>${now}<h6>Playlists</h6><div class="moods">${MP_MIXES.map(m => tile(m.id, m.name, m.sub)).join('')}${st.pls.map(p => tile(p.id, p.name, `${p.ids.length} beat${p.ids.length === 1 ? '' : 's'} · yours`, true)).join('')}<button type="button" data-plnew="1" data-art="plnew"><i class="bart"></i><b>＋ New playlist</b><small>pick your own beats</small></button></div><p class="bpnow"><button type="button" class="lnkbtn" data-tidy="1">Remove beats I don't want</button></p>`;
  }
  // ---------- make a beat from a description (ElevenLabs Music through /api/music), saved to Your beats ----------
  const IDEAS = ['Upbeat afrobeats with piano, shakers and bright guitar', 'Piano hip-hop, boom bap drums, confident', 'Chill lofi with dusty piano and vinyl crackle', 'Dancehall riddim with warm piano chords', 'Afro pop with a catchy piano hook'];
  let making = false;
  const opts = (L, v) => L.map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${l}</option>`).join('');
  function makeBox() {
    return `<h6>✨ Make a beat</h6><div class="bmake"><textarea id="bmkQ" rows="2" maxlength="300" placeholder="Describe your beat, e.g. upbeat afrobeats with piano and shakers">${esc($('bmkQ')?.value || '')}</textarea>
      <div class="bideas">${IDEAS.map(x => `<button type="button" data-idea="${esc(x)}">${esc(x.split(',')[0])}</button>`).join('')}</div>
      <div class="bmkrow"><select id="bmkMood" aria-label="Feel">${opts([['upbeat', 'Upbeat'], ['calm', 'Calm']], $('bmkMood')?.value || 'upbeat')}</select><select id="bmkLen" aria-label="Length">${opts([['60', '1 min'], ['120', '2 min'], ['180', '3 min']], $('bmkLen')?.value || '120')}</select><button type="button" class="go" data-make="1" ${making ? 'disabled' : ''}>${making ? 'Making…' : 'Make it'}</button></div>
      <p class="lead" id="bmkInfo">${making ? 'Making your beat… this takes about a minute. You can keep listening.' : 'It saves to Your beats, on every device.'}</p></div>`;
  }
  async function makeBeat() {
    const q = $('bmkQ').value.trim(), info = $('bmkInfo');
    if (!q) { info.textContent = 'Describe your beat first, or tap an idea.'; return; }
    const { data } = supabase ? await supabase.auth.getSession() : { data: null }; const tk = data?.session?.access_token;
    if (!tk) { info.textContent = 'Sign in to MemoPad first to make beats.'; return; }
    making = true; render();
    try {
      const r = await fetch('/api/music', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tk}` }, body: JSON.stringify({ prompt: q, mood: $('bmkMood').value, seconds: +$('bmkLen').value }) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error({ sign_in: 'please sign in again', not_configured: 'beat making is not switched on yet' }[e.error] || `the music service said no (${e.status || r.status})`); }
      const blob = await r.blob();
      const dur = await new Promise(res => { const a = new Audio(); a.preload = 'metadata'; a.onloadedmetadata = () => res(a.duration || 0); a.onerror = () => res(0); a.src = URL.createObjectURL(blob); });
      const { id } = await saveBeat(blob, beatTitle(q), dur, null);
      await onSaved(); making = false; $('bmkQ').value = '';
      toast('Your beat is saved in Your beats.'); choose(id);
    } catch (err) { making = false; render(); $('bmkInfo').textContent = 'Could not make the beat: ' + (err.message || err); return; }
    render();
  }
  function onSheetClick(e) {
    const t = e.target.closest('[data-mode],[data-pl],[data-plnew],[data-pledit],[data-pldone],[data-pldel],[data-plx],[data-make],[data-idea],[data-tidy],[data-unhide],[data-move]'); if (!t) return false;
    const d = t.dataset;
    if (d.tidy) { tidying = d.tidy === '1'; moving = false; editing = null; }
    else if (d.move) { moving = d.move === '1'; tidying = false; editing = null; }
    else if (d.unhide) { st.hidden = []; unhid(); store(st); }
    else if (d.mode) { st.mode = d.mode; el.loop = loopOne(); store(st); }
    else if (d.pl) playList(d.pl);
    else if (d.plnew) { const p = { id: 'pl:' + Date.now().toString(36), name: `My playlist ${st.pls.length + 1}`, ids: [] }; st.pls.push(p); editing = p.id; store(st); }
    else if (d.pledit) editing = d.pledit;
    else if (d.pldone) { const p = myPl(editing), n = $('bplName')?.value.trim(); if (p && n) p.name = n.slice(0, 40); editing = null; store(st); }
    else if (d.pldel) { st.pls = st.pls.filter(p => p.id !== d.pldel); if (st.list === d.pldel) st.list = null; editing = null; store(st); }
    else if (d.plx) { st.list = null; store(st); }
    else if (d.idea) { $('bmkQ').value = d.idea; return true; }
    else if (d.make) { makeBeat(); return true; }
    render(); return true;
  }
  function removeBeat(id) {
    if (!id || id.startsWith('yt:')) return;
    const t = byId(id); if (!t) return;
    if (ALL_BUILT.some(b => b.id === id) || SOUNDS.some(b => b.id === id)) {
      st.hidden = [...st.hidden, id]; unhid(); store(st); if (curBeat?.id === id) choose(null); render();
      toast(`Hid "${t.title}".`, false, 6000, { label: 'UNDO', run: () => { st.hidden = st.hidden.filter(x => x !== id); unhid(); store(st); render(); } });
    } else { if (curBeat?.id === id) choose(null); onDelete(t); setTimeout(render, 50); }
  }
  async function moveBeat(id) {
    const t = byId(id); if (!t || !isBeat(t) || !onToLibrary) { if (t) toast('Only your own beats can move to your library.', false, 2500); return; }
    if (curBeat?.id === id) choose(null);
    await onToLibrary(t); moving = false; render();
  }
  function togglePl(id) { const p = myPl(editing); if (!p || !id) return; p.ids = p.ids.includes(id) ? p.ids.filter(x => x !== id) : [...p.ids, id]; store(st); render(); }
  // YouTube search (needs YOUTUBE_API_KEY on the server; without it, a link to search on YouTube) and pasted links
  async function ytFind() {
    const q = $('ybQ').value.trim() || 'lofi hip hop', R = $('ybRes'); R.innerHTML = '<p class="lead">Searching…</p>';
    try {
      const r = await fetch('/api/yt-search?q=' + encodeURIComponent(q));
      if (r.status === 503) { R.innerHTML = `<p class="lead">Search inside MemoPad isn't switched on yet. <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(q)}" target="_blank" rel="noopener">Search on YouTube</a>, copy a video's link and paste it below.</p>`; return; }
      const items = r.ok ? (await r.json()).items || [] : [];
      R.innerHTML = items.length ? items.map(x => `<button type="button" data-beat="yt:https://www.youtube.com/watch?v=${esc(x.id)}" data-name="${esc(x.title)}"><img src="${esc(x.thumb)}" alt="" loading="lazy"><span><b>${esc(x.title)}</b><small>${esc(x.channel)}${x.live ? ' · live' : ''}</small></span></button>`).join('') : '<p class="lead">Nothing found. Try other words.</p>';
    } catch { R.innerHTML = '<p class="lead">Search did not work just now. Paste a YouTube link instead.</p>'; }
  }
  $('ybFind').onclick = ytFind; $('ybQ').onkeydown = e => { if (e.key === 'Enter') ytFind(); };
  $('ybLoad').onclick = () => { const u = $('ybUrl').value.trim(); if (!parseYt(u)) { toast('Paste a YouTube link, like youtube.com/watch?v=…', true); return; } choose('yt:' + u); };
  $('ybStop').onclick = () => choose(null);
  $('beatBtn').onclick = () => { graph(); render(); $('beatDlg').classList.add('open'); };
  if ($('beatDone')) $('beatDone').onclick = () => $('beatClose').click();
  $('beatClose').onclick = () => { $('beatDlg').classList.remove('open'); tidying = moving = false; if (editing) { const p = myPl(editing), n = $('bplName')?.value.trim(); if (p && n) p.name = n.slice(0, 40); editing = null; store(st); } };
  $('beatDlg').addEventListener('click', e => { if (e.target.id === 'beatDlg') { $('beatDlg').classList.remove('open'); tidying = moving = false; if (editing) { editing = null; store(st); } } if (onSheetClick(e)) return; const b = e.target.closest('[data-beat]'); if (b) { if (b.dataset.name) { st.ytNames = { ...(st.ytNames || {}), [b.dataset.beat.slice(3)]: b.dataset.name.slice(0, 60) }; store(st); } if (tidying) return removeBeat(b.dataset.beat); if (moving) return moveBeat(b.dataset.beat); if (editing && !b.dataset.beat.startsWith('yt:')) return togglePl(b.dataset.beat); choose(b.dataset.beat || null); } });
  $('beatVol').oninput = e => { setVol(+e.target.value / 100); $('beatVolTxt').textContent = e.target.value + '%'; };
  unhid(); el.loop = loopOne(); label();
  return { refresh: syncToVoice, label };
}
