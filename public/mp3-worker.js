// MP3 encoder worker (lamejs 1.2.1, LGPL-3.0, github.com/zhuker/lamejs). Runs on the device; nothing is uploaded to compress.
// Two ways to use it: send the whole sound at once ({chs, sr, kbps}), or stream a long one in pieces
// ({start:{sr, kbps}}, then {chunk: Float32Array} as often as needed, then {end:true}) so a long read-aloud never sits in memory whole.
importScripts('/lame.js');
const toI = f => { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i])); o[i] = v < 0 ? v * 32768 : v * 32767; } return o; };
let enc = null, out = [], rest = new Int16Array(0);
self.onmessage = e => {
  const d = e.data;
  if (d.start) { enc = new lamejs.Mp3Encoder(1, d.start.sr, d.start.kbps); out = []; rest = new Int16Array(0); return; }
  if (d.chunk) {
    const n = toI(d.chunk), all = new Int16Array(rest.length + n.length); all.set(rest); all.set(n, rest.length);
    const B = 1152, full = all.length - (all.length % B);
    for (let i = 0; i < full; i += B * 32) { const b = enc.encodeBuffer(all.subarray(i, Math.min(full, i + B * 32))); if (b.length) out.push(b); }
    rest = all.slice(full); self.postMessage({ type: 'ack' }); return;
  }
  if (d.end) { if (rest.length) { const b = enc.encodeBuffer(rest); if (b.length) out.push(b); } const f = enc.flush(); if (f.length) out.push(f); self.postMessage({ type: 'done', out }); out = []; return; }
  const { chs, sr, kbps } = d; const en = new lamejs.Mp3Encoder(chs.length, sr, kbps);
  const L = toI(chs[0]), R = chs[1] ? toI(chs[1]) : null, o = [], B = 1152 * 32;
  for (let i = 0, n = 0; i < L.length; i += B, n++) { const b = R ? en.encodeBuffer(L.subarray(i, i + B), R.subarray(i, i + B)) : en.encodeBuffer(L.subarray(i, i + B)); if (b.length) o.push(b); if (n % 15 === 0) self.postMessage({ type: 'p', p: i / L.length }); }
  const f = en.flush(); if (f.length) o.push(f); self.postMessage({ type: 'done', out: o });
};
