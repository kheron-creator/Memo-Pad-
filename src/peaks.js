// Waveform levels ("peaks", 20 a second) for memos that were saved without them, such as the
// natural-voice (ElevenLabs) tracks from the Reader. Two ways:
//  - peaksFromMp3: the real sound levels, read from the MP3 a minute or so at a time, so even a
//    long track never has to be held in memory all at once (kinder to phones).
//  - wordPeaks: an instant stand-in built from the word timings, shown until the real ones are ready.

// Walk the MP3 frames so we can cut the file only where a frame starts, and know each slice's exact start time.
function mp3Frames(u8) {
  const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  let i = 0;
  if (u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) i = 10 + ((u8[6] & 127) << 21 | (u8[7] & 127) << 14 | (u8[8] & 127) << 7 | (u8[9] & 127)); // skip an ID3 tag
  const out = []; // [byte offset, start time in seconds]
  let t = 0;
  while (i + 4 <= u8.length) {
    if (u8[i] !== 0xff || (u8[i + 1] & 0xe0) !== 0xe0) { i++; continue; }
    const ver = (u8[i + 1] >> 3) & 3, layer = (u8[i + 1] >> 1) & 3, bri = u8[i + 2] >> 4, sri = (u8[i + 2] >> 2) & 3, padb = (u8[i + 2] >> 1) & 1;
    if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) { i++; continue; } // only MPEG layer III frames
    const sr = SR[ver][sri], br = (ver === 3 ? BR1 : BR2)[bri] * 1000, spf = ver === 3 ? 1152 : 576, len = Math.floor((ver === 3 ? 144 : 72) * br / sr) + padb;
    if (len < 4) { i++; continue; }
    out.push([i, t]); t += spf / sr; i += len;
  }
  out.end = t;
  return out;
}

const rms = (ch, a, b) => { let s = 0, c = 0; for (let j = Math.max(0, a); j < b && j < ch.length; j += 2) { s += ch[j] * ch[j]; c++; } return c ? Math.sqrt(s / c) : 0; };
export const shape = raw => { let mx = 0; for (const v of raw) mx = Math.max(mx, v); return Float32Array.from(raw, v => Math.pow(v / (mx || 1), 0.7)); };

// decode(blob) must give back an AudioBuffer (a low sample rate is fine and saves memory).
// Returns raw levels (not yet scaled to 0..1, so pieces can be joined) or throws.
export async function rawPeaksFromMp3(blob, decode, bps = 20, onProgress) {
  const u8 = new Uint8Array(await blob.arrayBuffer()), fr = mp3Frames(u8);
  if (fr.length < 10) { const ab = await decode(blob); return rawFromBuffer(ab, 0, ab.duration, bps, new Float32Array(Math.ceil(ab.duration * bps))); }
  const out = new Float32Array(Math.max(1, Math.ceil(fr.end * bps))), STEP = 2500; // about a minute of a 128k MP3 per slice
  for (let k = 0; k < fr.length; k += STEP) {
    const a = fr[k], b = fr[Math.min(fr.length, k + STEP)], t1 = b ? b[1] : fr.end;
    const ab = await decode(new Blob([u8.subarray(a[0], b ? b[0] : u8.length)], { type: 'audio/mpeg' }));
    rawFromBuffer(ab, a[1], t1, bps, out);
    onProgress?.(Math.min(1, (k + STEP) / fr.length));
  }
  return out;
}
// fill out[] for the time t0..t1 from a decoded slice that starts at t0
function rawFromBuffer(ab, t0, t1, bps, out) {
  const ch = ab.getChannelData(0), sr = ab.sampleRate;
  for (let i = Math.floor(t0 * bps); i < Math.ceil(t1 * bps) && i < out.length; i++) {
    const a = Math.round((i / bps - t0) * sr), b = Math.round(((i + 1) / bps - t0) * sr);
    if (b <= 0 || a >= ch.length) continue;
    out[i] = Math.max(out[i], rms(ch, a, b));
  }
  return out;
}
export const peaksFromMp3 = async (blob, decode, bps, onProgress) => shape(await rawPeaksFromMp3(blob, decode, bps, onProgress));

// A stand-in wave from the words: speech where the words are, quiet in the pauses, with a natural
// rise and fall inside each word so it looks like a voice rather than blocks.
export function wordPeaks(words, duration, bps = 20) {
  if (!words?.length) return null;
  const end = Math.max(duration || 0, words.at(-1).end || 0), out = new Float32Array(Math.max(1, Math.ceil(end * bps)));
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const w of words) {
    const a = Math.floor(w.start * bps), b = Math.max(a + 1, Math.ceil(w.end * bps)), loud = 0.55 + 0.3 * Math.min(1, (w.text || '').length / 8);
    for (let i = a; i < b && i < out.length; i++) {
      const f = (i - a + 0.5) / (b - a), env = Math.sin(Math.PI * Math.min(1, Math.max(0, f))) * 0.6 + 0.4;
      out[i] = Math.max(out[i], loud * env * (0.75 + 0.25 * rnd()));
    }
  }
  return out;
}
