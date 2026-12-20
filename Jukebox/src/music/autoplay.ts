import type { Player, Track } from 'lavalink-client';
import type { Logger } from 'pino';
import type { Requester } from '../storage/store.ts';

const AUTOPLAY_BATCH = 5;

export function normaliseTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/\b(official|music|video|audio|lyrics?|hd|4k|visualizer|remaster(ed)?)\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function pickFresh(candidates: Track[], played: Track[], count: number): Track[] {
  const seenIds = new Set(played.map((t) => t.info.identifier));
  const seenTitles = new Set(played.map((t) => normaliseTitle(t.info.title)));
  const out: Track[] = [];
  for (const c of candidates) {
    if (c.info.isStream) continue;
    const title = normaliseTitle(c.info.title);
    if (seenIds.has(c.info.identifier) || seenTitles.has(title)) continue;
    seenIds.add(c.info.identifier);
    seenTitles.add(title);
    out.push(c);
    if (out.length >= count) break;
  }
  return out;
}

export function createAutoplay(botRequester: () => Requester, log: Logger) {
  return async (player: Player, last: Track): Promise<void> => {
    if (!player.get<boolean>('autoplay') || !last) return;
    try {
      const requester = botRequester();
      let seedId: string | undefined = last.info.sourceName === 'youtube' ? last.info.identifier : undefined;
      if (!seedId) {
        const match = await player.search({ query: `${last.info.author} - ${last.info.title}`, source: 'ytmsearch' }, requester);
        seedId = match.tracks[0]?.info.identifier;
      }

      const played = [...player.queue.previous, last, ...(player.queue.tracks as Track[])];
      let fresh: Track[] = [];
      if (seedId) {
        const mix = await player.search({ query: `https://www.youtube.com/watch?v=${seedId}&list=RD${seedId}` }, requester);
        fresh = pickFresh(mix.tracks as Track[], played, AUTOPLAY_BATCH);
      }
      if (!fresh.length) {
        const byArtist = await player.search({ query: last.info.author, source: 'ytmsearch' }, requester);
        fresh = pickFresh(byArtist.tracks as Track[], played, AUTOPLAY_BATCH);
      }
      if (fresh.length) await player.queue.add(fresh);
      log.debug({ guildId: player.guildId, added: fresh.length }, 'autoplay queued tracks');
    } catch (err) {
      log.warn({ err, guildId: player.guildId }, 'autoplay failed');
    }
  };
}
