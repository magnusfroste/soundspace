-- SoundSpace, the player: accounts of venues, the song catalogue, playlists, schedules.
-- Written from supabase/migrations (28 files) as the tables are now; policies are in backend.mjs.

CREATE TABLE user_roles (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'business' CHECK (role IN ('admin', 'business')),
  UNIQUE (user_id, role)
);
CREATE TABLE profiles (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE REFERENCES auth_users(id) ON DELETE CASCADE,
  business_name TEXT,
  location TEXT,
  business_type TEXT,
  business_subtype TEXT,
  atmospheres JSONB,
  preferred_genres JSONB,
  onboarding_completed BOOLEAN DEFAULT 0,
  suggested_playlist_ids JSONB,
  display_name TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE TABLE songs (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT 'SoundSpace AI',
  genre TEXT,
  mood TEXT,
  duration INTEGER NOT NULL DEFAULT 0,
  file_url TEXT NOT NULL,
  cover_url TEXT,
  bpm INTEGER,
  origin_source TEXT DEFAULT 'ai_generated',
  prompt TEXT,
  lyrics TEXT,
  key_scale TEXT,
  time_signature TEXT,
  quality_score NUMERIC,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX songs_deleted_at ON songs (deleted_at);
CREATE TABLE playlists (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  cover_image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE TABLE playlist_songs (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  playlist_id UUID NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  added_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (playlist_id, song_id)
);
CREATE INDEX playlist_songs_song ON playlist_songs (song_id);
CREATE TABLE play_logs (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  played_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  duration_listened INTEGER DEFAULT 0
);
CREATE INDEX play_logs_user ON play_logs (user_id, played_at);
CREATE INDEX play_logs_song ON play_logs (song_id);
CREATE TABLE schedule_entries (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  playlist_id UUID NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  color TEXT DEFAULT '#9b87f5',
  is_active BOOLEAN NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  CHECK (end_time > start_time)
);
CREATE TABLE announcements (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  file_url TEXT NOT NULL,
  duration INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE TABLE schedule_entry_announcements (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  schedule_entry_id UUID NOT NULL REFERENCES schedule_entries(id) ON DELETE CASCADE,
  announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (schedule_entry_id, announcement_id)
);
CREATE TABLE user_playlists (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  cover_image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE TABLE user_playlist_songs (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  user_playlist_id UUID NOT NULL REFERENCES user_playlists(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  added_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (user_playlist_id, song_id)
);
CREATE TABLE site_settings (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  value JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
-- New on Shipholm: the keys agents use at /mcp. Only a key's SHA-256 is kept.
CREATE TABLE api_tokens (
  id UUID NOT NULL DEFAULT (gen_random_uuid()) PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  created_by UUID REFERENCES auth_users(id) ON DELETE SET NULL,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);

-- update_updated_at_column()
CREATE TRIGGER profiles_updated_at AFTER UPDATE ON profiles FOR EACH ROW
BEGIN UPDATE profiles SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER playlists_updated_at AFTER UPDATE ON playlists FOR EACH ROW
BEGIN UPDATE playlists SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER schedule_entries_updated_at AFTER UPDATE ON schedule_entries FOR EACH ROW
BEGIN UPDATE schedule_entries SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER site_settings_updated_at AFTER UPDATE ON site_settings FOR EACH ROW
BEGIN UPDATE site_settings SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER announcements_updated_at AFTER UPDATE ON announcements FOR EACH ROW
BEGIN UPDATE announcements SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER user_playlists_updated_at AFTER UPDATE ON user_playlists FOR EACH ROW
BEGIN UPDATE user_playlists SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;

-- handle_new_user(): every new account is a venue with a profile; its display name starts as
-- an artist's first name, as it did before.
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth_users FOR EACH ROW
BEGIN
  INSERT INTO profiles (user_id, display_name) VALUES (NEW.id, (SELECT column1 FROM (VALUES
    ('Adele'), ('Beyoncé'), ('Bowie'), ('Cher'), ('Drake'), ('Elvis'), ('Freddie'), ('Hendrix'), ('Iggy'), ('Janis'),
    ('Kurt'), ('Lennon'), ('Madonna'), ('Nina'), ('Otis'), ('Prince'), ('Rihanna'), ('Sade'), ('Thom'), ('Usher'),
    ('Björk'), ('Cardi'), ('Dua'), ('Erykah'), ('Fela'), ('Grimes'), ('Herbie'), ('Imogen'), ('Janelle'), ('Kelis'),
    ('Lauryn'), ('Missy'), ('Norah'), ('Pharrell'), ('Questlove'), ('Rosalía'), ('Solange'), ('Tash'), ('Vince'), ('Willow'),
    ('Yoko'), ('Zappa'), ('Abel'), ('Billie'), ('Chet'), ('Dolly'), ('Etta'), ('Frank'), ('Gil'), ('Hozier')) ORDER BY random() LIMIT 1));
  INSERT INTO user_roles (user_id, role) VALUES (NEW.id, 'business');
END;

-- What a fresh catalogue starts with (an import of the old data replaces these rows by key).
INSERT INTO site_settings (key, value) VALUES
  ('landing_page', '{"enabled": false, "playlist_id": null}'),
  ('premium_features', '{"announcements_enabled": true, "custom_playlists_enabled": true}');
