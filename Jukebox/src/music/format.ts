import type { Track, UnresolvedTrack } from 'lavalink-client';

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export type SeekTarget = { kind: 'absolute' | 'relative'; ms: number };

export function parseTimestamp(input: string): SeekTarget | null {
  const raw = input.trim().toLowerCase();
  const m = raw.match(/^([+-])?\s*(.+)$/);
  if (!m) return null;
  const sign = m[1];
  const body = m[2]!.replace(/\s+/g, '');
  let ms: number | null = null;

  if (/^\d+(:\d{1,2}){0,2}$/.test(body)) {
    const parts = body.split(':').map(Number);
    if (parts.slice(1).some((p) => p >= 60)) return null;
    ms = parts.reduce((acc, p) => acc * 60 + p, 0) * 1000;
  } else if (/^(\d+h)?(\d+m)?(\d+s)?$/.test(body) && body !== '') {
    const h = Number(body.match(/(\d+)h/)?.[1] ?? 0);
    const min = Number(body.match(/(\d+)m/)?.[1] ?? 0);
    const s = Number(body.match(/(\d+)s/)?.[1] ?? 0);
    ms = ((h * 60 + min) * 60 + s) * 1000;
  }
  if (ms === null) return null;
  if (!sign) return { kind: 'absolute', ms };
  return { kind: 'relative', ms: sign === '-' ? -ms : ms };
}

export function progressBar(position: number, duration: number, size = 16): string {
  if (!duration || duration <= 0) return '🔴 LIVE';
  const ratio = Math.min(1, Math.max(0, position / duration));
  const marker = Math.min(size - 1, Math.round(ratio * (size - 1)));
  return `${'▬'.repeat(marker)}🔘${'▬'.repeat(size - 1 - marker)}`;
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function escapeMarkdown(text: string): string {
  return text.replace(/([\\*_`~|[\]()>#-])/g, '\\$1');
}

export function trackLabel(track: Track | UnresolvedTrack, max = 60): string {
  const title = escapeMarkdown(truncate(track.info.title ?? 'Unknown title', max));
  return track.info.uri ? `[${title}](${track.info.uri})` : title;
}

export function trackDuration(track: Track | UnresolvedTrack): string {
  if (track.info.isStream) return 'LIVE';
  return formatDuration(track.info.duration ?? 0);
}

const SOURCE_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  youtubemusic: 'YouTube Music',
  soundcloud: 'SoundCloud',
  spotify: 'Spotify',
  deezer: 'Deezer',
  applemusic: 'Apple Music',
  bandcamp: 'Bandcamp',
  twitch: 'Twitch',
  vimeo: 'Vimeo',
  http: 'Direct link',
};

export function sourceName(source: string | undefined): string {
  return (source && SOURCE_NAMES[source]) ?? source ?? 'Unknown';
}

export function requesterId(track: Track | UnresolvedTrack | null | undefined): string | undefined {
  const r = track?.requester as { id?: string } | undefined;
  return r?.id;
}

export function isUrl(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text.trim());
}
