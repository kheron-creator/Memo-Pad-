// Beat under the voice: on the main page, pick any beat (or any other track) to loop quietly under
// the track that is playing. The voice keeps its own <audio>; the beat plays in a second one that
// starts, pauses and stops with it. Beat volume goes through Web Audio, because iPhones ignore
// audio.volume. Your pick is remembered per voice track, and the last pick is the default.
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
    } catch { ctx = null; gain = null; }
  }
  const setVol = v => { st.vol = v; store(st); if (gain) gain.gain.value = v; else el.volume = v; };

  const beats = () => getTracks().filter(t => t.category === 'Beats');
  const others = () => getTracks().filter(t => t.category !== 'Beats' && t !== getCur());
  const pickFor = t => (t && st.per[t.id] !== undefined ? st.per[t.id] : st.last) || null;
  const byId = id => getTracks().find(t => t.id === id) || null;

  async function loadBeat(t) {
    if (!t) { el.pause(); el.removeAttribute('src'); el.load(); curBeat = null; label(); return; }
    if (curBeat === t && el.src) return;
    curBeat = t; label();
    const job = loading = (async () => { const u = t.blob ? URL.createObjectURL(t.blob) : await signedUrl(t); if (loading !== job) return; el.src = u; })();
    try { await job; } catch { toast('Could not load that beat. Try again.', true); curBeat = null; label(); }
  }
  function label() {
    const b = $('beatBtn'); if (!b) return;
    b.textContent = curBeat ? `♪ ${curBeat.title}` : '♪ Add a beat';
    b.classList.toggle('on', !!curBeat);
  }
  async function syncToVoice() {
    const t = getCur(); const want = byId(pickFor(t));
    await loadBeat(want && want !== t ? want : null);
    if (curBeat && !audio.paused) start();
  }
  function start() { if (!curBeat || !el.src) return; graph(); ctx?.resume?.(); if (gain) gain.gain.value = st.vol; el.play().catch(() => {}); }

  audio.addEventListener('play', () => { if (curBeat) start(); });
  audio.addEventListener('pause', () => el.pause());
  audio.addEventListener('ended', () => el.pause());
  audio.addEventListener('loadstart', () => { setTimeout(syncToVoice, 0); });

  function choose(id) {
    const t = getCur();
    st.last = id; if (t) st.per[t.id] = id; store(st);
    loadBeat(id ? byId(id) : null).then(() => { if (!audio.paused) start(); });
    render();
  }
  function row(t) { return `<button type="button" class="bpick${curBeat === t ? ' on' : ''}" data-beat="${esc(t.id)}"><b>${esc(t.title)}</b><small>${t.duration ? Math.floor(t.duration / 60) + ':' + String(Math.round(t.duration % 60)).padStart(2, '0') : ''}</small></button>`; }
  function render() {
    const B = beats(), O = others();
    $('beatList').innerHTML = `<button type="button" class="bpick${!curBeat ? ' on' : ''}" data-beat=""><b>No beat</b><small>Voice only</small></button>` +
      (B.length ? `<h5>Your beats</h5>${B.map(row).join('')}` : '<p class="lead">You have no beats yet. Make one in Create and tap "Send this beat to my MemoPad".</p>') +
      (O.length ? `<details><summary>Use another track as the beat</summary>${O.map(row).join('')}</details>` : '');
    $('beatVol').value = Math.round(st.vol * 100); $('beatVolTxt').textContent = Math.round(st.vol * 100) + '%';
  }
  $('beatBtn').onclick = () => { graph(); render(); $('beatDlg').classList.add('open'); };
  $('beatClose').onclick = () => $('beatDlg').classList.remove('open');
  $('beatDlg').addEventListener('click', e => { if (e.target.id === 'beatDlg') $('beatDlg').classList.remove('open'); const b = e.target.closest('[data-beat]'); if (b) choose(b.dataset.beat || null); });
  $('beatVol').oninput = e => { setVol(+e.target.value / 100); $('beatVolTxt').textContent = e.target.value + '%'; };
  label();
  return { refresh: syncToVoice };
}
