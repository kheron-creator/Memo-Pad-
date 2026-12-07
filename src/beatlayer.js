// Beat under the voice: on the main page, pick any beat (MemoPad's own Play beats, your saved beats,
// or any other track) to loop quietly under the track that is playing. When the track playing is a
// beat, it works the other way round: pick a voice to play over it. The voice keeps its own <audio>; the beat plays in a second one that
// starts, pauses and stops with it. Beat volume goes through Web Audio, because iPhones ignore
// audio.volume. Your pick is remembered per voice track, and the last pick is the default.
import { MP_BEATS } from './beats.js';
const KEY = 'mp.beat';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const store = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };

export function initBeatLayer({ audio, getTracks, getCur, signedUrl, toast, esc }) {
  const $ = id => document.getElementById(id);
  let st = { vol: 0.35, last: null, per: {}, ...load() };
  const el = new Audio(); el.loop = true; el.preload = 'auto'; el.crossOrigin = 'anonymous'; el.playsInline = true; el.setAttribute('playsinline', '');
  let ctx = null, gain = null, curBeat = null, loading = null;

  function graph() {
    if (ctx) return;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    try {
      const AC = window.AudioContext || window.webkitAudioContext; ctx = new AC();
      gain = ctx.createGain(); gain.gain.value = st.vol; ctx.createMediaElementSource(el).connect(gain); gain.connect(ctx.destination);
      ctx.addEventListener?.('statechange', () => revive());
    } catch { ctx = null; gain = null; }
  }
  const setVol = v => { st.vol = v; store(st); if (gain) { if (ctx) gain.gain.cancelScheduledValues(ctx.currentTime); gain.gain.value = v; } else el.volume = v; };
  // soft start and stop: the beat fades in when the voice starts and fades out when it pauses or ends
  const fade = (to, sec) => { if (!gain || !ctx) return; const g = gain.gain, t = ctx.currentTime; try { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(to, t + sec); } catch { g.value = to; } };
  let stopT = 0;
  function stop(sec = 0.6) { clearTimeout(stopT); if (el.paused) return; fade(0, sec); stopT = setTimeout(() => { if (audio.paused || audio.ended) el.pause(); }, sec * 1000 + 50); }

  // iPhones only let a sound start straight from a tap. The voice starts from your tap, but the beat used to
  // start a moment later (from the voice's "play" event), so the iPhone blocked it. Now every tap also wakes
  // the beat: it starts silently inside the tap and then waits, so it is allowed to play when the voice does.
  let primed = '';
  function unlock() {
    if (!curBeat) return;
    graph(); if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    if (!el.src || primed === el.src || !el.paused) return;
    const src = el.src; el.muted = true;
    el.play().then(() => { primed = src; el.muted = false; if (audio.paused) el.pause(); else start(); }).catch(() => { el.muted = false; });
  }
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, { capture: true, passive: true }));
  // the phone may pause sound when the screen locks or a call comes in; pick up again when it can
  const revive = () => { if (ctx && ctx.state !== 'running' && !audio.paused && curBeat) ctx.resume().catch(() => {}); if (curBeat && !audio.paused && el.paused) start(); };
  document.addEventListener('visibilitychange', revive);

  // MemoPad's own beats (the ones in Play) are plain files in /beats/, so they act like tracks with a url
  const BUILT = MP_BEATS.map(b => ({ id: 'mp:' + b.url, title: b.name, url: b.url, sub: b.sub }));
  const isBeat = t => !!t && t.category === 'Beats';
  const beats = () => getTracks().filter(t => isBeat(t) && t !== getCur());
  const voices = () => getTracks().filter(t => !isBeat(t) && t !== getCur());
  const pickFor = t => (t && st.per[t.id] !== undefined ? st.per[t.id] : isBeat(t) ? null : st.last) || null;
  const byId = id => BUILT.find(b => b.id === id) || getTracks().find(t => t.id === id) || null;

  async function loadBeat(t) {
    if (!t) { el.pause(); el.removeAttribute('src'); el.load(); curBeat = null; label(); return; }
    if (curBeat === t && el.src) return;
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
    if (!curBeat || !el.src) return; clearTimeout(stopT); graph(); if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    el.muted = false; const wasPaused = el.paused; if (gain && wasPaused) gain.gain.value = 0;
    el.play().then(() => fade(st.vol, wasPaused ? 1 : 0.2)).catch(() => {});
  }

  audio.addEventListener('play', () => { if (curBeat) start(); });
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
  function row(t) { return `<button type="button" class="bpick${curBeat === t ? ' on' : ''}" data-beat="${esc(t.id)}"><b>${esc(t.title)}</b><small>${esc(t.sub || len(t.duration))}</small></button>`; }
  function render() {
    const overBeat = isBeat(getCur()), B = beats(), V = voices();
    $('beatTitle').textContent = overBeat ? 'Voice over the beat' : 'Beat under the voice';
    $('beatLead').textContent = overBeat ? 'Pick a voice track to play over this beat. They start and stop together.' : 'Pick a beat to play quietly under this track. It loops, and starts and stops with the voice.';
    const none = `<button type="button" class="bpick${!curBeat ? ' on' : ''}" data-beat=""><b>${overBeat ? 'No voice' : 'No beat'}</b><small>${overBeat ? 'Beat only' : 'Voice only'}</small></button>`;
    const beatList = `<h5>MemoPad beats</h5>${BUILT.map(row).join('')}` + (B.length ? `<h5>Your beats</h5>${B.map(row).join('')}` : '');
    const voiceList = V.length ? `<h5>Your voice tracks</h5>${V.map(row).join('')}` : '<p class="lead">No voice tracks yet. Make one in the Reader.</p>';
    $('beatList').innerHTML = none + (overBeat ? voiceList + `<details><summary>Or layer another beat</summary>${beatList}</details>` : beatList + (V.length ? `<details><summary>Use another track as the beat</summary>${V.map(row).join('')}</details>` : ''));
    $('beatVolTxt').previousElementSibling.previousElementSibling.textContent = overBeat ? 'Voice volume' : 'Beat volume';
    $('beatVol').value = Math.round(st.vol * 100); $('beatVolTxt').textContent = Math.round(st.vol * 100) + '%';
  }
  $('beatBtn').onclick = () => { graph(); render(); $('beatDlg').classList.add('open'); };
  $('beatClose').onclick = () => $('beatDlg').classList.remove('open');
  $('beatDlg').addEventListener('click', e => { if (e.target.id === 'beatDlg') $('beatDlg').classList.remove('open'); const b = e.target.closest('[data-beat]'); if (b) choose(b.dataset.beat || null); });
  $('beatVol').oninput = e => { setVol(+e.target.value / 100); $('beatVolTxt').textContent = e.target.value + '%'; };
  label();
  return { refresh: syncToVoice, label };
}
