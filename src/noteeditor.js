// MemoPad Notes editor, Apple Notes style: full-screen page, saves as you type,
// Aa for Title / Heading / Subheading / Body and bold, italic, underline, strike,
// checklists, bullets and numbered lists. Loaded only when a note opens.
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import Image from '@tiptap/extension-image';
import { noteHtml, htmlToPlain, notePaths, PHOTO_BUCKET, photoUrls, photoUrlSet, photoSrc } from './notetext.js';

const I = {
  back: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/></svg>',
  ul: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="7" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="17" r="1.2" fill="currentColor"/><path d="M10 7h10M10 12h10M10 17h10"/></svg>',
  ol: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 7h10M10 12h10M10 17h10"/><text x="2.5" y="9" font-size="6.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">1</text><text x="2.5" y="14" font-size="6.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">2</text><text x="2.5" y="19" font-size="6.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">3</text></svg>',
  photo: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  link: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  side: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M14 4.5v15"/></svg>',
  full: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  done: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
};

let cur = null; // the open editor: { ed, el, note, ... }
export const noteOpen = () => !!cur;

// open a note (or a new one when note is null). ctx: { supabase, user, toast, onSaved(row, isNew), onDeleted(id), cols }
// a photo in a note: an ordinary image that also remembers where it's stored
const Photo = Image.extend({
  addAttributes() { return { ...this.parent?.(), path: { default: null, parseHTML: el => el.getAttribute('data-path'), renderHTML: a => a.path ? { 'data-path': a.path } : {} } }; },
}).configure({ inline: false, allowBase64: false, HTMLAttributes: { class: 'nedimg', loading: 'lazy' } });

export async function openNote(note, ctx) {
  if (cur) await closeNote();
  if (cur) return;
  let html = note ? noteHtml(note) : '<h1></h1>';
  const paths = note ? notePaths(note) : [];
  if (paths.length) html = photoSrc(html, await photoUrls(ctx.supabase, paths));
  const el = document.createElement('div');
  el.className = 'ned'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Note');
  el.innerHTML = `<header class="nedtop"><button type="button" class="nedback" aria-label="Back to notes">${I.back}<span>Notes</span></button><span class="nedstat"></span>${ctx.dock ? `<button type="button" class="nedic nedside" aria-label="Open beside your list" title="Open beside your list">${I.side}</button>` : ''}
      <button type="button" class="nedic nedpin${note?.pinned ? ' on' : ''}" aria-label="Pin">${I.pin}</button><button type="button" class="nedic nedmore" aria-label="More">${I.more}</button></header>
    <div class="nedmenu" hidden></div>
    <div class="nedscroll"><div class="nedwhen"></div><div class="nedbody"></div>${ctx.meta ? '<div class="nedtags"></div>' : ''}<div class="nedrel"></div></div>
    <div class="nedpick" hidden><div class="nedpickbox"><input type="search" placeholder="Link to which note?" autocomplete="off" aria-label="Find a note to link"><div class="nedpicklist"></div></div></div>
    <div class="nedfmt" hidden>
      <div class="nfrow nfst"><button type="button" data-f="h1">Title</button><button type="button" data-f="h2">Heading</button><button type="button" data-f="h3">Subheading</button><button type="button" data-f="p">Body</button></div>
      <div class="nfrow nfmk"><button type="button" data-f="bold"><b>B</b></button><button type="button" data-f="italic"><i>I</i></button><button type="button" data-f="underline"><u>U</u></button><button type="button" data-f="strike"><s>S</s></button><button type="button" data-f="quote" aria-label="Quote">❝</button></div>
    </div>
    <div class="nedtools"><button type="button" data-t="aa" aria-label="Text style"><b>Aa</b></button><button type="button" data-t="task" aria-label="Checklist">${I.check}</button><button type="button" data-t="ul" aria-label="Bullets">${I.ul}</button><button type="button" data-t="ol" aria-label="Numbered list">${I.ol}</button><button type="button" data-t="link" aria-label="Link another note">${I.link}</button><button type="button" data-t="photo" aria-label="Add a photo">${I.photo}</button><input type="file" class="nedfile" accept="image/*" multiple hidden><span class="nedsp"></span><button type="button" data-t="kb" class="nedkb" aria-label="Hide keyboard">${I.done}</button></div>`;
  const docked = !!(ctx.dock && ctx.docked);
  (docked ? ctx.dock.el() : document.body).appendChild(el);
  if (docked) el.classList.add('docked'); else document.documentElement.classList.add('nedon');
  const $ = s => el.querySelector(s);
  const when = d => d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const whenTxt = note ? when(note.updated_at || note.created_at) : when(new Date());

  let c = null;
  const ed = new Editor({
    element: $('.nedbody'),
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, autolink: true, isAllowedUri: (url, h) => /^#note-[\w-]+$/.test(url) || h.defaultValidate(url) } }),
      TaskList, TaskItem.configure({ nested: true }), Photo,
      Placeholder.configure({ placeholder: ({ node, pos }) => node.type.name === 'heading' && pos === 0 ? 'Title' : pos === 0 ? 'Title' : 'Start writing…', includeChildren: false }),
    ],
    content: html,
    editorProps: {
      attributes: { class: 'nedpm', spellcheck: 'true', autocapitalize: 'sentences' },
      // paste or drop a picture straight into the note
      handlePaste: (v, e) => { const fs = imgFiles(e.clipboardData?.files); if (!fs.length) return false; addPhotos(c, fs); return true; },
      handleDrop: (v, e) => { const fs = imgFiles(e.dataTransfer?.files); if (!fs.length) return false; e.preventDefault(); addPhotos(c, fs); return true; },
    },
  });
  c = cur = { docked, ed, el, note: note ? { ...note } : { pinned: false, folder: ctx.folder || null, tags: [] }, ctx, dirty: false, timer: 0, saving: null, delArm: 0, ups: new Set() };
  const escT = t => String(t ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  // date, and which folder it's in
  c.head = () => { $('.nedwhen').innerHTML = escT(whenTxt) + (ctx.meta && c.note.folder ? ` · <span class="nedfold">${escT(c.note.folder)}</span>` : ''); };
  // tags sit at the end of the note, like Notes: tap × to drop one, ＋ to add your own
  c.tagsPaint = () => { const T = $('.nedtags'); if (!T) return; T.innerHTML = (c.note.tags || []).map(t => `<span class="nedtag">#${escT(t)}<button type="button" data-tx="${escT(t)}" aria-label="Remove tag">×</button></span>`).join('') + '<button type="button" class="nedtagadd" data-tadd="1">＋ Tag</button>'; };
  // the ⋯ menu: copy, move to a folder, delete
  c.menu = (page = 'main') => { const M = $('.nedmenu');
    M.innerHTML = page === 'folders'
      ? `<div class="nedmh">Move to folder</div>` + ['', ...ctx.folders()].map(f => `<button type="button" data-mf="${escT(f)}"${(c.note.folder || '') === f ? ' class="on"' : ''}>${f ? escT(f) : 'No folder'}</button>`).join('') + '<button type="button" data-mf="+">＋ New folder…</button>'
      : `<button type="button" data-m="copy">Copy text</button>${ctx.meta ? '<button type="button" data-m="folder">Move to folder…</button>' : ''}<button type="button" data-m="del" class="neddel">Delete note</button>`; };
  // Notion-style connections at the end of the note: notes that link here, notes this one links to, and related notes that share tags
  c.relPaint = () => { const R = $('.nedrel'); if (!R || !ctx.notes) return;
    const all = ctx.notes().filter(n => n.id && n.id !== c.note.id), html = ed.getHTML();
    const outIds = [...new Set([...html.matchAll(/href="#note-([\w-]+)"/g)].map(m => m[1]))];
    const from = c.note.id ? all.filter(n => String(n.body || '').includes(`#note-${c.note.id}"`)) : [];
    const to = outIds.map(id => all.find(n => n.id === id)).filter(Boolean);
    const mine = new Set(ctx.tagsOf({ ...c.note, body: html }));
    // notes that mention this note's title in their text without linking it (picked up automatically)
    const tl = String(c.note.title || '').replace(/…$/, '').trim().toLowerCase(), linked = new Set([...from, ...to].map(n => n.id));
    const ment = ctx.textOf && tl.length >= 4 ? all.filter(n => !linked.has(n.id) && ctx.textOf(n).toLowerCase().includes(tl)).slice(0, 8) : [];
    const seen = new Set([...linked, ...ment.map(n => n.id)]);
    const rel = mine.size ? all.filter(n => !seen.has(n.id)).map(n => { const sh = ctx.tagsOf(n).filter(t => mine.has(t)); return { n, sh }; }).filter(x => x.sh.length).sort((a, b) => b.sh.length - a.sh.length || (a.n.updated_at < b.n.updated_at ? 1 : -1)).slice(0, 8) : [];
    const row = (n, sub) => `<button type="button" class="nedrow" data-go="${escT(n.id)}"><b>${escT(n.title || 'Untitled')}</b>${sub ? `<small>${sub}</small>` : ''}</button>`;
    const sec = (h, rows) => rows.length ? `<div class="nedrelh">${h}</div><div class="nedrell">${rows.join('')}</div>` : '';
    R.innerHTML = sec('Linked from', from.map(n => row(n))) + sec('Links to', to.map(n => row(n))) + sec('Mentioned in', ment.map(n => row(n))) + sec('Related notes', rel.map(x => row(x.n, x.sh.map(t => '#' + escT(t)).join(' ')))); };
  // link picker: 🔗 or typing [[ shows your notes; picking one links it (or links the words you selected)
  c.pick = (fromBrackets) => { if (!ctx.notes) return; const P = $('.nedpick'), inp = P.querySelector('input'); c.pickBr = fromBrackets; c.pickSel = ed.state.selection;
    const list = () => { const q = inp.value.trim().toLowerCase(), N = ctx.notes().filter(n => n.id && n.id !== c.note.id && (!q || (n.title || '').toLowerCase().includes(q))).slice(0, 30);
      P.querySelector('.nedpicklist').innerHTML = N.map(n => `<button type="button" data-pk="${escT(n.id)}">${escT(n.title || 'Untitled')}</button>`).join('') || '<div class="nedpickno">No notes match that.</div>'; };
    inp.value = ''; inp.oninput = list; list(); P.hidden = false; setTimeout(() => inp.focus(), 30); };
  c.pickDone = id => { const P = $('.nedpick'); P.hidden = true; const n = id && ctx.notes().find(x => x.id === id);
    ed.view.focus(); if (c.pickSel) ed.commands.setTextSelection({ from: c.pickSel.from, to: c.pickSel.to });
    if (c.pickBr) { const f = ed.state.selection.from; if (ed.state.doc.textBetween(Math.max(0, f - 2), f) === '[[') ed.commands.deleteRange({ from: f - 2, to: f }); }
    if (!n) return; const href = '#note-' + n.id, { from, to, empty } = ed.state.selection;
    if (!empty && from !== to) ed.chain().setLink({ href }).setTextSelection(to).unsetMark('link').run();
    else ed.chain().insertContent([{ type: 'text', text: n.title || 'Untitled', marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ' ' }]).unsetMark('link').run(); };
  c.head(); c.tagsPaint(); c.menu(); c.relPaint(); sideBtn(c);

  const stat = t => { $('.nedstat').textContent = t; };
  ed.on('update', ({ transaction: tr }) => { if (tr?.docChanged && ed.state.selection.empty) { const f = ed.state.selection.from; if (ed.state.doc.textBetween(Math.max(0, f - 2), f) === '[[' && $('.nedpick').hidden) c.pick(true); }
    c.dirty = true; stat(''); clearTimeout(c.timer); c.timer = setTimeout(() => save(c), 900); });
  const paint = () => {
    const a = (n, o) => ed.isActive(n, o);
    el.querySelectorAll('[data-f]').forEach(b => { const f = b.dataset.f;
      b.classList.toggle('on', f === 'h1' ? a('heading', { level: 1 }) : f === 'h2' ? a('heading', { level: 2 }) : f === 'h3' ? a('heading', { level: 3 }) : f === 'p' ? a('paragraph') && !a('bulletList') && !a('orderedList') && !a('taskList') : f === 'quote' ? a('blockquote') : a(f)); });
    el.querySelectorAll('[data-t]').forEach(b => { const t = b.dataset.t; if (t === 'task' || t === 'ul' || t === 'ol') b.classList.toggle('on', a(t === 'task' ? 'taskList' : t === 'ul' ? 'bulletList' : 'orderedList')); });
  };
  ed.on('selectionUpdate', paint); ed.on('transaction', paint);
  ed.on('focus', () => el.classList.add('typing')); ed.on('blur', () => setTimeout(() => { if (!ed.isFocused) el.classList.remove('typing'); }, 150));

  // tool buttons must not take focus away from the text (keeps the keyboard up on phones)
  el.addEventListener('pointerdown', e => { if (e.target.closest('.nedtools button, .nedfmt button')) e.preventDefault(); });
  el.addEventListener('click', e => {
    const t = e.target.closest('[data-t]')?.dataset.t, f = e.target.closest('[data-f]')?.dataset.f, ch = () => { if (!ed.isFocused) ed.view.focus(); return ed.chain(); };
    if (t === 'aa') { $('.nedfmt').hidden = !$('.nedfmt').hidden; e.target.closest('button').classList.toggle('open', !$('.nedfmt').hidden); return; }
    if (t === 'task') return void ch().toggleTaskList().run();
    if (t === 'ul') return void ch().toggleBulletList().run();
    if (t === 'ol') return void ch().toggleOrderedList().run();
    if (t === 'link') return void c.pick(false);
    if (t === 'photo') { $('.nedfile').value = ''; $('.nedfile').click(); return; }
    if (t === 'kb') { ed.commands.blur(); document.activeElement?.blur?.(); $('.nedfmt').hidden = true; return; }
    if (f === 'h1' || f === 'h2' || f === 'h3') return void ch().setHeading({ level: +f[1] }).run();
    if (f === 'p') return void ch().setParagraph().run();
    if (f === 'bold') return void ch().toggleBold().run();
    if (f === 'italic') return void ch().toggleItalic().run();
    if (f === 'underline') return void ch().toggleUnderline().run();
    if (f === 'strike') return void ch().toggleStrike().run();
    if (f === 'quote') return void ch().toggleBlockquote().run();
    const pk = e.target.closest('[data-pk]'); if (pk) return void c.pickDone(pk.dataset.pk);
    if (e.target.classList.contains('nedpick')) return void c.pickDone(null);
    const go = e.target.closest('[data-go]')?.dataset.go || e.target.closest('.nedpm a[href^="#note-"]')?.getAttribute('href').slice(6);
    if (go && ctx.openOther) { e.preventDefault(); return void ctx.openOther(go); }
    if (e.target.closest('.nedpm a[href]')) { e.preventDefault(); const h = e.target.closest('a').href; if (/^https?:/.test(h)) window.open(h, '_blank', 'noopener'); return; }
    if (e.target.closest('.nedback')) return void closeNote();
    if (e.target.closest('.nedside')) return void dockNote(!c.docked);
    if (e.target.closest('.nedmore')) { c.menu(); $('.nedmenu').hidden = !$('.nedmenu').hidden; c.delArm = 0; return; }
    if (e.target.closest('[data-tx]')) { const t = e.target.closest('[data-tx]').dataset.tx; return void meta(c, { tags: (c.note.tags || []).filter(x => x !== t) }); }
    if (e.target.closest('[data-tadd]')) { const t = ctx.tagClean(prompt('Add a tag') || ''); if (t && !(c.note.tags || []).includes(t)) meta(c, { tags: [...(c.note.tags || []), t] }); return; }
    if (e.target.closest('[data-m="folder"]')) return void c.menu('folders');
    const mf = e.target.closest('[data-mf]')?.dataset.mf;
    if (mf != null) { let f = mf; if (f === '+') { f = (prompt('New folder name') || '').trim().slice(0, 40); if (!f) return; ctx.addFolder(f); }
      $('.nedmenu').hidden = true; meta(c, { folder: f || null }).then(ok => { if (ok) ctx.toast(f ? `Moved to ${f} ✓` : 'Taken out of its folder', false, 1500); }); return; }
    if (e.target.closest('.nedpin')) return void pin(c);
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (m === 'copy') { navigator.clipboard.writeText(htmlToPlain(ed.getHTML())).then(() => ctx.toast('Note copied ✓', false, 1500), () => ctx.toast('Could not copy that note.', true)); $('.nedmenu').hidden = true; return; }
    if (m === 'del') { if (!c.delArm) { c.delArm = 1; e.target.textContent = 'Tap again to delete'; return; } return void del(c); }
    if (!e.target.closest('.nedmenu')) $('.nedmenu').hidden = true;
    // tapping the empty space under the text puts the cursor at the end, like Notes
    if (e.target.classList.contains('nedscroll') || e.target.classList.contains('nedwhen')) { ed.view.focus(); ed.commands.setTextSelection(ed.state.doc.content.size); }
  });
  $('.nedfile').addEventListener('change', e => { const fs = imgFiles(e.target.files); if (fs.length) addPhotos(c, fs); });
  // tap a photo to see it full screen
  let wasSel = null;
  el.addEventListener('pointerdown', e => { const im = e.target.closest?.('img.nedimg'); wasSel = im && im.classList.contains('ProseMirror-selectednode') ? im : null; }, true);
  el.addEventListener('click', e => { const im = e.target.closest?.('img.nedimg'); if (im && im === wasSel && im.src) viewPhoto(im.src); wasSel = null; });
  // beside the list, Escape only closes the note while you're in it
  c.key = e => { if (e.key === 'Escape' && cur === c && (!c.docked || el.contains(document.activeElement))) { e.preventDefault(); if (!$('.nedpick').hidden) c.pickDone(null); else closeNote(); } };
  document.addEventListener('keydown', c.key);

  // keep the toolbar sitting just above the phone keyboard
  const vv = window.visualViewport;
  c.vv = () => { const kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0; el.style.setProperty('--kb', kb + 'px'); };
  vv?.addEventListener('resize', c.vv); vv?.addEventListener('scroll', c.vv); c.vv();

  if (!note) requestAnimationFrame(() => { if (cur === c) ed.view.focus(); });
  return c;
}

// the side button: full screen ⇄ beside your list (the side panel on a computer, the bottom half on a phone)
function sideBtn(c) {
  const b = c.el.querySelector('.nedside'); if (!b) return;
  b.innerHTML = c.docked ? I.full : I.side;
  const t = c.docked ? 'Full screen' : 'Open beside your list'; b.setAttribute('aria-label', t); b.title = t;
  c.el.querySelector('.nedback span').textContent = c.docked ? 'Close' : 'Notes';
}
export function dockNote(on) {
  const c = cur; if (!c || !c.ctx.dock || c.docked === !!on) return;
  const sel = c.ed.state.selection, had = c.ed.isFocused;
  c.docked = !!on;
  (on ? c.ctx.dock.el() : document.body).appendChild(c.el);
  c.el.classList.toggle('docked', !!on);
  document.documentElement.classList.toggle('nedon', !on);
  c.el.querySelector('.nedmenu').hidden = true;
  sideBtn(c); c.ctx.dock.on?.(!!on);
  if (had) requestAnimationFrame(() => { try { c.ed.view.focus(); c.ed.commands.setTextSelection(sel); } catch {} });
}
export const noteDocked = () => !!cur?.docked;

const TITLE_MAX = 120;
function docTitle(ed) {
  let t = '';
  ed.state.doc.forEach(n => { if (!t && n.textContent.trim()) t = n.textContent.trim(); });
  return t.length > TITLE_MAX ? t.slice(0, TITLE_MAX).replace(/\s+\S*$/, '') + '…' : t;
}

async function save(c) {
  clearTimeout(c.timer);
  if (!c.dirty) return c.saving;
  if (c.ups.size) { c.timer = setTimeout(() => save(c), 700); return; } // a photo is still uploading
  if (c.saving) { await c.saving.catch(() => {}); if (!c.dirty) return; }
  const { ed, ctx } = c, title = docTitle(ed);
  if (!title) return; // nothing written yet (an empty note isn't saved)
  c.dirty = false;
  const body = photoSrc(ed.getHTML(), null), now = new Date().toISOString(), st = c.el.querySelector('.nedstat');
  c.saving = (async () => {
    const q = c.note?.id
      ? ctx.supabase.from('memopad_notes').update({ title, body, updated_at: now }).eq('id', c.note.id).eq('user_id', ctx.user.id)
      : ctx.supabase.from('memopad_notes').insert({ user_id: ctx.user.id, title, body, pinned: !!c.note?.pinned, ...(ctx.meta ? { folder: c.note?.folder || null, tags: c.note?.tags || [] } : {}) });
    const r = await q.select(ctx.cols).single();
    if (r.error) throw r.error;
    const isNew = !c.note?.id; c.note = r.data; ctx.onSaved(r.data, isNew);
    if (st && cur === c) { st.textContent = 'Saved'; c.relPaint(); }
  })().catch(err => { c.dirty = true; if (st) st.textContent = 'Not saved'; ctx.toast('Could not save that note: ' + (err.message || err), true); throw err; }).finally(() => { c.saving = null; });
  return c.saving;
}

// folder or tags changed: saved straight away for a saved note (without moving it up the list), or kept for the first save
async function meta(c, patch) {
  const old = { folder: c.note.folder, tags: c.note.tags };
  Object.assign(c.note, patch); c.head(); c.tagsPaint(); c.relPaint();
  if (!c.note.id) return true;
  const r = await c.ctx.supabase.from('memopad_notes').update(patch).eq('id', c.note.id).eq('user_id', c.ctx.user.id).select(c.ctx.cols).single();
  if (r.error) { Object.assign(c.note, old); c.head(); c.tagsPaint(); c.ctx.toast('Could not change that: ' + r.error.message, true); return false; }
  c.note = r.data; c.ctx.onSaved(r.data, false); return true;
}

async function pin(c) {
  const b = c.el.querySelector('.nedpin'), on = !b.classList.contains('on');
  b.classList.toggle('on', on);
  if (!c.note?.id) { c.note = { ...(c.note || {}), pinned: on }; return; }
  const r = await c.ctx.supabase.from('memopad_notes').update({ pinned: on }).eq('id', c.note.id).eq('user_id', c.ctx.user.id).select(c.ctx.cols).single();
  if (r.error) { b.classList.toggle('on', !on); return c.ctx.toast('Could not pin that note: ' + r.error.message, true); }
  c.note = r.data; c.ctx.onSaved(r.data, false); c.ctx.toast(on ? 'Pinned to the top ✓' : 'Unpinned', false, 1400);
}

async function del(c) {
  clearTimeout(c.timer); c.dirty = false;
  if (c.note?.id) {
    await c.saving?.catch(() => {});
    const r = await c.ctx.supabase.from('memopad_notes').delete().eq('id', c.note.id).eq('user_id', c.ctx.user.id);
    if (r.error) return c.ctx.toast('Could not delete that note: ' + r.error.message, true);
    c.ctx.onDeleted(c.note.id);
    const ps = notePaths(c.note); if (ps.length) c.ctx.supabase.storage.from(PHOTO_BUCKET).remove(ps).catch(() => {});
  }
  c.ctx.toast('Note deleted', false, 1500);
  teardown(c);
}

export async function closeNote() {
  const c = cur; if (!c) return;
  if (c.ups.size) { c.el.querySelector('.nedstat').textContent = 'Adding photo…'; await Promise.allSettled([...c.ups]); if (cur !== c) return; }
  try { await save(c); } catch { return; } // stay open if it didn't save, so nothing is lost
  teardown(c);
}

function teardown(c) {
  if (cur !== c) return;
  cur = null;
  document.removeEventListener('keydown', c.key);
  window.visualViewport?.removeEventListener('resize', c.vv); window.visualViewport?.removeEventListener('scroll', c.vv);
  c.ed.destroy(); c.el.remove();
  document.documentElement.classList.remove('nedon');
  c.ctx.onClosed?.(c.note);
}

// ---------- photos ----------
const imgFiles = list => [...(list || [])].filter(f => /^image\//.test(f.type) || /\.(heic|heif)$/i.test(f.name || ''));
// make big phone photos small enough to load fast (longest side 1600px, JPEG); GIFs stay as they are
async function shrink(f) {
  if (f.type === 'image/gif') return f;
  try {
    const bm = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, 1600 / Math.max(bm.width, bm.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bm.width * k); cv.height = Math.round(bm.height * k);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bm, 0, 0, cv.width, cv.height); bm.close?.();
    const b = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.84));
    return b && (b.size < f.size || !/^image\/(jpeg|png|webp)$/.test(f.type)) ? b : f;
  } catch { return f; }
}
function dropPhoto(ed, path) {
  let at = -1, size = 0; ed.state.doc.descendants((n, pos) => { if (at < 0 && n.type.name === 'image' && n.attrs.path === path) { at = pos; size = n.nodeSize; } });
  if (at >= 0) ed.view.dispatch(ed.state.tr.delete(at, at + size));
}
function addPhotos(c, files) {
  if (!c || cur !== c) return;
  const { ed, ctx } = c, st = c.el.querySelector('.nedstat');
  files.slice(0, 12).forEach(f => {
    const job = (async () => {
      const blob = await shrink(f), ext = blob.type === 'image/jpeg' ? 'jpg' : (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      const path = `${ctx.user.id}/notes/${crypto.randomUUID()}.${ext}`, local = URL.createObjectURL(blob);
      if (cur !== c) return;
      if (!ed.isFocused) ed.view.focus();
      if (ed.state.selection.node) ed.commands.setTextSelection(ed.state.selection.to); // don't replace a selected photo
      ed.chain().insertContent([{ type: 'image', attrs: { src: local, path } }, { type: 'paragraph' }]).run();
      if (st) st.textContent = 'Adding photo…';
      const r = await ctx.supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false });
      if (r.error) {
        if (cur === c) dropPhoto(ed, path);
        const setup = /bucket|not found|mime|row-level|policy|unauthor/i.test(r.error.message || '');
        ctx.toast(setup ? 'Photos need the one-time Supabase setup first (notes-photos-folders.sql).' : 'Could not add that photo: ' + r.error.message, true, 6000);
        return;
      }
      photoUrlSet(path, local);
      if (cur === c) { c.dirty = true; clearTimeout(c.timer); c.timer = setTimeout(() => save(c), 300); }
    })().catch(err => ctx.toast('Could not add that photo: ' + (err.message || err), true)).finally(() => c.ups.delete(job));
    c.ups.add(job);
  });
}
function viewPhoto(src) {
  const v = document.createElement('div'); v.className = 'nedview'; v.innerHTML = `<img alt="">`; v.firstChild.src = src;
  v.addEventListener('click', () => v.remove()); document.body.appendChild(v);
}
