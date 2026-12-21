// Voice | Beat switch for the Reader and Play pages (Kheron 2026-12-21: "B · Voice | Beat switch" on every player).
// Same idea as the main player (beatlayer.js vbPaint): tap Voice or Beat, and one set of controls moves that one.
// Beat mode: drag through the beat, start it again, previous / next beat, pause the beat on its own, shuffle.
// Works off each page's own beat tiles (#mpBeats) so picking a beat still goes through the page's own code.
import './vbswitch.css';

const ICON = {
  play: '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/>',
  pause: '<rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/>',
};
const fmt = t => (t = Math.max(0, Math.floor(t || 0)), Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'));
const SHUF = 'mp.vbshuf';

/**
 * before: element the switch goes in front of · voice: elements hidden while Beat is chosen
 * audio: the page's beat <audio> · tiles: () => beat tile buttons in order · toggle(): play or pause the beat the page's way
 * keepLoop(): whether the page wants the beat to loop when shuffle is off
 */
export function mountVB({ before, voice, audio, tiles, toggle, keepLoop = () => true }) {
  if (!before || !audio) return;
  const box = document.createElement('div');
  box.className = 'vbx';
  box.innerHTML = `<div class="vbxsw" role="tablist" aria-label="Buttons move"><button type="button" class="vbxv on" role="tab">🎙 Voice</button><button type="button" class="vbxb" role="tab">♪ Beat · <span></span></button></div>
  <div class="vbxctl">
    <div class="vbxline"><input type="range" min="0" max="1000" value="0" aria-label="Move through the beat"><div class="vbxtimes"><span>0:00</span><span>0:00</span></div></div>
    <div class="vbxrow">
      <button type="button" data-a="restart" title="Start the beat again" aria-label="Start the beat again"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12a7 7 0 1 0 2.1-5"/><path d="M4 4v4.5h4.5"/></svg></button>
      <button type="button" data-a="prev" title="Previous beat" aria-label="Previous beat"><svg viewBox="0 0 32 32" width="26" height="26" fill="#fff"><rect x="6" y="7" width="3.4" height="18" rx="1.2"/><path d="M26 7.5v17a1 1 0 0 1-1.5.9L11 16.9a1 1 0 0 1 0-1.8l13.5-8.5a1 1 0 0 1 1.5.9z"/></svg></button>
      <button type="button" data-a="play" class="vbxbig" aria-label="Play the beat"><svg viewBox="0 0 24 24" width="28" height="28" fill="#0a0a0c"></svg></button>
      <button type="button" data-a="next" title="Next beat" aria-label="Next beat"><svg viewBox="0 0 32 32" width="26" height="26" fill="#fff"><rect x="22.6" y="7" width="3.4" height="18" rx="1.2"/><path d="M6 7.5v17a1 1 0 0 0 1.5.9L21 16.9a1 1 0 0 0 0-1.8L7.5 6.6A1 1 0 0 0 6 7.5z"/></svg></button>
      <button type="button" data-a="shuf" title="Shuffle" aria-label="Shuffle beats"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h3.5c2 0 3 1 4 3l1 2c1 2 2 3 4 3H20M4 17h3.5c1.4 0 2.3-.5 3-1.4M14 8.4c.7-.9 1.6-1.4 3-1.4H20M17.5 4.5 20 7l-2.5 2.5M17.5 12.5 20 15l-2.5 2.5"/></svg></button>
    </div>
  </div>`;
  before.parentNode.insertBefore(box, before);
  const q = s => box.querySelector(s), seek = q('input'), [tNow, tDur] = box.querySelectorAll('.vbxtimes span');
  const V = (Array.isArray(voice) ? voice : [voice]).filter(Boolean);
  let on = 'voice', dragging = false, shuf = localStorage.getItem(SHUF) === '1';
  const hist = [];
  const list = () => tiles().filter(b => b.dataset.beat && b.dataset.beat !== 'none');
  const cur = () => list().find(b => b.classList.contains('on'));
  const hasBeat = () => !!cur() && !!audio.getAttribute('src');
  const loopNow = () => { audio.loop = !shuf && keepLoop(); };

  function paint() {
    const show = hasBeat(); box.hidden = !show; if (!show) on = 'voice';
    box.classList.toggle('beat', on === 'beat'); V.forEach(x => x.classList.toggle('vbxhide', on === 'beat'));
    q('.vbxv').classList.toggle('on', on === 'voice'); q('.vbxb').classList.toggle('on', on === 'beat');
    q('.vbxb span').textContent = cur()?.querySelector('b')?.textContent || '';
    const playing = !audio.paused; q('[data-a=play] svg').innerHTML = playing ? ICON.pause : ICON.play;
    q('[data-a=play]').setAttribute('aria-label', playing ? 'Pause the beat' : 'Play the beat');
    q('[data-a=shuf]').classList.toggle('on', shuf); q('[data-a=shuf]').title = shuf ? 'Shuffle is on' : 'Shuffle is off';
    time();
  }
  function time() {
    if (on !== 'beat') return; const d = audio.duration || 0, t = audio.currentTime || 0;
    if (!dragging) seek.value = d && isFinite(d) ? Math.round(t / d * 1000) : 0;
    seek.style.setProperty('--p', (d && isFinite(d) ? t / d * 100 : 0) + '%');
    tNow.textContent = fmt(t); tDur.textContent = isFinite(d) ? fmt(d) : '0:00';
  }
  function go(tile, back) {
    if (!tile) return; const c = cur(), was = !audio.paused;
    if (tile === c) { audio.currentTime = 0; time(); return; } // only one beat to go to: start it again
    if (!back && c && c !== tile) { hist.push(c.dataset.beat); if (hist.length > 30) hist.shift(); }
    tile.click(); // the page's own code loads (and on the Reader, plays) it
    loopNow(); if (was && audio.paused) audio.play().catch(() => {});
    setTimeout(paint, 60);
  }
  function nextTile() {
    const L = list(), i = L.indexOf(cur()); if (!L.length) return null;
    if (shuf && L.length > 1) { let j; do j = Math.floor(Math.random() * L.length); while (j === i); return L[j]; }
    return L[(i + 1) % L.length];
  }
  function prevTile() {
    if (audio.currentTime > 4) return null; // like a music app: first press goes back to the start of this beat
    const id = hist.pop(); if (id) { const t = list().find(b => b.dataset.beat === id); if (t) return t; }
    const L = list(), i = L.indexOf(cur()); return L.length ? L[(i - 1 + L.length) % L.length] : null;
  }
  q('.vbxv').onclick = () => { on = 'voice'; paint(); };
  q('.vbxb').onclick = () => { on = 'beat'; paint(); };
  box.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'restart') { audio.currentTime = 0; time(); }
    else if (a === 'prev') { const p = prevTile(); if (p) go(p, true); else { audio.currentTime = 0; time(); } }
    else if (a === 'next') go(nextTile());
    else if (a === 'play') { toggle(); setTimeout(paint, 120); }
    else if (a === 'shuf') { shuf = !shuf; localStorage.setItem(SHUF, shuf ? '1' : '0'); loopNow(); paint(); }
  });
  seek.addEventListener('input', () => { dragging = true; const d = audio.duration || 0; if (d && isFinite(d)) { audio.currentTime = seek.value / 1000 * d; time(); } });
  seek.addEventListener('change', () => { dragging = false; });
  ['durationchange', 'play', 'pause', 'loadedmetadata', 'emptied'].forEach(ev => audio.addEventListener(ev, paint));
  audio.addEventListener('timeupdate', time);
  // with shuffle on the beat doesn't loop: when it ends, the next one plays
  audio.addEventListener('ended', () => { if (shuf) { const n = nextTile(); if (n) { go(n); audio.play().catch(() => {}); } } });
  new MutationObserver(paint).observe(tiles()[0]?.parentNode || document.body, { attributes: true, subtree: true, attributeFilter: ['class'] });
  if (shuf) loopNow();
  paint();
  return { paint, setLoop: loopNow };
}
