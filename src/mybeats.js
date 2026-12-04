// Beats you make in Create are saved to your MemoPad (category "Beats"), so they play in the library,
// under the Reader and as music in Create, on every device.
import { supabase, BUCKET, TABLE, trackToRow } from './cloud.js';

export const BEATS = 'Beats';
async function me() { if (!supabase) return null; const { data: { user } = {} } = await supabase.auth.getUser().catch(() => ({ data: {} })); return user || null; }

export async function listBeats() {
  const u = await me(); if (!u) return [];
  const { data, error } = await supabase.from(TABLE).select('id,title,audio_path,duration_s,created_at').eq('user_id', u.id).eq('category', BEATS).order('created_at', { ascending: false }).limit(40);
  return error ? [] : data || [];
}
const urls = new Map();
export async function beatUrl(path) {
  const c = urls.get(path); if (c && c.until > Date.now()) return c.url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 12 * 3600);
  if (error) throw new Error(error.message); urls.set(path, { url: data.signedUrl, until: Date.now() + 11 * 3600e3 }); return data.signedUrl;
}
export async function saveBeat(mp3, title, dur, peaks) {
  const u = await me(); if (!u) throw new Error('sign in to MemoPad first');
  const id = crypto.randomUUID(), audio_path = `${u.id}/${id}.mp3`;
  const up = await supabase.storage.from(BUCKET).upload(audio_path, mp3, { contentType: 'audio/mpeg', upsert: false });
  if (up.error) throw new Error('upload failed: ' + up.error.message);
  const t = { title, category: BEATS, description: 'A beat made in MemoPad Create', duration: dur, peaks, words: [], chapters: [{ t: 0, title: 'Start' }], is_shared: false, is_public: false };
  const ins = await supabase.from(TABLE).insert({ id, user_id: u.id, audio_path, ...trackToRow(t, true) }).select('id').single();
  if (ins.error) { await supabase.storage.from(BUCKET).remove([audio_path]); throw new Error('could not save: ' + ins.error.message); }
  return { id, audio_path };
}
export const beatTitle = p => (p || 'My beat').replace(/,.*$/, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'My beat';
