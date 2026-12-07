// Feature tips for new MemoPad users: one calm card per visit, "Show me" points at the feature.
// Settings (☰ More settings) has a Feature tips switch and "See all tips". Kept on this device.
const $ = id => document.getElementById(id);
const K = { off: 'mp.tipsOff', seen: 'mp.tipsSeen', visit: 'mp.tipVisit' };
const lib = () => document.body.classList.add('libopen');
const pop = () => { $('setBtn')?.click(); setTimeout(() => { $('moreSet')?.click(); }, 60); };
const view = v => document.querySelector(`#vizSw [data-v="${v}"]`)?.click();

export const TIPS = [
  { id: 'add', t: 'Add your own audio', d: 'Tap ＋ at the top to upload voice memos or songs. You can pick several files at once.', el: '#chooseBtn' },
  { id: 'love', t: 'Love a track', d: 'Tap ♡ Love on a track you keep coming back to. The ♥ Loved chip shows them all together.', el: '#loveBtn' },
  { id: 'fav', t: 'Save a favourite line', d: 'While a line plays, tap ☆ FAVOURITE to keep it. The star at the top opens all your favourite lines, and you can play them as one playlist.', el: '#mainBtn' },
  { id: 'playlists', t: 'Playlists', d: 'The ▶ Playlists chip above your tracks holds your playlists. Name them, tag them (#morning, #sleep), and upload a batch of files straight into one.', el: '.cats .plcat', go: lib },
  { id: 'speed', t: 'Speed, repeats and pauses', d: 'The sliders button opens Voice, beat and speed: slow it down, say each line 2 or 3 times, add a pause between lines, or loop.', el: '#setBtn', go: () => $('setBtn')?.click() },
  { id: 'sleep', t: 'Sleep timer', d: 'In the same Voice, beat and speed box, set a sleep timer so MemoPad stops on its own after 15, 30 or 60 minutes, or at the end of a chapter.', el: '#sleep', go: () => $('setBtn')?.click() },
  { id: 'beat', t: 'Put a beat under any voice', d: 'Tap ♪ Add a beat under the player to lay a calm beat under the voice. It never starts on its own; you choose.', el: '#beatBtn' },
  { id: 'views', t: 'Change the view', d: 'Switch between Captions, Waves, Bars, Circle and Listen Time with the tabs above the player.', el: '#vizSw' },
  { id: 'lofi', t: 'Lofi rain scenes', d: 'The 🌧 Lofi tab shows a quiet rain scene while you listen. Tap the scene names to change it.', el: '#vizSw [data-v="lofi"]', go: () => view('lofi') },
  { id: 'pad', t: 'Your Pad', d: 'The Pad tab is a quick Mind Sweep: jot a task, tick it off, or tap the calendar icon to move it to a later day.', el: '#vizSw [data-v="pad"]', go: () => view('pad') },
  { id: 'full', t: 'Full-screen read-along', d: 'The corner button makes the words full screen, great for reading along on a laptop or TV.', el: '#vizFs' },
  { id: 'chapters', t: 'Chapters', d: 'Chapters let you jump around long tracks. Use ＋ Add chapter here, and double tap a name to rename it.', el: '#addch' },
  { id: 'search', t: 'Find anything fast', d: 'The magnifying glass searches your tracks, playlists and tags.', el: '#libSearchBtn', go: lib },
  { id: 'reader', t: 'Reader: paste words, hear them', d: 'Reader reads any text aloud. Paste your own affirmations or tap Write for me, then 💾 Save as MP3 to keep it.', el: '#readerLink', go: lib },
  { id: 'play', t: 'Play over YouTube', d: 'Play mixes your affirmations with a MemoPad beat or a YouTube video, each with its own volume. You can also save it as a video.', el: '#playLink', go: lib },
  { id: 'share', t: 'Share a track', d: 'The share button sends a link to a track or a chapter. Switch on Public link if the person has no MemoPad account.', el: '#shareBtn' },
  { id: 'offline', t: 'Listen offline and save battery', d: 'In More settings: Save for offline listening keeps a track on this device, and Blackout screen goes dark while audio keeps playing.', el: '#offBtn', go: pop },
  { id: 'pp', t: 'Counts toward your Progress Pad', d: 'Finished listens can go on your Progress Pad Done list and count toward a trigger. Set it in More settings.', el: '#ppLog', go: pop },
];

const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const seen = () => new Set(get(K.seen, []));
const markSeen = id => { const s = seen(); s.add(id); localStorage.setItem(K.seen, JSON.stringify([...s])); };
export const tipsOn = () => localStorage.getItem(K.off) !== '1';
export function setTipsOn(on) { if (on) localStorage.removeItem(K.off); else { localStorage.setItem(K.off, '1'); hide(); } syncSwitch(); }

let card = null, idx = 0;
function build() {
  if (card) return card;
  card = document.createElement('div'); card.className = 'tipcard'; card.hidden = true; card.setAttribute('role', 'status');
  card.innerHTML = `<div class="tiphd"><span class="tipn"></span><button type="button" class="tipx" aria-label="Close tip">✕</button></div>
    <b class="tipt"></b><p class="tipd"></p>
    <div class="tipacts"><button type="button" class="tipshow">Show me</button><button type="button" class="tipnext">Next tip ›</button></div>
    <button type="button" class="tipoff">Turn tips off</button>`;
  document.body.appendChild(card);
  card.querySelector('.tipx').onclick = hide;
  card.querySelector('.tipnext').onclick = () => showTip(nextIdx(idx + 1));
  card.querySelector('.tipshow').onclick = () => point(TIPS[idx]);
  card.querySelector('.tipoff').onclick = () => { setTipsOn(false); toastish('Tips are off. Turn them back on in More settings.'); };
  return card;
}
function nextIdx(from) {
  const s = seen();
  for (let k = 0; k < TIPS.length; k++) { const i = (from + k) % TIPS.length; if (!s.has(TIPS[i].id)) return i; }
  return from % TIPS.length; // all seen: just keep cycling
}
export function showTip(i) {
  build(); idx = i; const tp = TIPS[i]; markSeen(tp.id);
  card.querySelector('.tipn').textContent = `💡 Tip ${i + 1} of ${TIPS.length}`;
  card.querySelector('.tipt').textContent = tp.t; card.querySelector('.tipd').textContent = tp.d;
  card.hidden = false;
}
function hide() { if (card) card.hidden = true; }
function point(tp) {
  hide(); document.getElementById('tipsDlg')?.classList.remove('open');
  if (tp.go) tp.go();
  setTimeout(() => {
    const el = document.querySelector(tp.el);
    if (!el || !el.getClientRects().length) { toastish(tp.d); return; }
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    el.classList.remove('tipglow'); void el.offsetWidth; el.classList.add('tipglow');
    setTimeout(() => el.classList.remove('tipglow'), 4200);
  }, 250);
}
function toastish(msg) {
  const t = $('toast'); if (!t) return;
  t.textContent = msg; t.className = 'toast show'; clearTimeout(toastish.t); toastish.t = setTimeout(() => { t.className = 'toast'; }, 5000);
}

// all tips in one list, reachable any time (even with the tips switched off)
export function openTipsList() {
  let d = $('tipsDlg');
  if (!d) {
    d = document.createElement('div'); d.className = 'cv'; d.id = 'tipsDlg';
    d.innerHTML = `<div class="box small"><h3>MemoPad tips</h3><p class="lead">Everything MemoPad can do. Tap one to see where it is.</p><div class="tiplist"></div>
      <div class="row tiprow"><span>Show a tip when I open MemoPad</span><input type="checkbox" class="tipsw"></div>
      <div class="acts"><button type="button" class="tipsclose">CLOSE</button></div></div>`;
    document.body.appendChild(d);
    d.addEventListener('click', e => { if (e.target === d) d.classList.remove('open'); });
    d.querySelector('.tipsclose').onclick = () => d.classList.remove('open');
    d.querySelector('.tipsw').onchange = e => setTipsOn(e.target.checked);
  }
  const s = seen(), L = d.querySelector('.tiplist'); L.innerHTML = '';
  TIPS.forEach(tp => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'tipitem' + (s.has(tp.id) ? ' seen' : '');
    b.innerHTML = '<b></b><span></span>'; b.querySelector('b').textContent = tp.t; b.querySelector('span').textContent = tp.d;
    b.onclick = () => { markSeen(tp.id); point(tp); }; L.appendChild(b);
  });
  syncSwitch(); d.classList.add('open');
}
function syncSwitch() {
  document.querySelectorAll('.tipsw').forEach(x => { x.checked = tipsOn(); });
}

// settings: a switch + "See all tips" at the top of More settings
export function initTips() {
  const p = $('pop');
  if (p && !$('tipsRow')) {
    p.insertAdjacentHTML('afterbegin', `<h5>Tips</h5><div class="row" id="tipsRow"><span>Feature tips</span><input type="checkbox" class="tipsw" aria-label="Feature tips"></div><button class="act" id="tipsAll" type="button">💡 See all tips</button>`);
    p.querySelector('#tipsRow .tipsw').onchange = e => setTipsOn(e.target.checked);
    $('tipsAll').onclick = e => { e.stopPropagation(); p.classList.remove('open'); openTipsList(); };
    syncSwitch();
  }
  // one tip per visit, a little after the app settles, never on top of the Lofi nudge
  if (!tipsOn() || sessionStorage.getItem(K.visit)) return;
  setTimeout(() => {
    if (!tipsOn() || sessionStorage.getItem(K.visit)) return;
    if (document.querySelector('.cv.open') || ($('lofiNudge') && !$('lofiNudge').hidden) || $('app')?.hidden) return;
    sessionStorage.setItem(K.visit, '1'); showTip(nextIdx(0));
  }, 6000);
}
