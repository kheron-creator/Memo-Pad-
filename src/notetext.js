// MemoPad Notes: helpers shared by the list, the editor and PT.
// A rich note keeps its whole document as HTML in `body` (title = its first line, as text).
// Older notes are plain text (title + body). They open in the editor as rich text and only
// become HTML once they're edited, so nothing changes for a note until you touch it.

const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const isRich = x => /^\s*</.test(x?.body || '');

// the plain text of an old note: title, then body (a long title ends in … and the body holds the lot)
export const plainOf = x => (x.title || '').endsWith('…') && x.body ? x.body : [x.title, x.body].filter(Boolean).join('\n');

// old plain note -> editor HTML: first line is the title; "• " lines are bullets, "☐ " / "[ ]" checklists, "1. " numbered,
// SHOUTY CAPS lines (how concept notes mark sections) become headings
export function plainToHtml(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let html = '', list = null;
  const close = () => { if (list) { html += `</${list === 'task' ? 'ul' : list}>`; list = null; } };
  const open = k => { if (list !== k) { close(); html += k === 'task' ? '<ul data-type="taskList">' : `<${k}>`; list = k; } };
  lines.forEach((raw, i) => {
    const l = raw.trim();
    if (i === 0) { html += `<h1>${escH(l)}</h1>`; return; }
    if (!l) { close(); return; }
    let m;
    if ((m = l.match(/^(?:☐|\[ \])\s*(.*)$/))) { open('task'); html += `<li data-type="taskItem" data-checked="false"><p>${escH(m[1])}</p></li>`; return; }
    if ((m = l.match(/^(?:☑|✅|\[x\])\s*(.*)$/i))) { open('task'); html += `<li data-type="taskItem" data-checked="true"><p>${escH(m[1])}</p></li>`; return; }
    if ((m = l.match(/^[•\-*·]\s+(.*)$/))) { open('ul'); html += `<li><p>${escH(m[1])}</p></li>`; return; }
    if ((m = l.match(/^\d+[.)]\s+(.*)$/))) { open('ol'); html += `<li><p>${escH(m[1])}</p></li>`; return; }
    close();
    if (l.length <= 60 && /[A-Z]{3}/.test(l) && !/[a-z]/.test(l)) html += `<h3>${escH(l)}</h3>`;
    else html += `<p>${escH(l)}</p>`;
  });
  close();
  return html || '<h1></h1>';
}

export const noteHtml = x => isRich(x) ? x.body : plainToHtml(plainOf(x));

// HTML -> readable plain text (for search, copy, previews and PT)
export function htmlToPlain(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html'), out = [];
  const walk = (el, pre) => {
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { if (n.textContent.trim()) out.push({ inline: n.textContent }); continue; }
      if (n.nodeType !== 1) continue;
      const t = n.tagName;
      if (t === 'IMG') { out.push({ block: '[photo]' }); continue; }
      if (t === 'BR') { out.push({ block: '' }); continue; }
      if (t === 'LI') {
        const p = n.parentElement, task = p?.getAttribute('data-type') === 'taskList';
        const mark = task ? (n.getAttribute('data-checked') === 'true' ? '☑ ' : '☐ ') : p?.tagName === 'OL' ? `${[...p.children].indexOf(n) + (+p.getAttribute('start') || 1)}. ` : '• ';
        const sub = []; for (const c of n.children) if (c.tagName === 'UL' || c.tagName === 'OL') sub.push(c);
        const own = [...n.childNodes].filter(c => !sub.includes(c)).map(c => c.textContent).join(' ').replace(/\s+/g, ' ').trim();
        out.push({ block: pre + mark + own }); sub.forEach(s => walk(s, pre + '  ')); continue;
      }
      if (/^(P|H[1-6]|BLOCKQUOTE|PRE|DIV)$/.test(t) && !n.querySelector('p,h1,h2,h3,h4,ul,ol,img,blockquote,pre')) { out.push({ block: n.textContent }); continue; }
      walk(n, pre);
    }
  };
  walk(doc.body.firstChild, '');
  const lines = []; let cur = null;
  out.forEach(o => { if ('inline' in o) { cur = (cur ?? '') + o.inline; } else { if (cur != null) { lines.push(cur); cur = null; } lines.push(o.block); } });
  if (cur != null) lines.push(cur);
  return lines.map(l => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// the full text of any note, old or new
export const noteFull = x => isRich(x) ? htmlToPlain(x.body) : plainOf(x);
// what shows under the title in the list
export function notePreview(x) {
  const t = noteFull(x).split('\n').map(l => l.trim()).filter(l => l && l !== '[photo]');
  if (t.length && (x.title || '').replace(/…$/, '').trim() && t[0].startsWith((x.title || '').replace(/…$/, '').trim())) t.shift();
  return t.map(l => l.replace(/^(?:[•☐☑]|\d+\.)\s+/, '')).join(' · ');
}
// image paths kept in a rich note (step 2)
export const notePaths = x => isRich(x) ? [...String(x.body).matchAll(/data-path="([^"]+)"/g)].map(m => m[1]) : [];

// photos live in the private memopad-notes bucket; the note keeps only their path (data-path) and
// gets short-lived signed links each time it's shown
export const PHOTO_BUCKET = 'memopad-notes';
const urlCache = new Map(); // path -> { url, exp }
export function photoUrlSet(path, url) { urlCache.set(path, { url, exp: Date.now() + 6 * 36e5 }); }
export async function photoUrls(supabase, paths) {
  const now = Date.now(), need = [...new Set(paths)].filter(p => !(urlCache.get(p)?.exp > now + 6e4));
  if (need.length) {
    const r = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(need, 6 * 3600).catch(() => ({}));
    (r.data || []).forEach(x => { const u = x.signedUrl || x.signedURL; if (u && x.path) urlCache.set(x.path, { url: u, exp: now + 6 * 36e5 - 6e4 }); });
  }
  return Object.fromEntries(paths.map(p => [p, urlCache.get(p)?.url || '']));
}
// put fresh links into a note's HTML, or take them out again before it's saved
export function photoSrc(html, map) {
  if (!/data-path=/.test(html)) return html;
  const d = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  d.querySelectorAll('img[data-path]').forEach(im => im.setAttribute('src', map ? map[im.getAttribute('data-path')] || '' : ''));
  return d.body.firstChild.innerHTML;
}
