// SoundSpace, the player: who may see and change what. One entry per CREATE POLICY that was in
// force in supabase/migrations (and drizzle/), the expressions as they were; what was added on
// Shipholm says so.
const own = 'auth_uid() = user_id';
const admin = "EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = auth_uid() AND user_roles.role = 'admin')";   // has_role(auth.uid(), 'admin')
const myProfile = 'profile_id IN (SELECT id FROM profiles WHERE profiles.user_id = auth_uid())';
const myEntry = `schedule_entry_id IN (SELECT id FROM schedule_entries WHERE ${myProfile})`;
const myList = `user_playlist_id IN (SELECT id FROM user_playlists WHERE ${myProfile})`;
// What the landing page plays for a visitor without an account: the playlist chosen in
// Settings and the featured tracks. (Added on Shipholm: before, a visitor got no rows.)
const landingList = "(SELECT json_extract(value, '$.playlist_id') FROM site_settings WHERE key = 'landing_page' AND json_extract(value, '$.enabled'))";
const shown = `deleted_at IS NULL AND (id IN (SELECT song_id FROM playlist_songs WHERE playlist_id = ${landingList})
  OR id IN (SELECT value FROM json_each((SELECT value FROM site_settings WHERE key = 'featured_tracks'), '$.song_ids')))`;
const secretKeys = "key NOT IN ('openclaw_api_token', 'mcp_api_token', 'module:api_tokens', 'a2a_bearer_token')";

const adminWrites = (table) => ['insert', 'update', 'delete'].map((cmd) => ({ table, for: cmd, to: 'authenticated', [cmd === 'insert' ? 'check' : 'using']: admin }));

export const policies = [
  { table: 'user_roles', for: 'select', to: 'authenticated', using: own },
  { table: 'user_roles', for: 'select', to: 'authenticated', using: admin },
  ...adminWrites('user_roles'),

  { table: 'profiles', for: 'select', to: 'authenticated', using: own },
  { table: 'profiles', for: 'select', to: 'authenticated', using: admin },
  { table: 'profiles', for: 'update', to: 'authenticated', using: own },

  { table: 'songs', for: 'select', to: 'authenticated', using: 'deleted_at IS NULL' },
  { table: 'songs', for: 'select', to: 'authenticated', using: admin },
  { table: 'songs', for: 'select', to: 'anon', using: shown },
  ...adminWrites('songs'),

  { table: 'playlists', for: 'select', to: 'authenticated', using: 'true' },
  { table: 'playlists', for: 'select', to: 'anon', using: `id = ${landingList}` },
  ...adminWrites('playlists'),
  { table: 'playlist_songs', for: 'select', to: 'authenticated', using: 'true' },
  { table: 'playlist_songs', for: 'select', to: 'anon', using: `playlist_id = ${landingList}` },
  ...adminWrites('playlist_songs'),

  { table: 'play_logs', for: 'insert', to: 'authenticated', check: own },
  { table: 'play_logs', for: 'select', to: 'authenticated', using: own },
  { table: 'play_logs', for: 'select', to: 'authenticated', using: admin },
  { table: 'play_logs', for: 'update', to: 'authenticated', using: own },   // added: the player writes how long a song was heard, which no policy let it do

  { table: 'schedule_entries', for: 'all', to: 'authenticated', using: myProfile },
  { table: 'schedule_entries', for: 'select', to: 'authenticated', using: admin },
  { table: 'announcements', for: 'all', to: 'authenticated', using: myProfile },
  { table: 'user_playlists', for: 'all', to: 'authenticated', using: myProfile },
  { table: 'schedule_entry_announcements', for: 'select', to: 'authenticated', using: myEntry },
  { table: 'schedule_entry_announcements', for: 'insert', to: 'authenticated', check: myEntry },
  { table: 'schedule_entry_announcements', for: 'delete', to: 'authenticated', using: myEntry },
  { table: 'user_playlist_songs', for: 'all', to: 'authenticated', using: myList },

  { table: 'site_settings', for: 'select', using: secretKeys },
  { table: 'site_settings', for: 'select', to: 'authenticated', using: admin },
  ...adminWrites('site_settings'),

  { table: 'api_tokens', for: 'all', to: 'authenticated', using: admin },

  // files (what were policies on storage.objects)
  { table: 'storage_objects', for: 'select', using: "bucket_id = 'songs'" },
  { table: 'storage_objects', for: 'insert', to: 'authenticated', check: `bucket_id = 'songs' AND ${admin}` },
  { table: 'storage_objects', for: 'update', to: 'authenticated', using: `bucket_id = 'songs' AND ${admin}` },
  { table: 'storage_objects', for: 'delete', to: 'authenticated', using: `bucket_id = 'songs' AND ${admin}` },
  // a venue's recorded announcements live in a folder named after its profile
  { table: 'storage_objects', for: 'select', to: 'authenticated', using: `bucket_id = 'announcements' AND (storage_foldername(name, 1) IN (SELECT id FROM profiles WHERE profiles.user_id = auth_uid()) OR ${admin})` },
  { table: 'storage_objects', for: 'insert', to: 'authenticated', check: `bucket_id = 'announcements' AND (storage_foldername(name, 1) IN (SELECT id FROM profiles WHERE profiles.user_id = auth_uid()) OR ${admin})` },
  { table: 'storage_objects', for: 'delete', to: 'authenticated', using: `bucket_id = 'announcements' AND (storage_foldername(name, 1) IN (SELECT id FROM profiles WHERE profiles.user_id = auth_uid()) OR ${admin})` },
  { table: 'storage_objects', for: 'select', using: "bucket_id = 'avatars'" },
  { table: 'storage_objects', for: 'insert', to: 'authenticated', check: "bucket_id = 'avatars' AND storage_foldername(name, 1) = auth_uid()" },
  { table: 'storage_objects', for: 'update', to: 'authenticated', using: "bucket_id = 'avatars' AND storage_foldername(name, 1) = auth_uid()" },
  { table: 'storage_objects', for: 'delete', to: 'authenticated', using: "bucket_id = 'avatars' AND storage_foldername(name, 1) = auth_uid()" },
];
export const open = [];

export const buckets = [
  { id: 'songs', public: true, file_size_limit: 100e6, allowed_mime_types: ['audio/*', 'image/*'] },   // audio, and covers under covers/
  { id: 'announcements', public: true, file_size_limit: 20e6, allowed_mime_types: ['audio/*', 'video/webm'] },   // a browser's recording is audio in a webm
  { id: 'avatars', public: true, file_size_limit: 5e6, allowed_mime_types: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
];

// Agents come to /mcp (the function supabase/functions/mcp).
export const routes = { '/mcp': 'mcp' };

export const rpc = {
  // has_role(_user_id uuid, _role app_role): SECURITY DEFINER in Postgres, asked by the edge functions
  has_role({ _user_id, _role }, { sql }) {
    return Boolean(sql('SELECT 1 FROM user_roles WHERE user_id = ? AND role = ?', _user_id ?? null, _role ?? null)[0]);
  },
};
