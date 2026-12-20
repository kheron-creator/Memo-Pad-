// MemoPad Notes editor, Apple Notes style: full-screen page, saves as you type,
// Aa for Title / Heading / Subheading / Body and bold, italic, underline, strike,
// checklists, bullets and numbered lists. Loaded only when a note opens.
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { noteHtml, htmlToPlain } from './notetext.js';

const I = {
  back: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/></svg>',
  ul: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="7" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="17" r="1.2" fill="currentColor"/><path d="M10 7h10M10 12h10M10 17h10"/></svg>',
  ol: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 7h10M10 12h10M10 17h10"/><text x="2.5" y="9" font-size="6.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">1</text><text x="2.5" y="14" font-size="6.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">2</text><text x="2.5" y="19" font-size="6.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">3</text></svg>',
  done: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
};

let cur = null; // the open editor: { ed, el, note, ... }
export const noteOpen = () => !!cur;

// open a note (or a new one when note is null). ctx: { supabase, user, toast, onSaved(row, isNew), onDeleted(id), cols }
export function openNote(note, ctx) {
  if (cur) closeNote();
  const el = document.createElement('div');
  el.className = 'ned'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Note');
  el.innerHTML = `<header class="nedtop"><button type="button" class="nedback" aria-label="Back to notes">${I.back}<span>Notes</span></button><span class="nedstat"></span>
      <button type="button" class="nedic nedpin${note?.pinned ? ' on' : ''}" aria-label="Pin">${I.pin}</button><button type="button" class="nedic nedmore" aria-label="More">${I.more}</button></header>
    <div class="nedmenu" hidden><button type="button" data-m="copy">Copy text</button><button type="button" data-m="del" class="neddel">Delete note</button></div>
    <div class="nedscroll"><div class="nedwhen"></div><div class="nedbody"></div></div>
    <div class="nedfmt" hidden>
      <div class="nfrow nfst"><button type="button" data-f="h1">Title</button><button type="button" data-f="h2">Heading</button><button type="button" data-f="h3">Subheading</button><button type="button" data-f="p">Body</button></div>
      <div class="nfrow nfmk"><button type="button" data-f="bold"><b>B</b></button><button type="button" data-f="italic"><i>I</i></button><button type="button" data-f="underline"><u>U</u></button><button type="button" data-f="strike"><s>S</s></button><button type="button" data-f="quote" aria-label="Quote">❝</button></div>
    </div>
    <div class="nedtools"><button type="button" data-t="aa" aria-label="Text style"><b>Aa</b></button><button type="button" data-t="task" aria-label="Checklist">${I.check}</button><button type="button" data-t="ul" aria-label="Bullets">${I.ul}</button><button type="button" data-t="ol" aria-label="Numbered list">${I.ol}</button><span class="nedsp"></span><button type="button" data-t="kb" class="nedkb" aria-label="Hide keyboard">${I.done}</button></div>`;
  document.body.appendChild(el);
  document.documentElement.classList.add('nedon');
  const $ = s => el.querySelector(s);
  const when = d => d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  $('.nedwhen').textContent = note ? when(note.updated_at || note.created_at) : when(new Date());

  const ed = new Editor({
    element: $('.nedbody'),
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, autolink: true } }),
      TaskList, TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: ({ node, pos }) => node.type.name === 'heading' && pos === 0 ? 'Title' : pos === 0 ? 'Title' : 'Start writing…', includeChildren: false }),
    ],
    content: note ? noteHtml(note) : '<h1></h1>',
    editorProps: { attributes: { class: 'nedpm', spellcheck: 'true', autocapitalize: 'sentences' } },
  });
  const c = cur = { ed, el, note: note ? { ...note } : null, ctx, dirty: false, timer: 0, saving: null, delArm: 0 };

  const stat = t => { $('.nedstat').textContent = t; };
  ed.on('update', () => { c.dirty = true; stat(''); clearTimeout(c.timer); c.timer = setTimeout(() => save(c), 900); });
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
    if (t === 'kb') { ed.commands.blur(); document.activeElement?.blur?.(); $('.nedfmt').hidden = true; return; }
    if (f === 'h1' || f === 'h2' || f === 'h3') return void ch().setHeading({ level: +f[1] }).run();
    if (f === 'p') return void ch().setParagraph().run();
    if (f === 'bold') return void ch().toggleBold().run();
    if (f === 'italic') return void ch().toggleItalic().run();
    if (f === 'underline') return void ch().toggleUnderline().run();
    if (f === 'strike') return void ch().toggleStrike().run();
    if (f === 'quote') return void ch().toggleBlockquote().run();
    if (e.target.closest('.nedback')) return void closeNote();
    if (e.target.closest('.nedmore')) { $('.nedmenu').hidden = !$('.nedmenu').hidden; c.delArm = 0; $('.neddel').textContent = 'Delete note'; return; }
    if (e.target.closest('.nedpin')) return void pin(c);
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (m === 'copy') { navigator.clipboard.writeText(htmlToPlain(ed.getHTML())).then(() => ctx.toast('Note copied ✓', false, 1500), () => ctx.toast('Could not copy that note.', true)); $('.nedmenu').hidden = true; return; }
    if (m === 'del') { if (!c.delArm) { c.delArm = 1; e.target.textContent = 'Tap again to delete'; return; } return void del(c); }
    if (!e.target.closest('.nedmenu')) $('.nedmenu').hidden = true;
    // tapping the empty space under the text puts the cursor at the end, like Notes
    if (e.target.classList.contains('nedscroll') || e.target.classList.contains('nedwhen')) { ed.view.focus(); ed.commands.setTextSelection(ed.state.doc.content.size); }
  });
  c.key = e => { if (e.key === 'Escape' && cur === c) { e.preventDefault(); closeNote(); } };
  document.addEventListener('keydown', c.key);

  // keep the toolbar sitting just above the phone keyboard
  const vv = window.visualViewport;
  c.vv = () => { const kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0; el.style.setProperty('--kb', kb + 'px'); };
  vv?.addEventListener('resize', c.vv); vv?.addEventListener('scroll', c.vv); c.vv();

  if (!note) requestAnimationFrame(() => { if (cur === c) ed.view.focus(); });
  return c;
}

const TITLE_MAX = 120;
function docTitle(ed) {
  let t = '';
  ed.state.doc.forEach(n => { if (!t && n.textContent.trim()) t = n.textContent.trim(); });
  return t.length > TITLE_MAX ? t.slice(0, TITLE_MAX).replace(/\s+\S*$/, '') + '…' : t;
}

async function save(c) {
  clearTimeout(c.timer);
  if (!c.dirty) return c.saving;
  if (c.saving) { await c.saving.catch(() => {}); if (!c.dirty) return; }
  const { ed, ctx } = c, title = docTitle(ed);
  if (!title) return; // nothing written yet (an empty note isn't saved)
  c.dirty = false;
  const body = ed.getHTML(), now = new Date().toISOString(), st = c.el.querySelector('.nedstat');
  c.saving = (async () => {
    const q = c.note?.id
      ? ctx.supabase.from('memopad_notes').update({ title, body, updated_at: now }).eq('id', c.note.id).eq('user_id', ctx.user.id)
      : ctx.supabase.from('memopad_notes').insert({ user_id: ctx.user.id, title, body, pinned: !!c.note?.pinned });
    const r = await q.select(ctx.cols).single();
    if (r.error) throw r.error;
    const isNew = !c.note?.id; c.note = r.data; ctx.onSaved(r.data, isNew);
    if (st && cur === c) st.textContent = 'Saved';
  })().catch(err => { c.dirty = true; if (st) st.textContent = 'Not saved'; ctx.toast('Could not save that note: ' + (err.message || err), true); throw err; }).finally(() => { c.saving = null; });
  return c.saving;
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
  }
  c.ctx.toast('Note deleted', false, 1500);
  teardown(c);
}

export async function closeNote() {
  const c = cur; if (!c) return;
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
  c.ctx.onClosed?.();
}
