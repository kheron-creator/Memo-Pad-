// MemoPad's own beats, made with Suno (Progress Today Pro plan, so they can be used in the app).
// They are plain audio files, so they loop, keep playing when you leave the app, and the Beat slider works on phones.
const BASE = '/beats/';
// [name, sub, art class, file, genre]
const MOODS = [
  ['Afro sunrise', 'upbeat, guitar and piano', 'm-bright', 'afro-sunrise', 'Afro'],
  ['Afro bounce', 'upbeat, highlife piano', 'm-bright', 'afro-bounce', 'Afro'],
  ['Afro chill', 'smooth guitar, laid back', 'm-chill', 'afro-chill', 'Afro'],
  ['Amapiano', 'log drum, piano groove', 'm-bright', 'amapiano', 'Afro'],
  ['Amapiano soul', 'jazzy keys, mellow', 'm-lofi', 'amapiano-soul', 'Afro'],
  ['Afro pop', 'bright piano hook, pop', 'm-bright', 'afro-pop', 'Pop & dancehall'],
  ['Dancehall keys', 'riddim drums, warm piano', 'm-bright', 'dancehall-keys', 'Pop & dancehall'],
  ['Piano hip-hop', 'boom bap, soulful piano', 'm-lofi', 'piano-hiphop', 'Hip-hop & lofi'],
  ['Lofi hip-hop', 'chill boom bap', 'm-lofi', 'lofi-hiphop', 'Hip-hop & lofi'],
  ['Afro lofi', 'dusty piano, afro drums', 'm-chill', 'afro-lofi', 'Hip-hop & lofi'],
  ['Rainy lofi', 'rain and guitar', 'm-ai', 'rainy-lofi', 'Hip-hop & lofi'],
  ['Soulful', 'warm neo soul', 'm-bright', 'soulful', 'Keys & soul'],
  ['Gospel keys', 'warm organ and piano', 'm-calm', 'gospel-keys', 'Keys & soul'],
  ['Calm piano', 'soft and gentle', 'm-calm', 'calm-piano', 'Keys & soul'],
  ['Emotional', 'strings and piano', 'm-chill', 'emotional', 'Keys & soul'],
  ['Deep focus', 'minimal, steady pulse', 'm-synth', 'deep-focus', 'Focus & ambient'],
  ['Atmospheric', 'airy, ambient', 'm-synth', 'atmospheric', 'Focus & ambient'],
];
export const GENRES = ['Afro', 'Pop & dancehall', 'Hip-hop & lofi', 'Keys & soul', 'Focus & ambient'];
// Suno made two takes of each mood (amapiano, afro chill, gospel keys and deep focus added 18 Dec 2026;
// afro sunrise, afro bounce, afro pop, dancehall keys, piano hip-hop and afro lofi added 19 Dec 2026).
export const MP_BEATS = MOODS.flatMap(([name, sub, cls, f, genre]) => [1, 2].map(n => ({ name: `${name} ${n}`, sub, cls, genre, art: f, url: `${BASE}${f}${n === 2 ? '-2' : ''}.mp3` })));
// Ready-made playlists PT put together (by file name; "-2" is the second take)
const P = (...f) => f.map(x => `${BASE}${x}.mp3`);
export const MP_MIXES = [
  { id: 'mix:upbeat-afro', name: 'Upbeat Afro', sub: 'feel-good, keeps you moving', urls: P('afro-sunrise', 'afro-bounce', 'afro-pop', 'afro-sunrise-2', 'dancehall-keys', 'afro-bounce-2', 'amapiano', 'afro-pop-2', 'dancehall-keys-2', 'amapiano-2') },
  { id: 'mix:afro-chill', name: 'Afro chill', sub: 'laid back, smooth', urls: P('afro-chill', 'amapiano-soul', 'afro-lofi', 'afro-chill-2', 'amapiano-soul-2', 'afro-lofi-2') },
  { id: 'mix:piano-hiphop', name: 'Piano and hip-hop', sub: 'head-nod, confident', urls: P('piano-hiphop', 'lofi-hiphop', 'afro-lofi', 'piano-hiphop-2', 'soulful', 'lofi-hiphop-2', 'gospel-keys') },
  { id: 'mix:feel-good', name: 'Feel-good mix', sub: 'a bit of everything upbeat', urls: P('afro-sunrise', 'piano-hiphop', 'dancehall-keys', 'soulful', 'afro-pop', 'amapiano', 'lofi-hiphop', 'afro-bounce-2', 'gospel-keys-2') },
  { id: 'mix:deep-work', name: 'Deep work', sub: 'steady, no surprises', urls: P('deep-focus', 'lofi-hiphop', 'atmospheric', 'rainy-lofi', 'deep-focus-2', 'afro-lofi-2', 'calm-piano') },
  { id: 'mix:wind-down', name: 'Wind down', sub: 'soft, for the evening', urls: P('calm-piano', 'emotional', 'gospel-keys', 'atmospheric-2', 'calm-piano-2', 'rainy-lofi-2') },
];
export const mpTiles = () => MP_BEATS.map(b => `<button class="${b.cls}" data-beat="${b.url}" data-art="${b.art}"><i class="cv"></i><b>${b.name}</b><small>${b.sub}</small></button>`).join('');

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
