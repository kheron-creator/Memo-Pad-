// Beat under the voice: on the main page, pick any beat (MemoPad's own Play beats, your saved beats,
// or any other track) to loop quietly under the track that is playing. When the track playing is a
// beat, it works the other way round: pick a voice to play over it. The voice keeps its own <audio>; the beat plays in a second one that
// starts, pauses and stops with it. Beat volume goes through Web Audio, because iPhones ignore
// audio.volume. Your pick is remembered per voice track, and the last pick is the default.
import { MP_BEATS, MP_SOUNDS } from './beats.js';
import { BEATS as YT_BEATS, parseYt, loadYtApi } from './yt.js';
const KEY = 'mp.beat';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const store = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };

export function initBeatLayer({ audio, getTracks, getCur, signedUrl, toast, esc }) {
  const $ = id => document.getElementById(id);
  let st = { vol: 0.35, last: null, per: {}, ...load() };
  const el = new Audio(); el.loop = true; el.preload = 'auto'; el.crossOrigin = 'anonymous'; el.playsInline = true; el.setAttribute('playsinline', '');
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
  const BUILT = MP_BEATS.map(b => ({ id: 'mp:' + b.url, title: b.name, url: b.url, sub: b.sub }));
  const SOUNDS = MP_SOUNDS.map(b => ({ id: 'mp:' + b.url, title: b.name, url: b.url, sub: b.sub }));
  const isBeat = t => !!t && t.category === 'Beats';
  const beats = () => getTracks().filter(t => isBeat(t) && t !== getCur());
  const voices = () => getTracks().filter(t => !isBeat(t) && t !== getCur());
  const pickFor = t => (t && st.per[t.id] !== undefined ? st.per[t.id] : isBeat(t) ? null : st.last) || null;
  const ytFromId = id => { const url = id.slice(3), p = YT_BEATS.find(b => b.url === url); return { id, yt: url, title: p ? p.name : (st.ytNames?.[url] || 'YouTube beat') }; };
  const byId = id => (id && id.startsWith('yt:') ? ytFromId(id) : BUILT.find(b => b.id === id) || SOUNDS.find(b => b.id === id) || getTracks().find(t => t.id === id) || null);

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
    const b = $('beatBtn'); if (!b) return;
    b.textContent = curBeat ? `♪ ${curBeat.title}` : isBeat(getCur()) ? '🎙 Add a voice' : '♪ Add a beat';
    b.classList.toggle('on', !!curBeat);
  }
  async function syncToVoice() {
    const t = getCur(); const want = byId(pickFor(t));
    await loadBeat(want && want !== t ? want : null);
    if (curBeat && !audio.paused) start();
  }
  function start() {
    if (isYt(curBeat)) return ytPlay();
    if (!curBeat || !el.src) return; clearTimeout(stopT); graph(); if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    el.muted = false; const wasPaused = el.paused; if (gain && wasPaused) gain.gain.value = 0;
    el.play().then(() => fade(st.vol, wasPaused ? 1 : 0.2)).catch(() => {});
  }

  audio.addEventListener('play', () => { if (voiceRouted && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); if (curBeat) start(); });
  audio.addEventListener('pause', () => { if (!audio._gap) stop(0.6); });
  audio.addEventListener('ended', () => stop(1.5));
  audio.addEventListener('loadstart', () => { setTimeout(syncToVoice, 0); });

  function choose(id) {
    const t = getCur();
    if (!isBeat(t)) st.last = id; if (t) st.per[t.id] = id; store(st);
    loadBeat(id ? byId(id) : null).then(() => { if (!audio.paused) start(); });
    render();
  }
  const len = d => d ? Math.floor(d / 60) + ':' + String(Math.round(d % 60)).padStart(2, '0') : '';
  const art = t => t.url ? t.url.split('/').pop().replace(/(-2)?\.mp3$/, '') : t.category === 'Beats' ? 'mine' : 'voice';
  const on = t => !!curBeat && curBeat.id === t.id;
  function row(t) { return `<button type="button" class="${on(t) ? 'on' : ''}" data-beat="${esc(t.id)}" data-art="${esc(art(t))}"><i class="bart"></i><b>${esc(t.title)}</b><small>${esc(t.sub || len(t.duration))}</small></button>`; }
  const grid = (h, list) => `${h ? `<h6>${h}</h6>` : ''}<div class="moods">${list.join('')}</div>`;
  function render() {
    const overBeat = isBeat(getCur()), B = beats(), V = voices();
    $('beatTitle').textContent = overBeat ? 'Voice over the beat' : 'Beat';
    $('beatLead').textContent = overBeat ? 'Pick a voice track to play over this beat. They start and stop together.' : 'MemoPad beats loop and keep playing when you leave the app. A beat starts and stops with the voice.';
    const none = `<button type="button" class="${!curBeat ? 'on' : ''}" data-beat="" data-art="none"><i class="bart"></i><b>${overBeat ? 'No voice' : 'No beat'}</b><small>${overBeat ? 'beat only' : 'voice only'}</small></button>`;
    const beatList = grid('', [none, ...BUILT.map(row)]) + grid('Sounds · no beat', SOUNDS.map(row)) + (B.length ? grid('Your beats', B.map(row)) : '');
    const voiceList = V.length ? grid('', [none, ...V.map(row)]) : '<p class="lead">No voice tracks yet. Make one in the Reader.</p>';
    $('beatList').innerHTML = overBeat ? voiceList + `<details><summary>Or layer another beat</summary>${beatList}</details>` : beatList + (V.length ? `<details><summary>Use another track as the beat</summary>${grid('', V.map(row))}</details>` : '');
    $('ybTiles').innerHTML = YT_BEATS.map(b => `<button type="button" class="${curBeat?.yt === b.url ? 'on' : ''}" data-beat="yt:${esc(b.url)}" data-art="${b.art}"><i class="bart"></i><b>${esc(b.name)}</b><small>${esc(b.sub)}</small></button>`).join('');
    document.querySelectorAll('#beatDlg .yth, #ybTiles, #beatDlg .ybrow, #ybRes').forEach(x => { x.hidden = overBeat; });
    $('beatVolLbl').textContent = overBeat ? 'Voice' : 'Beat';
    $('beatVol').value = Math.round(st.vol * 100); $('beatVolTxt').textContent = Math.round(st.vol * 100) + '%';
  }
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
  $('beatClose').onclick = () => $('beatDlg').classList.remove('open');
  $('beatDlg').addEventListener('click', e => { if (e.target.id === 'beatDlg') $('beatDlg').classList.remove('open'); const b = e.target.closest('[data-beat]'); if (b) { if (b.dataset.name) { st.ytNames = { ...(st.ytNames || {}), [b.dataset.beat.slice(3)]: b.dataset.name.slice(0, 60) }; store(st); } choose(b.dataset.beat || null); } });
  $('beatVol').oninput = e => { setVol(+e.target.value / 100); $('beatVolTxt').textContent = e.target.value + '%'; };
  label();
  return { refresh: syncToVoice, label };
}
