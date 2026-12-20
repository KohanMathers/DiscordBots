import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface GuildSettings {
  guildId: string;
  djRoleId: string | null;
  defaultVolume: number;
  announce: boolean;
  autoplay: boolean;
  stay: boolean;
  stayVoiceId: string | null;
  stayTextId: string | null;
}

export interface SavedTrack {
  encoded: string;
  title: string;
  author: string;
  uri: string | null;
  durationMs: number;
}

export interface Playlist {
  id: number;
  ownerId: string;
  name: string;
  trackCount: number;
  durationMs: number;
}

export interface SessionSnapshot {
  guildId: string;
  voiceChannelId: string;
  textChannelId: string | null;
  volume: number;
  repeatMode: 'off' | 'track' | 'queue';
  paused: boolean;
  position: number;
  autoplay: boolean;
  filter: string | null;
  current: SnapshotTrack | null;
  tracks: SnapshotTrack[];
}

export interface SnapshotTrack {
  encoded: string;
  requester: Requester | null;
}

export interface Requester {
  id: string;
  name: string;
  avatar?: string;
  autoplay?: boolean;
}

const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE guild_settings (
    guild_id TEXT PRIMARY KEY,
    dj_role_id TEXT,
    default_volume INTEGER NOT NULL DEFAULT 80,
    announce INTEGER NOT NULL DEFAULT 1,
    autoplay INTEGER NOT NULL DEFAULT 0,
    stay INTEGER NOT NULL DEFAULT 0,
    stay_voice_id TEXT,
    stay_text_id TEXT
  );
  CREATE TABLE playlists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX playlists_owner_name ON playlists (owner_id, name COLLATE NOCASE);
  CREATE TABLE playlist_tracks (
    playlist_id INTEGER NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    encoded TEXT NOT NULL,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    uri TEXT,
    duration_ms INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, position)
  );
  CREATE TABLE sessions (guild_id TEXT PRIMARY KEY, data TEXT NOT NULL, saved_at INTEGER NOT NULL);
  `,
];

type Row = Record<string, unknown>;

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate() {
    const current = Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version);
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close() {
    this.db.close();
  }

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined;
    return row ? String(row.value) : undefined;
  }

  setMeta(key: string, value: string) {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  settings(guildId: string): GuildSettings {
    const row = this.db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId) as Row | undefined;
    if (!row) {
      return { guildId, djRoleId: null, defaultVolume: 80, announce: true, autoplay: false, stay: false, stayVoiceId: null, stayTextId: null };
    }
    return {
      guildId,
      djRoleId: (row.dj_role_id as string | null) ?? null,
      defaultVolume: Number(row.default_volume),
      announce: Boolean(row.announce),
      autoplay: Boolean(row.autoplay),
      stay: Boolean(row.stay),
      stayVoiceId: (row.stay_voice_id as string | null) ?? null,
      stayTextId: (row.stay_text_id as string | null) ?? null,
    };
  }

  updateSettings(guildId: string, patch: Partial<Omit<GuildSettings, 'guildId'>>): GuildSettings {
    const next = { ...this.settings(guildId), ...patch };
    this.db
      .prepare(
        `INSERT INTO guild_settings (guild_id, dj_role_id, default_volume, announce, autoplay, stay, stay_voice_id, stay_text_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (guild_id) DO UPDATE SET dj_role_id = excluded.dj_role_id, default_volume = excluded.default_volume,
           announce = excluded.announce, autoplay = excluded.autoplay, stay = excluded.stay,
           stay_voice_id = excluded.stay_voice_id, stay_text_id = excluded.stay_text_id`,
      )
      .run(guildId, next.djRoleId, next.defaultVolume, Number(next.announce), Number(next.autoplay), Number(next.stay), next.stayVoiceId, next.stayTextId);
    return next;
  }

  stayGuilds(): GuildSettings[] {
    const rows = this.db.prepare('SELECT guild_id FROM guild_settings WHERE stay = 1').all() as Row[];
    return rows.map((r) => this.settings(String(r.guild_id)));
  }

  playlists(ownerId: string): Playlist[] {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.owner_id, p.name, COUNT(t.position) AS track_count, COALESCE(SUM(t.duration_ms), 0) AS duration_ms
         FROM playlists p LEFT JOIN playlist_tracks t ON t.playlist_id = p.id
         WHERE p.owner_id = ? GROUP BY p.id ORDER BY p.name COLLATE NOCASE`,
      )
      .all(ownerId) as Row[];
    return rows.map(toPlaylist);
  }

  playlist(ownerId: string, name: string): Playlist | undefined {
    return this.playlists(ownerId).find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  }

  createPlaylist(ownerId: string, name: string): Playlist {
    const result = this.db.prepare('INSERT INTO playlists (owner_id, name, created_at) VALUES (?, ?, ?)').run(ownerId, name.trim(), Date.now());
    return { id: Number(result.lastInsertRowid), ownerId, name: name.trim(), trackCount: 0, durationMs: 0 };
  }

  renamePlaylist(id: number, name: string) {
    this.db.prepare('UPDATE playlists SET name = ? WHERE id = ?').run(name.trim(), id);
  }

  deletePlaylist(id: number) {
    this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id);
  }

  playlistTracks(id: number): SavedTrack[] {
    const rows = this.db.prepare('SELECT * FROM playlist_tracks WHERE playlist_id = ? ORDER BY position').all(id) as Row[];
    return rows.map((r) => ({
      encoded: String(r.encoded),
      title: String(r.title),
      author: String(r.author),
      uri: (r.uri as string | null) ?? null,
      durationMs: Number(r.duration_ms),
    }));
  }

  addPlaylistTracks(id: number, tracks: SavedTrack[], limit: number): number {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT COALESCE(MAX(position), -1) AS max, COUNT(*) AS n FROM playlist_tracks WHERE playlist_id = ?').get(id) as Row;
      let position = Number(row.max) + 1;
      const room = Math.max(0, limit - Number(row.n));
      const insert = this.db.prepare(
        'INSERT INTO playlist_tracks (playlist_id, position, encoded, title, author, uri, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      const batch = tracks.slice(0, room);
      for (const t of batch) insert.run(id, position++, t.encoded, t.title, t.author, t.uri, t.durationMs);
      return batch.length;
    });
  }

  removePlaylistTrack(id: number, index: number): SavedTrack | undefined {
    return this.transaction(() => {
      const tracks = this.playlistTracks(id);
      const removed = tracks[index - 1];
      if (!removed) return undefined;
      tracks.splice(index - 1, 1);
      this.db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(id);
      const insert = this.db.prepare(
        'INSERT INTO playlist_tracks (playlist_id, position, encoded, title, author, uri, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      tracks.forEach((t, i) => insert.run(id, i, t.encoded, t.title, t.author, t.uri, t.durationMs));
      return removed;
    });
  }

  saveSessions(snapshots: SessionSnapshot[]) {
    this.transaction(() => {
      this.db.exec('DELETE FROM sessions');
      const insert = this.db.prepare('INSERT INTO sessions (guild_id, data, saved_at) VALUES (?, ?, ?)');
      for (const s of snapshots) insert.run(s.guildId, JSON.stringify(s), Date.now());
    });
  }

  takeSessions(maxAgeMs: number): SessionSnapshot[] {
    return this.transaction(() => {
      const rows = this.db.prepare('SELECT data, saved_at FROM sessions').all() as Row[];
      this.db.exec('DELETE FROM sessions');
      return rows.filter((r) => Date.now() - Number(r.saved_at) <= maxAgeMs).map((r) => JSON.parse(String(r.data)) as SessionSnapshot);
    });
  }
}

function toPlaylist(r: Row): Playlist {
  return {
    id: Number(r.id),
    ownerId: String(r.owner_id),
    name: String(r.name),
    trackCount: Number(r.track_count),
    durationMs: Number(r.duration_ms),
  };
}
