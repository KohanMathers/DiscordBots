import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import type { Player, SearchResult, Track, UnresolvedTrack } from 'lavalink-client';
import { FILTERS, activeFilter } from '../music/filters.ts';
import { formatDuration, progressBar, requesterId, sourceName, trackDuration, trackLabel, truncate } from '../music/format.ts';
import type { Requester } from '../storage/store.ts';

export const COLORS = { brand: 0x8b5cf6, ok: 0x22c55e, warn: 0xeab308, error: 0xef4444, info: 0x3b82f6 };

export const QUEUE_PAGE_SIZE = 10;

const LOOP_ICONS = { off: '➡️', track: '🔂', queue: '🔁' } as const;
const LOOP_NAMES = { off: 'Off', track: 'Track', queue: 'Queue' } as const;

export function loopLabel(mode: Player['repeatMode']): string {
  return `${LOOP_ICONS[mode]} ${LOOP_NAMES[mode]}`;
}

function requesterOf(track: Track | UnresolvedTrack | null | undefined): Requester | undefined {
  return track?.requester as Requester | undefined;
}

function requesterText(track: Track | UnresolvedTrack | null | undefined): string {
  const r = requesterOf(track);
  if (!r) return 'Unknown';
  return r.autoplay ? '✨ Autoplay' : `<@${r.id}>`;
}

function artwork(track: Track | UnresolvedTrack): string | undefined {
  return track.info.artworkUrl ?? track.pluginInfo?.artworkUrl ?? track.pluginInfo?.albumArtUrl ?? undefined;
}

export function statusLine(player: Player): string {
  const parts = [`🔊 ${player.volume}%`, loopLabel(player.repeatMode)];
  if (player.get<boolean>('autoplay')) parts.push('✨ Autoplay');
  const filter = activeFilter(player);
  if (filter) parts.push(`🎛️ ${FILTERS[filter]?.name ?? filter}`);
  if (player.paused) parts.push('⏸️ Paused');
  return parts.join(' • ');
}

export function nowPlayingEmbed(player: Player, track: Track, withProgress = false): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(COLORS.brand)
    .setAuthor({ name: player.paused ? 'Paused' : 'Now playing' })
    .setTitle(truncate(track.info.title, 250))
    .setDescription(
      [
        `by **${truncate(track.info.author, 100)}**`,
        withProgress && !track.info.isStream
          ? `\n${progressBar(player.position, track.info.duration)}\n\`${formatDuration(player.position)} / ${formatDuration(track.info.duration)}\``
          : `\n\`${trackDuration(track)}\``,
      ].join('\n'),
    )
    .addFields(
      { name: 'Requested by', value: requesterText(track), inline: true },
      { name: 'Source', value: sourceName(track.info.sourceName), inline: true },
      { name: 'Up next', value: player.queue.tracks[0] ? trackLabel(player.queue.tracks[0], 40) : 'Nothing', inline: true },
    )
    .setFooter({ text: `${statusLine(player)} • ${player.queue.tracks.length} in queue` });
  if (track.info.uri) embed.setURL(track.info.uri);
  const art = artwork(track);
  if (art) embed.setThumbnail(art);
  return embed;
}

export function nowPlayingButtons(player: Player): ActionRowBuilder<ButtonBuilder>[] {
  const btn = (id: string, emoji: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(`music:${id}`).setEmoji(emoji).setStyle(style);
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      btn('previous', '⏮️'),
      btn('pause', player.paused ? '▶️' : '⏸️', player.paused ? ButtonStyle.Success : ButtonStyle.Primary),
      btn('skip', '⏭️'),
      btn('stop', '⏹️', ButtonStyle.Danger),
      btn('loop', LOOP_ICONS[player.repeatMode], player.repeatMode === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      btn('shuffle', '🔀'),
      btn('voldown', '🔉'),
      btn('volup', '🔊'),
      btn('queue', '📜'),
      btn('like', '❤️'),
    ),
  ];
}

export function queueEmbed(player: Player, page: number): { embed: EmbedBuilder; pages: number; page: number } {
  const tracks = player.queue.tracks;
  const pages = Math.max(1, Math.ceil(tracks.length / QUEUE_PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pages);
  const start = (p - 1) * QUEUE_PAGE_SIZE;
  const lines = tracks
    .slice(start, start + QUEUE_PAGE_SIZE)
    .map((t, i) => `\`${start + i + 1}.\` ${trackLabel(t, 50)} \`${trackDuration(t)}\` • ${requesterText(t)}`);
  const current = player.queue.current;
  const total = player.queue.utils.totalDuration() - (current ? Math.min(player.position, current.info.duration) : 0);

  const embed = new EmbedBuilder()
    .setColor(COLORS.brand)
    .setTitle('Queue')
    .setDescription(
      [
        current ? `**Now playing:** ${trackLabel(current, 60)} \`${formatDuration(player.position)} / ${trackDuration(current)}\`` : '**Nothing playing**',
        '',
        lines.length ? lines.join('\n') : '*The queue is empty. Add songs with `/play`.*',
      ].join('\n'),
    )
    .setFooter({ text: `Page ${p}/${pages} • ${tracks.length} tracks • ${formatDuration(Math.max(0, total))} left • ${statusLine(player)}` });
  return { embed, pages, page: p };
}

export function pagerButtons(prefix: string, page: number, pages: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${prefix}:first`).setEmoji('⏪').setStyle(ButtonStyle.Secondary).setDisabled(page <= 1),
    new ButtonBuilder().setCustomId(`${prefix}:prev`).setEmoji('◀️').setStyle(ButtonStyle.Secondary).setDisabled(page <= 1),
    new ButtonBuilder().setCustomId(`${prefix}:page`).setLabel(`${page}/${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`${prefix}:next`).setEmoji('▶️').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages),
    new ButtonBuilder().setCustomId(`${prefix}:last`).setEmoji('⏩').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages),
  );
}

export function addedEmbed(result: SearchResult, added: Track[], position: number, player: Player): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(COLORS.ok);
  if (result.loadType === 'playlist' && result.playlist) {
    const duration = added.reduce((acc, t) => acc + (t.info.duration ?? 0), 0);
    embed
      .setAuthor({ name: 'Playlist queued' })
      .setTitle(truncate(result.playlist.name || 'Playlist', 250))
      .setDescription(`Added **${added.length}** tracks • \`${formatDuration(duration)}\``);
    if (result.playlist.uri) embed.setURL(result.playlist.uri);
    const art = result.playlist.thumbnail ?? (added[0] ? artwork(added[0]) : undefined);
    if (art) embed.setThumbnail(art);
  } else if (added[0]) {
    const t = added[0];
    const startsNow = player.queue.current === t || (!player.playing && position === 0);
    embed
      .setAuthor({ name: startsNow ? 'Playing' : 'Added to queue' })
      .setDescription(`${trackLabel(t, 80)}\nby **${truncate(t.info.author, 80)}** • \`${trackDuration(t)}\``);
    if (!startsNow) embed.setFooter({ text: `Position ${position + 1} in queue` });
    const art = artwork(t);
    if (art) embed.setThumbnail(art);
  }
  return embed;
}

export function simpleEmbed(text: string, color: number = COLORS.brand): EmbedBuilder {
  return new EmbedBuilder().setColor(color).setDescription(text);
}

export function trackOwner(track: Track | UnresolvedTrack | null | undefined): string | undefined {
  return requesterId(track);
}
