// Reader-style playback for a recorded track, using its read-along word timings:
// "say each line" 1×, 2× or 3× (jumps back to the line's start), and an extra pause after each line.
const isEnd = x => /[.!?…]["'”’)]*$/.test(x) && !/^\d+[.)]$/.test(x);
export const RATES = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
export function lineRepeater(audio, getWords, skip = () => false) {
  let n = 1, gap = 0, st = null, gt = 0;
  function line(t) {
    const W = getWords(); if (!W?.length) return null;
    const i = W.findIndex(w => w.end > t); if (i < 0) return null;
    let j = i, k = i; while (j > 0 && !isEnd(W[j - 1].text)) j--; while (k < W.length - 1 && !isEnd(W[k].text)) k++;
    return { j, s: W[j].start, e: W[k].end, done: 0 };
  }
  function next() { // after a pause (or none): say the line again, or move on to the next one
    if (!st) return; st.wait = false;
    if (st.done < n - 1) { st.done++; audio.currentTime = Math.max(0, st.s - 0.05); return; }
    const nx = line(audio.currentTime); if (nx && nx.j !== st.j) st = nx; else st.fin = true;
  }
  function check() {
    if ((n <= 1 && gap <= 0) || skip()) { st = null; return; }
    if (audio.paused) return;
    const t = audio.currentTime;
    if (!st || t < st.s - 0.6 || t > st.e + 1.5) { st = line(t); return; } // started, or you moved somewhere else
    if (t < st.e + 0.05 || st.wait || st.fin) return;
    if (gap > 0) {
      st.wait = true; audio._gap = true; audio.pause();
      gt = setTimeout(() => { gt = 0; audio._gap = false; next(); audio.play().catch(() => {}); }, gap * 1000 / (audio.playbackRate || 1));
      return;
    }
    next();
  }
  function cancel() { if (!gt) return false; clearTimeout(gt); gt = 0; audio._gap = false; if (st) st.wait = false; return true; }
  let raf = 0; const loop = () => { raf = 0; check(); if (!audio.paused) raf = requestAnimationFrame(loop); };
  audio.addEventListener('play', () => { if (cancel()) next(); if (!raf) raf = requestAnimationFrame(loop); });
  audio.addEventListener('timeupdate', check); // keeps working with the screen locked, when frames stop
  audio.addEventListener('emptied', () => { cancel(); st = null; });
  return {
    set(v) { n = Math.max(1, Math.min(3, +v || 1)); st = null; }, get n() { return n; },
    gap(v) { gap = Math.max(0, +v || 0); st = null; }, get g() { return gap; },
    inGap: () => !!gt, cancel, reset() { cancel(); st = null; },
  };
}
