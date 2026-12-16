// SoundSpace's door for agents: MCP over HTTP (JSON-RPC) at /mcp.
//
//   POST /mcp   Authorization: Bearer <token>    initialize, tools/list, tools/call, ping
//   GET  /mcp   public: what this is and which tools there are (no token, no data)
//
// A token is made by an admin on the page "Agents (MCP)" and gives what an admin has: the
// song catalogue, the playlists, covers, the landing page's settings, the venues' roles and the
// play statistics. Only a token's SHA-256 is kept (table api_tokens). Every song an agent, the
// studio app or anything else makes comes in through `add_song` here.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { lookup } from "node:dns/promises";
import { normalizeGenre, normalizeMood, VALID_GENRES, VALID_MOODS } from "../_shared/metadata.ts";

const VERSION = "1.0.0";
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_AUDIO = 80e6, MAX_IMAGE = 10e6;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body == null ? null : JSON.stringify(body), { status, headers: { ...cors, ...(body == null ? {} : { "Content-Type": "application/json" }), ...headers } });

const db = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
type Db = ReturnType<typeof db>;

// A tool's own "no": told to the agent as the tool's answer, in words it can act on.
class Refused extends Error {}
const must = <T>(out: { data: T; error: { message: string } | null }): T => { if (out.error) throw new Refused(out.error.message); return out.data; };

// ---------------------------------------------------------------- files that come from elsewhere
function privateAddress(ip: string): boolean {
  if (ip.includes(":")) { const v = ip.toLowerCase(); return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:"); }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
// Only addresses on the open internet are fetched – never this machine or the network it is in.
async function publicUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Refused(`"${raw}" is not an address`); }
  if (Deno.env.get("ALLOW_PRIVATE_URLS") === "1") return u;   // local trials only
  if (u.protocol !== "https:") throw new Refused("the address must start with https://");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) throw new Refused("the address must be on the open internet");
  let found: { address: string }[];
  try { found = await lookup(host, { all: true }); } catch { throw new Refused(`the host ${host} was not found`); }
  if (!found.length || found.some((f) => privateAddress(f.address))) throw new Refused("the address must be on the open internet");
  return u;
}
async function fetchBytes(raw: string, max: number, what: string): Promise<{ bytes: Uint8Array; type: string }> {
  let url = await publicUrl(raw), res: Response | null = null;
  for (let hop = 0; hop < 5; hop++) {          // every address on the way is checked, not only the first
    res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(120000), headers: { "User-Agent": "SoundSpace/1.0" } });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) break;
    url = await publicUrl(new URL(next, url).href);
    res = null;
  }
  if (!res) throw new Refused(`the ${what} address redirects too many times`);
  if (!res.ok) throw new Refused(`the ${what} could not be fetched: ${url.host} answered ${res.status}`);
  if (Number(res.headers.get("content-length") || 0) > max) throw new Refused(`the ${what} is larger than ${Math.round(max / 1e6)} MB`);
  const chunks: Uint8Array[] = []; let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) throw new Refused(`the ${what} is larger than ${Math.round(max / 1e6)} MB`);
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size); let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return { bytes, type: (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase() };
}
function fromBase64(text: string, max: number, what: string): Uint8Array {
  const clean = text.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (clean.length * 0.75 > max) throw new Refused(`the ${what} is larger than ${Math.round(max / 1e6)} MB`);
  try { return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0)); } catch { throw new Refused(`the ${what} is not valid base64`); }
}

// What kind of sound a file is and how long it plays – read from the file itself, never
// taken on trust (an address that answers with a web page must not become a song).
const tag = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const u32le = (b: Uint8Array, at: number) => b[at] + (b[at + 1] << 8) + (b[at + 2] << 16) + ((b[at + 3] << 24) >>> 0);
function mp3Seconds(b: Uint8Array): number {
  let at = 0;
  if (tag(b, 0, 3) === "ID3") at = 10 + ((b[6] & 127) << 21) + ((b[7] & 127) << 14) + ((b[8] & 127) << 7) + (b[9] & 127);
  for (const end = Math.min(b.length - 4, at + 200000); at < end; at++) {
    if (b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) continue;
    const version = (b[at + 1] >> 3) & 3, layer = (b[at + 1] >> 1) & 3, rateAt = (b[at + 2] >> 4) & 15, hzAt = (b[at + 2] >> 2) & 3, mono = (b[at + 3] >> 6) === 3;
    if (version === 1 || layer !== 1 || rateAt === 0 || rateAt === 15 || hzAt === 3) continue;
    const v1 = version === 3;
    const kbps = (v1 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[rateAt];
    const hz = [44100, 48000, 32000][hzAt] / (v1 ? 1 : version === 2 ? 2 : 4), perFrame = v1 ? 1152 : 576;
    const info = at + 4 + (v1 ? (mono ? 17 : 32) : (mono ? 9 : 17));
    if (["Xing", "Info"].includes(tag(b, info, 4)) && (b[info + 7] & 1)) return (u32(b, info + 8) * perFrame) / hz;   // a file with changing bitrate says how many frames it has
    return ((b.length - at) * 8) / (kbps * 1000);
  }
  return 0;
}
function sound(b: Uint8Array): { ext: string; type: string; seconds: number } | null {
  if (b.length < 16) return null;
  if (tag(b, 0, 4) === "fLaC") {
    const hz = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4), samples = (b[21] & 15) * 4294967296 + u32(b, 22);
    return { ext: "flac", type: "audio/flac", seconds: hz ? samples / hz : 0 };
  }
  if (tag(b, 0, 4) === "RIFF" && tag(b, 8, 4) === "WAVE") {
    let at = 12, byteRate = 0;
    while (at + 8 <= b.length) {
      const id = tag(b, at, 4), size = u32le(b, at + 4);
      if (id === "fmt ") byteRate = u32le(b, at + 16);
      if (id === "data") return { ext: "wav", type: "audio/wav", seconds: byteRate ? Math.min(size, b.length - at - 8) / byteRate : 0 };
      at += 8 + size + (size % 2);
    }
    return { ext: "wav", type: "audio/wav", seconds: 0 };
  }
  if (tag(b, 0, 4) === "OggS") return { ext: "ogg", type: "audio/ogg", seconds: 0 };
  if (tag(b, 4, 4) === "ftyp") return { ext: "m4a", type: "audio/mp4", seconds: 0 };
  if (u32(b, 0) === 0x1a45dfa3) return { ext: "webm", type: "audio/webm", seconds: 0 };
  if (tag(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { ext: "mp3", type: "audio/mpeg", seconds: mp3Seconds(b) };
  return null;
}
function picture(b: Uint8Array): { ext: string; type: string } | null {
  if (b.length < 12) return null;
  if (u32(b, 0) === 0x89504e47) return { ext: "png", type: "image/png" };
  if (b[0] === 0xff && b[1] === 0xd8) return { ext: "jpg", type: "image/jpeg" };
  if (tag(b, 0, 4) === "RIFF" && tag(b, 8, 4) === "WEBP") return { ext: "webp", type: "image/webp" };
  if (tag(b, 0, 3) === "GIF") return { ext: "gif", type: "image/gif" };
  return null;                                  // no SVG: a picture file that can hold script is not kept on the site's own address
}
async function store(sb: Db, path: string, bytes: Uint8Array, type: string): Promise<string> {
  must(await sb.storage.from("songs").upload(path, new Blob([bytes], { type }), { contentType: type, upsert: true, cacheControl: "31536000" }));
  return sb.storage.from("songs").getPublicUrl(path).data.publicUrl;
}
const ownFile = (url: string) => /^(https?:\/\/[^/]+)?\/storage\/v1\/object\/public\/songs\//.test(url) && (url.startsWith("/") || url.startsWith(Deno.env.get("SUPABASE_URL")!));
// A cover from anywhere becomes a file of the catalogue's own, so it is still there when the other site is not.
async function keepCover(sb: Db, name: string, src: { image_url?: string; image_base64?: string }): Promise<string> {
  if (src.image_url && ownFile(src.image_url)) return src.image_url;
  const bytes = src.image_base64 ? fromBase64(src.image_base64, MAX_IMAGE, "picture") : (await fetchBytes(src.image_url!, MAX_IMAGE, "picture")).bytes;
  const kind = picture(bytes);
  if (!kind) throw new Refused("the cover is not a PNG, JPEG, WebP or GIF picture");
  return store(sb, `covers/${name}-${crypto.randomUUID().slice(0, 8)}.${kind.ext}`, bytes, kind.type);
}
function labels(args: Record<string, unknown>): Record<string, unknown> {   // genre and mood in the catalogue's own words
  const out = { ...args };
  for (const [field, norm, valid] of [["genre", normalizeGenre, VALID_GENRES], ["mood", normalizeMood, VALID_MOODS]] as const) {
    if (typeof out[field] !== "string") continue;
    const n = norm(out[field] as string);
    if (!n) throw new Refused(`Unknown ${field} "${out[field]}". Use one of: ${valid.join(", ")}`);
    out[field] = n;
  }
  return out;
}

// ---------------------------------------------------------------- the tools
const BRIEF = "id, title, artist, genre, mood, duration, bpm, key_scale, cover_url, file_url, origin_source, quality_score, created_at, deleted_at";
const S = { type: "string" }, N = { type: "number" }, I = { type: "integer" }, B = { type: "boolean" }, ID = { type: "string", description: "uuid" };
const SONG_FIELDS = {
  title: S, artist: S, genre: { ...S, description: `one of: ${VALID_GENRES.join(", ")} (close words are understood)` },
  mood: { ...S, description: `one of: ${VALID_MOODS.join(", ")} (close words are understood)` },
  duration: { ...I, description: "seconds; read from the file when left out (mp3, flac, wav)" }, bpm: I, key_scale: { ...S, description: 'e.g. "C major"' },
  time_signature: { ...S, description: 'e.g. "4/4"' }, lyrics: S, prompt: { ...S, description: "what the song was made from" },
  quality_score: { ...N, description: "0–100" },
};
type Tool = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; run: (a: any, sb: Db) => Promise<unknown> };
const tool = (name: string, title: string, description: string, properties: Record<string, unknown>, required: string[], run: Tool["run"], readOnly = false): Tool =>
  ({ name, title, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, readOnly, run });

async function song(sb: Db, id: string) {
  const row = must(await sb.from("songs").select("*").eq("id", id).maybeSingle());
  if (!row) throw new Refused(`there is no song ${id}`);
  return row;
}
async function appendToPlaylist(sb: Db, playlist_id: string, song_ids: string[]) {
  if (!must(await sb.from("playlists").select("id").eq("id", playlist_id).maybeSingle())) throw new Refused(`there is no playlist ${playlist_id}`);
  const have = must(await sb.from("playlist_songs").select("song_id, position").eq("playlist_id", playlist_id)) as { song_id: string; position: number }[];
  let next = have.reduce((m, r) => Math.max(m, r.position + 1), 0);
  const rows = [...new Set(song_ids)].filter((id) => !have.some((h) => h.song_id === id)).map((song_id) => ({ playlist_id, song_id, position: next++ }));
  if (rows.length) must(await sb.from("playlist_songs").insert(rows));
  return rows.length;
}

const TOOLS: Tool[] = [
  tool("list_songs", "List songs", "The catalogue, newest first. Filter by text in title or artist, genre, mood, where the song came from, a playlist, or what is missing (to find songs that need a cover, lyrics or labels).",
    { search: S, genre: S, mood: S, origin_source: S, playlist_id: ID, missing: { type: "string", enum: ["cover", "lyrics", "genre", "mood", "bpm"] },
      include_trash: { ...B, description: "also songs in the trash" }, limit: { ...I, description: "1–200, default 50" }, offset: I }, [],
    async (a, sb) => {
      let q = sb.from("songs").select(BRIEF, { count: "exact" }).order("created_at", { ascending: false });
      if (!a.include_trash) q = q.is("deleted_at", null);
      const text = String(a.search || "").replace(/[,()%*\\"]/g, " ").trim();
      if (text) q = q.or(`title.ilike.%${text}%,artist.ilike.%${text}%`);
      if (a.genre) q = q.eq("genre", normalizeGenre(a.genre) || a.genre);
      if (a.mood) q = q.eq("mood", normalizeMood(a.mood) || a.mood);
      if (a.origin_source) q = q.eq("origin_source", a.origin_source);
      if (a.missing) q = q.is({ cover: "cover_url", lyrics: "lyrics", genre: "genre", mood: "mood", bpm: "bpm" }[a.missing as string]!, null);
      if (a.playlist_id) q = q.in("id", (must(await sb.from("playlist_songs").select("song_id").eq("playlist_id", a.playlist_id)) as { song_id: string }[]).map((r) => r.song_id));
      const offset = Math.max(0, a.offset || 0), limit = Math.min(200, Math.max(1, a.limit || 50));
      const out = await q.range(offset, offset + limit - 1);
      return { total: out.count ?? 0, offset, songs: must(out) };
    }, true),
  tool("get_song", "Get a song", "Everything about one song, its lyrics and prompt too, and the playlists it is in.", { id: ID }, ["id"],
    async (a, sb) => ({ song: await song(sb, a.id), playlists: (must(await sb.from("playlist_songs").select("position, playlist:playlists(id, title)").eq("song_id", a.id)) as any[]).map((r) => ({ ...r.playlist, position: r.position })) }), true),
  tool("add_song", "Add a song to the catalogue",
    "The one way in for new music: give the sound as an https address (audio_url) the catalogue fetches and keeps a copy of, or as base64 (up to about 14 MB). mp3, flac, wav, ogg or m4a, up to 80 MB. Give what you know about it; a cover from another site is copied in. Say where it came from in origin_source (suno, udio, ai_acestep, …).",
    { audio_url: { ...S, description: "https address of the sound file" }, audio_base64: S, ...SONG_FIELDS,
      cover_url: { ...S, description: "https address of a cover picture (PNG, JPEG, WebP)" }, origin_source: { ...S, description: "where the song was made, default \"agent\"" },
      playlist_id: { ...ID, description: "also put it last in this playlist" } }, ["title"],
    async (a, sb) => {
      if (!a.audio_url === !a.audio_base64) throw new Refused("give the sound as audio_url or as audio_base64 (one of them)");
      const { playlist_id, audio_url, audio_base64, cover_url, ...rest } = labels(a) as any;
      const bytes = audio_base64 ? fromBase64(audio_base64, MAX_AUDIO, "sound file") : (await fetchBytes(audio_url, MAX_AUDIO, "sound file")).bytes;
      const kind = sound(bytes);
      if (!kind) throw new Refused("that is not a sound file the player can play (mp3, flac, wav, ogg or m4a) – the address may lead to a web page");
      const id = crypto.randomUUID();
      const file_url = await store(sb, `added/${id}.${kind.ext}`, bytes, kind.type);
      const row = { id, artist: "SoundSpace AI", origin_source: "agent", ...rest, duration: Math.round(rest.duration || kind.seconds || 0), file_url,
        cover_url: cover_url ? await keepCover(sb, id, { image_url: cover_url }) : null };
      const made = await sb.from("songs").insert(row).select("*").single();
      if (made.error) { await sb.storage.from("songs").remove([`added/${id}.${kind.ext}`]); throw new Refused(made.error.message); }
      if (playlist_id) await appendToPlaylist(sb, playlist_id, [id]);
      return { song: made.data, bytes: bytes.length, format: kind.ext };
    }),
  tool("update_song", "Update a song", "Change what is known about a song: title, artist, genre, mood, prompt, lyrics, BPM, key, time signature, length, quality score or cover (cover_url: a picture from another site is copied in; null removes it).",
    { id: ID, ...SONG_FIELDS, cover_url: { type: ["string", "null"] } }, ["id"],
    async (a, sb) => {
      const { id, cover_url, ...rest } = labels(a) as any;
      if (cover_url !== undefined) rest.cover_url = cover_url ? await keepCover(sb, id, { image_url: cover_url }) : null;
      if (!Object.keys(rest).length) throw new Refused("nothing to change was given");
      await song(sb, id);
      return { song: must(await sb.from("songs").update(rest).eq("id", id).select("*").single()) };
    }),
  tool("set_cover", "Set a cover picture", "Put a cover on a song or a playlist: from an https address or as base64 (PNG, JPEG or WebP, up to 10 MB). The picture is kept in the catalogue.",
    { song_id: ID, playlist_id: ID, image_url: S, image_base64: S }, [],
    async (a, sb) => {
      if (!a.song_id === !a.playlist_id) throw new Refused("give song_id or playlist_id (one of them)");
      if (!a.image_url === !a.image_base64) throw new Refused("give the picture as image_url or as image_base64 (one of them)");
      if (a.song_id) { await song(sb, a.song_id); return { song: must(await sb.from("songs").update({ cover_url: await keepCover(sb, a.song_id, a) }).eq("id", a.song_id).select(BRIEF).single()) }; }
      if (!must(await sb.from("playlists").select("id").eq("id", a.playlist_id).maybeSingle())) throw new Refused(`there is no playlist ${a.playlist_id}`);
      return { playlist: must(await sb.from("playlists").update({ cover_image_url: await keepCover(sb, "playlist-" + a.playlist_id, a) }).eq("id", a.playlist_id).select("*").single()) };
    }),
  tool("delete_song", "Move a song to the trash", "The song stops playing everywhere and can be restored. Its file is kept until the trash is emptied.", { id: ID }, ["id"],
    async (a, sb) => { await song(sb, a.id); return { song: must(await sb.from("songs").update({ deleted_at: new Date().toISOString() }).eq("id", a.id).select(BRIEF).single()) }; }),
  tool("restore_song", "Take a song out of the trash", "", { id: ID }, ["id"],
    async (a, sb) => { await song(sb, a.id); return { song: must(await sb.from("songs").update({ deleted_at: null }).eq("id", a.id).select(BRIEF).single()) }; }),
  tool("empty_trash", "Empty the trash", "Removes songs that have been in the trash longer than older_than_days (default 30) for good, with their files. Cannot be undone.",
    { older_than_days: { ...I, description: "default 30; 0 = everything in the trash" } }, [],
    async (a, sb) => {
      const before = new Date(Date.now() - (a.older_than_days ?? 30) * 864e5).toISOString();
      const rows = must(await sb.from("songs").select("id, title, file_url, cover_url").not("deleted_at", "is", null).lt("deleted_at", before)) as any[];
      const nameOf = (u?: string | null) => { const n = u && /\/storage\/v1\/object\/public\/songs\/(.+)$/.exec(u)?.[1]; return n ? decodeURIComponent(n) : null; };
      if (rows.length) must(await sb.from("songs").delete().in("id", rows.map((r) => r.id)));
      // a file goes only when nothing that is left points at it (songs share covers)
      const left = must(await sb.from("songs").select("file_url, cover_url")) as any[];
      const lists = must(await sb.from("playlists").select("cover_image_url")) as any[];
      const inUse = new Set([...left.flatMap((r) => [r.file_url, r.cover_url]), ...lists.map((r) => r.cover_image_url)].map(nameOf).filter(Boolean));
      const names = [...new Set(rows.flatMap((r) => [r.file_url, r.cover_url]).map(nameOf).filter((n) => n && !inUse.has(n)))] as string[];
      if (names.length) await sb.storage.from("songs").remove(names);
      return { removed: rows.length, titles: rows.map((r) => r.title) };
    }),

  tool("list_playlists", "List playlists", "Every playlist with how many songs it has.", {}, [],
    async (_a, sb) => ({ playlists: (must(await sb.from("playlists").select("*, playlist_songs(count)").order("title")) as any[]).map(({ playlist_songs, ...p }) => ({ ...p, songs: playlist_songs?.[0]?.count ?? 0 })) }), true),
  tool("get_playlist_songs", "Get a playlist's songs", "The songs of a playlist in playing order.", { playlist_id: ID }, ["playlist_id"],
    async (a, sb) => {
      const playlist = must(await sb.from("playlists").select("*").eq("id", a.playlist_id).maybeSingle());
      if (!playlist) throw new Refused(`there is no playlist ${a.playlist_id}`);
      const rows = must(await sb.from("playlist_songs").select(`position, song:songs(${BRIEF})`).eq("playlist_id", a.playlist_id).order("position")) as any[];
      const songs = rows.filter((r) => r.song).map((r) => ({ position: r.position, ...r.song }));
      return { playlist, songs, seconds: songs.reduce((s: number, x: any) => s + (x.duration || 0), 0) };
    }, true),
  tool("create_playlist", "Create a playlist", "A new playlist, optionally with songs in the order given. Venues are matched to playlists by title at sign-up (Calm, Chill, Focus, Upbeat, Groove, Energy), so keep those.",
    { title: S, description: S, cover_image_url: S, song_ids: { type: "array", items: ID } }, ["title"],
    async (a, sb) => {
      const made = must(await sb.from("playlists").insert({ title: a.title, description: a.description ?? null }).select("*").single()) as any;
      if (a.cover_image_url) made.cover_image_url = (must(await sb.from("playlists").update({ cover_image_url: await keepCover(sb, "playlist-" + made.id, { image_url: a.cover_image_url }) }).eq("id", made.id).select("*").single()) as any).cover_image_url;
      return { playlist: made, songs: a.song_ids?.length ? await appendToPlaylist(sb, made.id, a.song_ids) : 0 };
    }),
  tool("update_playlist", "Update a playlist", "Change a playlist's title, description or cover.", { id: ID, title: S, description: { type: ["string", "null"] }, cover_image_url: { type: ["string", "null"] } }, ["id"],
    async (a, sb) => {
      const { id, cover_image_url, ...rest } = a;
      if (cover_image_url !== undefined) rest.cover_image_url = cover_image_url ? await keepCover(sb, "playlist-" + id, { image_url: cover_image_url }) : null;
      if (!Object.keys(rest).length) throw new Refused("nothing to change was given");
      const out = must(await sb.from("playlists").update(rest).eq("id", id).select("*").maybeSingle());
      if (!out) throw new Refused(`there is no playlist ${id}`);
      return { playlist: out };
    }),
  tool("delete_playlist", "Delete a playlist", "Removes the playlist (its songs stay in the catalogue). Venues that had it scheduled lose those schedule entries.", { id: ID }, ["id"],
    async (a, sb) => { const out = must(await sb.from("playlists").delete().eq("id", a.id).select("id, title")) as any[]; if (!out.length) throw new Refused(`there is no playlist ${a.id}`); return { deleted: out[0] }; }),
  tool("add_song_to_playlist", "Add songs to a playlist", "Puts one song (song_id) or several (song_ids) last in a playlist. A song already there is left where it is.",
    { playlist_id: ID, song_id: ID, song_ids: { type: "array", items: ID } }, ["playlist_id"],
    async (a, sb) => { const ids = [...(a.song_ids || []), ...(a.song_id ? [a.song_id] : [])]; if (!ids.length) throw new Refused("give song_id or song_ids"); return { added: await appendToPlaylist(sb, a.playlist_id, ids) }; }),
  tool("remove_song_from_playlist", "Remove a song from a playlist", "", { playlist_id: ID, song_id: ID }, ["playlist_id", "song_id"],
    async (a, sb) => ({ removed: (must(await sb.from("playlist_songs").delete().eq("playlist_id", a.playlist_id).eq("song_id", a.song_id).select("id")) as any[]).length })),
  tool("set_playlist_songs", "Set a playlist's songs and order", "Makes the playlist hold exactly these songs in this order – for reordering, or building a whole playlist in one call.",
    { playlist_id: ID, song_ids: { type: "array", items: ID } }, ["playlist_id", "song_ids"],
    async (a, sb) => {
      if (!must(await sb.from("playlists").select("id").eq("id", a.playlist_id).maybeSingle())) throw new Refused(`there is no playlist ${a.playlist_id}`);
      const ids = [...new Set(a.song_ids as string[])];
      const known = new Set((ids.length ? must(await sb.from("songs").select("id").in("id", ids)) as { id: string }[] : []).map((r) => r.id));
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length) throw new Refused(`not in the catalogue: ${missing.join(", ")}`);
      must(await sb.from("playlist_songs").delete().eq("playlist_id", a.playlist_id));
      if (ids.length) must(await sb.from("playlist_songs").insert(ids.map((song_id, position) => ({ playlist_id: a.playlist_id, song_id, position }))));
      return { songs: ids.length };
    }),

  tool("library_stats", "Catalogue overview", "How many songs and playlists there are, by genre, mood and origin, and what is missing (covers, lyrics, labels).", {}, [],
    async (_a, sb) => {
      const songs = must(await sb.from("songs").select("genre, mood, origin_source, duration, cover_url, lyrics, bpm, deleted_at")) as any[];
      const live = songs.filter((s) => !s.deleted_at);
      const by = (k: string) => Object.fromEntries(Object.entries(live.reduce((m: Record<string, number>, s) => { const v = s[k] || "(none)"; m[v] = (m[v] || 0) + 1; return m; }, {})).sort((x, y) => y[1] - x[1]));
      const lists = must(await sb.from("playlists").select("id", { count: "exact", head: true }) as any);
      return { songs: live.length, in_trash: songs.length - live.length, playlists: (await sb.from("playlists").select("id", { count: "exact", head: true })).count ?? lists,
        hours: Math.round(live.reduce((s, x) => s + (x.duration || 0), 0) / 360) / 10, by_genre: by("genre"), by_mood: by("mood"), by_origin: by("origin_source"),
        missing: { cover: live.filter((s) => !s.cover_url).length, lyrics: live.filter((s) => !s.lyrics).length, genre: live.filter((s) => !s.genre).length, mood: live.filter((s) => !s.mood).length, bpm: live.filter((s) => !s.bpm).length } };
    }, true),
  tool("play_stats", "What is being played", "Plays per day, the most played songs and how many venues played, over the last days (default 7, at most 90).", { days: I }, [],
    async (a, sb) => {
      const days = Math.min(90, Math.max(1, a.days || 7)), since = new Date(Date.now() - days * 864e5).toISOString();
      const logs = must(await sb.from("play_logs").select("song_id, user_id, played_at, duration_listened").gte("played_at", since).limit(50000)) as any[];
      const count = (key: (l: any) => string) => logs.reduce((m: Record<string, number>, l) => { const k = key(l); m[k] = (m[k] || 0) + 1; return m; }, {});
      const top = Object.entries(count((l) => l.song_id)).sort((x, y) => y[1] - x[1]).slice(0, 20);
      const titles = new Map((top.length ? must(await sb.from("songs").select("id, title, artist").in("id", top.map((t) => t[0]))) as any[] : []).map((s) => [s.id, s]));
      return { days, plays: logs.length, venues: new Set(logs.map((l) => l.user_id)).size, hours_listened: Math.round(logs.reduce((s, l) => s + (l.duration_listened || 0), 0) / 360) / 10,
        per_day: Object.fromEntries(Object.entries(count((l) => String(l.played_at).slice(0, 10))).sort()), top_songs: top.map(([id, plays]) => ({ id, plays, ...(titles.get(id) || {}) })) };
    }, true),
  tool("list_venues", "List the venues", "The accounts that play here: what kind of place, the atmosphere they chose, their role (business or admin) and whether they finished onboarding. No e-mail addresses.", {}, [],
    async (_a, sb) => {
      const roles = must(await sb.from("user_roles").select("user_id, role")) as { user_id: string; role: string }[];
      const profiles = must(await sb.from("profiles").select("user_id, display_name, business_name, location, business_type, business_subtype, atmospheres, preferred_genres, onboarding_completed, suggested_playlist_ids, created_at").order("created_at")) as any[];
      return { venues: profiles.map((p) => ({ ...p, roles: roles.filter((r) => r.user_id === p.user_id).map((r) => r.role) })) };
    }, true),
  tool("set_venue_role", "Make an account an admin, or not", "An admin manages the catalogue in the app and can make tokens for agents. role: admin or business.", { user_id: ID, role: { type: "string", enum: ["admin", "business"] } }, ["user_id", "role"],
    async (a, sb) => {
      if (!must(await sb.from("profiles").select("user_id").eq("user_id", a.user_id).maybeSingle())) throw new Refused(`there is no account ${a.user_id}`);
      if (a.role === "admin") must(await sb.from("user_roles").upsert({ user_id: a.user_id, role: "admin" }, { onConflict: "user_id,role", ignoreDuplicates: true }));
      else {
        const admins = must(await sb.from("user_roles").select("user_id").eq("role", "admin")) as any[];
        if (admins.length === 1 && admins[0].user_id === a.user_id) throw new Refused("this is the only admin – make another account admin first");
        must(await sb.from("user_roles").delete().eq("user_id", a.user_id).eq("role", "admin"));
        must(await sb.from("user_roles").upsert({ user_id: a.user_id, role: "business" }, { onConflict: "user_id,role", ignoreDuplicates: true }));
      }
      return { user_id: a.user_id, roles: (must(await sb.from("user_roles").select("role").eq("user_id", a.user_id)) as any[]).map((r) => r.role) };
    }),
  tool("get_settings", "Read the site's settings", "The landing page's playlist, the featured tracks and which extras venues have (announcements, own playlists).", {}, [],
    async (_a, sb) => ({ settings: Object.fromEntries((must(await sb.from("site_settings").select("key, value").in("key", ["landing_page", "featured_tracks", "premium_features"])) as any[]).map((r) => [r.key, r.value])) }), true),
  tool("update_settings", "Change the site's settings", "landing_page: { enabled, playlist_id } – what a visitor hears on the front page. featured_tracks: { song_ids, label } – the tracks shown there. premium_features: { announcements_enabled, custom_playlists_enabled }. Give only what changes; each is replaced whole.",
    { landing_page: { type: "object" }, featured_tracks: { type: "object" }, premium_features: { type: "object" } }, [],
    async (a, sb) => {
      const rows = Object.entries(a).filter(([, v]) => v && typeof v === "object").map(([key, value]) => ({ key, value }));
      if (!rows.length) throw new Refused("nothing to change was given");
      must(await sb.from("site_settings").upsert(rows, { onConflict: "key" }));
      return { changed: rows.map((r) => r.key) };
    }),
];
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

// The arguments against the tool's own description of them: the right names and kinds.
function check(schema: any, args: any): string | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "the arguments must be an object";
  for (const r of schema.required || []) if (args[r] === undefined || args[r] === null || args[r] === "") return `"${r}" is required`;
  for (const [k, v] of Object.entries(args)) {
    const p = schema.properties[k];
    if (!p) return `unknown argument "${k}" – this tool takes: ${Object.keys(schema.properties).join(", ") || "nothing"}`;
    const kinds = ([] as string[]).concat(p.type), is = v === null ? "null" : Array.isArray(v) ? "array" : typeof v === "number" && Number.isInteger(v) ? "integer" : typeof v;
    if (!kinds.includes(is) && !(is === "integer" && kinds.includes("number"))) return `"${k}" must be ${kinds.join(" or ")}`;
    if (p.enum && !p.enum.includes(v)) return `"${k}" must be one of: ${p.enum.join(", ")}`;
    if (p === ID || p.description === "uuid" || k.endsWith("_id") || k === "id") { if (typeof v === "string" && !/^[0-9a-f-]{36}$/i.test(v)) return `"${k}" must be a uuid`; }
    if (is === "array" && (v as unknown[]).some((x) => typeof x !== "string" || !/^[0-9a-f-]{36}$/i.test(x))) return `"${k}" must be a list of uuids`;
  }
  return null;
}

// ---------------------------------------------------------------- MCP
const INSTRUCTIONS = "SoundSpace is a catalogue of background music that venues (cafés, shops, restaurants) play. You manage it as an admin: " +
  "add finished songs with add_song (an https address of the sound file is enough), keep their labels and covers in order, build and order playlists, " +
  "and choose what the front page plays. Venues are matched to playlists by title when they sign up (Calm, Chill, Focus, Upbeat, Groove, Energy). " +
  "list_songs with `missing` finds what needs work. delete_song only moves a song to the trash; empty_trash is for good.";
const describe = (t: Tool) => ({ name: t.name, title: t.title, description: t.description || t.title, inputSchema: t.inputSchema,
  annotations: { title: t.title, readOnlyHint: Boolean(t.readOnly), destructiveHint: ["empty_trash", "delete_playlist", "set_playlist_songs"].includes(t.name), openWorldHint: ["add_song", "update_song", "set_cover", "create_playlist", "update_playlist"].includes(t.name) } });

async function answer(msg: any, sb: Db): Promise<unknown | undefined> {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg?.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(-32600, "not a JSON-RPC 2.0 request");
  if (msg.id === undefined) return undefined;   // a notification (notifications/initialized, …): nothing to answer
  switch (msg.method) {
    case "initialize":
      return reply({ protocolVersion: PROTOCOLS.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : PROTOCOLS[1], capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "soundspace", title: "SoundSpace catalogue", version: VERSION }, instructions: INSTRUCTIONS });
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS.map(describe) });
    case "tools/call": {
      const t = BY_NAME.get(msg.params?.name);
      if (!t) return fail(-32602, `there is no tool "${msg.params?.name}" – tools/list names them`);
      const args = msg.params.arguments ?? {};
      const said = (text: string) => reply({ content: [{ type: "text", text }], isError: true });
      const wrong = check(t.inputSchema, args);
      if (wrong) return said(wrong);
      try {
        const out = await t.run(args, sb);
        return reply({ content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
      } catch (e) {
        if (e instanceof Refused) return said(e.message);
        console.error(`mcp: ${t.name} failed:`, e);
        return said(e instanceof Error && e.name === "TimeoutError" ? "the other site took too long to answer" : `could not be done: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    default: return fail(-32601, `method "${msg.method}" is not supported here`);
  }
}

const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const here = new URL(req.url);
  if (req.method === "GET") {
    if (/text\/event-stream/.test(req.headers.get("accept") || "") && !/application\/json/.test(req.headers.get("accept") || "")) return json(405, { error: "this server answers each POST directly and keeps no stream open" }, { Allow: "POST, GET, OPTIONS" });
    return json(200, { name: "soundspace", title: "SoundSpace catalogue", version: VERSION, protocol: "MCP over HTTP (JSON-RPC 2.0, Streamable HTTP without streams)", endpoint: here.origin + "/mcp",
      auth: "Authorization: Bearer <token> – an admin makes one in the app under Agents (MCP)", tools: TOOLS.map((t) => ({ name: t.name, description: t.description || t.title })) });
  }
  if (req.method !== "POST") return json(405, { error: "POST a JSON-RPC message here" }, { Allow: "POST, GET, OPTIONS" });

  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const sb = db();
  const known = token ? (await sb.from("api_tokens").select("id, last_used_at").eq("token_hash", await sha256(token)).maybeSingle()).data : null;
  if (!known) return json(401, { jsonrpc: "2.0", id: null, error: { code: -32001, message: "a token is needed: Authorization: Bearer <token> (an admin makes one in the app under Agents (MCP))" } }, { "WWW-Authenticate": 'Bearer realm="soundspace"' });
  if (!known.last_used_at || Date.parse(known.last_used_at) < Date.now() - 60000) await sb.from("api_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", known.id);

  let body: unknown;
  try { body = await req.json(); } catch { return json(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "the body is not JSON" } }); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => answer(m, sb)))).filter((x) => x !== undefined);
    return out.length ? json(200, out) : json(202, null);
  }
  const out = await answer(body, sb);
  return out === undefined ? json(202, null) : json(200, out);
});
