// MemoPad's own beats, made with Suno (Progress Today Pro plan, so they can be used in the app).
// They are plain audio files, so they loop, keep playing when you leave the app, and the Beat slider works on phones.
const BASE = '/beats/';
const MOODS = [
  ['Lofi hip-hop', 'chill boom bap', 'm-lofi', 'lofi-hiphop'],
  ['Calm piano', 'soft and gentle', 'm-calm', 'calm-piano'],
  ['Atmospheric', 'airy, ambient', 'm-synth', 'atmospheric'],
  ['Emotional', 'strings and piano', 'm-chill', 'emotional'],
  ['Soulful', 'warm neo soul', 'm-bright', 'soulful'],
  ['Rainy lofi', 'rain and guitar', 'm-ai', 'rainy-lofi'],
  ['Amapiano', 'log drum, piano groove', 'm-bright', 'amapiano'],
  ['Amapiano soul', 'jazzy keys, mellow', 'm-lofi', 'amapiano-soul'],
  ['Afro chill', 'smooth guitar, laid back', 'm-chill', 'afro-chill'],
  ['Gospel keys', 'warm organ and piano', 'm-calm', 'gospel-keys'],
  ['Deep focus', 'minimal, steady pulse', 'm-synth', 'deep-focus'],
];
// Suno made two takes of each mood (amapiano, afro chill, gospel keys and deep focus added 18 Dec 2026).
export const MP_BEATS = MOODS.flatMap(([name, sub, cls, f]) => [1, 2].map(n => ({ name: `${name} ${n}`, sub, cls, url: `${BASE}${f}${n === 2 ? '-2' : ''}.mp3` })));
export const mpTiles = () => MP_BEATS.map(b => `<button class="${b.cls}" data-beat="${b.url}" data-art="${b.url.split('/').pop().replace(/(-2)?\.mp3$/, '')}"><i class="cv"></i><b>${b.name}</b><small>${b.sub}</small></button>`).join('');

// Ambient sounds with no beat (made with ElevenLabs sound effects, 19 Dec 2026): 30-second seamless loops in /sounds/.
const SOUNDS = [
  ['Rainfall', 'steady gentle rain', 'm-ai', 'rainfall'],
  ['Thunderstorm', 'heavy rain, far thunder', 'm-synth', 'thunder'],
  ['Rain on a train', 'window rain, soft rumble', 'm-ai', 'train'],
  ['Birdsong', 'morning garden', 'm-chill', 'birdsong'],
  ['Forest stream', 'water, wind in trees', 'm-chill', 'stream'],
  ['Ocean waves', 'calm beach', 'm-calm', 'ocean'],
  ['Summer night', 'crickets, warm breeze', 'm-synth', 'night'],
  ['Fireplace', 'crackling logs', 'm-bright', 'fireplace'],
  ['City traffic', 'distant cars', 'm-lofi', 'traffic'],
  ['Office', 'typing, quiet voices', 'm-lofi', 'office'],
  ['Coffee shop', 'chatter, cups', 'm-bright', 'cafe'],
  ['Airy drone', 'atmosphere, no rhythm', 'm-calm', 'drone'],
];
export const MP_SOUNDS = SOUNDS.map(([name, sub, cls, f]) => ({ name, sub, cls, url: `/sounds/${f}.mp3` }));
export const soundTiles = () => `<h6 class="mpsh">Sounds · no beat</h6>` + MP_SOUNDS.map(b => `<button class="${b.cls}" data-beat="${b.url}" data-art="${b.url.split('/').pop().replace(/\.mp3$/, '')}"><i class="cv"></i><b>${b.name}</b><small>${b.sub}</small></button>`).join('');
