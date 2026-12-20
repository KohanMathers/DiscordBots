import { describe, expect, it } from 'vitest';
import { Store, type SavedTrack } from '../src/storage/store.ts';

const t = (n: number): SavedTrack => ({ encoded: `enc${n}`, title: `Song ${n}`, author: 'A', uri: `https://x/${n}`, durationMs: 1000 * n });

describe('Store', () => {
  it('has defaults and saves settings', () => {
    const store = new Store(':memory:');
    expect(store.settings('g')).toMatchObject({ djRoleId: null, defaultVolume: 80, announce: true, stay: false });
    store.updateSettings('g', { djRoleId: 'r', stay: true, stayVoiceId: 'v' });
    expect(store.settings('g')).toMatchObject({ djRoleId: 'r', stay: true, stayVoiceId: 'v', defaultVolume: 80 });
    expect(store.stayGuilds().map((s) => s.guildId)).toEqual(['g']);
  });

  it('manages playlists per user with case-insensitive names', () => {
    const store = new Store(':memory:');
    const p = store.createPlaylist('u', 'Chill');
    expect(() => store.createPlaylist('u', 'chill')).toThrow();
    expect(store.playlist('u', 'CHILL')?.id).toBe(p.id);
    expect(store.playlist('someone-else', 'Chill')).toBeUndefined();

    expect(store.addPlaylistTracks(p.id, [t(1), t(2), t(3)], 10)).toBe(3);
    expect(store.addPlaylistTracks(p.id, [t(4), t(5)], 4)).toBe(1);
    expect(store.playlist('u', 'chill')).toMatchObject({ trackCount: 4, durationMs: 10_000 });

    expect(store.removePlaylistTrack(p.id, 2)?.title).toBe('Song 2');
    expect(store.removePlaylistTrack(p.id, 9)).toBeUndefined();
    expect(store.playlistTracks(p.id).map((x) => x.title)).toEqual(['Song 1', 'Song 3', 'Song 4']);

    store.renamePlaylist(p.id, 'Late Night');
    expect(store.playlists('u').map((x) => x.name)).toEqual(['Late Night']);
    store.deletePlaylist(p.id);
    expect(store.playlists('u')).toEqual([]);
  });

  it('hands back saved sessions once, dropping stale ones', () => {
    const store = new Store(':memory:');
    const snap = {
      guildId: 'g',
      voiceChannelId: 'v',
      textChannelId: 't',
      volume: 70,
      repeatMode: 'queue' as const,
      paused: false,
      position: 1234,
      autoplay: true,
      filter: 'nightcore',
      current: { encoded: 'a', requester: { id: 'u', name: 'n' } },
      tracks: [{ encoded: 'b', requester: null }],
    };
    store.saveSessions([snap]);
    expect(store.takeSessions(60_000)).toEqual([snap]);
    expect(store.takeSessions(60_000)).toEqual([]);
    store.saveSessions([snap]);
    expect(store.takeSessions(-1)).toEqual([]);
  });
});
