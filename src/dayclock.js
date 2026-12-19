// 24-hour progress clock (Kheron, 19 Dec): fine ticks round a 24-hour dial. Busy hours glow, quiet stretches of 4+ hours
// show as sleep, the hours where a Pad part was finished glow brightest, and the centre counts down to wrapping up the Pad.
// Two looks Kheron picked from the concept canvas: 44 "Neon" (things left) and 34 "Dusk candle" (time left + hand).
export const CLOCK_LOOKS = {
  neon: { name: 'Neon', A: '#00e5ff', D: '#ff2bd6', S: '#2a2a6e', N: '#fff35c', E: '#2a2638', F: '#16131f', acc: '#ff7ae8', sub: '#f2c2ff', halo: true },
  dusk: { name: 'Dusk', A: '#c98b4a', D: '#FFB000', S: '#2a2547', N: '#fff1c9', E: '#3a332b', F: '#1d1a16', acc: '#ffcf7a', sub: '#eadbc2', hand: true, nums: true },
};
export const clockLook = () => (k => CLOCK_LOOKS[k] ? k : 'neon')(localStorage.getItem('mp.clook'));

const pt = (c, r, f) => { const t = f * 2 * Math.PI - Math.PI / 2; return [c + r * Math.cos(t), c + r * Math.sin(t)]; };
const hm = h => { h = Math.max(0, Math.min(23.99, h)); const a = Math.floor(h), m = Math.floor((h - a) * 60); return String(a).padStart(2, '0') + ':' + String(m).padStart(2, '0'); };
const hourOf = iso => { const d = new Date(iso); return isNaN(d) ? null : d.getHours() + d.getMinutes() / 60; };

// Sleep = the longest stretch of 4+ hours with no activity (start of the day counts, so "asleep until 9").
export function findSleep(ev, now) {
  let best = null; const pts = [0, ...ev, now];
  for (let i = 1; i < pts.length; i++) {
    const g = pts[i] - pts[i - 1]; if (g < 4) continue;
    const s = i === 1 ? 0 : pts[i - 1] + 0.4, e = i === pts.length - 1 ? now : pts[i] - 0.15;
    const st = pts[i - 1]; if (i === pts.length - 1 && st >= 6 && st < 20 && now < 21) continue; // an empty afternoon is not sleep
    if (!best || e - s > best[1] - best[0]) best = [s, e];
  }
  return best;
}

// parts: [{ label, at: [iso…] }] (at empty = not done yet). events: [iso…] for all activity today.
export function dayClock({ events, parts, isToday, look }) {
  const L = CLOCK_LOOKS[look] || CLOCK_LOOKS.neon, C = 150;
  const now = isToday ? (() => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; })() : 24;
  const ev = events.map(hourOf).filter(h => h != null && h <= now).sort((a, b) => a - b);
  const counts = Array(24).fill(0); ev.forEach(h => counts[Math.min(23, Math.floor(h))]++);
  const doneHr = {}; parts.forEach(p => p.at.forEach(a => { const h = hourOf(a); if (h != null) doneHr[Math.floor(h)] = true; }));
  const sl = findSleep(ev, now), asleep = i => !!sl && i + 0.5 >= sl[0] && i + 0.5 <= sl[1], cur = Math.floor(now);
  const groups = {};
  for (let q = 0; q < 96; q++) {
    const i = Math.floor(q / 4), big = q % 4 === 0;
    let col = L.E, key = 'e';
    if (asleep(i)) { col = L.S; key = 's'; } else if (i > cur) { col = L.F; key = 'f'; } else if (i === cur && isToday) { col = L.N; key = 'n'; }
    else if (doneHr[i]) { col = L.D; key = 'd'; } else if (counts[i]) { col = L.A; key = counts[i] >= 2 ? 'a' : 'a2'; }
    const a = pt(C, big ? 108 : 116, q / 96), z = pt(C, 140, q / 96);
    (groups[key] = groups[key] || { col, lines: [] }).lines.push(`<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${z[0].toFixed(1)}" y2="${z[1].toFixed(1)}" stroke-width="${big ? 3 : 2}"/>`);
  }
  const glow = { d: 8, n: 6, a: 4 };
  const ticks = Object.entries(groups).map(([k, g]) => `<g stroke="${g.col}" stroke-linecap="round"${k === 'a2' ? ' opacity=".55"' : ''}${glow[k] ? ` style="filter:drop-shadow(0 0 ${glow[k]}px ${g.col})"` : ''}>${g.lines.join('')}</g>`).join('');
  const done = parts.filter(p => p.at.length).length, left = parts.length - done, all = left === 0;
  const ml = Math.max(0, Math.round((24 - now) * 60)), lt = `${Math.floor(ml / 60)}h ${String(ml % 60).padStart(2, '0')}m`;
  let mid = '';
  if (L.hand && isToday) { const h0 = pt(C, 74, now / 24), h = pt(C, 102, now / 24); mid += `<line x1="${h0[0].toFixed(1)}" y1="${h0[1].toFixed(1)}" x2="${h[0].toFixed(1)}" y2="${h[1].toFixed(1)}" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="${h[0].toFixed(1)}" cy="${h[1].toFixed(1)}" r="5" fill="${L.N}" style="filter:drop-shadow(0 0 6px ${L.N})"/>`; }
  if (L.nums) mid += [0, 6, 12, 18].map(n => { const p = pt(C, 96, n / 24); return `<text x="${p[0].toFixed(1)}" y="${p[1].toFixed(1)}" class="dcn">${String(n).padStart(2, '0')}</text>`; }).join('');
  const big = look === 'dusk'
    ? (all ? 'Done' : isToday ? lt.replace('m', '') : `${done}/${parts.length}`)
    : String(left);
  const small = look === 'dusk'
    ? (all ? 'Pad wrapped up' : isToday ? 'to wrap up the Pad' : 'Pad parts done')
    : (all ? 'all wrapped up' : isToday ? `left · ${lt}` : 'left that day');
  const sleepTxt = !sl ? '' : isToday && sl[1] >= now - 0.01 ? `Asleep since about ${hm(sl[0])}? Nothing logged since then.` : sl[0] === 0 ? `Asleep until about ${hm(sl[1])}. Spotted from no activity.` : `Asleep about ${hm(sl[0])} to ${hm(sl[1])}. Spotted from no activity.`;
  const wrap = all ? 'Pad wrapped up. Rest easy.' : `${left} still to do${isToday ? ` · ${lt} to wrap up` : ''}`;
  return `<div class="dclock dc-${look in CLOCK_LOOKS ? look : 'neon'}" style="--dcA:${L.A};--dcD:${L.D};--dcAcc:${L.acc};--dcSub:${L.sub}">`
    + `<div class="dcsw">${Object.entries(CLOCK_LOOKS).map(([k, v]) => `<button type="button" data-clook="${k}" class="${k === look ? 'on' : ''}">${v.name}</button>`).join('')}</div>`
    + `<div class="dcdial">${L.halo ? '<i class="dchalo"></i>' : ''}<svg viewBox="0 0 300 300" role="img" aria-label="24-hour progress clock: ${done} of ${parts.length} Pad parts done${sl ? ', ' + sleepTxt : ''}">${ticks}${mid}`
    + `<text x="${C}" y="${C + (look === 'dusk' ? 6 : 12)}" class="dcbig${look === 'dusk' ? ' dusk' : ''}">${big}</text><text x="${C}" y="${C + (look === 'dusk' ? 28 : 36)}" class="dcsmall">${small}</text></svg></div>`
    + (sleepTxt ? `<p class="dcsleep"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>${sleepTxt}</p>` : '')
    + `<p class="dcwrap">${wrap}</p>`
    + `<div class="dcparts">${parts.map(p => `<button type="button" data-dcgo="${p.go}" class="${p.at.length ? 'on' : ''}"><span>${p.label}</span>${p.at.length ? '<b>✓</b>' : ''}</button>`).join('')}</div></div>`;
}
